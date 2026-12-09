import test from 'node:test';
import assert from 'node:assert/strict';
import {score,processRun} from './monitor.mjs';
import {negotiationMetrics,applyNegotiationMetrics,negotiationOrder,auctionStatus} from './negociacao.mjs';
import {order,fullReport} from './relatorio.mjs';
import {candidateOrder,planDailyOpen,registerOpened} from './aberturas-diarias.mjs';
import {openCache} from './cache.mjs';
const now=new Date('2026-12-08T19:29:55.735Z');
const base={id:'1000000000',url:'https://sp.olx.com.br/carro-1000000000',title:'BYD Seal (Elétrico) 2024',modelo:'BYD Seal',year:2024,km:30000,city:'São Paulo',state:'sp',price:85000,sellerType:'particular',seenAt:now.toISOString(),fipe:{codigo_fipe:'teste',ano_modelo:2024,mes_referencia:'2026-12',versao:'Seal (Elétrico)',valor:100000}};
const scored=a=>score({...base,...a},[],now);
test('Ora real: desconto usa pedido como denominador e mantém centavos',()=>{
 const a=scored({price:99000,fipe:{...base.fipe,valor:116749},hadReduction:true,oldDisplayedPrice:105000,description:'Uma oportunidade',structuredFeatures:['Veículo quitado']});
 assert.equal(a.discountToCeiling.amount,7935.78);assert.equal(a.discountToCeiling.target,91064.22);
 assert.ok(Math.abs(a.discountToCeiling.ratio-(1-.78*116749/99000))<1e-12);
 assert.equal(a.discountToOpening.amount,23113.15);assert.equal(a.negotiationPotential,'Alto');
});
test('Fronteiras de 12 e 18%, dois sinais para Alto, um ou nenhum para Médio',()=>{
 const metrics=(discount,description)=>negotiationMetrics({...base,price:78000/(1-discount),description});
 assert.equal(metrics(.12,'Negociável, oportunidade').negotiationPotential,'Alto');
 assert.equal(metrics(.12,'Negociável').negotiationPotential,'Médio');
 assert.equal(metrics(.12,'').negotiationPotential,'Médio');
 assert.equal(metrics(.12001,'Negociável, oportunidade').negotiationPotential,'Médio');
 assert.equal(metrics(.18,'').negotiationPotential,'Médio');
 assert.equal(metrics(.18001,'Negociável, oportunidade').negotiationPotential,'Baixo');
});
test('Pedido já abaixo de 65/78% precisa de zero desconto, sem sugerir aumento',()=>{
 const a=scored({price:60000});assert.equal(a.discountToCeiling.amount,0);assert.equal(a.discountToOpening.ratio,0);assert.equal(a.eligible,true);
});
test('Sem FIPE, preço inválido ou comparação impedida não calcula desconto/potencial',()=>{
 for(const props of [{fipe:null},{price:0},{price:NaN},{comparisonBlocked:true},{fipeUnconfirmed:true}]){
  const a=negotiationMetrics({...base,...props});assert.equal(a.discountToCeiling,null);assert.equal(a.discountToOpening,null);assert.equal(a.negotiationPotential,null);
 }
});
test('Sinais distintos, sem duplicar redução, idade, plural de proposta ou troca',()=>{
 const a=negotiationMetrics({...base,reducedBadge:true,oldDisplayedPrice:90000,hadReduction:true,observedDays:65,originalDays:90,possibleRepublication:'outro',description:'Urgente urgente; preciso vender; mudança; aceito proposta; aceito propostas; abaixo da FIPE; quitado; negociável; aceito oferta; vendo rápido; motivo viagem; preciso do dinheiro; oportunidade; aceita troca; troco',structuredFeatures:['Veículo quitado','Aceita trocas']});
 assert.equal(a.motivationCount,16);assert.equal(new Set(a.motivationSignals).size,16);
 assert.equal(a.motivationSignals.filter(s=>s==='aceito proposta').length,1);
 assert.equal(a.motivationSignals.filter(s=>s==='aceita troca').length,1);
});
test('Negativas não contam; campo de troca não supera recusa explícita',()=>{
 const a=negotiationMetrics({...base,description:'Não é negociável. Não aceito propostas. Não aceito oferta. Não aceito troca. Não está quitado.',structuredFeatures:['Aceita trocas']});
 assert.equal(a.motivationCount,0);
 const b=negotiationMetrics({...base,description:'Sem sinistro e quitado. Oportunidade.'});assert.ok(b.motivationSignals.includes('quitado'));
});
test('Idade de renovação não prova 30 dias; republicação de grupo conta uma vez',()=>{
 const a=scored({displayedPublishedAt:'01/10 às 10:00'});assert.equal(a.motivationSignals.includes('30+ dias comprovados'),false);
 const b=scored({firstSeen:'2026-10-01T00:00:00Z'});assert.ok(b.motivationSignals.includes('30+ dias comprovados'));
 const [c]=applyNegotiationMetrics([{...a,possibleRepublication:'x'}],[{ids:[a.id,'x']}]);assert.equal(c.motivationSignals.filter(s=>s==='republicação provável').length,1);
});
test('Título e cartão já permitem priorizar motivação sem abrir a página',()=>{
 const a=scored({title:'BYD Seal (Elétrico) 2024 negociável',listText:'Aceito propostas. Oportunidade. Oportunidade.'});
 assert.equal(a.negotiationPotential,'Alto');assert.deepEqual(a.motivationSignals,['aceito proposta','negociável','oportunidade']);
});
test('Alertas e palavras novas não aumentam a pontuação antiga; alertas não motivam',()=>{
 const clean=scored({description:'Negociável. Oportunidade.'});const risk=scored({description:'Negociável. Oportunidade. Sinistro. Repasse.',structuredFeatures:['Financiado']});
 assert.equal(clean.points,scored({}).points);assert.equal(risk.points,clean.points);
 assert.equal(risk.motivationCount,clean.motivationCount);assert.equal(risk.negotiationPotential,clean.negotiationPotential);
 assert.ok(risk.alerts.includes('Sinistro'));assert.ok(risk.alerts.includes('Repasse'));assert.ok(risk.alerts.some(s=>s.startsWith('Financiado')));
 assert.equal(scored({}).motivationCount,0);
});
test('Mesmo comparador no relatório e fila: potencial, pontos, ES, Seal 2024/2025',()=>{
 assert.equal(order,negotiationOrder);assert.equal(candidateOrder,negotiationOrder);
 const high={...scored({description:'Negociável, oportunidade'}),points:1};const medium={...scored({}),id:'2000000000',points:99,state:'es'};
 assert.equal([medium,high].sort(order)[0].id,high.id);
 const es={...high,id:'3000000000',state:'es',title:'Outro elétrico 2024'};assert.equal([high,es].sort(order)[0].id,es.id);
 const other={...high,id:'0000000000',title:'Outro elétrico 2024'};assert.equal([other,high].sort(order)[0].id,high.id);
});
test('Fila diária prioriza Alto e mantém faixa, particular e limite de quinze',()=>{
 const db=openCache(':memory:');try{
  const ads=Array.from({length:18},(_,i)=>({...scored({id:String(1000000000+i)}),points:20}));
  const high=scored({id:'2000000000',description:'Negociável. Oportunidade.'});
  const out=scored({id:'3000000000',price:96000,description:'Negociável. Oportunidade.'});
  const shop=scored({id:'4000000000',sellerType:'loja',description:'Negociável. Oportunidade.'});
  const p=planDailyOpen(db,[...ads,high,out,shop],[],'2026-12-08');assert.equal(p.selected.length,15);assert.equal(p.selected[0].id,high.id);assert.ok(!p.selected.some(a=>[out.id,shop.id].includes(a.id)));
 }finally{db.close();}
});
test('Leilão em título/cartão, campo ou descrição exclui; negativa não exclui',()=>{
 for(const props of [{title:'Seal leilão 2024'},{listText:'Veio de leilao'},{structuredFeatures:['De leilão']},{description:'Sem sinistro, com passagem por leilão.'}]){
  const a=scored(props);assert.equal(a.excludedAuction,true);assert.equal(a.eligible,false);assert.equal(a.needsReview,false);
 }
 for(const description of ['Sem leilão.','Sem histórico de leilão.','Nunca foi de leilão.','Não tem passagem por leilão.','Sem sinistro, sem leilão.'])assert.equal(auctionStatus({description}).excludedAuction,false);
 assert.equal(auctionStatus({description:'Sem leilão no cadastro. Veio de leilão.'}).excludedAuction,true);
});
test('Leilão libera reserva não aberta, não entra nos quinze e ID continua excluído',async()=>{
 const db=openCache(':memory:');try{
  const a=scored({id:'5555555555',description:'Carro de leilão.'});registerOpened(db,{id:a.id,at:now.toISOString(),status:'planned'});
  const p=planDailyOpen(db,[a,scored({id:'6666666666'})],[],'2026-12-08');assert.ok(!p.selected.some(x=>x.id===a.id));assert.equal(db.prepare('SELECT * FROM opened_events WHERE id=?').get(a.id),undefined);assert.equal(p.decisions.find(x=>x.id===a.id).decision,'excluido_leilao');
  const next={...base,id:a.id};const r=await processRun({seenAt:now.toISOString(),ads:[next]},{ads:[a],fipe:[base.fipe]},{request:async()=>{throw new Error('sem rede');}});assert.equal(r.ads[0].excludedAuction,true);assert.equal(r.ads[0].eligible,false);
 }finally{db.close();}
});
test('Relatório mostra descontos e retira detalhes de leilão de todas as seções',()=>{
 const a=scored({id:'7777777777',title:'LEILAO-MARCADOR',description:'De leilão',reviewed:true});a.dropped=true;a.oldObservedPrice=95000;
 const b=scored({reviewed:true,description:'Negociável. Oportunidade.'});b.dropped=true;b.oldObservedPrice=90000;
 const excluded=Array.from({length:7},(_,i)=>({...a,id:String(7777777770+i)}));
 const run={seenAt:now.toISOString(),complete:true,pages:[],duplicateGroups:[{ids:[excluded[0].id,b.id],canonicalId:excluded[0].id}]};
 const html=fullReport(run,[...excluded,b],null);
 for(const x of excluded)assert.ok(!html.includes(x.id));
 assert.ok(!html.includes('LEILAO-MARCADOR'));
 for(const noNews of [false,true]){
  const report=fullReport({...run,noNews},[...excluded,b],null);
  assert.match(report,/<p>7 excluídos por leilão<\/p>(?:<\/body>)?<\/html>$/);
  assert.equal(report.match(/7 excluídos por leilão/g)?.length,1);
 }
 assert.ok(html.includes('Até 78%:'));assert.ok(html.includes('Até 65%:'));assert.ok(html.includes('Desconto ainda necessário até 78%:'));
});
