// Adds every zip in pack-zips/ to packs/, which the app reads when started with "npm start". Another folder to read and another place to put them can be given.
import fs from 'node:fs';
import path from 'node:path';
import { Packs } from '../src/main/packs.js';
const packs = new Packs(path.resolve(process.argv[3] ?? 'packs')), dir = path.resolve(process.argv[2] ?? 'pack-zips');
fs.mkdirSync(packs.root, { recursive: true });
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.zip'))) {
  try { const p = packs.add(path.join(dir, f)); console.log(`${p.name}: ${p.notes} notes, ${p.code} Luau files, ${p.pictures} pictures${p.license ? `, licence in ${p.license}` : ', no overall licence file'}`); }
  catch (e) { console.error(`${f}: ${e.message}`); process.exitCode = 1; }
}
