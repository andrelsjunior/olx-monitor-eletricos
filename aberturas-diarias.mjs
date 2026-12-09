import {config} from './monitor.mjs';
import {negotiationOrder} from './negociacao.mjs';
export function localDay(date=new Date()){const p=new Intl.DateTimeFormat('en-CA',{timeZone:config.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);const v=t=>p.find(x=>x.type===t).value;return `${v('year')}-${v('month')}-${v('day')}`;}
export function initOpenBudget(db){db.exec('CREATE TABLE IF NOT EXISTS opened_events(day TEXT NOT NULL,id TEXT NOT NULL,status TEXT NOT NULL,at TEXT NOT NULL,actor TEXT NOT NULL,source TEXT,PRIMARY KEY(day,id))');}
export function registerOpened(db,{id,at,actor='Consultor',source=null,status='opened',day=localDay(new Date(at))}){
  initOpenBudget(db);const existing=db.prepare('SELECT status FROM opened_events WHERE day=? AND id=?').get(day,id);
  if(!existing&&db.prepare('SELECT count(*) n FROM opened_events WHERE day=?').get(day).n>=15)throw new Error('Limite de 15 aberturas/reservas por dia atingido.');
  db.prepare('INSERT INTO opened_events(day,id,status,at,actor,source) VALUES(?,?,?,?,?,?) ON CONFLICT(day,id) DO UPDATE SET status=excluded.status,at=excluded.at,actor=excluded.actor,source=excluded.source').run(day,id,status,at,actor,source);
}
export const candidateOrder=negotiationOrder;
export function planDailyOpen(db,ads,groups,day=localDay()){
  // Libera só reservas que ainda não foram abertas; aberturas reais continuam no limite diário.
  initOpenBudget(db);
  const cancel=db.prepare("DELETE FROM opened_events WHERE id=? AND status='planned'");
  for(const a of ads.filter(a=>a.excludedAuction))cancel.run(a.id);
  const events=db.prepare('SELECT * FROM opened_events WHERE day=?').all(day);const ever=new Set(db.prepare("SELECT DISTINCT id FROM opened_events WHERE status='opened'").all().map(x=>x.id));
  const duplicateOf=new Map(groups.flatMap(g=>g.ids.filter(id=>id!==g.canonicalId).map(id=>[id,g.canonicalId])));
  const candidates=ads.filter(a=>a.eligible&&!a.excludedAuction&&!a.reviewed&&!ever.has(a.id)&&!duplicateOf.has(a.id)).sort(candidateOrder);
  const reserved=new Set(events.map(x=>x.id));const available=Math.max(0,15-events.length);const selected=candidates.filter(a=>!reserved.has(a.id)).slice(0,available);
  for(const a of selected)registerOpened(db,{id:a.id,at:new Date().toISOString(),day,status:'planned',source:'Plano por potencial de negociação, pontuação, ES e Seal 2024/2025'});
  const planned=db.prepare("SELECT id FROM opened_events WHERE day=? AND status='planned'").all(day).map(x=>x.id);
  const selectedIds=new Set(planned);const decisions=ads.map(a=>{
    let decision,reason;
    if(a.excludedAuction){decision='excluido_leilao';reason='Excluído por leilão; manter ID no histórico e não reabrir';}
    else if(ever.has(a.id)||a.reviewed){decision='ja_aberto';reason='Anúncio já aberto; atualizar pelo cartão, sem reabrir';}
    else if(a.comparisonBlocked){decision='comparacao_impedida';reason=a.comparisonBlockReason;}
    else if(!a.fipe){decision='fipe_nao_encontrada';reason=a.fipeError??'FIPE não encontrada; não calcular faixa nem abrir';}
    else if(a.ratio<.5){decision='possivel_golpe';reason='Abaixo de 50% da FIPE; não abrir';}
    else if(!(a.ratio>.5&&a.ratio<=.95)){decision='fora_faixa';reason='Fora da faixa estrita >50% até 95% da FIPE';}
    else if(duplicateOf.has(a.id)){decision='republicacao_provavel';reason='Atributos compatíveis com outro ID; evitar abertura duplicada';}
    else if(selectedIds.has(a.id)){decision='abrir_hoje';reason='Elegível e não aberto antes; selecionado dentro das 15 aberturas do dia';}
    else {decision='fila_limite_diario';reason='Elegível, não aberto; continua na fila dos próximos dias por pontuação';}
    return {id:a.id,decision,reason,canonicalId:duplicateOf.get(a.id)??null};
  });
  return {day,alreadyOpened:events.filter(x=>x.status==='opened').length,reservedBefore:events.length,selected:candidates.filter(a=>selectedIds.has(a.id)),decisions,limit:15};
}
