// Corpo de openbot_browser.run_script. Trocar SOMENTE START_URL pela URL da lista.
// Nao e para executar em Node nem no console do navegador.
// timeoutMs: 120000, finalSnapshot: false. Ate 8 paginas por chamada. Salva cada pagina em partes na pasta Downloads do OpenBot (olx-lote-RUNID-*.json); devolve so um resumo.
// ATENCAO: este arquivo e de proposito so ASCII e sem barra invertida, para nao ser corrompido quando um agente copia o texto.
const RUN_ID = new Date().toISOString().replace(/[:.]/g,'-');
const salvar = async (nome, obj) => { const j = JSON.stringify(obj); if (j.length > 50000) throw new Error('Parte grande demais: ' + nome); await evaluate('(()=>{const b=new Blob(['+JSON.stringify(j)+'],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(b);a.download='+JSON.stringify(nome)+';document.body.appendChild(a);a.click();a.remove();return true;})()'); };
const START_URL = 'https://www.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/eletrico?sf=1&f=p';
const pages = [];
let url = START_URL;
let stop = null;
const initial=new URL(START_URL);
if(initial.hostname!=='www.olx.com.br'||initial.pathname!=='/autos-e-pecas/carros-vans-e-utilitarios/eletrico'||initial.searchParams.get('f')!=='p'||initial.searchParams.get('sf')!=='1')throw new Error('Usar a lista nacional de particulares ordenada por mais recentes.');
for (let n=0;n<8&&url;n++) {
  try {
    if(Number(new URL(url).searchParams.get('o')||1)>30){stop={kind:'limit',url,message:'Mais de 30 paginas: parar e avisar.'};break;}
    if(n>0)await sleep(1500);
    await navigate(url);
    await waitFor(() => document.readyState === 'complete');
    const p=await evaluate(() => {
      const WS=new RegExp('['+[9,10,13,32,160].map(c=>String.fromCharCode(c)).join('')+']+','g');
      const visible=document.body.innerText;
      if (/captcha|verifique (se|que) voc.|attention required|just a moment|access denied|acesso negado/i.test(document.title+' '+visible)) return {blocked:true,url:location.href,title:document.title};
      const info=document.body.textContent.match(/([0-9.]+)[^0-9]{1,5}([0-9.]+)[^0-9a-z]*de[^0-9a-z]*([0-9.]+)[^0-9a-z]*resultados/i);
      const empty=/nenhum resultado|n.o encontramos resultados/i.test(visible);
      // textContent le os cartoes presentes no DOM que content-visibility oculta fora da tela.
      // Nao consulta __NEXT_DATA__, storage, endpoints internos ou dados de login.
      const cards=[...document.querySelectorAll('[data-testid="adcard-link"]')]
        .filter(a=>a.href.includes('/autos-e-pecas/carros-vans-e-utilitarios/'))
        .map(a=>{const s=a.closest('section');const photos=[...s.querySelectorAll('img')].map(i=>i.getAttribute('src')||i.getAttribute('data-src')||'').filter(u=>/img[.]olx[.]com[.]br[/](images|thumbs[0-9]+x[0-9]+)[/]/.test(u));return [a.href.split('?')[0],a.textContent.trim(),s.textContent.replace(/Slide [0-9]+|Enviar mensagem|Adicionar aos favoritos|Destaque|Ir para o slide anterior|Ir para o pr.ximo slide/g,'').replace(WS,' ').trim(),photos,{priceText:s.querySelector('.olx-adcard__price')?.textContent.trim()??null,oldPriceText:s.querySelector('.olx-adcard__old-price')?.textContent.trim()??null,locationText:s.querySelector('.olx-adcard__location')?.textContent.trim()??null,dateText:s.querySelector('.olx-adcard__date')?.textContent.trim()??null,mileageText:[...s.querySelectorAll('.olx-adcard__detail')].find(x=>/quil.metros rodados/i.test(x.getAttribute('aria-label')??''))?.textContent.trim()??null,coverPhoto:photos[0]??null,sellerTypeInCard:/loja verificada|profissional/i.test(s.textContent)?'loja':null}];});
      const unique=[...new Map(cards.map(c=>[c[0],c])).values()];
      const next=[...document.querySelectorAll('a')].find(a=>/^Pr.xima p.gina$/.test(a.textContent.trim()))?.getAttribute('href')||null;
      const checked=[...document.querySelectorAll('input:checked,[role="checkbox"][aria-checked="true"]')].map(i=>[i.getAttribute('aria-label'),i.value,i.name,i.id&&document.querySelector('label[for="'+CSS.escape(i.id)+'"]')?.textContent,i.closest('label')?.textContent].filter(Boolean).join(' ')).join(' | ');
      return {url:location.href,title:document.querySelector('h1')?.textContent,location:[...document.querySelectorAll('button')].find(b=>/^Alterar locali.+atual/.test(b.getAttribute('aria-label')??''))?.getAttribute('aria-label'),privateSelected:/particular/i.test(checked),recentSelected:/mais recentes/i.test(checked),range:info?info.slice(1,4).map(n=>Number(n.split('.').join(''))):null,empty,cards:unique,next};
    });
    if(p.blocked){stop={kind:'blocked',url:p.url,message:'Verificacao/CAPTCHA/bloqueio na OLX; parar sem tentar outra rota.'};break;}
    if(!p.location?.includes('Brasil'))throw new Error('Localizacao nacional nao confirmada na pagina. Botao lido: '+String(p.location));
    if(!p.privateSelected||!p.recentSelected)throw new Error('Filtros Particular e Mais Recentes nao confirmados na pagina.');
    if(!p.range&&!p.empty)throw new Error('Contagem nao encontrada: nao declarar busca vazia ou completa.');
    const seen=p.range?p.range[1]-p.range[0]+1:0;
    if(p.cards.length!==seen||p.cards.some(c=>!c[1]||!c[2]))throw new Error('Cartoes incompletos: parar e enviar a falha; nao estimar.');
    const remaining=p.range&&p.range[1]<p.range[2];
    if(remaining&&!p.next)throw new Error('Falta a proxima pagina apesar de haver resultados restantes.');
    const next=remaining?new URL(p.next,p.url):null;
    if(next&&(next.protocol!=='https:'||next.hostname!=='www.olx.com.br'||next.pathname!==initial.pathname||next.searchParams.get('f')!=='p'||next.searchParams.get('sf')!=='1'))throw new Error('Proxima pagina fora da lista de particulares autorizada.');
    pages.push({url:p.url,page:Number(new URL(p.url).searchParams.get('o')||1),state:'br',scope:'brasil-particulares-eletricos',privateSelected:p.privateSelected,total:p.range?.[2]??0,seen,cards:p.cards,complete:true});
    { const pg=pages[pages.length-1]; for (let k=0;k<pg.cards.length;k+=15) await salvar('olx-lote-'+RUN_ID+'-p'+String(pg.page).padStart(2,'0')+'-'+String(k/15).padStart(2,'0')+'.json', {...pg, cards:pg.cards.slice(k,k+15), part:k/15, parts:Math.ceil(pg.cards.length/15)}); }
    url=next?.href??null;
  } catch(e) {stop={kind:'error',url,message:String(e)};break;}
}
const fim={runId:RUN_ID,seenAt:new Date().toISOString(),startUrl:START_URL,pagesRead:pages.map(p=>p.page),stop,next:stop?null:url,complete:!stop&&!url};
await salvar('olx-lote-'+RUN_ID+'-fim.json', fim);
await sleep(1500);
return {runId:RUN_ID,paginas:fim.pagesRead,cartoes:pages.reduce((s,p)=>s+p.cards.length,0),total:pages[0]?.total??null,next:fim.next,complete:fim.complete,stop};
