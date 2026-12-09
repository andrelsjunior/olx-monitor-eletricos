// Reclassifica dados já capturados. Não coleta, não consulta FIPE nem reserva/abre anúncios.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {ROOT} from './monitor.mjs';
import {openCache,localStats} from './cache.mjs';
import {applyNegotiationMetrics,negotiationOrder} from './negociacao.mjs';
import {fullReport} from './relatorio.mjs';
const db=openCache();
try{
 const runId=process.argv[2]??db.prepare('SELECT id FROM runs ORDER BY id DESC LIMIT 1').get()?.id;
 const run=JSON.parse(db.prepare('SELECT data FROM runs WHERE id=?').get(runId)?.data??'null');
 assert.ok(run?.complete&&!run.stop,'Usar uma rodada concluída');
 const beforeStats=localStats(db);
 const openingEvents=()=>JSON.stringify(db.prepare('SELECT * FROM opened_events ORDER BY day,id').all());
 const beforeEvents=openingEvents();
 const extractor=path.join(ROOT,'extrair-cartoes-download.js');
 const hash=()=>crypto.createHash('sha256').update(fs.readFileSync(extractor)).digest('hex');
 const extractorHash=hash();
 const original=run.ads.map(id=>JSON.parse(db.prepare('SELECT data FROM adverts WHERE id=?').get(id).data));
 const ads=applyNegotiationMetrics(original,run.duplicateGroups);
 const ranking=ads.filter(a=>a.reviewed&&a.eligible&&!a.excludedAuction).sort(negotiationOrder);
 const excluded=ads.filter(a=>a.excludedAuction);
 for(const [i,a]of ads.entries()){
  assert.equal(a.points,original[i].points);assert.deepEqual(a.alerts,original[i].alerts);
  assert.equal(a.dropped,original[i].dropped);assert.equal(a.oldObservedPrice,original[i].oldObservedPrice);
  if(a.comparisonBlocked||a.fipeUnconfirmed||a.excludedAuction){assert.equal(a.negotiationPotential,null);assert.equal(a.discountToCeiling,null);}
 }
 const byId=new Map(ads.map(a=>[a.id,a]));
 if(run.openPlan){
  run.openPlan.selected=(run.openPlan.selected??[]).filter(a=>!byId.get(a.id)?.excludedAuction).map(a=>byId.get(a.id)??a).sort(negotiationOrder);
  run.openPlan.decisions=(run.openPlan.decisions??[]).map(d=>byId.get(d.id)?.excludedAuction?{...d,decision:'excluido_leilao',reason:'Excluído por leilão; manter ID no histórico e não reabrir'}:d);
 }
 if(run.summary)run.summary.reportados=ranking.length;
 run.negotiationSummary={criterionDate:'2026-12-08',levels:Object.fromEntries(['Alto','Médio','Baixo'].map(level=>[level,ranking.filter(a=>a.negotiationPotential===level).length])),auctionExcluded:excluded.length};
 const previous=JSON.parse(db.prepare("SELECT data FROM runs WHERE id<? AND json_extract(data,'$.complete')=1 ORDER BY id DESC LIMIT 1").get(runId)?.data??'null');
 const html=fullReport(run,ads,previous?.summary??previous);
 for(const a of excluded)assert.ok(!html.includes(a.id),`Excluído ${a.id} ainda aparece no relatório`);
 assert.ok(html.includes(`${excluded.length} excluídos por leilão`));
 const put=db.prepare('UPDATE adverts SET data=? WHERE id=?');
 db.exec('BEGIN IMMEDIATE');
 try{
  for(const a of ads)put.run(JSON.stringify(a),a.id);
  db.prepare('UPDATE runs SET data=? WHERE id=?').run(JSON.stringify(run),runId);
  const decision=db.prepare("UPDATE decision_events SET decision='excluido_leilao',reason='Excluído por leilão; manter ID no histórico e não reabrir' WHERE run_id=? AND id=?");
  for(const a of excluded)decision.run(runId,a.id);
  assert.equal(openingEvents(),beforeEvents);assert.deepEqual(localStats(db),beforeStats);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 const date=runId.slice(0,10);const out=path.join(ROOT,'output');
 const reportPath=path.join(out,`relatorio-${date}.html`);
 fs.writeFileSync(path.join(out,'relatorio.html'),html);fs.writeFileSync(reportPath,html);
 const top10=ranking.slice(0,10).map((a,i)=>({position:i+1,id:a.id,model:a.title,version:a.version,year:a.year,city:a.city,state:a.state.toUpperCase(),price:a.price,fipe:a.fipe,percentFipe:a.ratio*100,discountTo78:a.discountToCeiling,discountTo65:a.discountToOpening,level:a.negotiationPotential,points:a.points,signals:a.motivationSignals,alerts:a.alerts,url:a.url,reviewedAt:a.openedAt,relayed:!!a.relayed}));
 const e=s=>String(s??'não encontrado').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n);
 const topPath=path.join(out,`top10-negociacao-${date}.html`);
 const topHtml=`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Dez primeiros — negociação OLX</title><style>body{font:15px system-ui;margin:24px}table{border-collapse:collapse}td,th{border:1px solid #aaa;padding:9px;vertical-align:top;text-align:left}th{background:#edf2f7}</style><h1>Dez primeiros da lista principal já revisada</h1><p>Coleta ${e(runId)}; reclassificação local em ${new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})}. Referência FIPE dezembro/2026, código/ano/versão e fonte por linha. Nenhuma nova abertura. Potencial é uma classificação de sinais, não comprovação de que o vendedor aceitará o alvo. Imagens, laudos e bateria mantêm os limites da revisão original. A fila dos não abertos está separada no relatório completo.</p><table><tr><th>Ordem / modelo / local</th><th>Pedido / FIPE</th><th>Desconto até 78%</th><th>Potencial / sinais</th><th>Alertas / revisão</th></tr>${top10.map(a=>`<tr><td>${a.position}. <a href="${e(a.url)}">${e(a.model)}</a><br>${e(a.version)}<br>${e(a.city)} / ${e(a.state)}</td><td>${brl(a.price)} / ${a.percentFipe.toFixed(2)}%<br>FIPE ${brl(a.fipe.valor)} — <a href="${e(a.fipe.fonte)}">${e(a.fipe.codigo_fipe)}; ${a.year}; ${e(a.fipe.mes_referencia)}</a><br>${e(a.fipe.versao)}</td><td>${brl(a.discountTo78.amount)} (${(a.discountTo78.ratio*100).toFixed(2)}% do pedido)<br>Alvo: ${brl(a.discountTo78.target)}</td><td><b>${e(a.level)}</b>; ${a.points} pontos<br>${e(a.signals.join('; ')||'não encontrados')}</td><td>${e(a.alerts.join('; ')||'Nenhum alerta textual encontrado; estado e histórico não comprovados')}<br>Revisão: ${e(a.reviewedAt)}${a.relayed?'; relato de outro agente, não reconferido':''}</td></tr>`).join('')}</table><p>${excluded.length} excluídos por leilão</p></html>`;
 fs.writeFileSync(topPath,topHtml);fs.writeFileSync(path.join(out,`top10-negociacao-${date}.json`),JSON.stringify(top10,null,2));
 assert.equal(hash(),extractorHash);
 const audit={status:'checked',checkedAt:new Date().toISOString(),runId,reportPath,top10Path:topPath,reclassified:ads.length,openedEventsUnchanged:true,statsUnchanged:true,extractorUnchanged:true,extractorSha256:extractorHash,auctionExcluded:excluded.length,comparables:ranking.length,levels:run.negotiationSummary.levels,unopened:ads.filter(a=>a.eligible&&!a.reviewed&&!a.excludedAuction).length,visibleDrops:ads.filter(a=>a.dropped&&!a.excludedAuction).length,stats:localStats(db)};
 fs.writeFileSync(path.join(out,`auditoria-negociacao-${date}.json`),JSON.stringify(audit,null,2));
 console.log(JSON.stringify({audit,top10},null,2));
}finally{db.close();}
