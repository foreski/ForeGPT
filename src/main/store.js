// Everything about a game stays in one folder on this computer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
function writeJson(p, v) { const t = p + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 2)); fs.renameSync(t, p); }

export class Store {
  constructor(root) { this.root = root; this.games = path.join(root, 'games'); fs.mkdirSync(this.games, { recursive: true }); }
  dir(id) { if (!/^[a-f0-9]{12}$/.test(id)) throw new Error('Bad game id'); return path.join(this.games, id); }

  settings() {
    return { provider: 'claude', claudeAuth: 'signin', claudeModel: 'claude-sonnet-5-6', codexModel: '', helpers: false, spend: 'balanced', care: 'risky', theme: 'system', saver: true, autoPublish: false, autoPasses: false, autoImprove: false, autoAtOnce: 1, autoPerDay: 2, autoBudget: 50, autoMaxPrice: 199, autoHint: '', autoModel: '', autoSwitch: true, autoUpdate: true, effort: 'medium', ultra: false, ...readJson(path.join(this.root, 'settings.json'), {}) };
  }
  saveSettings(patch) {
    const allowed = { provider: ['claude', 'codex'], claudeAuth: ['signin', 'key'], claudeModel: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'], helpers: [true, false], saver: [true, false], spend: ['save', 'balanced', 'best'], care: ['all', 'risky', 'auto', 'full'], autoUpdate: [true, false], effort: ['low', 'medium', 'high', 'xhigh', 'max'], ultra: [true, false], theme: ['system', 'light', 'dark'],
      autoPublish: [true, false], autoPasses: [true, false], autoImprove: [true, false], autoAtOnce: [1, 2, 3], autoPerDay: [1, 2, 3, 5], autoBudget: [20, 50, 100, 0], autoMaxPrice: [49, 99, 199, 499], autoSwitch: [true, false], autoModel: ['mix', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'] };
    const next = this.settings();
    for (const [k, v] of Object.entries(patch)) if (allowed[k]?.includes(v)) next[k] = v;
    if (typeof patch.codexModel === 'string' && /^[\w.:-]{0,60}$/.test(patch.codexModel)) next.codexModel = patch.codexModel;
    if (typeof patch.autoHint === 'string') next.autoHint = patch.autoHint.trim().slice(0, 1000);
    writeJson(path.join(this.root, 'settings.json'), next);
    return next;
  }

  list() {
    return fs.readdirSync(this.games).filter(id => /^[a-f0-9]{12}$/.test(id)).map(id => this.game(id)).filter(Boolean).sort((a, b) => b.updated - a.updated);
  }
  game(id) { return readJson(path.join(this.dir(id), 'game.json'), null); }
  create(name) {
    const id = crypto.randomBytes(6).toString('hex'), g = { id, name: clean(name) || 'New game', style: '', created: Date.now(), updated: Date.now(), sessions: {} };
    for (const d of ['shots', 'pictures', 'backups']) fs.mkdirSync(path.join(this.dir(id), d), { recursive: true });
    writeJson(path.join(this.dir(id), 'game.json'), g);
    return g;
  }
  update(id, patch) {
    const g = { ...this.game(id), ...patch, id, updated: Date.now() };
    g.name = clean(g.name) || 'New game';
    writeJson(path.join(this.dir(id), 'game.json'), g);
    return g;
  }
  messages(id) { return readJson(path.join(this.dir(id), 'chat.json'), []); }
  saveMessages(id, m) { writeJson(path.join(this.dir(id), 'chat.json'), m); }
  plan(id) { return readJson(path.join(this.dir(id), 'plan.json'), null); }
  savePlan(id, p) { writeJson(path.join(this.dir(id), 'plan.json'), p); }
  memory(id) { try { return fs.readFileSync(path.join(this.dir(id), 'memory.md'), 'utf8'); } catch { return ''; } }
  remember(id, text) { fs.appendFileSync(path.join(this.dir(id), 'memory.md'), `- ${String(text).replace(/\s+/g, ' ').slice(0, 500)}\n`); }

  saveImage(id, folder, base64, mime) {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mime]; if (!ext) throw new Error('Use a PNG or JPG picture.');
    const name = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(this.dir(id), folder, name), Buffer.from(base64, 'base64'));
    return name;
  }
  saveBackup(id, scripts) { const name = `${Date.now()}.json`; writeJson(path.join(this.dir(id), 'backups', name), scripts); const all = this.backups(id); all.slice(30).forEach(b => fs.rmSync(path.join(this.dir(id), 'backups', b.name))); return name; }
  backups(id) {
    return fs.readdirSync(path.join(this.dir(id), 'backups')).filter(n => /^\d+\.json$/.test(n)).sort().reverse()
      .map(name => ({ name, time: +name.slice(0, -5), count: readJson(path.join(this.dir(id), 'backups', name), []).length }));
  }
  backup(id, name) { if (!/^\d+\.json$/.test(name)) throw new Error('Bad backup name'); return readJson(path.join(this.dir(id), 'backups', name), []); }
}
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
