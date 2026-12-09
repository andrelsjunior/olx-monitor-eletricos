// Cálculos locais: sinais indicam possibilidade de negociar, não probabilidade de sucesso.
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const terms=[
  ['urgente',/\burgente\b/],['preciso vender',/\bpreciso vender\b/],
  ['mudança',/\bmudanca\b/],['aceito proposta',/\baceito propostas?\b/],
  ['abaixo da FIPE',/\babaixo da fipe\b/],['quitado',/\bquitado\b/],
  ['negociável',/\bnegociavel\b/],['aceito oferta',/\baceito ofertas?\b/],
  ['vendo rápido',/\bvendo rapido\b/],['motivo viagem',/\bmotivo(?: da venda)?\s*[:=-]?\s*viagem\b/],
  ['preciso do dinheiro',/\bpreciso do dinheiro\b/],['oportunidade',/\boportunidade\b/]
];
const affirmative=(text,re)=>text.split(/[.!?;\n]/).some(clause=>{
  const match=re.exec(clause);if(!match)return false;
  return !/\b(?:nao|nunca|sem)\s+(?:(?:e|esta|estou|foi|seria|mais|totalmente)\s+){0,2}$/.test(clause.slice(0,match.index));
});
export function auctionStatus(ad){
  if(ad.excludedAuction)return {excludedAuction:true,auctionExclusionSource:ad.auctionExclusionSource??'histórico'};
  if(/\bleilao\b/.test(norm(`${ad.title??''}\n${ad.listText??''}`)))return {excludedAuction:true,auctionExclusionSource:'título/cartão'};
  if((ad.structuredFeatures??[]).includes('De leilão'))return {excludedAuction:true,auctionExclusionSource:'campo De leilão'};
  const negative=/\b(?:sem\s+(?:(?:passagem|historico)\s+(?:por|de)\s+)?|(?:nao|nunca)\s+(?:(?:e|eh|foi|veio|tem|possui|teve|passou|passagem|historico|de|por|em)\s+){0,6})leilao\b/g;
  if(/\bleilao\b/.test(norm(ad.description).replace(negative,'')))return {excludedAuction:true,auctionExclusionSource:'descrição'};
  return {excludedAuction:false,auctionExclusionSource:null};
}
export function discountRequired(price,fipe,targetRatio){
  if(!Number.isFinite(price)||price<=0||!Number.isFinite(fipe)||fipe<=0)return null;
  const target=fipe*targetRatio;
  // Abaixo do alvo, o desconto necessário é zero; não sugerir aumento do preço.
  return {target:Math.round(target*100)/100,amount:Math.round(Math.max(0,price-target)*100)/100,ratio:Math.max(0,1-target/price)};
}
export function negotiationMetrics(ad,{hadReduction=ad.hadReduction,provedAge=Math.max(ad.observedDays??0,ad.originalDays??0),possibleRepublication=ad.possibleRepublication}={}){
  const text=norm(`${ad.title??''}\n${ad.listText??''}\n${ad.description??''}\n${(ad.structuredFeatures??[]).join('\n')}`);
  const motivationSignals=[];
  if(hadReduction||ad.reducedBadge||(ad.oldDisplayedPrice!=null&&ad.oldDisplayedPrice>ad.price))motivationSignals.push('redução de preço');
  if(provedAge>=30)motivationSignals.push('30+ dias comprovados');
  if(possibleRepublication)motivationSignals.push('republicação provável');
  for(const [label,re]of terms)if(affirmative(text,re))motivationSignals.push(label);
  const tradeDenied=/\b(?:nao|nunca)\s+(?:(?:aceit[oa]|aceitamos|quero)\s+|(?:me interesso|tenho interesse)\s+por\s+)trocas?\b/.test(text);
  if(!tradeDenied&&affirmative(text,/\b(?:troco|aceit[ao]\s+trocas?)\b/))motivationSignals.push('aceita troca');
  const canCompare=!ad.comparisonBlocked&&!ad.fipeUnconfirmed&&!ad.excludedAuction;
  const discountToCeiling=canCompare?discountRequired(ad.price,ad.fipe?.valor,.78):null;
  const discountToOpening=canCompare?discountRequired(ad.price,ad.fipe?.valor,.65):null;
  const required=discountToCeiling?.ratio;
  const negotiationPotential=required==null?null:required<=.12+1e-12&&motivationSignals.length>=2?'Alto':required<=.18+1e-12?'Médio':'Baixo';
  return {discountToCeiling,discountToOpening,motivationSignals,motivationCount:motivationSignals.length,negotiationPotential};
}
export function applyNegotiationMetrics(ads,groups=[]){
  const grouped=new Set(groups.flatMap(g=>g.ids));
  return ads.map(a=>{
    const updated={...a,...auctionStatus(a)};
    if(updated.excludedAuction){updated.eligible=false;updated.needsReview=false;}
    return {...updated,...negotiationMetrics(updated,{possibleRepublication:grouped.has(a.id)||a.possibleRepublication})};
  });
}
const rank=a=>({Alto:0,'Médio':1,Baixo:2}[a.negotiationPotential]??3);
const seal=a=>/\bseal\b/i.test(a.title??'')&&[2024,2025].includes(a.year);
export const negotiationOrder=(a,b)=>rank(a)-rank(b)||(b.points??0)-(a.points??0)||Number(b.state==='es')-Number(a.state==='es')||Number(seal(b))-Number(seal(a))||a.id.localeCompare(b.id);
