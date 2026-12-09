import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,electricStatus,fromCard,parseSearchHtml,collect,resolveFipe,score,monthKey,operations,olxUrl,renderReport} from './monitor.mjs';
const now=new Date('2026-12-07T02:58:00Z');
const fipe={codigo_fipe:'095008-4',ano_modelo:2024,mes_referencia:'2026-12',versao:'Seal (Elétrico)',valor:198924,fonte:'https://api.fipex.com.br/v1/prices?model_slug=seal-eletrico&fuel_acronym=l&year=2024&ref_date=2026-12',consultado_em:now.toISOString(),model_slug:'seal-eletrico'};
const url='https://es.olx.com.br/norte-do-espirito-santo/autos-e-pecas/carros-vans-e-utilitarios/byd-seal-eletrico-2024-1317037732';
const card=[url,'BYD Seal (elétrico) 2024','BYD Seal (elétrico) 2024 45.559 km Cinza Sedã Aceita trocas Reduziu o preço R$ 199.900 R$ 197.900 Vila Velha, Centro de Vila VelhaHoje, 20:35'];
const ad=fromCard(card,now.toISOString());

test('Cartão real aberto: preço atual, antigo, km, ano, local e ID',()=>{
  assert.equal(ad.id,'1317037732');assert.equal(ad.price,197900);assert.equal(ad.oldDisplayedPrice,199900);assert.equal(ad.km,45559);assert.equal(ad.year,2024);assert.equal(ad.city,'Vila Velha');assert.equal(ad.reducedBadge,true);
});
test('FIPE e ofertas conferidas para o anúncio aberto',()=>{
  const s=score({...ad,fipe,reviewed:true,sellerType:'loja'},[],now);
  assert.equal(s.points,2);assert.equal(s.opening,129301);assert.equal(s.ceiling,155161);assert.ok(Math.abs(s.ratio*100-99.4852305)<.00001);assert.equal(s.eligible,false);
});
test('Interrompe no 403; não chama outra URL nem tenta outra rota',async()=>{
  const calls=[];const run=await collect({seenAt:now.toISOString(),plan:[{url:'https://www.olx.com.br/x',state:'es'},{url:'https://www.olx.com.br/y',state:'rj'}],request:async u=>{calls.push(u);return new Response('<title>Attention Required! | Cloudflare</title>',{status:403});}});
  assert.equal(calls.length,1);assert.equal(run.complete,false);assert.equal(run.stop.kind,'blocked');assert.equal(run.ads.length,0);
});
test('Layout desconhecido não é confundido com nenhum resultado',()=>assert.throws(()=>parseSearchHtml('<h1>Nova página</h1>','https://www.olx.com.br/x',now.toISOString()),/Layout OLX/));
test('Contagem com milhar brasileiro não trunca nem encerra paginação',()=>{
  const html=`<p>1 - 1 de 1.234 resultados</p><script id="__NEXT_DATA__">${JSON.stringify({ads:[{listId:'1317037732',url,subject:card[1],price:'197.900'}]})}</script>`;
  const p=parseSearchHtml(html,'https://www.olx.com.br/x',now.toISOString());assert.equal(p.total,1234);assert.equal(p.next,2);
});
test('Paginação e dedupe por ID com HTML sintético explicitamente rotulado',async()=>{
  const html=n=>`<p>${n===1?'1 - 1':'2 - 2'} de 2 resultados</p><script id="__NEXT_DATA__">${JSON.stringify({pageProps:{ads:[{listId:'1317037732',url,subject:card[1],price:'197.900',properties:[{name:'mileage',value:'45559'}],locationDetails:{municipality:'Vila Velha'}}]}})}</script>`;
  let calls=0;const run=await collect({seenAt:now.toISOString(),plan:[{url:'https://www.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/estado-es',state:'es'}],request:async()=>new Response(html(++calls))});
  assert.equal(calls,2);assert.equal(run.pages.length,2);assert.equal(run.ads.length,1);assert.equal(run.complete,true);
});
test('Cache por versão/ano/mês evita rede; mês local na virada UTC',async()=>{
  let calls=0;const result=await resolveFipe(ad,[fipe],now,async()=>{calls++;throw new Error('não deveria consultar');});assert.equal(calls,0);assert.equal(result.entry.valor,198924);
  assert.equal(monthKey(new Date('2027-01-01T01:00:00Z')),'2026-12');
});
test('FIPE errada ou ambígua não serve como referência',async()=>{
  const result=await resolveFipe({...ad,title:'Volvo XC40 Recharge Ultimate (elétrico) 2024'},[],now,async()=>new Response(JSON.stringify({data:[{make_name:'Volvo',model_name:'XC40 T5 Recharge (Híbrido)',model_year:2024,fuel_name:'Híbrido'}],pagination:{pages:1}})));assert.equal(result.entry,null);
});
test('Híbridos, i3 REx e links externos são rejeitados',()=>{
  assert.equal(electricStatus({title:'Volvo XC40 T5 Recharge Híbrido'}),false);assert.equal(electricStatus({title:'BMW i3 REx'}),false);assert.equal(electricStatus({title:'BMW i3 RE'}),false);assert.equal(electricStatus({title:'Volvo XC40 Recharge'}),null);assert.equal(olxUrl('https://vendedor.example/car'),null);
  assert.equal(classify('Chevrolet Bolt EUV Premier 2023'),'Chevrolet Bolt EUV');
});
test('Idade usa observação comprovada; data de renovação não vira publicação original',()=>{
  let s=score({...ad,fipe,displayedPublishedAt:'2026-11-01'},[],now);assert.equal(s.originalDays,null);assert.equal(s.points,2);
  s=score({...ad,fipe},[{...ad,firstSeen:'2026-09-01T00:00:00Z'}],now);assert.equal(s.points,5);
});
test('Palavras limitadas a 3 pontos; redução histórica + preço baixo + particular',()=>{
  const s=score({...ad,price:130000,fipe,sellerType:'particular',description:'Urgente, preciso vender, mudança, aceito proposta, quitado, troco, abaixo da FIPE.'},[{...ad,price:140000}],now);assert.equal(s.points,8);assert.equal(s.dropped,true);assert.equal(s.needsReview,true);assert.equal(s.eligible,true);
});
test('Mesmo carro com novo ID sinaliza possível republicação sem apagar nenhum',()=>{
  const s=score({...ad,fipe},[{...ad,id:'1524006986'}],now);assert.equal(s.possibleRepublication,'1524006986');assert.ok(s.alerts.some(x=>x.includes('republicação')));
});
test('Faixa nacional uniforme: acima de 50% até 95%; abaixo de 50% nunca abre',()=>{
  const base={...ad,state:'rj',city:'Rio de Janeiro',fipe,sellerType:'particular'};
  assert.equal(score({...base,price:fipe.valor*.9},[],now).eligible,true);
  assert.equal(score({...base,price:fipe.valor*.95},[],now).eligible,true);
  assert.equal(score({...base,price:fipe.valor*.96},[],now).eligible,false);
  assert.equal(score({...base,price:fipe.valor*.5},[],now).needsReview,false);
  const low=score({...base,price:fipe.valor*.49},[],now);assert.equal(low.needsReview,false);assert.equal(low.scamBelow50,true);
});
test('Sem início de uso, não inventa km/ano; alerta de preço abaixo de 55%',()=>{
  const s=score({...ad,price:100000,km:200000,fipe},[],now);assert.ok(s.alerts.some(x=>x.includes('55%')));assert.ok(!s.alerts.some(x=>x.includes('km/ano')));
});
test('Persistência é SQL parametrizado por ferramenta; relatório parcial não vira mercado inteiro',()=>{
  const run={seenAt:now.toISOString(),pages:[{url:'https://www.olx.com.br/x',page:1,seen:1,complete:false}],complete:false,stop:{kind:'blocked',message:'Bloqueado'}};const s=score({...ad,fipe,reviewed:true},[],now);const jobs=operations(run,[s],[fipe],'relatorio.html');
  assert.equal(jobs.length,5);for(const j of jobs){assert.ok(j.sql.includes('json_each(?)'));assert.ok(j.params.length===1);JSON.parse(j.params[0]);}
  assert.ok(renderReport(run,[s],null).includes('Pesquisa parcial'));assert.ok(!renderReport(run,[s],null).includes('Coleta concluída.'));
});
