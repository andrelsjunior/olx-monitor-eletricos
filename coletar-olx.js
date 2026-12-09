// COLETOR OLX (eletricos, particulares, Brasil todo, mais recentes).
// Corpo de openbot_browser.run_script: timeoutMs 120000, finalSnapshot false. Nao e para Node.
// Rode ESTE MESMO TEXTO, SEM MUDAR NADA, de novo enquanto o resultado trouxer continuar:true.
// O progresso fica guardado no proprio navegador (IndexedDB do site), entao nao ha URL para trocar.
// No fim baixa UM arquivo olx-coleta-<data>.json na pasta Downloads do OpenBot.
// Depois de concluida, rodar de novo nao refaz a coleta por 6 horas (devolve jaConcluida:true).
// Arquivo de proposito so ASCII e sem barra invertida, para nao ser corrompido ao ser copiado.
const START_URL = 'https://www.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/eletrico?sf=1&f=p';
const PATH = '/autos-e-pecas/carros-vans-e-utilitarios/eletrico';
const SCOPE = 'brasil-particulares-eletricos';
const T0 = Date.now();
const BUDGET_MS = 80000;
const STALE_RUN_MS = 40 * 60000;
const DONE_GUARD_MS = 6 * 3600000;

const store = async (op, arg) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('openbotColetaOlx', 1); r.onupgradeneeded = () => { r.result.createObjectStore('estado'); r.result.createObjectStore('paginas', {keyPath: 'page'}); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const os = (s, m) => db.transaction(s, m).objectStore(s);
  const req = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  if (op === 'get') return (await req(os('estado', 'readonly').get('atual'))) ?? null;
  if (op === 'set') { await req(os('estado', 'readwrite').put(arg, 'atual')); return true; }
  if (op === 'reset') { await req(os('paginas', 'readwrite').clear()); await req(os('estado', 'readwrite').put(arg, 'atual')); return true; }
  if (op === 'download') {
    const all = await req(os('paginas', 'readonly').getAll());
    const pages = all.filter(p => arg.pages.includes(p.page)).sort((a, b) => a.page - b.page);
    const out = {runId: arg.runId, batches: [{seenAt: arg.runId, startUrl: arg.startUrl, pages, stop: arg.stop, next: null, complete: !arg.stop}]};
    const b = new Blob([JSON.stringify(out)], {type: 'application/json'});
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = arg.name; document.body.appendChild(a); a.click(); a.remove();
    return {pages: pages.length, cards: pages.reduce((s, p) => s + p.cards.length, 0), bytes: b.size};
  }
  throw new Error('op desconhecida ' + op);
};
const call = (op, arg) => evaluate('(' + store.toString() + ')(' + JSON.stringify(op) + ',' + JSON.stringify(arg ?? null) + ')');

// Le a pagina aberta, grava os cartoes no IndexedDB e devolve so um resumo.
const extract = async () => {
  const WS = new RegExp('[' + [9, 10, 13, 32, 160].map(c => String.fromCharCode(c)).join('') + ']+', 'g');
  const visible = document.body.innerText;
  if (/captcha|verifique (se|que) voc.|attention required|just a moment|access denied|acesso negado/i.test(document.title + ' ' + visible)) return {blocked: true, url: location.href};
  const info = document.body.textContent.match(/([0-9.]+)[^0-9]{1,5}([0-9.]+)[^0-9a-z]*de[^0-9a-z]*([0-9.]+)[^0-9a-z]*resultados/i);
  const range = info ? info.slice(1, 4).map(n => Number(n.split('.').join(''))) : null;
  const empty = /nenhum resultado|n.o encontramos resultados/i.test(visible);
  const cards = [...document.querySelectorAll('[data-testid="adcard-link"]')]
    .filter(a => a.href.includes('/autos-e-pecas/carros-vans-e-utilitarios/'))
    .map(a => { const s = a.closest('section'); const photos = [...s.querySelectorAll('img')].map(i => i.getAttribute('src') || i.getAttribute('data-src') || '').filter(u => /img[.]olx[.]com[.]br[/](images|thumbs[0-9]+x[0-9]+)[/]/.test(u)); return [a.href.split('?')[0], a.textContent.trim(), s.textContent.replace(/Slide [0-9]+|Enviar mensagem|Adicionar aos favoritos|Destaque|Ir para o slide anterior|Ir para o pr.ximo slide/g, '').replace(WS, ' ').trim(), photos, {priceText: s.querySelector('.olx-adcard__price')?.textContent.trim() ?? null, oldPriceText: s.querySelector('.olx-adcard__old-price')?.textContent.trim() ?? null, locationText: s.querySelector('.olx-adcard__location')?.textContent.trim() ?? null, dateText: s.querySelector('.olx-adcard__date')?.textContent.trim() ?? null, mileageText: [...s.querySelectorAll('.olx-adcard__detail')].find(x => /quil.metros rodados/i.test(x.getAttribute('aria-label') ?? ''))?.textContent.trim() ?? null, coverPhoto: photos[0] ?? null, sellerTypeInCard: /loja verificada|profissional/i.test(s.textContent) ? 'loja' : null}]; });
  const unique = [...new Map(cards.map(c => [c[0], c])).values()];
  const next = [...document.querySelectorAll('a')].find(a => /^Pr.xima p.gina$/.test(a.textContent.trim()))?.getAttribute('href') || null;
  const checked = [...document.querySelectorAll('input:checked,[role="checkbox"][aria-checked="true"]')].map(i => [i.getAttribute('aria-label'), i.value, i.name, i.id && document.querySelector('label[for="' + CSS.escape(i.id) + '"]')?.textContent, i.closest('label')?.textContent].filter(Boolean).join(' ')).join(' | ');
  const loc = [...document.querySelectorAll('button')].find(b => /^Alterar locali.+atual/.test(b.getAttribute('aria-label') ?? ''))?.getAttribute('aria-label') ?? null;
  const privateSelected = /particular/i.test(checked);
  const page = Number(new URL(location.href).searchParams.get('o') || 1);
  const seen = range ? range[1] - range[0] + 1 : 0;
  const incomplete = unique.filter(c => !c[1] || !c[2]).length;
  const rec = {url: location.href, page, state: 'br', scope: 'brasil-particulares-eletricos', privateSelected, total: range?.[2] ?? 0, seen, cards: unique, complete: true};
  const db = await new Promise((res, rej) => { const r = indexedDB.open('openbotColetaOlx', 1); r.onupgradeneeded = () => { r.result.createObjectStore('estado'); r.result.createObjectStore('paginas', {keyPath: 'page'}); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res, rej) => { const q = db.transaction('paginas', 'readwrite').objectStore('paginas').put(rec); q.onsuccess = res; q.onerror = () => rej(q.error); });
  return {blocked: false, url: location.href, page, location: loc, privateSelected, recentSelected: /mais recentes/i.test(checked), range, empty, next, count: unique.length, incomplete};
};

let st = await call('get');
const age = st ? Date.now() - st.updatedAt : Infinity;
if (st && st.status === 'done' && age < DONE_GUARD_MS) return {complete: true, jaConcluida: true, runId: st.runId, arquivo: st.arquivo ?? null, stop: st.stop ?? null, mensagem: 'Coleta ja concluida ha menos de 6 horas. NAO rode de novo; siga para o comando de processamento.'};
if (!st || st.status !== 'running' || age > STALE_RUN_MS) { st = {runId: new Date().toISOString(), status: 'running', next: START_URL, pages: [], cards: 0, total: null, updatedAt: Date.now()}; await call('reset', st); }

let stop = null;
let url = st.next;
let readNow = 0;
while (url && Date.now() - T0 < BUDGET_MS) {
  try {
    const u = new URL(url);
    if (u.hostname !== 'www.olx.com.br' || u.pathname !== PATH || u.searchParams.get('f') !== 'p' || u.searchParams.get('sf') !== '1') { stop = {kind: 'error', url, message: 'URL fora da lista nacional de particulares.'}; break; }
    if (Number(u.searchParams.get('o') || 1) > 30) { stop = {kind: 'limit', url, message: 'Mais de 30 paginas: parar e avisar.'}; break; }
    if (readNow > 0) await sleep(1500);
    await navigate(url);
    await waitFor(() => document.readyState === 'complete');
    const p = await evaluate(extract);
    if (p.blocked) { stop = {kind: 'blocked', url: p.url, message: 'Verificacao/CAPTCHA/bloqueio na OLX; parar sem tentar outra rota.'}; break; }
    if (!String(p.location).includes('Brasil')) { stop = {kind: 'error', url, message: 'Localizacao nacional nao confirmada. Botao lido: ' + String(p.location)}; break; }
    if (!p.privateSelected || !p.recentSelected) { stop = {kind: 'error', url, message: 'Filtros Particular e Mais Recentes nao confirmados na pagina.'}; break; }
    if (!p.range && !p.empty) { stop = {kind: 'error', url, message: 'Contagem de resultados nao encontrada na pagina.'}; break; }
    const seen = p.range ? p.range[1] - p.range[0] + 1 : 0;
    if (p.count !== seen || p.incomplete) { stop = {kind: 'error', url, message: 'Cartoes incompletos na pagina ' + p.page + ': ' + p.count + ' de ' + seen + '.'}; break; }
    const remaining = p.range && p.range[1] < p.range[2];
    if (remaining && !p.next) { stop = {kind: 'error', url, message: 'Falta o link da proxima pagina apesar de haver resultados restantes.'}; break; }
    st.pages.push(p.page);
    st.cards += p.count;
    st.total = st.total ?? p.range?.[2] ?? 0;
    url = remaining ? new URL(p.next, p.url).href : null;
    st.next = url;
    st.updatedAt = Date.now();
    readNow++;
    await call('set', st);
  } catch (e) { stop = {kind: 'error', url, message: String(e)}; break; }
}

if (!stop && url) return {continuar: true, complete: false, paginasLidas: st.pages.length, cartoes: st.cards, total: st.total, mensagem: 'Ainda faltam paginas. Rode ESTE MESMO script de novo, sem mudar nada.'};

const name = 'olx-coleta-' + st.runId.replace(/[:.]/g, '-') + '.json';
const d = await call('download', {runId: st.runId, startUrl: START_URL, pages: st.pages, stop, name});
await sleep(1500);
st.status = 'done'; st.stop = stop; st.arquivo = name; st.updatedAt = Date.now();
await call('set', st);
return {complete: !stop, continuar: false, stop, paginasLidas: st.pages.length, cartoes: d.cards, total: st.total, arquivo: name, mensagem: stop ? 'Coleta parada. NAO tente de novo; rode o comando de processamento para registrar a falha.' : 'Coleta concluida. Agora rode o comando de processamento.'};
