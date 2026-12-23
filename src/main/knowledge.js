// Offline search over the bundled Roblox notes (BM25 with field weights) plus access to ready-made modules.
import fs from 'node:fs';
import path from 'node:path';

const STOP = new Set(('a an and are as at be but by can do does for from get has have how i if in into is it its just me my need not of on ' +
  'or our out so some that the their them then there these they this to too up us want was we what when where which while who why will with would you your ' +
  'should make made using use every each after before over game roblox player players').split(' '));

export function stem(w) {
  if (w.length > 5 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.length > 3 && w.at(-1) === w.at(-2) && !/[sl]/.test(w.at(-1))) w = w.slice(0, -1);
  return w;
}
export function tokens(text) {
  const out = [];
  for (const raw of text.match(/[A-Za-z][A-Za-z0-9]*|\d+/g) ?? []) {
    const low = raw.toLowerCase();
    if (low.length > 1 && !STOP.has(low)) out.push(stem(low));
    // DataStoreService also matches "data store"
    const parts = raw.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g);
    if (parts?.length > 1) for (const p of parts) if (p.length > 2 && !STOP.has(p.toLowerCase())) out.push(stem(p.toLowerCase()));
  }
  return out;
}

const WEIGHT = { title: 7, tags: 3, tldr: 3, heads: 2.5, body: 1 };
const K1 = 1.4, B = 0.6;

function parseNote(root, file, pack) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const rel = path.relative(root, file).split(path.sep).join('/');
  const front = text.match(/^---\n([\s\S]*?)\n---\n/);
  let title = path.basename(file, '.md');
  const parent = path.basename(path.dirname(file));
  if (title === 'SKILL') title = 'Guide: ' + parent;
  if (pack) title = `${pack}: ${path.basename(file, '.md') === 'SKILL' ? 'Guide' : [...rel.split('/').slice(1, -1).filter(d => !/^(references?|docs)$/.test(d)), title.replace(/[-_]+/g, ' ')].join(' / ')}`;
  const tldr = text.match(/<!-- tldr:start -->([\s\S]*?)<!-- tldr:end -->/)?.[1]
    .split('\n').map(l => l.replace(/^>\s?/, '')).filter(l => l.startsWith('- ')).join('\n') ?? '';
  const content = text.slice(front?.[0].length ?? 0)
    .replace(/<!-- tldr:start -->[\s\S]*?<!-- tldr:end -->/, '')
    .replace(/## Connected notes[\s\S]*$/, '').trim();
  return {
    title, rel, tldr, content,
    tags: front?.[1].match(/tags:\s*\[(.*?)\]/)?.[1] ?? '',
    section: pack ? 'Pack: ' + pack : rel.startsWith('community/') ? rel.split('/')[1] : rel.startsWith('skills/') ? 'Guides' : (rel.split('/')[1]?.endsWith('.md') ? 'Overview' : rel.split('/')[1]).replace(/^\d+ /, ''),
    heads: [...content.matchAll(/^##+ (.+)$/gm)].map(m => m[1]),
  };
}

export class Knowledge {
  constructor(root, packs = null) { this.root = root; this.packs = packs; this.notes = []; this.symptoms = []; this.postings = new Map(); this.byTitle = new Map(); }

  load() { return (this.loading ??= this.#load()); }
  /** Reads everything again after a pack was added or removed. The old index answers until the new one is ready. */
  async reload() { const k = await new Knowledge(this.root, this.packs).load(); for (const f of ['notes', 'symptoms', 'postings', 'byTitle', 'avg']) this[f] = k[f]; this.sdf = null; }

  async #load() {
    const files = []; let pack;
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith('.md') && !/^(LICENSE|ATTRIBUTION)\.md$/.test(e.name)) files.push([p, pack]);
    } };
    if (!fs.existsSync(this.root)) throw new Error('The knowledge folder is missing. Run: npm run knowledge');
    walk(this.root);
    for (const r of this.packs?.roots() ?? []) { pack = r; walk(r.dir); }
    let total = 0;
    for (let i = 0; i < files.length; i++) {
      const [file, from] = files[i], n = parseNote(from?.dir ?? this.root, file, from?.name);
      if (!from && n.title === 'SYMPTOMS') { this.#symptoms(n.content); continue; }
      const id = this.notes.length, tf = new Map();
      let len = 0;
      for (const [f, text] of [['title', n.title], ['tags', n.tags], ['tldr', n.tldr], ['heads', n.heads.join(' ')], ['body', n.content]]) {
        for (const t of tokens(text)) { tf.set(t, (tf.get(t) ?? 0) + WEIGHT[f]); len++; }
      }
      for (const [t, c] of tf) { let p = this.postings.get(t); if (!p) this.postings.set(t, p = []); p.push(id, c); }
      n.len = len; total += len;
      this.notes.push(n);
      if (!this.byTitle.has(n.title.toLowerCase())) this.byTitle.set(n.title.toLowerCase(), n);
      if (i % 30 === 29) await new Promise(r => setImmediate(r)); // keep the window responsive
    }
    this.avg = total / this.notes.length;
    return this;
  }

  #symptoms(text) {
    let area = '';
    for (const line of text.split('\n')) {
      if (line.startsWith('## ')) area = line.slice(3);
      const p = line.startsWith('- ') ? line.slice(2).split(' | ') : [];
      if (p.length >= 4) this.symptoms.push({ area, symptom: p[0], cause: p[1], fix: p[2], notes: [...p[3].matchAll(/\[\[(.+?)\]\]/g)].map(m => m[1]), t: new Set(tokens(p[0])), all: new Set(tokens(p.join(' '))) });
    }
  }

  search(query, limit = 5) {
    const q = [...new Set(tokens(query))], N = this.notes.length, score = new Map(), hits = new Map();
    for (const t of q) {
      const p = this.postings.get(t); if (!p) continue;
      const df = p.length / 2, idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (let i = 0; i < p.length; i += 2) {
        const c = p[i + 1], norm = K1 * (1 - B + B * this.notes[p[i]].len / this.avg);
        score.set(p[i], (score.get(p[i]) ?? 0) + idf * c * (K1 + 1) / (c + norm));
        hits.set(p[i], (hits.get(p[i]) ?? 0) + 1);
      }
    }
    // A matching symptom is strong evidence for the notes it points to.
    for (const [i, s] of this.findSymptoms(query, 4).entries()) for (const title of s.notes.slice(0, 2)) {
      const n = this.byTitle.get(title.toLowerCase()); if (!n) continue;
      const id = this.notes.indexOf(n);
      score.set(id, (score.get(id) ?? 0) + s.score * (0.9 - i * 0.15));
    }
    return [...score].map(([id, s]) => [id, s * (0.7 + 0.3 * (hits.get(id) ?? 0) / Math.max(1, q.length))])
      .sort((a, b) => b[1] - a[1]).slice(0, limit)
      .map(([id, s]) => { const { title, rel, section, tldr, heads } = this.notes[id]; return { title, rel, section, tldr, heads, score: +s.toFixed(2) }; });
  }

  findSymptoms(query, limit = 3) {
    const q = [...new Set(tokens(query))];
    const N = this.symptoms.length;
    this.sdf ??= (() => { const m = new Map(); for (const s of this.symptoms) for (const t of s.all) m.set(t, (m.get(t) ?? 0) + 1); return m; })();
    return this.symptoms.map(s => {
      let score = 0, n = 0;
      for (const t of q) if (s.all.has(t)) { score += Math.log(1 + N / this.sdf.get(t)) * (s.t.has(t) ? 1.5 : 0.7); n++; }
      return { area: s.area, symptom: s.symptom, cause: s.cause, fix: s.fix, notes: s.notes, score: n >= 2 ? score : 0 };
    }).filter(s => s.score > 6).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  read(title, heading) {
    const n = this.byTitle.get(String(title).trim().toLowerCase());
    if (!n) return null;
    if (!heading) return { ...n, text: n.content };
    const want = new Set(tokens(heading)), parts = n.content.split(/^(?=## )/m);
    let best = null, top = 0;
    for (const p of parts) {
      const h = tokens(p.split('\n')[0]); let s = 0;
      for (const t of h) if (want.has(t)) s++;
      s /= Math.sqrt(h.length || 1);
      if (s > top) { top = s; best = p; }
    }
    return { ...n, text: best };
  }

  sections() {
    const m = new Map();
    for (const n of this.notes) { if (!m.has(n.section)) m.set(n.section, []); m.get(n.section).push(n.title); }
    return [...m].map(([name, titles]) => ({ name, titles: titles.sort() })).sort((a, b) => a.name.localeCompare(b.name));
  }
}

// ---- Ready-made modules -------------------------------------------------------------------------

const DEPS = {
  PlayerData: ['Signal', 'Janitor', 'RateLimit', 'Net'],
  Policy: ['PlayerData'], Currency: ['PlayerData'], Inventory: ['PlayerData', 'Policy'], Rewards: ['Currency', 'Inventory'],
  Receipts: ['PlayerData', 'Rewards', 'Policy'], Shop: ['Receipts', 'Currency', 'Inventory'], EggHatch: ['Currency', 'Inventory', 'Policy', 'Odds'],
  Codes: ['Rewards'], DailyRewards: ['Rewards'], Rebirth: ['Currency'], Quests: ['Rewards'], Leaderboard: ['PlayerData'],
};
const BASE = ['Signal', 'Janitor', 'RateLimit', 'Net', 'Odds', 'Feedback', 'LihFolkConfig', 'LihFolkSecrets'];
const PLACE = {
  Shared: ['ReplicatedStorage', 'LihFolk'], Server: ['ServerScriptService', 'LihFolk'],
  LihFolkConfig: ['ReplicatedStorage'], LihFolkSecrets: ['ServerStorage'],
};

export class Modules {
  constructor(root) { this.src = path.join(root, 'skills/lihfolk-systems/src'); this.examples = path.join(root, 'skills/lihfolk-systems/examples'); }
  list() { return Object.keys(DEPS); }
  /** The files needed for the requested systems, dependencies included, with where each one goes. */
  resolve(names) {
    const need = new Set(BASE);
    const add = n => { if (!DEPS[n]) throw new Error(`Unknown system "${n}". Available: ${this.list().join(', ')}`); if (!need.has(n)) { need.add(n); DEPS[n].forEach(d => DEPS[d] ? add(d) : need.add(d)); } };
    names.forEach(add);
    return [...need].map(name => {
      const dir = ['Shared', 'Server', 'Config'].find(d => fs.existsSync(path.join(this.src, d, name + '.luau')));
      return { name, path: PLACE[name] ?? PLACE[dir], source: fs.readFileSync(path.join(this.src, dir, name + '.luau'), 'utf8').replace(/\r\n/g, '\n') };
    });
  }
  example(name) {
    return ['server', 'client'].map(k => path.join(this.examples, `${name}.${k}.luau`)).filter(p => fs.existsSync(p))
      .map(p => `-- ${path.basename(p)}\n${fs.readFileSync(p, 'utf8')}`).join('\n\n');
  }
}

/** Wraps text in a Luau long string that cannot be closed early by its content. */
export function luauString(s) {
  let eq = '=';
  while (s.includes(']' + eq + ']') || s.endsWith(']' + eq)) eq += '=';
  return `[${eq}[\n${s}]${eq}]`;
}
