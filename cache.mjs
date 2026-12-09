import {DatabaseSync} from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import {ROOT,config,operations,score} from './monitor.mjs';
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const localFile=path.join(ROOT,'cache-operacional.sqlite');
export function compactJob(job,max=6000){
  let values;try{values=JSON.parse(job.params?.[0]);}catch{return [job];}
  const found=job.sql.match(/^INSERT INTO (\w+) \(([^)]+)\) SELECT /);
  if(!found||!Array.isArray(values)||!values.length||typeof values[0]!=='object'||Array.isArray(values[0]))return [job];
  const names=found[2].split(',').map(s=>s.trim());let sql=job.sql;
  for(const [i,name]of names.entries())sql=sql.replaceAll(`json_extract(value,'$.${name}')`,`json_extract(value,'$[${i}]')`);
  const rows=values.map(r=>names.map(n=>r[n]??null));const chunks=[];let part=[];
  for(const row of rows){if(part.length&&JSON.stringify([...part,row]).length>max){chunks.push(part);part=[];}part.push(row);}if(part.length)chunks.push(part);
  return chunks.map(rows=>({sql,params:[JSON.stringify(rows)]}));
}
// Banco NOVO desta tarefa. Não abre, altera ou procura o arquivo do banco OpenBot.
export function openCache(file=localFile){
  if(file!==':memory:'&&path.resolve(file)!==localFile)throw new Error('Banco permitido: somente cache-operacional.sqlite desta tarefa.');
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS adverts(id TEXT PRIMARY KEY,url TEXT NOT NULL UNIQUE,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS observations(id TEXT NOT NULL,seen_at TEXT NOT NULL,price REAL,data TEXT NOT NULL,PRIMARY KEY(id,seen_at));
    CREATE TABLE IF NOT EXISTS fipe(code TEXT NOT NULL,year INTEGER NOT NULL,month TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(code,year,month));
    CREATE TABLE IF NOT EXISTS fipe_lookups(key TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decision_events(run_id TEXT NOT NULL,id TEXT NOT NULL,decision TEXT NOT NULL,reason TEXT NOT NULL,canonical_id TEXT,PRIMARY KEY(run_id,id));
    CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY,job_hash TEXT NOT NULL UNIQUE,data TEXT NOT NULL,applied INTEGER NOT NULL DEFAULT 0);`);
  return db;
}
export function loadState(db){
  const previous=JSON.parse(db.prepare('SELECT data FROM runs ORDER BY id DESC LIMIT 1').get()?.data??'null');
  return {ads:db.prepare('SELECT data FROM adverts').all().map(r=>JSON.parse(r.data)),fipe:db.prepare('SELECT data FROM fipe').all().map(r=>JSON.parse(r.data)),lookups:db.prepare('SELECT data FROM fipe_lookups').all().map(r=>JSON.parse(r.data)),previousRun:previous?.summary??previous};
}
export function saveLookups(db,lookups){const put=db.prepare('INSERT INTO fipe_lookups(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data');for(const l of lookups)put.run(l.key,JSON.stringify(l));}
export function sellerSignals(ads,prior=[]){
  const full=[...prior,...ads];
  const identity=a=>a.sellerKey??((a.sellerId||a.sellerName)?hash(String(a.sellerId??a.sellerName).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()):null);
  const phones=a=>a.phoneKeys??[...String(a.description??'').matchAll(/(?:\+55\s*)?\(?([1-9]\d)\)?[\s.-]*(9?\d{4})[\s.-]+(\d{4})\b/g)].map(m=>hash(m[1]+m[2]+m[3]));
  const car=a=>[a.modelo,a.year??a.ano_modelo,a.km].join('|');
  return ads.map(a=>{
    const sellerKey=identity(a),phoneKeys=phones(a);const text=String(a.description??'').replace(/\s+/g,' ').trim().toLowerCase();
    const repeats=full.some(b=>b.id!==a.id&&car(b)!==car(a)&&((sellerKey&&sellerKey===identity(b))||phoneKeys.some(p=>phones(b).includes(p))||(text.length>=120&&text===String(b.description??'').replace(/\s+/g,' ').trim().toLowerCase())));
    const suspectedDealer=a.suspectedDealer||a.looksDealer||repeats;
    return {...a,sellerKey,phoneKeys,suspectedDealer,alerts:[...new Set([...(a.alerts??[]),...(suspectedDealer?['Possível comerciante anunciado como particular: conferir vendedor, telefone ou texto repetido']:[])])]};
  });
}
export function deltaJobs(run,ads,cache,state,reportPath){
  const prior=new Map(state.ads.map(a=>[a.id,a]));
  const changed=new Set(ads.filter(a=>{const old=prior.get(a.id);return !old||old.price!==a.price||old.reviewed!==a.reviewed||old.fipe?.mes_referencia!==a.fipe?.mes_referencia||old.points!==a.points||JSON.stringify(old.alerts)!==JSON.stringify(a.alerts)||old.description!==a.description;}).map(a=>a.id));
  const prices=new Set(ads.filter(a=>!prior.has(a.id)||prior.get(a.id).price!==a.price).map(a=>a.id));
  const oldFipe=new Set(state.fipe.map(f=>[f.codigo_fipe,f.ano_modelo,f.mes_referencia].join('|')));
  const jobs=operations(run,ads,cache,reportPath).flatMap(j=>{
    let rows=JSON.parse(j.params[0]);
    if(j.sql.startsWith('INSERT INTO olx_eletricos_anuncios'))rows=rows.filter(a=>changed.has(a.olx_id));
    if(j.sql.startsWith('INSERT INTO olx_eletricos_precos'))rows=rows.filter(a=>prices.has(a.olx_id));
    if(j.sql.startsWith('INSERT INTO olx_eletricos_fipe'))rows=rows.filter(f=>!oldFipe.has([f.codigo_fipe,f.ano_modelo,f.mes_referencia].join('|')));
    return rows.length?[{sql:j.sql,params:[JSON.stringify(rows)]}]:[];
  });
  const same=ads.filter(a=>!changed.has(a.id)&&prior.get(a.id)?.seenAt!==a.seenAt).map(a=>a.id);
  if(same.length)jobs.push({sql:'UPDATE olx_eletricos_anuncios SET visto_ultimo=? WHERE olx_id IN (SELECT value FROM json_each(?))',params:[run.seenAt,JSON.stringify(same)]});
  return jobs;
}
export function saveRun(db,run,ads,cache,jobs,{mirror=config.mirrorOpenBot!==false}={}){
  const put=db.prepare('INSERT INTO adverts(id,url,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url,data=excluded.data');
  const event=db.prepare('INSERT INTO observations(id,seen_at,price,data) VALUES(?,?,?,?) ON CONFLICT(id,seen_at) DO UPDATE SET price=excluded.price,data=excluded.data');
  const fipe=db.prepare('INSERT INTO fipe(code,year,month,data) VALUES(?,?,?,?) ON CONFLICT(code,year,month) DO UPDATE SET data=excluded.data');
  const queue=db.prepare('INSERT INTO outbox(job_hash,data) VALUES(?,?) ON CONFLICT(job_hash) DO NOTHING');
  db.exec('BEGIN IMMEDIATE');
  try{
    for(const a of ads){const old=JSON.parse(db.prepare('SELECT data FROM adverts WHERE id=?').get(a.id)?.data??'null');put.run(a.id,a.url,JSON.stringify(a));if(!old||old.price!==a.price)event.run(a.id,run.seenAt,a.price,JSON.stringify({price:a.price,oldDisplayedPrice:a.oldDisplayedPrice,reducedBadge:a.reducedBadge,url:a.url}));}
    for(const f of cache)fipe.run(f.codigo_fipe,f.ano_modelo,f.mes_referencia,JSON.stringify(f));
    const execJob=jobs.find(j=>j.sql.startsWith('INSERT INTO olx_eletricos_execucoes'));
    const summary=execJob?JSON.parse(execJob.params[0])[0]:null;
    db.prepare('INSERT INTO runs(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(run.seenAt,JSON.stringify({...run,ads:ads.map(a=>a.id),summary}));
    const decide=db.prepare('INSERT INTO decision_events(run_id,id,decision,reason,canonical_id) VALUES(?,?,?,?,?) ON CONFLICT(run_id,id) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,canonical_id=excluded.canonical_id');
    for(const d of [...(run.openPlan?.decisions??[]),...(run.excluded??[])])decide.run(run.seenAt,d.id,d.decision,d.reason,d.canonicalId??null);
    if(mirror)for(const original of jobs)for(const j of compactJob(original)){const text=JSON.stringify(j);queue.run(hash(text),text);}
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
export function nextSync(db){const r=db.prepare('SELECT id,data FROM outbox WHERE applied=0 ORDER BY id LIMIT 1').get();return r?{outboxId:r.id,name:'openbot.execute_data',arguments:JSON.parse(r.data)}:null;}
export function ackSync(db,id){if(!Number.isSafeInteger(id)||id<1)throw new Error('ID de sincronização inválido.');return db.prepare('UPDATE outbox SET applied=1 WHERE id=? AND applied=0').run(id).changes;}
export function syncCount(db){return db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE applied=0').get().n;}
export function localStats(db){return {adverts:db.prepare('SELECT COUNT(*) AS n FROM adverts').get().n,observations:db.prepare('SELECT COUNT(*) AS n FROM observations').get().n,fipe:db.prepare('SELECT COUNT(*) AS n FROM fipe').get().n,pendingSync:syncCount(db)};}
