import test from 'node:test';
import assert from 'node:assert/strict';
import {fromCard,electricStatus,score,resolveFipe,processRun} from './monitor.mjs';
import {probableSameCar,groupProbableDuplicates} from './veiculos-duplicados.mjs';
import {openCache} from './cache.mjs';
import {planDailyOpen,registerOpened} from './aberturas-diarias.mjs';
const date=new Date('2026-12-07T04:00:00Z');
const base={id:'1000000000',title:'BYD Seal (Elétrico) 2024',modelo:'BYD Seal',year:2024,km:30000,city:'Vitória',state:'es',price:130000,sellerType:'particular',seenAt:date.toISOString(),fipe:{codigo_fipe:'095008-4',ano_modelo:2024,mes_referencia:'2026-12',versao:'Seal (Elétrico)',valor:198924}};
test('Todo BEV entra, sem restringir à antiga lista; híbrido e 0km saem',()=>{
  for(const title of ['Geely EX2 Pro (Elétrico) 2026','BYD Dolphin Mini (Elétrico) 2026','Porsche Taycan (Elétrico) 2023','BMW i4 (Elétrico) 2024','Chevrolet Spark EUV (Elétrico) 2026']){const a=fromCard(['https://es.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/carro-1550000000',title,'1.000 km R$ 100.000 Vitória, Centro'],date);assert.ok(a);assert.equal(electricStatus(a),true);}
  assert.equal(electricStatus({title:'Haval H6 HEV2 2025'}),false);
  assert.equal(fromCard(['https://es.olx.com.br/x-1550000000','BYD Dolphin (Elétrico) 2026','0 km R$ 100.000 Vitória'],date),null);
});
test('Preço de entrada/ágio e versão conflitante não geram percentual nem ofertas',()=>{
  const a=score({...base,comparisonBlocked:true,comparisonBlockReason:'Entrada + dívida'},[],date);
  assert.equal(a.ratio,null);assert.equal(a.opening,null);assert.equal(a.ceiling,null);assert.equal(a.eligible,false);assert.equal(a.needsReview,false);
});
test('Negação de troca, leilão e sinistro não soma sinal nem acusa risco',()=>{
  const a=score({...base,description:'Não aceito troca. Nunca foi de leilão. Sem sinistro.'},[],date);
  assert.equal(a.signals.includes('aceita trocas'),false);assert.equal(a.alerts.includes('Leilão'),false);assert.equal(a.alerts.includes('Sinistro'),false);
});
test('Dedupe respeita km ±3%, cor diferente e não cria união transitiva',()=>{
  const a={...base,id:'a'},b={...base,id:'b',km:30700},c={...base,id:'c',km:31400};
  assert.ok(probableSameCar(a,b));assert.equal(probableSameCar(a,c),null);
  assert.equal(probableSameCar({...a,color:'Azul'},{...b,color:'Cinza'}),null);
  const groups=groupProbableDuplicates([a,b,c],date);assert.equal(groups[0].ids.length,2);
});
test('Limite diário conta reservas e aberturas; fila prossegue no dia seguinte',()=>{
  const db=openCache(':memory:');try{const ads=Array.from({length:20},(_,i)=>score({...base,id:String(1000000000+i),state:i===19?'es':'sp'},[],date));const p=planDailyOpen(db,ads,[],'2026-12-07');assert.equal(p.selected.length,15);assert.equal(p.selected[0].id,'1000000019');assert.throws(()=>registerOpened(db,{id:'extra',at:date.toISOString()}),/15/);for(const a of p.selected)registerOpened(db,{id:a.id,at:date.toISOString()});assert.equal(planDailyOpen(db,ads,[],'2026-12-08').selected.length,5);}finally{db.close();}
});
test('Redução em anúncio já conferido preserva descrição e não exige reabrir',async()=>{
  const prior={...base,reviewed:true,version:'BYD Seal (Elétrico)',description:'Quitado',price:140000,openedAt:date.toISOString()};const r=await processRun({seenAt:date.toISOString(),ads:[base]},{ads:[prior],fipe:[base.fipe],lookups:[]},{request:async()=>{throw new Error('não consultar');}});assert.equal(r.ads[0].reviewed,true);assert.equal(r.ads[0].description,'Quitado');assert.equal(r.ads[0].dropped,true);
});
test('Ano inválido não causa chamada FIPE nem interrompe os outros modelos',async()=>{
  let calls=0;const r=await resolveFipe({...base,year:1972},[],date,async()=>{calls++;throw new Error('não chamar');});assert.equal(calls,0);assert.equal(r.entry,null);
});
