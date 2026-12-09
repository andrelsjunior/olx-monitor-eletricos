// Processa a coleta baixada pelo coletar-olx.js (arquivo olx-coleta-*.json em Downloads do OpenBot).
// Uso:  node processar-coleta.mjs            -> processa de verdade (roda dedupe.js) e arquiva o arquivo em entrada\
//       node processar-coleta.mjs --teste    -> valida e processa numa COPIA do banco, sem gravar nada nem mover arquivos
//       node processar-coleta.mjs --forcar   -> processa mesmo que ja exista coleta completa hoje
// A PRIMEIRA LINHA da saida e sempre uma destas: COLETA OK | COLETA FALHOU: <motivo> | COLETA JA PROCESSADA HOJE
// Quem chama deve apenas repetir a saida. Nao acessa a OLX.
import {readdirSync, readFileSync, statSync, mkdirSync, renameSync, copyFileSync, rmSync, existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

process.on('uncaughtException', e => { console.log('COLETA FALHOU: erro interno do processamento - ' + e.message); process.exit(0); });
process.on('unhandledRejection', e => { console.log('COLETA FALHOU: erro interno do processamento - ' + (e?.message ?? e)); process.exit(0); });
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DOWN = process.env.OLX_DOWNLOADS || path.join(os.homedir(), 'OpenBot', 'Downloads');
const teste = process.argv.includes('--teste');
const forcar = process.argv.includes('--forcar');
const out = lines => { console.log(lines.filter(l => l !== null && l !== undefined).join('\n')); process.exit(0); };
const diaSP = d => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Sao_Paulo'}).format(new Date(d));
const hoje = diaSP(Date.now());

const files = readdirSync(DOWN).filter(f => /^olx-coleta-.+[.]json$/.test(f)).map(f => ({f, t: statSync(path.join(DOWN, f)).mtimeMs})).sort((a, b) => b.t - a.t);
const {openCache} = await import('./cache.mjs');
const jaHoje = () => { const db = openCache(); try { return db.prepare("SELECT id FROM runs WHERE json_extract(data,'$.complete')=1 ORDER BY id DESC").all().map(r => r.id).find(id => diaSP(id) === hoje) ?? null; } finally { db.close(); } };

if (!files.length) {
  const j = jaHoje();
  if (j) out(['COLETA JA PROCESSADA HOJE', 'Execucao ' + j + '. Nenhum arquivo novo em Downloads. Nada a fazer.']);
  out(['COLETA FALHOU: nenhum arquivo olx-coleta-*.json em ' + DOWN + ' (o script do navegador nao chegou ao fim).']);
}

const {f} = files[0];
let input;
try { input = JSON.parse(readFileSync(path.join(DOWN, f), 'utf8')); } catch (e) { out(['COLETA FALHOU: arquivo ' + f + ' ilegivel (' + e.message + ').']); }
const b = input?.batches?.[0];
if (!b || !Array.isArray(b.pages)) out(['COLETA FALHOU: arquivo ' + f + ' sem paginas.']);
const pages = b.pages.length, cards = b.pages.reduce((s, p) => s + (p.cards?.length ?? 0), 0), total = b.pages[0]?.total ?? null;
const resumoColeta = 'Paginas lidas: ' + pages + ' | cartoes: ' + cards + (total ? ' | a OLX informava ' + total + ' anuncios (diferenca pequena e normal: anuncios entram e saem durante a leitura)' : '');

// Arquiva (no modo real) o arquivo e eventuais sobras antigas antes de qualquer saida.
const stamp = String(input.runId).replace(/[:.]/g, '-');
let entrada = path.join(DOWN, f);
if (!teste) {
  const dir = path.join(ROOT, 'entrada');
  mkdirSync(dir, {recursive: true});
  entrada = path.join(dir, 'entrada-' + stamp + '.json');
  if (existsSync(entrada)) entrada = path.join(dir, 'entrada-' + stamp + '-' + Date.now() + '.json');
  renameSync(path.join(DOWN, f), entrada);
  if (files.length > 1) { const sob = path.join(dir, 'sobras-' + hoje); mkdirSync(sob, {recursive: true}); for (const x of files.slice(1)) renameSync(path.join(DOWN, x.f), path.join(sob, x.f)); }
}

if (b.stop) out(['COLETA FALHOU: ' + b.stop.kind + ' - ' + b.stop.message, resumoColeta, 'Nao tentar de novo automaticamente. Arquivo: ' + entrada]);
if (!pages) out(['COLETA FALHOU: nenhuma pagina lida.', 'Arquivo: ' + entrada]);
if (total && Math.abs(total - cards) > Math.max(10, total * 0.03)) out(['COLETA FALHOU: cartoes lidos (' + cards + ') muito diferentes do total da OLX (' + total + ').', resumoColeta, 'Arquivo: ' + entrada]);

if (!teste && !forcar) { const j = jaHoje(); if (j && j !== input.runId) out(['COLETA JA PROCESSADA HOJE', 'Ja existe a execucao completa ' + j + ' de hoje; o arquivo novo foi guardado sem processar para nao baguncar as baixas de preco do dia.', 'Arquivo: ' + entrada]); }

let r;
if (teste) {
  // Copia o banco real para a memoria (so leitura do arquivo) e processa ali; nada e gravado no disco.
  const db = openCache(':memory:');
  const real = path.join(ROOT, 'cache-operacional.sqlite').split(path.sep).join('/');
  db.exec("ATTACH DATABASE '" + real + "' AS src");
  for (const {name, sql} of db.prepare("SELECT name, sql FROM src.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    db.exec('DROP TABLE IF EXISTS main."' + name + '"');
    db.exec(sql);
    db.exec('INSERT INTO main."' + name + '" SELECT * FROM src."' + name + '"');
  }
  for (const {sql} of db.prepare("SELECT sql FROM src.sqlite_master WHERE type='index' AND sql IS NOT NULL").all()) db.exec(sql.replace(/^CREATE (UNIQUE )?INDEX /i, m => m + 'IF NOT EXISTS '));
  db.exec('DETACH DATABASE src');
  try {
    const w = await import('./workflow.mjs');
    const res = await w.runInput(input, db, {output: false, mirror: false});
    r = {status: res.status, stop: res.stop, pages: res.pages, cards: res.seen, retained: res.targetAds, new: res.new, drops: res.drops, open: res.open, fipeNewPending: res.fipePending.length, below50: res.below50};
  } catch (e) { out(['COLETA FALHOU: processamento (teste) - ' + e.message, resumoColeta]); }
  finally { db.close(); }
} else {
  const p = spawnSync(process.execPath, ['--no-warnings', path.join(ROOT, 'dedupe.js'), entrada], {cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
  const txt = (p.stdout ?? '').trim();
  try { r = JSON.parse(txt.slice(txt.indexOf('{'))); } catch { out(['COLETA FALHOU: processamento local - ' + ((p.stderr ?? '').trim().split(/[\r\n]+/).pop() || 'saida ilegivel'), resumoColeta, 'Arquivo: ' + entrada]); }
}

if (r.status !== 'collected' || r.stop) out(['COLETA FALHOU: processamento terminou com status ' + r.status + (r.stop ? ' - ' + r.stop.message : ''), resumoColeta]);
out([
  'COLETA OK' + (teste ? ' (TESTE: nada foi gravado)' : ''),
  resumoColeta,
  'Retidos: ' + r.retained + ' | novos: ' + r.new + ' | baixas de preco: ' + r.drops.length + ' | sem FIPE nova: ' + r.fipeNewPending + ' | abaixo de 50% da FIPE: ' + r.below50.length,
  'Para abrir hoje (' + r.open.length + '):',
  ...r.open.map(a => '- ' + a.id + ' | ' + a.city + '/' + a.state + ' | R$ ' + a.price + ' | ' + a.percent + '% FIPE | ' + a.url),
  teste ? null : 'Dados completos: output/resumo-processamento.json | arquivo da coleta: ' + entrada
]);
