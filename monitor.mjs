import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';
import {fullReport} from './relatorio.mjs';
import {negotiationMetrics,auctionStatus} from './negociacao.mjs';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const config = JSON.parse(await readFile(path.join(ROOT, 'config.json'), 'utf8'));
export function rowToAd(r) {
  let review={};try{review=JSON.parse(r.revisao_json??'{}');}catch{}
  return {id:r.olx_id,url:r.url,title:r.titulo,modelo:r.modelo,version:r.versao,year:r.ano_modelo,km:r.km,city:r.cidade,state:r.estado,price:r.preco,listText:r.texto_lista,description:r.texto_anuncio,seenAt:r.visto_ultimo,firstSeen:r.visto_primeiro,sellerType:r.tipo_vendedor,reviewed:Boolean(r.conferido),...review};
}
const norm = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const iso = d => new Date(d).toISOString();
export function monthKey(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', {timeZone: config.timezone, year: 'numeric', month: '2-digit'}).formatToParts(now);
  return `${p.find(x => x.type === 'year').value}-${p.find(x => x.type === 'month').value}`;
}
export function money(s) {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  if (s == null || s === '') return null;
  const v = String(s).replace(/R\$|\s/g, '').replace(/\./g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
}
export function olxUrl(value) {
  try {const u = new URL(value); if (u.protocol !== 'https:' || !(u.hostname === 'olx.com.br' || u.hostname.endsWith('.olx.com.br'))) return null; u.search = '';u.hash = ''; return u.href;} catch {return null;}
}
export function isBlocked(status, html) {
  return [401,403,429,503].includes(status) || /<title[^>]*>[^<]*(attention required|just a moment|access denied|verifica[cç][aã]o)/i.test(html) || /cf-chl-widget|g-recaptcha|h-captcha|verify you are human|verifique (se|que) voc[eê]/i.test(html);
}
export class Blocked extends Error {constructor(url,status){super(`Acesso interrompido: verificação/bloqueio em ${url} (HTTP ${status}).`);this.url=url;this.status=status;}}
export async function getText(url, request = fetch) {
  const r = await request(url, {signal: AbortSignal.timeout(25000), redirect:'follow'});
  const text = await r.text();
  if (isBlocked(r.status,text)) throw new Blocked(url,r.status);
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
  return text;
}
export function legacyModel(title) {
  const t=norm(title);
  const tests=[[/\bseal\b/,'BYD Seal'],[/\b(tan|tang)\b/,'BYD Tan'],[/\bhan\b/,'BYD Han'],[/yuan\s*plus/,'BYD Yuan Plus'],[/ex\s*30/,'Volvo EX30'],[/xc\s*40/,'Volvo XC40'],[/\bc\s*40\b/,'Volvo C40'],[/\bev\s*5\b/,'Kia EV5'],[/ora\s*0?3\b/,'GWM Ora 03'],[/bolt.*euv/,'Chevrolet Bolt EUV'],[/equinox.*(ev|eletrico)/,'Chevrolet Equinox EV'],[/\bleaf\b/,'Nissan Leaf'],[/\bbolt\b/,'Chevrolet Bolt'],[/e[\s-]*js\s*1\b/,'JAC e-JS1'],[/e[\s-]*js\s*4\b/,'JAC e-JS4'],[/500\s*e\b|500.*eletrico/,'Fiat 500e'],[/\bzoe\b/,'Renault Zoe'],[/\bi\s*3\b/,'BMW i3']];
  return tests.find(([re])=>re.test(t))?.[1] ?? null;
}
export function classify(title) {return legacyModel(title)??(String(title??'').replace(/\b(?:19|20)\d{2}\b/g,'').replace(/\(el[eé]trico\)/ig,'').replace(/\s+/g,' ').trim()||null);}
export function modelPriority(ad){const m=legacyModel(ad.title);return m==='BYD Seal'&&[2024,2025].includes(ad.year)?0:m?1:2;}
export function electricStatus(ad) {
  const t=norm(`${ad.title} ${ad.fuel ?? ''}`);
  if (/hibrid|hybrid|plug.?in|\b(?:p?hev)(?=\b|\d)|range extender|\brex\b|\bi3.*\bre\b/.test(t)) return false;
  if (/eletric|\bbev\b/.test(t)) return true;
  if(/gasolina|diesel|\bflex\b|\d[.,]\d\s*(?:tb|tci|tsi|turbo)\b/.test(t))return false;
  return ['BYD Seal','BYD Tan','BYD Han','BYD Yuan Plus','Volvo EX30','Volvo C40','Kia EV5','GWM Ora 03','Chevrolet Bolt EUV','Chevrolet Equinox EV','Nissan Leaf','Chevrolet Bolt','JAC e-JS1','JAC e-JS4','Fiat 500e','Renault Zoe'].includes(classify(ad.title)) ? true : null;
}
export function fromCard([url,title,text,photos=[],meta={}], seenAt) {
  url=olxUrl(url);if(!url)return null;
  const id=url.match(/-(\d{8,})$/)?.[1];if(!id)return null;
  const prices=[...text.matchAll(/R\$\s*([\d.]+(?:,\d{2})?)/g)].map(m=>money(m[1]));
  const year=Number(title.match(/\b(?:20|19)\d{2}\b/g)?.at(-1))||null;
  const km=money((meta.mileageText??text).match(/([\d.]+)\s*km\b/i)?.[1]);
  const afterPrice=text.split(/R\$\s*[\d.]+(?:,\d{2})?/).at(-1)?.trim()??'';
  const locationPart=meta.locationText??afterPrice.replace(/^online\s*/i,'').replace(/(?:Hoje|Ontem),.*$|\d{1,2}\s+de\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez),.*$/i,'');
  const city=locationPart.split(',')[0]?.trim()||null;
  const modelo=classify(title);if(!modelo)return null;
  if(km===0||/\b(zero\s*km|0\s*km)\b/i.test(title))return null;
  const photoKeys=[...new Set(photos.map(u=>String(u).match(/img\.olx\.com\.br\/(?:images|thumbs\d+x\d+)\/(?:\d+\/)?(\d{8,})/)?.[1]).filter(Boolean))];
  const color=meta.colorText??text.match(/\b(Cinza|Preto|Preta|Branco|Branca|Azul|Verde|Prata|Vermelho|Vermelha|Amarelo|Amarela|Laranja|Marrom)\b/i)?.[1]??null;
  const displayedPublishedAt=meta.dateText??text.match(/(?:Hoje|Ontem),\s*\d{1,2}:\d{2}|\d{1,2}\s+de\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez),\s*\d{1,2}:\d{2}/i)?.[0]??null;
  const ad={id,url,title,modelo,year,km,city,color,state:new URL(url).hostname.split('.')[0],price:meta.priceText?money(meta.priceText):prices.at(-1)??null,oldDisplayedPrice:meta.oldPriceText?money(meta.oldPriceText):prices.length>1?prices.at(-2):null,reducedBadge:/reduziu o pre[cç]o/i.test(text),listText:text,seenAt,reviewed:false,photoKeys,coverPhoto:meta.coverPhoto??photos[0]??null,displayedPublishedAt,sellerTypeInCard:meta.sellerTypeInCard??null};
  return electricStatus(ad)===false?null:ad;
}
function jsonObjects(value, out=[]) {
  if(!value||typeof value!=='object')return out;
  if(Array.isArray(value)){for(const x of value)jsonObjects(x,out);return out;}
  const url=olxUrl(value.url??value.friendlyUrl??value.link);
  if(url&&/\/autos-e-pecas\/carros-vans-e-utilitarios\//.test(url)&&(value.subject||value.title)&& (value.listId||value.adId||value.id))out.push(value);
  for(const x of Object.values(value))jsonObjects(x,out);
  return out;
}
export function parseSearchHtml(html,url,seenAt) {
  if(isBlocked(200,html))throw new Blocked(url,200);
  const nextData=html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if(!nextData)throw new Error('Layout OLX não reconhecido: sem JSON de anúncios; cobertura não pode ser declarada completa.');
  let data;try{data=JSON.parse(nextData);}catch{throw new Error('JSON de anúncios inválido.');}
  const raw=jsonObjects(data); const cards=[];
  for(const x of raw){
    const props=x.properties??[];const get=n=>props.find(p=>p.name===n||p.label===n)?.value;
    const title=String(x.subject??x.title);const p=money(x.price?.value??x.price);const old=money(x.oldPrice?.value??x.oldPrice);
    const where=[x.locationDetails?.municipality,x.locationDetails?.neighbourhood].filter(Boolean).join(', ');
    const text=`${title} ${get('mileage')??''} km ${old?`R$ ${old.toLocaleString('pt-BR')}`:''} ${p?`R$ ${p.toLocaleString('pt-BR')}`:''} ${where} ${x.priceReduction?'Reduziu o preço':''}`;
    const ad=fromCard([x.url??x.friendlyUrl??x.link,title,text],seenAt);if(ad)cards.push(ad);
  }
  const flat=html.replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ');
  const match=flat.match(/([\d.]+)\s*[-–]\s*([\d.]+)\s*de\s*([\d.]+)\s*resultados/i);
  if(match)for(let n=1;n<=3;n++)match[n]=match[n].replace(/\./g,'');
  const empty=/nenhum resultado|n[aã]o encontramos resultados/i.test(flat);
  if(!match&&!empty)throw new Error('Contagem de resultados não encontrada; interromper sem supor última página.');
  if(match&&raw.length < Number(match[2])-Number(match[1])+1)throw new Error('JSON incompleto em relação à contagem de resultados.');
  const page=Number(new URL(url).searchParams.get('o')??1);const total=match?Number(match[3]):0;
  return {url,page,total,seen:match?Number(match[2])-Number(match[1])+1:0,cards,next:match&&Number(match[2])<total?page+1:null,complete:true};
}
export function queryPlan() {
  return [{state:'br',model:'todos os elétricos puros usados, somente particulares',url:config.searchUrl}];
}
export async function collect({request=fetch,seenAt=iso(new Date()),plan=queryPlan()}={}) {
  const pages=[],ads=new Map();let stop=null;
  for(const q of plan){let n=1;while(n){const u=new URL(q.url);if(n>1)u.searchParams.set('o',String(n));
    try{if(n>config.maxPages)throw new Error('Limite de 30 páginas; parar e avisar.');const html=await getText(u.href,request);const p=parseSearchHtml(html,u.href,seenAt);pages.push({...p,cards:undefined,model:q.model,state:q.state});for(const a of p.cards)ads.set(a.id,a);n=p.next;}
    catch(e){stop={kind:e instanceof Blocked?'blocked':'error',url:u.href,message:e.message};pages.push({url:u.href,page:n,model:q.model,state:q.state,seen:0,complete:false,error:e.message});break;}}
    if(stop)break;
  }
  return {seenAt,pages,ads:[...ads.values()],stop,complete:!stop};
}
const versionKey=s=>norm(s).replace(/\baut\.?\b/g,'automatico').replace(/\b\d+\s*cv\b/g,'').replace(/\bgac\s+motors\b/g,'gac').replace(/[^a-z0-9]/g,'');
export async function resolveFipe(ad,cache,now,request=fetch,lookups=[]) {
  if(!Number.isInteger(ad.year)||ad.year<1981||ad.year>now.getUTCFullYear()+1)return {entry:null,reason:'Ano-modelo não encontrado ou inválido.'};
  const month=monthKey(now),yearPosition=ad.title.lastIndexOf(String(ad.year));
  const exactTitle=(yearPosition>=0?ad.title.slice(0,yearPosition)+ad.title.slice(yearPosition+4):ad.title).trim();
  const lookupKey=[versionKey(exactTitle),ad.year,month].join('|');const remembered=lookups.find(x=>x.key===lookupKey);
  if(remembered?.reason)return {entry:null,reason:remembered.reason,network:false};
  if(remembered?.code){const entry=cache.find(c=>c.codigo_fipe===remembered.code&&Number(c.ano_modelo)===ad.year&&c.mes_referencia===month);if(entry)return {entry,network:false};}
  const cached=cache.find(c=>c.mes_referencia===month&&Number(c.ano_modelo)===ad.year&&versionKey(`${ad.title.split(' ')[0]} ${c.versao} ${ad.year}`)===versionKey(ad.title));
  if(cached)return {entry:cached,network:false};
  const u=new URL('https://api.fipex.com.br/v1/search');u.searchParams.set('q',exactTitle.replace(/\bGAC\s+Motors\b/i,'GAC'));u.searchParams.set('limit','50');
  for(const [i,f,v]of [[0,'year',ad.year]]){u.searchParams.set(`filters[${i}].field`,f);u.searchParams.set(`filters[${i}].op`,'=');u.searchParams.set(`filters[${i}].value`,String(v));}
  const found=JSON.parse(await getText(u.href,request));
  const miss=reason=>{lookups.push({key:lookupKey,month,reason});return {entry:null,reason};};
  if(found.pagination?.pages>1)return miss('FIPE ambígua; mais de uma página de versões.');
  const matches=(found.data??[]).filter(x=>Number(x.model_year)===ad.year&&norm(x.fuel_name)==='eletrico'&&[x.model_name,x.matched_previous_name].filter(Boolean).some(name=>versionKey(`${x.make_name} ${name}`)===versionKey(exactTitle)));
  if(matches.length!==1)return miss('Versão FIPE exata não encontrada ou ambígua.');
  const x=matches[0];lookups.push({key:lookupKey,month,code:x.fipe_code,matchedAlias:x.matched_previous_name||null});const old=cache.find(c=>c.codigo_fipe===x.fipe_code&&Number(c.ano_modelo)===ad.year&&c.mes_referencia===month);if(old)return {entry:old,network:true};
  const p=new URL('https://api.fipex.com.br/v1/prices');p.search=new URLSearchParams({model_slug:x.model_slug,fuel_acronym:'l',year:String(ad.year),ref_date:month});
  const d=JSON.parse(await getText(p.href,request)).data;
  if(!d||d.fipe_code!==x.fipe_code||Number(d.model_year)!==ad.year||`${d.reference.year}-${String(d.reference.month).padStart(2,'0')}`!==month||norm(d.fuel.name)!=='eletrico'||d.price_cents<=0)return {entry:null,reason:'FIPE retornou mês, ano ou combustível diferente.'};
  const entry={codigo_fipe:d.fipe_code,ano_modelo:ad.year,mes_referencia:month,versao:d.model.name,valor:d.price_cents/100,fonte:p.href,consultado_em:iso(now),model_slug:d.model.slug};cache.push(entry);return {entry,network:true};
}
const DAY=86400000;
export function score(ad,prior=[],now=new Date()) {
  const descriptionText=norm(ad.description??'');const features=ad.structuredFeatures??[];
  const text=norm(`${ad.description??''}\n${features.join('\n')}`);const signals=[],alerts=[];let points=0;
  const earlier=prior.filter(x=>x.id===ad.id||x.olx_id===ad.id).sort((a,b)=>String(b.seenAt??b.visto_ultimo).localeCompare(String(a.seenAt??a.visto_ultimo)))[0];
  const oldPrice=earlier?.price??earlier?.preco;const dropped=oldPrice!=null&&ad.price<oldPrice;
  let earlierReview=earlier??{};try{if(earlier?.revisao_json)earlierReview={...earlier,...JSON.parse(earlier.revisao_json)};}catch{}
  const auction=auctionStatus({...ad,excludedAuction:ad.excludedAuction||earlierReview.excludedAuction});
  const hadReduction=Boolean(ad.reducedBadge||dropped||earlierReview.hadReduction||(ad.oldDisplayedPrice!=null&&ad.oldDisplayedPrice>ad.price));
  if(hadReduction){points+=2;signals.push(dropped?`Redução observada: ${oldPrice} → ${ad.price}`:ad.reducedBadge?'Selo Reduziu o preço':'Histórico de redução comprovado');}
  const first=earlier?.firstSeen??earlier?.visto_primeiro??ad.firstSeen??ad.seenAt;
  const observedDays=Math.max(0,Math.floor((+now-Date.parse(first))/DAY));
  // Data exibida pode ser renovação. Só pontuar idade comprovada por primeira observação ou data original explícita.
  const original=ad.originalPublishedAt&&Date.parse(ad.originalPublishedAt);const originalDays=original?Math.max(0,Math.floor((+now-original)/DAY)):null;
  const provedAge=Math.max(observedDays,originalDays??0);
  if(provedAge>=60){points+=3;signals.push('60+ dias comprovados');}else if(provedAge>=30){points+=2;signals.push('30+ dias comprovados');}
  const words=['urgente','preciso vender','mudanca','aceito proposta','abaixo da fipe','quitado'].filter(w=>text.includes(w));if(!/nao\s+aceito?\s+trocas?/.test(text)&&(text.includes('troco')||/aceita?\s+trocas?/.test(text)))words.push('aceita trocas');points+=Math.min(3,words.length);signals.push(...words);
  if(ad.sellerType==='particular'){points++;signals.push('Particular');}
  const ratio=!ad.comparisonBlocked&&ad.fipe?.valor>0&&ad.price!=null?ad.price/ad.fipe.valor:null;
  if(ratio!==null&&ratio<0.9){points+=2;signals.push('Abaixo de 90% da FIPE');}
  const cleanAuction=/(?:sem|nao|nunca)[^.\n]{0,35}leilao/.test(descriptionText),cleanAccident=/(?:sem|nao|nunca)[^.\n]{0,35}sinistro/.test(descriptionText);
  if(features.includes('De leilão')||(/leilao/.test(descriptionText)&&!cleanAuction))alerts.push('Leilão');
  if(/sinistro/.test(descriptionText)&&!cleanAccident)alerts.push('Sinistro');
  if(features.includes('Financiado'))alerts.push('Financiado: saldo devedor e composição do preço precisam ser confirmados');
  if(features.includes('Financiado')&&features.includes('Veículo quitado'))alerts.push('Campos estruturados conflitantes: financiado e quitado');
  for(const [re,label]of [[/recuperad.{0,25}financ/,'Recuperado de financeira'],[/enchente|alagamento/,'Enchente/alagamento'],[/document.{0,20}andamento/,'Documento em andamento'],[/repasse/,'Repasse'],[/sem garantia/,'Sem garantia'],[/\bviajando\b/,'Vendedor diz estar viajando'],[/(sinal|pix).{0,50}(antes|reserv)|reserv.{0,50}(sinal|pix)/,'Pedido de sinal/PIX para reserva']])if(re.test(text))alerts.push(label);
  if(ad.olxFipe!=null&&ad.fipe?.valor!=null&&Math.abs(ad.olxFipe-ad.fipe.valor)>1)alerts.push('FIPE exibida pela OLX difere da referência mensal consultada; conferir versão/mês');
  if(ad.extraAlerts?.length)alerts.push(...ad.extraAlerts);
  if(ratio!==null&&ratio<.55)alerts.push('Abaixo de 55% da FIPE: possível golpe');
  if(ad.dashboardPhoto===false)alerts.push('Sem foto confirmada de painel/hodômetro');
  if(ad.stockPhotos===true)alerts.push('Possível foto de banco de imagem');
  if(ad.sellerNew===true)alerts.push('Conta recém-criada');if(ad.sellerUnrated===true)alerts.push('Conta sem avaliações');
  // Só calcular km/ano com início de uso documentado; ano-modelo sozinho não é a idade do carro.
  if(ad.firstUseDate&&ad.km!=null){const years=(+now-Date.parse(ad.firstUseDate))/DAY/365.2425;if(years>0&&ad.km/years>40000)alerts.push('Mais de 40 mil km/ano pela data de primeiro uso informada');}
  const fingerprint=a=>[a.modelo,versionKey(a.title??a.titulo),a.year??a.ano_modelo,a.km,norm(a.city??a.cidade)].join('|');
  const rep=prior.find(a=>{
    if((a.id??a.olx_id)===ad.id)return false;
    if(ad.km!=null&&ad.city&&fingerprint(a)===fingerprint(ad))return true;
    let r=a;try{if(a.revisao_json)r={...a,...JSON.parse(a.revisao_json)};}catch{}
    const sameModel=a.modelo===ad.modelo&&Number(a.year??a.ano_modelo)===ad.year;
    const common=(ad.photoKeys??[]).filter(k=>(r.photoKeys??[]).includes(k));
    const desc=norm(ad.description??'').replace(/\s+/g,' ').trim();
    return sameModel&&(common.length>=2||(desc.length>=100&&desc===norm(r.description??r.texto_anuncio??'').replace(/\s+/g,' ').trim()));
  });
  if(rep)alerts.push('Possível republicação por atributos, fotos ou texto; conferir antes de unir');
  const secondary=ad.state!=='es';
  const threshold=config.reportMaxRatio;
  const changed=(!earlier||dropped||(!Boolean(earlier.reviewed??earlier.conferido)&&(earlier.needsReview===true||earlier.sourceFilter!==ad.sourceFilter||earlier.eligible!==true)));
  const fipeChanged=!earlier||dropped||earlierReview.fipeLookupMonth!==ad.fipeLookupMonth;
  const inBand=ratio!==null&&ratio>0.5&&ratio<=threshold;
  const eligible=inBand&&signals.length>0&&electricStatus(ad)===true&&ad.sellerType==='particular'&&!auction.excludedAuction;
  const possibleRepublication=rep?.id??rep?.olx_id??null;
  return {...ad,...auction,points,signals,alerts,ratio,opening:ratio!==null?Math.round(ad.fipe.valor*config.openingRatio):null,ceiling:ratio!==null?Math.round(ad.fipe.valor*config.ceilingRatio):null,firstSeen:first,observedDays,originalDays,dropped,hadReduction,oldObservedPrice:oldPrice??null,possibleRepublication,eligible,needsReview:changed&&inBand&&ad.sellerType==='particular'&&!auction.excludedAuction,needsFipe:fipeChanged&&!ad.fipe&&ad.sellerType==='particular',scamBelow50:ratio!==null&&ratio<0.5&&ad.sellerType==='particular',secondary,...negotiationMetrics({...ad,...auction},{hadReduction,provedAge,possibleRepublication})};
}
const esc=x=>String(x??'não encontrado').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=v=>v==null?'não encontrado':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
export function renderReport(run,ads,previousRun) {
  return fullReport(run,ads,previousRun);
}
function legacyReport(run,ads,previousRun) {
  const reported=run.noNews?[]:ads.filter(a=>a.eligible&&a.reviewed).sort((a,b)=>b.points-a.points||Number(b.state==='es')-Number(a.state==='es'));
  const seal=ads.filter(a=>a.modelo==='BYD Seal'&&a.state==='es'&&a.price!=null);
  const allSealReviewed=seal.length>0&&seal.every(a=>a.reviewed);
  const mean=seal.length?seal.reduce((s,a)=>s+a.price,0)/seal.length:null;
  const sealByYear=[2024,2025].map(year=>{const p=seal.filter(a=>a.year===year);return `${year}: ${p.length&&allSealReviewed?brl(p.reduce((s,a)=>s+a.price,0)/p.length):'não encontrado — amostra ainda não conferida'} (n=${p.length} anúncios)`;}).join('; ');
  let oldScope=null;try{oldScope=JSON.parse(previousRun?.cobertura??'null');}catch{}
  const planHash=crypto.createHash('sha256').update(JSON.stringify(queryPlan())).digest('hex');
  const comparable=run.complete&&allSealReviewed&&previousRun?.execucao!==run.seenAt&&previousRun?.status==='complete'&&oldScope?.planHash===planHash&&oldScope?.meanValidated===true&&previousRun?.media_seal>0;
  const trend=comparable?`A média do Seal ${mean>previousRun.media_seal?'subiu':mean<previousRun.media_seal?'caiu':'ficou estável'}: ${brl(previousRun.media_seal)} → ${brl(mean)}.`:'Primeira base parcial, sem comparação válida de alta/queda.';
  const unique=new Set(ads.map(a=>a.id)).size;
  const rows=reported.map(a=>{
    const unknown=[a.dashboardPhoto==null?'Painel/hodômetro: não verificado':null,a.stockPhotos==null?'Originalidade das fotos: não verificada':null,a.sellerNew==null?'Idade da conta: não encontrada':null,a.sellerUnrated==null?'Avaliações da conta: não encontradas':null,!a.firstUseDate?'Quilometragem/ano: não calculada sem data de primeiro uso':null].filter(Boolean);
    const reduction=a.dropped?`Queda observada: ${brl(a.oldObservedPrice)} → ${brl(a.price)}.`:a.oldDisplayedPrice?`Anterior exibido pela OLX: ${brl(a.oldDisplayedPrice)}.`:'Redução própria: não encontrada.';
    return `<tr><td><a href="${esc(a.url)}">${esc(a.title)}</a><br>Versão: ${esc(a.version)}<br>${esc(a.city)} / ${esc(a.state?.toUpperCase())} · ${a.km??'não encontrado'} km</td><td>${brl(a.price)}<br>FIPE ${brl(a.fipe?.valor)} · ${a.ratio===null?'não encontrado':(a.ratio*100).toFixed(2)+'%'}<br><a href="${esc(a.fipe?.fonte)}">${esc(a.fipe?.codigo_fipe)} · ${esc(a.fipe?.mes_referencia)}</a></td><td>${brl(a.opening)} / ${brl(a.ceiling)}</td><td>${a.points}: ${esc(a.signals.join('; '))}<br>Data exibida: ${esc(a.displayedPublishedAt)}<br>Dias desde publicação original: ${a.originalDays??'não encontrado'}; observado há ${a.observedDays} dias<br>${esc(reduction)}</td><td>${esc(a.alerts.join('; ')||'Nenhum sinal textual encontrado; isso não comprova ausência de risco.')}<br>${esc(unknown.join('; '))}</td></tr>`;
  }).join('');
  const main=run.noNews?'<p>Nada novo nos modelos monitorados; nenhuma redução de preço observada.</p>':reported.length?`<table><thead><tr><th>Anúncio</th><th>Preço / FIPE</th><th>Abertura / teto calculados</th><th>Pontuação e sinais</th><th>Alertas</th></tr></thead><tbody>${rows}</tbody></table>`:'<p>Nenhuma oportunidade com todos os dados conferidos para reportar nesta execução.</p>';
  const checkedExcluded=ads.filter(a=>a.reviewed&&!a.eligible&&a.sellerType==='particular').map(a=>`<p><a href="${esc(a.url)}">${esc(a.title)}</a> — ${esc(a.version??'versão não encontrada')}, ${esc(a.city)} / ${esc(a.state?.toUpperCase())}, ${a.km??'não encontrado'} km. Pedido ${brl(a.price)}; FIPE ${brl(a.fipe?.valor)} (${a.ratio==null?'não encontrado':(a.ratio*100).toFixed(2)+'%'}), <a href="${esc(a.fipe?.fonte)}">código ${esc(a.fipe?.codigo_fipe)}, referência ${esc(a.fipe?.mes_referencia)}</a>. Fora da faixa de mais de 50% até 95%.</p>`).join('');
  const scams=ads.filter(a=>a.scamBelow50).map(a=>`<p>Possível golpe: <a href="${esc(a.url)}">${esc(a.title)}</a>, ${esc(a.city)} / ${esc(a.state?.toUpperCase())} — ${brl(a.price)}, ${(a.ratio*100).toFixed(2)}% da <a href="${esc(a.fipe?.fonte)}">FIPE ${esc(a.fipe?.codigo_fipe)} · ${esc(a.fipe?.mes_referencia)}</a>. Não aberto; cálculo pela versão do cartão.</p>`).join('');
  const opened=ads.filter(a=>a.reviewed).length;
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Monitor de elétricos OLX</title><style>body{font:16px system-ui;max-width:1300px;margin:36px auto;padding:0 20px;color:#152435}h1{font-size:28px}table{width:100%;border-collapse:collapse}th,td{padding:12px;text-align:left;vertical-align:top;border:1px solid #ccd5dd}th{background:#eef4f6}.alert{background:#fff2db;padding:16px}a{color:#075e9d}</style><h1>Elétricos usados na OLX — registro ${esc(run.seenAt)}</h1><p>Fonte dos cartões: OLX, observados em ${esc(run.sourceObservedDate??run.seenAt)}. A FIPE é uma fonte pública independente, identificada em cada referência; não é uma consulta oficial direta à Fundação.</p><p class="alert">${run.complete?'Coleta concluída.':'Pesquisa parcial: '+esc(run.stop?.message??'cobertura incompleta')+'. Nenhuma conclusão sobre o mercado inteiro.'}</p>${main}${checkedExcluded?'<h2>Conferido e excluído da seleção</h2>'+checkedExcluded:''}<p>Vistos em listas: ${run.pages.reduce((s,p)=>s+(p.seen??0),0)} cartões (pode haver repetição entre buscas); anúncios distintos dos modelos pedidos: ${unique}; abertos e conferidos no texto: ${opened}; oportunidades reportadas: ${reported.length}.</p><p>Seal ES por ano-modelo: ${esc(sealByYear)}. ${esc(trend)}</p><p>Ofertas são contas de 65% e 78% da FIPE, não propostas enviadas. Faixa nacional: mais de 50% até 95% da FIPE, somente particulares. Abaixo de 50% não é aberto.</p>${scams}</html>`;
}
const upsert=(table,columns,key,rows)=>({sql:`INSERT INTO ${table} (${columns.join(',')}) SELECT ${columns.map(c=>`json_extract(value,'$.${c}')`).join(',')} FROM json_each(?) WHERE 1 ON CONFLICT (${key.join(',')}) DO UPDATE SET ${columns.filter(c=>!key.includes(c)&&c!=='visto_primeiro').map(c=>`${c}=excluded.${c}`).join(',')}`,params:[JSON.stringify(rows)]});
export function operations(run,ads,cache,reportPath) {
  const runId=run.seenAt;
  const listings=ads.map(a=>({olx_id:a.id,url:a.url,modelo:a.modelo,versao:a.reviewed?(a.version??a.fipe?.versao??null):null,ano_modelo:a.year,km:a.km,cidade:a.city,estado:a.state,preco:a.price,publicado_em:a.displayedPublishedAt??null,visto_primeiro:a.firstSeen??run.seenAt,visto_ultimo:run.seenAt,tipo_vendedor:a.sellerType??null,sinais:JSON.stringify(a.signals??[]),alertas:JSON.stringify(a.alerts??[]),texto_lista:a.listText,texto_anuncio:a.description??null,codigo_fipe:a.fipe?.codigo_fipe??null,fipe_valor:a.fipe?.valor??null,fipe_mes:a.fipe?.mes_referencia??null,fipe_fonte:a.fipe?.fonte??null,pontuacao:a.points??0,percentual_fipe:a.ratio==null?null:a.ratio*100,possivel_republicacao_de:a.possibleRepublication??null,conferido:a.reviewed?1:0,titulo:a.title,revisao_json:JSON.stringify({originalPublishedAt:a.originalPublishedAt??null,displayedPublishedAt:a.displayedPublishedAt??null,firstUseDate:a.firstUseDate??null,dashboardPhoto:a.dashboardPhoto??null,stockPhotos:a.stockPhotos??null,sellerNew:a.sellerNew??null,sellerUnrated:a.sellerUnrated??null,distanceKm:a.distanceKm??null,reducedBadge:a.reducedBadge??false,hadReduction:a.hadReduction??false,oldDisplayedPrice:a.oldDisplayedPrice??null,photoKeys:a.photoKeys??[],sellerKey:a.sellerKey??null,phoneKeys:a.phoneKeys??[],suspectedDealer:a.suspectedDealer??false,sourceFilter:a.sourceFilter??null,fipeError:a.fipeError??null,fipeLookupMonth:a.fipeLookupMonth??null,structuredFeatures:a.structuredFeatures??[],olxFipe:a.olxFipe??null,olxAverage:a.olxAverage??null,account:a.account??null,extraAlerts:a.extraAlerts??[],fipeUnconfirmed:a.fipeUnconfirmed??false,comparisonBlocked:a.comparisonBlocked??false,comparisonBlockReason:a.comparisonBlockReason??null,openedAt:a.openedAt??null,reviewedBy:a.reviewedBy??null,sourceEvidence:a.sourceEvidence??null,relayed:a.relayed??false})}));
  const jobs=[];
  if(run.openPlan?.decisions?.length){const rows=[...run.openPlan.decisions,...(run.excluded??[])].map(d=>({execucao:runId,olx_id:d.id,decisao:d.decision,motivo:d.reason,aberto:ads.find(a=>a.id===d.id)?.openedAt?1:0,relacionado_id:d.canonicalId,fonte_lista:d.url??ads.find(a=>a.id===d.id)?.url??config.searchUrl}));jobs.push(upsert('olx_eletricos_decisoes',Object.keys(rows[0]),['execucao','olx_id'],rows));}
  if(listings.length)jobs.push(upsert('olx_eletricos_anuncios',Object.keys(listings[0]),['olx_id'],listings));
  if(ads.length){const rows=ads.map(a=>({olx_id:a.id,visto_em:run.seenAt,preco:a.price,preco_anterior_exibido:a.oldDisplayedPrice,reduziu_selo:a.reducedBadge?1:0,fonte:a.url}));jobs.push(upsert('olx_eletricos_precos',Object.keys(rows[0]),['olx_id','visto_em'],rows));}
  if(cache.length)jobs.push(upsert('olx_eletricos_fipe',Object.keys(cache[0]),['codigo_fipe','ano_modelo','mes_referencia'],cache));
  if(run.pages.length){const rows=run.pages.map(p=>({execucao:runId,url:p.url,modelo:p.model??'todos elétricos',regiao:p.state??'brasil',pagina:p.page,total_exibido:p.info??String(p.total??''),quantidade_cartoes:p.seen??0,quantidade_novos:null,completa:p.complete?1:0,erro:p.error??null,capturado_em:run.seenAt}));jobs.push(upsert('olx_eletricos_buscas',Object.keys(rows[0]),['execucao','url'],rows));}
  const seals=ads.filter(a=>a.modelo==='BYD Seal'&&a.state==='es'&&a.price!=null);const r={execucao:runId,iniciado_em:run.seenAt,finalizado_em:run.finishedAt??run.seenAt,status:run.complete?'complete':(run.stop?.kind??'partial'),vistos:run.pages.reduce((s,p)=>s+(p.seen??0),0),abertos:ads.filter(a=>a.reviewed).length,reportados:ads.filter(a=>a.eligible&&a.reviewed).length,media_seal:seals.length?seals.reduce((s,a)=>s+a.price,0)/seals.length:null,cobertura:JSON.stringify({scope:run.scope,sealMeansByYear:Object.fromEntries([2024,2025].map(y=>{const v=seals.filter(a=>a.year===y);return [y,v.length?v.reduce((n,a)=>n+a.price,0)/v.length:null]})),planHash:crypto.createHash('sha256').update(JSON.stringify(queryPlan())).digest('hex'),meanValidated:seals.length>0&&seals.every(a=>a.reviewed),pages:run.pages.map(p=>({url:p.url,complete:p.complete}))}),bloqueio:run.stop?.message??null,relatorio:reportPath};jobs.push(upsert('olx_eletricos_execucoes',Object.keys(r),['execucao'],[r]));return jobs;
}
export async function processRun(run,state={ads:[],fipe:[]},{request=fetch,now=new Date(run.seenAt)}={}) {
  const cache=[...(state.fipe??[])],lookups=[...(state.lookups??[])],ads=[];let fipeServiceError=null;
  for(let ad of run.ads){const prior=(state.ads??[]).find(p=>(p.id??p.olx_id)===ad.id);if(prior&&Boolean(prior.conferido??prior.reviewed)){
    const restored=prior.olx_id?rowToAd(prior):prior;
    ad={...restored,...ad,reviewed:true,sellerType:ad.sellerType??restored.sellerType,description:restored.description,version:restored.version,structuredFeatures:restored.structuredFeatures,olxFipe:restored.olxFipe,olxAverage:restored.olxAverage,account:restored.account,extraAlerts:restored.extraAlerts,fipeUnconfirmed:restored.fipeUnconfirmed,comparisonBlocked:restored.comparisonBlocked,comparisonBlockReason:restored.comparisonBlockReason,openedAt:restored.openedAt,reviewedBy:restored.reviewedBy,sourceEvidence:restored.sourceEvidence,relayed:restored.relayed,originalPublishedAt:restored.originalPublishedAt,displayedPublishedAt:ad.displayedPublishedAt??restored.displayedPublishedAt,firstUseDate:restored.firstUseDate,dashboardPhoto:restored.dashboardPhoto,stockPhotos:restored.stockPhotos,sellerNew:restored.sellerNew,sellerUnrated:restored.sellerUnrated,distanceKm:restored.distanceKm,suspectedDealer:ad.sellerType==='particular'&&restored.sellerType==='loja'||restored.suspectedDealer};
  }
    let previousReview=prior??{};try{if(prior?.revisao_json)previousReview=JSON.parse(prior.revisao_json);}catch{}
    if(prior&&versionKey(prior.titulo??prior.title)===versionKey(ad.title)&&previousReview.fipeLookupMonth===monthKey(now)&&previousReview.fipeError){ad.fipe=null;ad.fipeError=previousReview.fipeError;ad.fipeLookupMonth=previousReview.fipeLookupMonth;}
    else try{const guardedRequest=fipeServiceError?async()=>{throw new Error(fipeServiceError);}:request;const f=await resolveFipe(ad,cache,now,guardedRequest,lookups);ad.fipe=f.entry;ad.fipeError=f.reason??null;ad.fipeLookupMonth=monthKey(now);if(ad.fipeUnconfirmed){ad.fipe=null;ad.fipeError='FIPE não encontrada para versão/ano reais: campos conflitantes.';}if(f.entry)ad.fuel='Elétrico';}catch(e){ad.fipeError=e.message;fipeServiceError??=e.message;/* Não repetir rede nesta execução nem armazenar falha de rede como cache mensal. */}
    ads.push(score(ad,[...(state.ads??[]),...run.ads.filter(x=>x.id!==ad.id)],now));
  }
  return {ads,cache,lookups};
}
async function main() {
  const args=process.argv.slice(2), mode=args[0]??'collect';
  const inputFlag=args.indexOf('--input');let input={};
  if(inputFlag>=0)input=JSON.parse(await readFile(args[inputFlag+1],'utf8'));
  else if(args.includes('--stdin')){let t='';for await(const c of process.stdin)t+=c;input=t.trim()?JSON.parse(t):{};}
  let run;
  if(mode==='collect')throw new Error('Coleta HTTP da OLX desativada neste pacote. Use extrair-cartoes.js no navegador OpenBot.');
  else if(mode==='import')run=input.run;
  else if(mode==='review'){
    if(!input.run)throw new Error('A revisão exige a cobertura original em input.run.');
    run={...input.run,ads:input.state.ads.map(r=>({...rowToAd(r),...(input.details??[]).find(d=>d.id===r.olx_id)}))};
  }
  else if(mode==='plan'){console.log(JSON.stringify(queryPlan(),null,2));return;}
  else throw new Error('Modo esperado: collect, import, review ou plan.');
  if(!run?.seenAt||!Array.isArray(run.ads)||!Array.isArray(run.pages))throw new Error('Entrada sem coleta válida.');
  const {ads,cache}=await processRun(run,input.state??{});
  const out=path.join(ROOT,'output');await mkdir(out,{recursive:true});
  const reportPath=path.join(out,'relatorio.html');await writeFile(reportPath,renderReport(run,ads,input.state?.previousRun),'utf8');
  const jobs=operations(run,ads,cache,reportPath);
  await writeFile(path.join(out,'pendencias-sql.json'),JSON.stringify(jobs),'utf8');
  const review=ads.filter(a=>a.needsReview).map(a=>({id:a.id,url:a.url,title:a.title,price:a.price,ratio:a.ratio,fipeError:a.fipeError,secondary:a.secondary,reason:a.ratio===null?'Versão/FIPE pendente':'Novo ou reduzido até 95% da FIPE'}));
  console.log(JSON.stringify({status:run.complete?'collected':run.stop?.kind??'partial',stop:run.stop,seen:run.pages.reduce((s,p)=>s+(p.seen??0),0),unique:ads.length,new:ads.filter(a=>!(input.state?.ads??[]).some(p=>(p.id??p.olx_id)===a.id)).length,drops:ads.filter(a=>a.dropped).map(a=>({id:a.id,before:a.oldObservedPrice,after:a.price})),possibleRepublications:ads.filter(a=>a.possibleRepublication).map(a=>({id:a.id,possibleSameCar:a.possibleRepublication})),opened:ads.filter(a=>a.reviewed).length,reportable:ads.filter(a=>a.eligible&&a.reviewed).length,reviewQueue:run.stop?.kind==='blocked'?[]:review,deferredReviewQueue:run.stop?.kind==='blocked'?review:[],reportPath,sqlJobs:path.join(out,'pendencias-sql.json'),persistence:'PENDENTE: aplicar cada objeto do arquivo de operações com openbot.execute_data; nenhum acesso direto ao arquivo do banco.'},null,2));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
