// Copies the text notes and Luau modules of LihFolk Vault V2 (CC BY 4.0) into resources/knowledge.
// Usage: node scripts/import-knowledge.mjs [path to the vault plugin folder]
// Only notes, skills and Luau source are taken. The separately licensed Asset Pack is never copied.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cache = path.join(os.homedir(), '.claude/plugins/cache/lihfolk/lihfolk');
function newest() {
  if (!fs.existsSync(cache)) return null;
  const v = fs.readdirSync(cache).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  return v && path.join(cache, v);
}
const src = process.argv[2] ?? newest();
if (!src || !fs.existsSync(path.join(src, 'LihFolk Vault V2'))) {
  console.error('Vault not found. Pass its folder: node scripts/import-knowledge.mjs <folder>');
  process.exit(1);
}
const out = path.resolve('resources/knowledge');
for (const d of ['notes', 'skills']) fs.rmSync(path.join(out, d), { recursive: true, force: true }); // community/ is kept

let notes = 0, code = 0;
function copy(from, to, accept) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === '__pycache__') continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copy(a, b, accept);
    else if (accept(e.name, a)) {
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(a, b);
      e.name.endsWith('.md') ? notes++ : code++;
    }
  }
}
// Generated indexes and agent-only files are left out: the app has its own search.
const skip = new Set(['INDEX.md', 'INDEX_SLIM.md', 'ROUTER.md', 'CHANGELOG.md']);
const vault = path.join(src, 'LihFolk Vault V2');
copy(vault, path.join(out, 'notes'), (n, p) => n.endsWith('.md') && !skip.has(n) && !/[\\/]_(tools|templates|data)[\\/]/.test(p));
copy(path.join(src, 'skills'), path.join(out, 'skills'), n => /\.(md|luau|lua)$/.test(n));
fs.copyFileSync(path.join(src, 'LICENSE.md'), path.join(out, 'LICENSE.md'));
const version = JSON.parse(fs.readFileSync(path.join(src, '.claude-plugin/plugin.json'), 'utf8')).version;
fs.writeFileSync(path.join(out, 'ATTRIBUTION.md'), `# Attribution

The notes/ and skills/ folders come from **LihFolk Vault V2** (version ${version}), Copyright (c) 2026 LihFolk,
https://github.com/lihfolk-cy/v2-vault, licensed under Creative Commons Attribution 4.0 International
(https://creativecommons.org/licenses/by/4.0/). See LICENSE.md for third-party material.

Changes: ForeGPT copies the notes, skill guides and Luau modules unmodified, and leaves out images,
3D files, scripts and generated indexes. LihFolk does not endorse ForeGPT.

The community/roblox-dev folder comes from https://github.com/ivar-anon/roblox-dev, MIT License, unmodified;
see community/roblox-dev/LICENSE. Its setup files, tests and translated readme are left out.
`);
fs.writeFileSync(path.join(out, 'source.json'), JSON.stringify({ name: 'LihFolk Vault V2', version, notes, code }, null, 2));
console.log(`Imported ${notes} notes and ${code} Luau files from version ${version}`);
