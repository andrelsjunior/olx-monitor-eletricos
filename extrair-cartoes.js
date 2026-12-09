// Corpo de openbot_browser.run_script. Trocar SOMENTE START_URL pela URL da lista.
// Não é para executar em Node nem no console do navegador.
// timeoutMs: 60000, finalSnapshot: false. Até 8 páginas por chamada.
const START_URL = 'https://www.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/eletrico?sf=1&f=p';
const pages = [];
let url = START_URL;
let stop = null;
const initial=new URL(START_URL);
if(initial.hostname!=='www.olx.com.br'||initial.pathname!=='/autos-e-pecas/carros-vans-e-utilitarios/eletrico'||initial.searchParams.get('f')!=='p'||initial.searchParams.get('sf')!=='1')throw new Error('Usar a lista nacional de particulares ordenada por mais recentes.');
for (let n=0;n<8&&url;n++) {
  try {
    if(Number(new URL(url).searchParams.get('o')||1)>30){stop={kind:'limit',url,message:'Mais de 30 páginas: parar e avisar.'};break;}
    if(n>0)await sleep(1500);
    await navigate(url);
    await waitFor(() => document.readyState === 'complete');
    const p=await evaluate(() => {
      const visible=document.body.innerText;
      if (/captcha|verifique (se|que) voc[eê]|attention required|just a moment|access denied|acesso negado/i.test(`${document.title} ${visible}`)) return {blocked:true,url:location.href,title:document.title};
      const info=document.body.textContent.match(/([\d.]+)\s*[-–]\s*([\d.]+)\s*de\s*([\d.]+)\s*resultados/i);
      const empty=/nenhum resultado|n[aã]o encontramos resultados/i.test(visible);
      // textContent lê os cartões presentes no DOM que content-visibility oculta fora da tela.
      // Não consulta __NEXT_DATA__, storage, endpoints internos ou dados de login.
      const cards=[...document.querySelectorAll('[data-testid="adcard-link"]')]
        .filter(a=>a.href.includes('/autos-e-pecas/carros-vans-e-utilitarios/'))
        .map(a=>{const s=a.closest('section');const photos=[...s.querySelectorAll('img')].map(i=>i.getAttribute('src')||i.getAttribute('data-src')||'').filter(u=>/img\.olx\.com\.br\/(images|thumbs\d+x\d+)\//.test(u));return [a.href.split('?')[0],a.textContent.trim(),s.textContent.replace(/Slide \d+|Enviar mensagem|Adicionar aos favoritos|Destaque|Ir para o slide anterior|Ir para o próximo slide/g,'').replace(/\s+/g,' ').trim(),photos,{priceText:s.querySelector('.olx-adcard__price')?.textContent.trim()??null,oldPriceText:s.querySelector('.olx-adcard__old-price')?.textContent.trim()??null,locationText:s.querySelector('.olx-adcard__location')?.textContent.trim()??null,dateText:s.querySelector('.olx-adcard__date')?.textContent.trim()??null,mileageText:[...s.querySelectorAll('.olx-adcard__detail')].find(x=>/quil[oô]metros rodados/i.test(x.getAttribute('aria-label')??''))?.textContent.trim()??null,coverPhoto:photos[0]??null,sellerTypeInCard:/loja verificada|profissional/i.test(s.textContent)?'loja':null}];});
      const unique=[...new Map(cards.map(c=>[c[0],c])).values()];
      const next=[...document.querySelectorAll('a')].find(a=>a.textContent.trim()==='Próxima página')?.getAttribute('href')||null;
      const checked=[...document.querySelectorAll('input:checked,[role="checkbox"][aria-checked="true"]')].map(i=>[i.getAttribute('aria-label'),i.value,i.name,i.id&&document.querySelector('label[for="'+CSS.escape(i.id)+'"]')?.textContent,i.closest('label')?.textContent].filter(Boolean).join(' ')).join(' | ');
      return {url:location.href,title:document.querySelector('h1')?.textContent,location:[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')?.startsWith('Alterar localização atual'))?.getAttribute('aria-label'),privateSelected:/particular/i.test(checked),recentSelected:/mais recentes/i.test(checked),range:info?info.slice(1,4).map(n=>Number(n.replace(/\./g,''))):null,empty,cards:unique,next};
    });
    if(p.blocked){stop={kind:'blocked',url:p.url,message:'Verificação/CAPTCHA/bloqueio na OLX; parar sem tentar outra rota.'};break;}
    if(!p.location?.includes('Brasil'))throw new Error('Localização nacional não confirmada na página.');
    if(!p.privateSelected||!p.recentSelected)throw new Error('Filtros Particular e Mais Recentes não confirmados na página.');
    if(!p.range&&!p.empty)throw new Error('Contagem não encontrada: não declarar busca vazia ou completa.');
    const seen=p.range?p.range[1]-p.range[0]+1:0;
    if(p.cards.length!==seen||p.cards.some(c=>!c[1]||!c[2]))throw new Error('Cartões incompletos: parar e enviar a falha; não estimar.');
    const remaining=p.range&&p.range[1]<p.range[2];
    if(remaining&&!p.next)throw new Error('Falta a próxima página apesar de haver resultados restantes.');
    const next=remaining?new URL(p.next,p.url):null;
    if(next&&(next.protocol!=='https:'||next.hostname!=='www.olx.com.br'||next.pathname!==initial.pathname||next.searchParams.get('f')!=='p'||next.searchParams.get('sf')!=='1'))throw new Error('Próxima página fora da lista de particulares autorizada.');
    pages.push({url:p.url,page:Number(new URL(p.url).searchParams.get('o')||1),state:'br',scope:'brasil-particulares-eletricos',privateSelected:p.privateSelected,total:p.range?.[2]??0,seen,cards:p.cards,complete:true});
    url=next?.href??null;
  } catch(e) {stop={kind:'error',url,message:String(e)};break;}
}
return {seenAt:new Date().toISOString(),startUrl:START_URL,pages,stop,next:stop?null:url,complete:!stop&&!url};
