import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {ROOT,config,fromCard,processRun,renderReport,resolveFipe,score} from './monitor.mjs';
import {loadState,sellerSignals,deltaJobs,saveRun,saveLookups,syncCount} from './cache.mjs';
import {groupProbableDuplicates} from './veiculos-duplicados.mjs';
import {planDailyOpen,registerOpened} from './aberturas-diarias.mjs';
import {applyNegotiationMetrics} from './negociacao.mjs';

export function normalizeBatches(input){
  if(!Array.isArray(input.batches)||!input.batches.length)throw new Error('Entrada esperada: {batches:[retornos completos do run_script]}.');
  const pages=new Map(),ads=new Map(),raw=new Map(),excluded=new Map();let stop=null;
  const seenAt=input.runId??input.batches[0].seenAt;
  if(!seenAt||!Number.isFinite(Date.parse(seenAt)))throw new Error('Falta a data de captura.');
  for(const b of input.batches){
    if(b.stop)stop=b.stop;
    for(const p of b.pages??[]){
      const u=new URL(p.url);
      if(u.hostname!=='www.olx.com.br'||u.pathname!=='/autos-e-pecas/carros-vans-e-utilitarios/eletrico'||u.searchParams.get('f')!=='p'||u.searchParams.get('sf')!=='1'||p.privateSelected!==true||p.scope!==config.scope)throw new Error('Página fora da lista nacional de particulares, ou filtro não comprovado.');
      if(p.page<1||p.page>config.maxPages)throw new Error('Mais de 30 páginas: parar e avisar.');
      if(p.cards?.length!==p.seen||p.complete!==true)throw new Error('Página com cartões incompletos.');
      pages.set(p.page,{...p,cards:undefined});
      for(const card of p.cards){const id=card[0]?.match(/-(\d{8,})(?:\?.*)?$/)?.[1];if(id)raw.set(id,card[0]);const ad=fromCard(card,b.seenAt);if(ad){ad.sellerType='particular';ad.sourceFilter=config.scope;ads.set(ad.id,ad);}else if(id)excluded.set(id,{id,url:card[0],decision:'descartado_lista',reason:'Híbrido/combustão, 0 km ou cartão insuficiente; regra literal do cartão',canonicalId:null});}
    }
  }
  const ordered=[...pages.values()].sort((a,b)=>a.page-b.page);
  const last=ordered.at(-1);const gap=ordered.some((p,i)=>p.page!==i+1);
  const unresolved=input.batches.some(b=>b.next&&!input.batches.some(c=>c.startUrl===b.next));
  const ended=input.batches.some(b=>b.complete&&!b.next&&!b.stop);
  const complete=!stop&&!gap&&!unresolved&&ended&&Boolean(last);
  return {seenAt,pages:ordered,ads:[...ads.values()],rawUnique:raw.size,excluded:[...excluded.values()],scope:config.scope,complete,stop:stop??(!complete?{kind:'partial',message:'Passada incompleta: faltam páginas ou a confirmação de última página.'}:null)};
}
// Compare com o histórico anterior à rodada, inclusive ao repetir a mesma entrada.
export function restoreRunPriceChanges(db,run,ads){
  const previous=db.prepare('SELECT price FROM observations WHERE id=? AND seen_at<? ORDER BY seen_at DESC LIMIT 1');
  return ads.map(a=>{
    const old=previous.get(a.id,run.seenAt)?.price??null;
    const dropped=old!=null&&a.price<old;
    if(!dropped)return {...a,dropped:false,oldObservedPrice:old};
    const signals=[...(a.signals??[])];
    const index=signals.findIndex(s=>/^(Redução observada:|Histórico de redução comprovado|Selo Reduziu o preço)/.test(s));
    const signal=`Redução observada: ${old} → ${a.price}`;
    if(index>=0)signals[index]=signal;else signals.unshift(signal);
    return {...a,dropped:true,oldObservedPrice:old,hadReduction:true,signals,points:(a.points??0)+(a.hadReduction?0:2)};
  });
}
export async function runInput(input,db,{request=fetch,output=true,mirror=config.mirrorOpenBot!==false}={}){
  const run=normalizeBatches(input);const state=loadState(db);
  const computed=await processRun(run,state,{request});
  let ads=sellerSignals(restoreRunPriceChanges(db,run,computed.ads),state.ads);
  run.duplicateGroups=groupProbableDuplicates(ads,run.seenAt);
  ads=applyNegotiationMetrics(ads,run.duplicateGroups);
  if(run.complete)run.openPlan=planDailyOpen(db,ads,run.duplicateGroups);
  const existing=JSON.parse(db.prepare('SELECT data FROM runs WHERE id=?').get(run.seenAt)?.data??'null');
  run.finishedAt=existing?.finishedAt??new Date().toISOString();
  run.noNews=run.complete&&ads.length>0&&!ads.some(a=>a.eligible&&!a.reviewed)&&ads.every(a=>state.ads.some(p=>p.id===a.id)&&!a.dropped&&!a.needsReview&&!a.needsFipe);
  const out=path.join(ROOT,'output');const reportPath=path.join(out,'relatorio.html');
  if(output){await mkdir(out,{recursive:true});await writeFile(reportPath,renderReport(run,ads,state.previousRun),'utf8');}
  const jobs=deltaJobs(run,ads,computed.cache,state,reportPath);
  saveRun(db,run,ads,computed.cache,jobs,{mirror});
  saveLookups(db,computed.lookups);
  const allowed=run.complete;
  const knownBefore=db.prepare('SELECT 1 FROM observations WHERE id=? AND seen_at<? LIMIT 1');
  const newCount=ads.filter(a=>!knownBefore.get(a.id,run.seenAt)).length;
  const review=(run.complete?(run.openPlan?.selected??[]):ads.filter(a=>a.needsReview)).map(a=>({id:a.id,url:a.url,reason:'Fila por potencial de negociação e pontuação; dentro do limite de 15 aberturas/dia',price:a.price,percent:Math.round(a.ratio*10000)/100,city:a.city,state:a.state}));
  return {status:run.complete?'collected':run.stop?.kind??'partial',stop:run.stop,scope:config.scope,pages:run.pages.length,seen:run.pages.reduce((s,p)=>s+p.seen,0),targetAds:ads.length,new:newCount,drops:ads.filter(a=>a.dropped).map(a=>({id:a.id,before:a.oldObservedPrice,after:a.price})),possibleRepublications:ads.filter(a=>a.possibleRepublication).map(a=>({id:a.id,possibleSameCar:a.possibleRepublication})),open:allowed?review:[],deferredOpen:allowed?[]:review,fipePending:ads.filter(a=>a.needsFipe).map(a=>({id:a.id,url:a.url,reason:a.fipeError??'Versão FIPE exata não encontrada; não abrir até resolver a faixa'})),below50:ads.filter(a=>a.scamBelow50).map(a=>({id:a.id,url:a.url,price:a.price,percent:Math.round(a.ratio*10000)/100,warning:'Possível golpe; não abrir'})),reportable:ads.filter(a=>a.eligible&&a.reviewed).length,reportPath,pendingSync:syncCount(db),written:'Histórico gravado no SQLite local; espelho OpenBot opcional, desativado por orientação de custo.'};
}

export async function reviewInput(input,db,{request=fetch,output=true}={}){
  if(!Array.isArray(input.reviews)||!input.reviews.length)throw new Error('Faltam as revisões.');
  const state=loadState(db);const record=db.prepare('SELECT data FROM runs WHERE id=?').get(input.runId);
  if(!record)throw new Error('Execução não encontrada.');const saved=JSON.parse(record.data);
  if(!saved.complete||saved.scope!==config.scope)throw new Error('A passada está incompleta/interrompida ou pertence ao escopo anterior. Não abrir anúncios.');
  const byId=new Map(state.ads.map(a=>[a.id,a]));const reviewed=new Map();const cache=[...state.fipe];
  for(const r of input.reviews){
    const a=byId.get(r.id);if(!a||!saved.ads.includes(r.id))throw new Error('Anúncio fora desta passada.');
    if((!a.openedAt&&!(a.ratio>.5&&a.ratio<=.95))||a.sellerType!=='particular')throw new Error('Anúncio fora da faixa permitida de abertura.');
    registerOpened(db,{id:r.id,at:r.openedAt??new Date().toISOString(),actor:r.reviewedBy??'Consultor',source:r.sourceEvidence??'Revisão pelo navegador'});
    if(r.sellerType&&r.sellerType!=='particular')throw new Error('Use looksDealer=true para sinalizar comerciante no filtro particular; não altere o filtro de origem.');
    const allowed=['title','version','year','km','city','state','price','oldDisplayedPrice','description','displayedPublishedAt','originalPublishedAt','firstUseDate','dashboardPhoto','stockPhotos','sellerNew','sellerUnrated','sellerId','sellerName','photoKeys','coverPhoto','looksDealer','structuredFeatures','olxFipe','olxAverage','account','extraAlerts','openedAt','reviewedBy','sourceEvidence','comparisonBlocked','comparisonBlockReason','relayed','fipeUnconfirmed'];
    const details=Object.fromEntries(Object.entries(r).filter(([k])=>allowed.includes(k)));
    const updated={...a,...details,reviewed:true,openedAt:r.openedAt??new Date().toISOString()};
    const f=await resolveFipe(updated,cache,new Date(saved.seenAt),request);updated.fipe=f.entry;updated.fipeError=f.reason??null;
    if(updated.fipeUnconfirmed){updated.fipe=null;updated.fipeError='FIPE não encontrada para a versão/ano reais: descrição e campos conflitantes.';}
    if(!updated.version)updated.reviewed=false;
    const prior=state.ads.map(p=>p.id===a.id&&a.dropped?{...p,price:a.oldObservedPrice}:p);
    reviewed.set(a.id,score(updated,prior,new Date(saved.seenAt)));
  }
  let ads=sellerSignals(restoreRunPriceChanges(db,saved,saved.ads.map(id=>reviewed.get(id)??byId.get(id)).filter(Boolean)),state.ads);
  const run={...saved,ads:undefined};delete run.summary;
  run.duplicateGroups=groupProbableDuplicates(ads,run.seenAt);
  ads=applyNegotiationMetrics(ads,run.duplicateGroups);
  run.openPlan=planDailyOpen(db,ads,run.duplicateGroups);
  const reportPath=path.join(ROOT,'output','relatorio.html');
  const previousRecord=JSON.parse(db.prepare("SELECT data FROM runs WHERE id<? AND json_extract(data,'$.complete')=1 ORDER BY id DESC LIMIT 1").get(input.runId)?.data??'null');
  if(output)await writeFile(reportPath,renderReport(run,ads,previousRecord?.summary??previousRecord),'utf8');
  saveRun(db,run,ads,cache,deltaJobs(run,ads,cache,state,reportPath));
  return {status:'reviewed',reviewed:input.reviews.length,reportable:ads.filter(a=>a.eligible&&a.reviewed).length,reportPath,pendingSync:syncCount(db)};
}
