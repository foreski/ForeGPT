// Extra knowledge packs the user adds from their own zip files or folders. They stay on this computer and are never bundled.
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

const TEXT = /\.(md|txt|luau|lua|json)$/i, IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const MAX_FILES = 20000, MAX_BYTES = 600e6, MAX_FILE = 30e6, MAX_JSON = 100e3; // small data files hold asset ids and settings, big ones are 3D data
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
// Scripts, programs and 3D files are left out: ForeGPT cannot run them.
const tooBig = (name, size) => size > (/\.json$/i.test(name) ? MAX_JSON : MAX_FILE);
export const wanted = name => (TEXT.test(name) || IMAGE.test(name) || /(^|\/)licen[sc]e$/i.test(name)) && !/(^|\/)(\.|__pycache__|__MACOSX|node_modules)/.test(name);

function safeName(raw) {
  const name = raw.replaceAll('\\', '/').replace(/^\.\//, '');
  if (name.startsWith('/') || name.split('/').some(s => s === '..' || /[<>:"|?*\x00-\x1f]/.test(s) || /[. ]$/.test(s))) throw new Error(`This pack has an unsafe file name: ${raw.slice(0, 80)}`);
  return name;
}

function fromZip(file) {
  const names = new Map(); let bytes = 0;
  const out = unzipSync(fs.readFileSync(file), { filter: f => {
    if (f.name.endsWith('/') || f.name.endsWith('\\')) return false;
    const name = safeName(f.name);
    if (!wanted(name) || tooBig(name, f.originalSize)) return false;
    bytes += f.originalSize;
    if (names.size >= MAX_FILES || bytes > MAX_BYTES) throw new Error('This pack is too big.');
    names.set(f.name, name); return true;
  } });
  return Object.entries(out).map(([n, data]) => [names.get(n), () => data]);
}
function fromFolder(root) {
  const out = []; let bytes = 0;
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!/^(\.|__pycache__|node_modules)/.test(e.name)) walk(p); continue; }
    const name = path.relative(root, p).split(path.sep).join('/');
    if (!e.isFile() || !wanted(name)) continue;
    const { size } = fs.statSync(p); if (tooBig(name, size)) continue;
    bytes += size; if (out.length >= MAX_FILES || bytes > MAX_BYTES) throw new Error('This folder is too big for a pack.');
    out.push([name, () => fs.readFileSync(p)]);
  } };
  walk(root); return out;
}

export class Packs {
  constructor(root) { this.root = root; }
  #dir(id) { if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Error('Bad pack name'); return path.join(this.root, id); }

  list() {
    if (!fs.existsSync(this.root)) return [];
    return fs.readdirSync(this.root).flatMap(id => { try { return [{ id, ...JSON.parse(fs.readFileSync(path.join(this.root, id, 'pack.json'), 'utf8')) }]; } catch { return []; } })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Adds a zip or folder. Adding the same pack again replaces the old copy. */
  add(source) {
    const isDir = fs.statSync(source).isDirectory(), files = isDir ? fromFolder(source) : fromZip(source);
    if (!files.length) throw new Error('There is nothing in this pack that ForeGPT can use. It reads notes, Luau and pictures.');
    const skill = files.find(([n]) => /(^|\/)SKILL\.md$/.test(n) && n.split('/').length <= 2);
    const base = path.basename(source).replace(/\.zip$/i, '');
    const name = (skill && Buffer.from(skill[1]()).toString('utf8').match(/^name:\s*["']?([\w -]{2,60})/m)?.[1] || base).replace(/[-_]+/g, ' ').replace(/ \d+$/, '').trim().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\bUi\b/g, 'UI');
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'pack';
    const dir = this.#dir(id), tmp = dir + '.new';
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const [n, read] of files) { const p = path.join(tmp, 'files', n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, read()); }
    const first = files[0][0].split('/')[0] + '/', top = skill ? skill[0].replace(/SKILL\.md$/, '') : files.every(([n]) => n.startsWith(first)) ? first : ''; // a licence deeper down covers only part of the pack
    const count = re => files.filter(([n]) => re.test(n)).length;
    const info = { name, notes: count(/\.md$/i), code: count(/\.luau?$/i), pictures: count(IMAGE), license: files.find(([n]) => /^licen[sc]e[^/]*$/i.test(n.slice(top.length)) && n.startsWith(top))?.[0] ?? null, added: Date.now() };
    fs.writeFileSync(path.join(tmp, 'pack.json'), JSON.stringify(info, null, 2));
    fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
    this.index = null;
    return { id, ...info };
  }
  remove(id) { fs.rmSync(this.#dir(id), { recursive: true, force: true }); this.index = null; }

  /** Folders for the note search, each with the pack's name. */
  roots() { return this.list().map(p => ({ dir: path.join(this.root, p.id, 'files'), name: p.name })); }

  files() {
    return (this.index ??= this.list().flatMap(p => { const base = path.join(this.root, p.id, 'files'); return fs.readdirSync(base, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
      .map(e => `${p.id}/${path.relative(base, path.join(e.parentPath, e.name)).split(path.sep).join('/')}`); }));
  }
  find(query, limit = 40) {
    const words = String(query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return this.files().map(f => { const l = f.toLowerCase(), base = l.slice(l.lastIndexOf('/') + 1); return [f, words.reduce((s, w) => s + (base.includes(w) ? 2 : l.includes(w) ? 1 : 0), 0) - f.length / 1000]; })
      .filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([f]) => f);
  }
  /** Turns "pack/file" into a real path. Only files that are in the index exist here. */
  path(file) {
    if (!this.files().includes(file)) throw new Error(`No pack file is called "${String(file).slice(0, 120)}". Closest: ${this.find(file, 5).join(' ; ') || 'none'}`);
    const [id, ...rest] = file.split('/'); return path.join(this.root, id, 'files', ...rest);
  }
  text(file) { if (!TEXT.test(file)) throw new Error('That file is not text.'); return fs.readFileSync(this.path(file), 'utf8').replace(/\r\n/g, '\n'); }
  luau(file) { if (!/\.luau?$/i.test(file)) throw new Error(`${file} is not a Luau file.`); return this.text(file); }
  image(file) {
    const mimeType = MIME[file.split('.').pop().toLowerCase()], p = this.path(file); if (!mimeType) throw new Error('That file is not a picture.');
    if (fs.statSync(p).size > 3.5e6) throw new Error('That picture is too big to look at.');
    return { data: fs.readFileSync(p).toString('base64'), mimeType, path: p };
  }
}
