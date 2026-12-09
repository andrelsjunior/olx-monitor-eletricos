import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {config,fromCard,processRun,renderReport,score} from './monitor.mjs';
import {openCache,loadState,saveRun,nextSync,ackSync,localStats,sellerSignals} from './cache.mjs';
import {normalizeBatches,runInput,reviewInput} from './workflow.mjs';
const source=await readFile(new URL('./extrair-cartoes.js',import.meta.url),'utf8');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const f={codigo_fipe:'095008-4',ano_modelo:2024,mes_referencia:'2026-12',versao:'Seal (Elétrico)',valor:198924,fonte:'https://api.fipex.com.br/v1/prices?model_slug=seal-eletrico&fuel_acronym=l&year=2024&ref_date=2026-12',consultado_em:'2026-12-07T03:05:35.425Z',model_slug:'seal-eletrico'};
const card=(price=130000)=>['https://es.olx.com.br/norte-do-espirito-santo/autos-e-pecas/carros-vans-e-utilitarios/byd-seal-eletrico-2024-1317037732','BYD Seal (elétrico) 2024',`BYD Seal (elétrico) 2024 45.559 km R$ ${price.toLocaleString('pt-BR')} Vila Velha, Centro`,[]];
const batch=(price=130000,time='2026-12-07T03:20:00Z')=>({batches:[{seenAt:time,startUrl:config.searchUrl,pages:[{url:config.searchUrl,page:1,state:'br',scope:config.scope,privateSelected:true,total:1,seen:1,cards:[card(price)],complete:true}],stop:null,next:null,complete:true}]});

test('Extrator exato: paginação simulada de duas páginas e ritmo baixo',async()=>{
  const urls=[],delays=[];let n=0;
  const fn=new AsyncFunction('navigate','waitFor','evaluate','sleep',source);
  const result=await fn(async u=>{urls.push(u);n++;},async()=>{},async()=>({url:urls.at(-1),location:'Alterar localização atual: Todo o Brasil',privateSelected:true,recentSelected:true,range:[n,n,2],cards:[card()],next:n===1?config.searchUrl+'&o=2':null}),async ms=>delays.push(ms));
  assert.equal(result.complete,true);assert.equal(result.pages.length,2);assert.deepEqual(delays,[1500]);assert.equal(urls.length,2);
});
test('Extrator exato: CAPTCHA simulado para na primeira página sem alternar rota',async()=>{
  let calls=0;const fn=new AsyncFunction('navigate','waitFor','evaluate','sleep',source);
  const r=await fn(async()=>calls++,async()=>{},async()=>({blocked:true,url:config.searchUrl,title:'CAPTCHA'}),async()=>{});
  assert.equal(calls,1);assert.equal(r.stop.kind,'blocked');assert.equal(r.pages.length,0);assert.equal(r.next,null);
});
test('Extrator exato: limite 30 impede navegar até a página 31',async()=>{
  let calls=0;const start=config.searchUrl+'&o=30';const s=source.replace(`const START_URL = '${config.searchUrl}';`,`const START_URL = '${start}';`);
  const fn=new AsyncFunction('navigate','waitFor','evaluate','sleep',s);
  const r=await fn(async()=>calls++,async()=>{},async()=>({url:start,location:'Todo o Brasil',privateSelected:true,recentSelected:true,range:[1451,1500,1501],cards:Array.from({length:50},()=>card()),next:config.searchUrl+'&o=31'}),async()=>{});
  assert.equal(calls,1);assert.equal(r.stop.kind,'limit');
});
test('Normalização recusa filtro de particulares não confirmado',()=>{
  const b=batch();b.batches[0].pages[0].privateSelected=false;assert.throws(()=>normalizeBatches(b),/filtro não comprovado/);
});
test('Normalização junta chamadas de até 8 páginas sem confundir continuação com fim',()=>{
  const b=batch();const first=b.batches[0];first.next=config.searchUrl+'&o=2';first.complete=false;
  b.batches.push({...structuredClone(first),startUrl:first.next,complete:true,next:null,pages:[{...structuredClone(first.pages[0]),url:first.next,page:2}]});
  const r=normalizeBatches(b);assert.equal(r.complete,true);assert.equal(r.pages.length,2);assert.equal(r.ads.length,1);assert.equal(r.ads[0].sellerType,'particular');
});
test('Comando lógico completo em SQLite na memória: redução, cache FIPE e replay idempotente',async()=>{
  const db=openCache(':memory:');try{
    const old={...fromCard(card(160000),'2026-12-06T20:00:00Z'),sellerType:'particular',fipe:f,points:1,alerts:[]};
    saveRun(db,{seenAt:old.seenAt,complete:true,pages:[]},[old],[f],[]);
    let calls=0;const request=async()=>{calls++;throw new Error('Rede não permitida no teste');};
    const result=await runInput(batch(),db,{request,output:false,mirror:true});
    assert.equal(calls,0);assert.equal(result.new,0);assert.equal(result.drops.length,1);assert.equal(result.open.length,1);assert.equal(result.open[0].id,old.id);assert.equal(localStats(db).observations,2);
    const before=localStats(db).pendingSync;const replay=await runInput(batch(),db,{request,output:false,mirror:true});assert.deepEqual(replay.drops,result.drops);assert.equal(localStats(db).observations,2);assert.equal(localStats(db).pendingSync,before);
    const job=nextSync(db);assert.equal(job.name,'openbot.execute_data');assert.ok(job.arguments.sql.includes('?'));assert.equal(ackSync(db,job.outboxId),1);assert.notEqual(nextSync(db)?.outboxId,job.outboxId);
  }finally{db.close();}
});
test('FIPE ambígua tem cache negativo mensal e não consulta outra vez',async()=>{
  let calls=0;const a=fromCard(card(),'2026-12-07T03:00:00Z');a.sellerType='particular';
  const prior={...a,fipeError:'Versão não encontrada',fipeLookupMonth:'2026-12'};
  const result=await processRun({seenAt:a.seenAt,ads:[a]},{ads:[prior],fipe:[]},{request:async()=>{calls++;throw new Error('rede');}});
  assert.equal(calls,0);assert.equal(result.ads[0].needsReview,false);assert.equal(result.ads[0].needsFipe,false);
  const next={...a,seenAt:'2027-01-07T03:00:00Z'};
  const refreshed=await processRun({seenAt:next.seenAt,ads:[next]},{ads:[prior],fipe:[]},{request:async()=>{calls++;return new Response(JSON.stringify({data:[],pagination:{pages:1}}));}});
  assert.equal(calls,1);assert.equal(refreshed.ads[0].needsFipe,true);
});
test('Particular com sinais de loja é alertado e não descartado',()=>{
  const a=score({...fromCard(card(),'2026-12-07T03:00:00Z'),sellerType:'particular',fipe:f,sellerId:'conta-publica-teste'},[],new Date('2026-12-07T03:00:00Z'));
  const other={...a,id:'9999999999',km:1000};const out=sellerSignals([a],[other]);assert.equal(out[0].eligible,true);assert.equal(out[0].suspectedDealer,true);assert.ok(out[0].alerts.some(x=>x.includes('comerciante')));
});
test('Abaixo de 50% fica em linha de alerta e nunca na fila abrir',async()=>{
  const db=openCache(':memory:');try{saveRun(db,{seenAt:'2026-12-01',complete:false,pages:[]},[],[f],[]);const r=await runInput(batch(90000),db,{request:async()=>{throw new Error('rede');},output:false});assert.equal(r.open.length,0);assert.equal(r.below50.length,1);const ads=loadState(db).ads;const html=renderReport({seenAt:'2026-12-07',complete:true,pages:[]},ads,null);assert.ok(html.includes('Possível golpe:'));assert.ok(html.includes('Não aberto'));}finally{db.close();}
});
test('Interrupção não manda abrir anúncios coletados antes do bloqueio',async()=>{
  const db=openCache(':memory:');try{saveRun(db,{seenAt:'2026-12-01',complete:false,pages:[]},[],[f],[]);const input=batch();input.batches[0].stop={kind:'blocked',message:'Verificação'};input.batches[0].complete=false;const r=await runInput(input,db,{output:false});assert.equal(r.open.length,0);assert.equal(r.deferredOpen.length,1);assert.equal(r.status,'blocked');}finally{db.close();}
});
test('Revisão alimenta cache e relatório; dia seguinte sem novidade fica curto',async()=>{
  const db=openCache(':memory:');try{
    saveRun(db,{seenAt:'2026-12-01',complete:false,pages:[]},[],[f],[]);
    const b=batch();const first=await runInput(b,db,{output:false});assert.equal(first.open.length,1);assert.equal(first.new,1);
    const replay=await runInput(b,db,{output:false});assert.equal(replay.new,first.new);assert.deepEqual(replay.drops,first.drops);
    const reviewed=await reviewInput({runId:b.batches[0].seenAt,reviews:[{id:'1317037732',version:'Seal (Elétrico)',description:'Quitado, aceito proposta.',dashboardPhoto:true,stockPhotos:false}]},db,{output:false});assert.equal(reviewed.reportable,1);
    const second=await runInput(batch(130000,'2026-12-08T03:20:00Z'),db,{output:false});assert.equal(second.open.length,0);assert.equal(second.new,0);
    const last=JSON.parse(db.prepare('SELECT data FROM runs WHERE id=?').get('2026-12-08T03:20:00Z').data);assert.equal(last.noNews,true);
    const html=renderReport(last,loadState(db).ads,null);assert.ok(html.includes('Nada novo'));assert.ok(!html.includes('<table>'));
  }finally{db.close();}
});
test('Relatório ordena por pontos e usa ES somente no empate; sempre mostra UF',()=>{
  const base={...fromCard(card(),'2026-12-07T03:00:00Z'),sellerType:'particular',fipe:f,reviewed:true};
  const es=score({...base,id:'1111111111',state:'es',city:'Vitória'},[],new Date(base.seenAt));
  const sp=score({...base,id:'2222222222',state:'sp',city:'São Paulo',description:'Quitado'},[],new Date(base.seenAt));
  const html=renderReport({seenAt:base.seenAt,complete:true,pages:[]},[es,sp],null);assert.ok(html.indexOf('São Paulo / SP')<html.indexOf('Vitória / ES'));
  const tie=renderReport({seenAt:base.seenAt,complete:true,pages:[]},[es,{...sp,points:es.points}],null);assert.ok(tie.indexOf('Vitória / ES')<tie.indexOf('São Paulo / SP'));
  const risk=score({...base,price:f.valor*.52},[],new Date(base.seenAt));assert.equal(risk.needsReview,true);assert.ok(risk.alerts.some(x=>x.includes('55%')));
});
