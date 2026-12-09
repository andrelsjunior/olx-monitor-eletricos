// Importa SOMENTE uma revisão humana/do Consultor já feita no navegador.
const fs=require('node:fs/promises');
(async()=>{
  if(!process.argv[2])throw new Error('Uso: node revisar.js revisoes.json');
  const input=JSON.parse(await fs.readFile(process.argv[2],'utf8'));
  const {reviewInput}=await import('./workflow.mjs');const {openCache}=await import('./cache.mjs');const db=openCache();
  try{console.log(JSON.stringify(await reviewInput(input,db),null,2));}finally{db.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
