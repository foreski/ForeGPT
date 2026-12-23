// Measures search quality on a JSONL file of {split, task, expected[]}.
import fs from 'node:fs';
import { Knowledge } from '../src/main/knowledge.js';
const k = new Knowledge('resources/knowledge');
let t = performance.now(); await k.load(); console.log(`${k.notes.length} notes, ${k.symptoms.length} symptoms, loaded in ${Math.round(performance.now() - t)} ms`);
const rows = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(l => JSON.parse(l));
const by = {}; const miss = [];
t = performance.now();
for (const r of rows) {
  const got = k.search(r.task, 5).map(x => x.title), s = (by[r.split] ??= { n: 0, top1: 0, top3: 0, top5: 0 });
  const rank = got.findIndex(x => r.expected.includes(x)); s.n++;
  if (rank === 0) s.top1++; if (rank >= 0 && rank < 3) s.top3++; if (rank >= 0) s.top5++; else if (r.split === 'dev') miss.push([r.task, r.expected[0], got[0]]);
}
console.table(by); console.log(((performance.now() - t) / rows.length).toFixed(1), 'ms per search');
if (process.argv[3]) miss.slice(0, 8).forEach(m => console.log(m.join('\n   ')));
