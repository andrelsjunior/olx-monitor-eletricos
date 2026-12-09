// Uso diário: node dedupe.js arquivo.json. Não abre sites nem contatos.
// SQLite próprio grava sem modelo; a fila sincroniza com as tabelas OpenBot via ferramenta.
const fs=require('node:fs/promises');
(async()=>{
  const mode=process.argv[2];if(!mode)throw new Error('Uso: node dedupe.js <arquivo.json> | --sync-next | --ack N | --stats | --get ID');
  const c=await import('./cache.mjs');const db=c.openCache();
  try{
    if(mode==='--sync-next'){console.log(JSON.stringify(c.nextSync(db)));return;}
    if(mode==='--ack'){console.log(JSON.stringify({markedApplied:c.ackSync(db,Number(process.argv[3]))}));return;}
    if(mode==='--stats'){console.log(JSON.stringify(c.localStats(db)));return;}
    if(mode==='--get'){const id=process.argv[3];if(!/^\d{8,}$/.test(id??''))throw new Error('ID OLX inválido.');console.log(db.prepare('SELECT data FROM adverts WHERE id=?').get(id)?.data??'null');return;}
    const input=JSON.parse(await fs.readFile(mode,'utf8'));const w=await import('./workflow.mjs');
    const result=await w.runInput(input,db);
    await fs.writeFile(require('node:path').join(__dirname,'output','resumo-processamento.json'),JSON.stringify(result,null,2),'utf8');
    const saved=JSON.parse(db.prepare('SELECT data FROM runs WHERE id=?').get(input.runId??input.batches[0].seenAt).data);
    console.log(JSON.stringify({status:result.status,stop:result.stop,pages:result.pages,cards:result.seen,retained:result.targetAds,new:result.new,drops:result.drops,probableDuplicateGroups:saved.duplicateGroups?.length??0,probableDuplicateExtraIds:saved.duplicateGroups?.reduce((n,g)=>n+g.ids.length-1,0)??0,open:result.open,fipeNewPending:result.fipePending.length,fipeMissing:db.prepare("SELECT count(*) n FROM adverts WHERE id IN (SELECT value FROM json_each(?)) AND json_extract(data,'$.fipe') IS NULL").get(JSON.stringify(saved.ads)).n,below50:result.below50,reportable:result.reportable,pendingSync:result.pendingSync,reportPath:result.reportPath},null,2));
  }finally{db.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
