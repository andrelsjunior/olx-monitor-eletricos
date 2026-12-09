// Junta os arquivos olx-lote-*.json que o extrator (extrair-cartoes-download.js) salvou
// na pasta Downloads do OpenBot (~/OpenBot/Downloads, ou OLX_DOWNLOADS) e gera a entrada do dedupe.js. Não acessa a OLX.
// Uso: node juntar-lotes.mjs            -> grava entrada\entrada-<data>.json e move os lotes para entrada\lotes-<data>\
//      node juntar-lotes.mjs --manter   -> não move os lotes
import {readdirSync, readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DOWN = process.env.OLX_DOWNLOADS || path.join(os.homedir(), 'OpenBot', 'Downloads');
const manter = process.argv.includes('--manter');

const files = readdirSync(DOWN).filter(f => /^olx-lote-.+\.json$/.test(f)).sort();
if (!files.length) { console.error('ERRO: nenhum arquivo olx-lote-*.json em ' + DOWN); process.exit(2); }

const runs = new Map();
for (const f of files) {
  const m = f.match(/^olx-lote-(.+?)-(p(\d+)-(\d+)|fim)\.json$/);
  if (!m) { console.error('ERRO: nome inesperado ' + f); process.exit(2); }
  const run = runs.get(m[1]) ?? {parts: new Map(), fim: null, files: []};
  run.files.push(f);
  const data = JSON.parse(readFileSync(path.join(DOWN, f), 'utf8'));
  if (m[2] === 'fim') run.fim = data;
  else {
    const page = Number(m[3]);
    const list = run.parts.get(page) ?? [];
    list.push(data);
    run.parts.set(page, list);
  }
  runs.set(m[1], run);
}

const batches = [];
for (const [id, run] of runs) {
  if (!run.fim) { console.error('ERRO: lote ' + id + ' sem arquivo -fim (execução interrompida).'); process.exit(3); }
  const pages = [];
  for (const [page, parts] of [...run.parts].sort((a, b) => a[0] - b[0])) {
    parts.sort((a, b) => a.part - b.part);
    if (parts.length !== parts[0].parts || parts.some((p, i) => p.part !== i)) { console.error('ERRO: página ' + page + ' do lote ' + id + ' com partes faltando.'); process.exit(3); }
    const {part, parts: _n, ...base} = parts[0];
    pages.push({...base, cards: parts.flatMap(p => p.cards)});
  }
  batches.push({seenAt: run.fim.seenAt, startUrl: run.fim.startUrl, pages, stop: run.fim.stop, next: run.fim.next, complete: run.fim.complete});
}
batches.sort((a, b) => a.seenAt.localeCompare(b.seenAt));

const runId = batches[0].seenAt;
const stamp = runId.replace(/[:.]/g, '-');
const outDir = path.join(ROOT, 'entrada');
mkdirSync(outDir, {recursive: true});
const out = path.join(outDir, 'entrada-' + stamp + '.json');
writeFileSync(out, JSON.stringify({runId, batches}));

if (!manter) {
  const arch = path.join(outDir, 'lotes-' + stamp);
  mkdirSync(arch, {recursive: true});
  for (const run of runs.values()) for (const f of run.files) renameSync(path.join(DOWN, f), path.join(arch, f));
}

const cards = batches.reduce((s, b) => s + b.pages.reduce((t, p) => t + p.cards.length, 0), 0);
const pagesRead = batches.flatMap(b => b.pages.map(p => p.page));
const stop = batches.find(b => b.stop)?.stop ?? null;
console.log(JSON.stringify({arquivo: out, lotes: batches.length, paginas: pagesRead.length, cartoes: cards, total: batches[0].pages[0]?.total ?? null, completo: batches.some(b => b.complete) && !stop, stop}));
