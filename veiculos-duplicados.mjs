const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function similarTitle(a,b){const left=new Set(normalize(a).split(' ')),right=new Set(normalize(b).split(' '));const union=new Set([...left,...right]);return union.size?[...left].filter(t=>right.has(t)).length/union.size:0;}
export function probableSameCar(a,b){
  if(a.id===b.id||a.modelo!==b.modelo||Number(a.year)!==Number(b.year))return null;
  if(a.fipe?.codigo_fipe&&b.fipe?.codigo_fipe&&a.fipe.codigo_fipe!==b.fipe.codigo_fipe)return null;
  const common=(a.photoKeys??[]).filter(k=>(b.photoKeys??[]).includes(k));
  const sameCover=Boolean(a.coverPhoto&&a.coverPhoto===b.coverPhoto)||common.length>0;
  if(a.color&&b.color&&normalize(a.color)!==normalize(b.color))return null;
  const sameCity=normalize(a.city)===normalize(b.city)&&Boolean(a.city);
  const kmClose=Number.isFinite(a.km)&&Number.isFinite(b.km)&&Math.max(a.km,b.km)>0&&Math.abs(a.km-b.km)/Math.max(a.km,b.km)<=.03;
  const titleScore=similarTitle(a.title,b.title);
  if(kmClose&&((sameCity&&titleScore>=.8)||sameCover))return {sameCity,kmDifferencePercent:Math.round(10000*Math.abs(a.km-b.km)/Math.max(a.km,b.km))/100,titleSimilarity:Math.round(titleScore*100)/100,sameCover,evidence:sameCover?'Foto de capa/arquivo OLX igual, mesmo modelo/ano e km ±3%':'Mesmo modelo/ano/cidade, título semelhante e km ±3%'};
  return null;
}
export function groupProbableDuplicates(ads,runStart){
  const ordered=[...ads].sort((a,b)=>Number(Date.parse(b.firstSeen)<Date.parse(runStart))-Number(Date.parse(a.firstSeen)<Date.parse(runStart))||(a.price??Infinity)-(b.price??Infinity)||a.id.localeCompare(b.id));
  const used=new Set(),groups=[];
  for(const a of ordered){if(used.has(a.id))continue;const matches=[];for(const b of ordered){if(b.id===a.id||used.has(b.id))continue;const evidence=probableSameCar(a,b);if(evidence)matches.push({a:a.id,b:b.id,...evidence});}
    if(matches.length){const ids=[a.id,...matches.map(m=>m.b)];ids.forEach(id=>used.add(id));groups.push({canonicalId:a.id,ids,knownBeforeThisRun:Date.parse(a.firstSeen)<Date.parse(runStart),matches,classification:'provável duplicidade/republicação; não é confirmação de identidade'});}}
  return groups;
}
