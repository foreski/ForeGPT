// Claude accounts. Every account keeps its own sign-in in its own config folder.
// When one runs out of usage, ForeGPT can move to the next one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { claudeBinary, claudeStatus, claudeUsage } from './agents.js';

const DEFAULT_ID = 'default', LIMITED_MS = 5 * 3600000;
const defaultAccount = { id: DEFAULT_ID, label: "This computer's Claude sign-in", dir: null };

/** Opens a script in its own window on Windows. The title must stay in quotes: without them, `start` runs the title as a program. */
export function openWindow(title, file, { cwd } = {}) {
  return spawn('cmd.exe', ['/d', '/s', '/c', `"start "${title.replace(/[^\w -]/g, '')}" "${file}""`], { cwd, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
}

export class Accounts {
  constructor({ root, now = Date.now, readStatus = claudeStatus, readUsage = claudeUsage }) {
    Object.assign(this, { root, now, readStatus, readUsage });
    this.file = path.join(root, 'accounts.json');
    this.box = path.join(root, 'claude-accounts');
  }
  #read() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { current: d.current ?? DEFAULT_ID, items: Array.isArray(d.items) ? d.items : [], limited: d.limited && typeof d.limited === 'object' ? d.limited : {} };
    } catch { return { current: DEFAULT_ID, items: [], limited: {} }; }
  }
  #write(d) {
    fs.mkdirSync(this.root, { recursive: true });
    const t = this.file + '.tmp';
    fs.writeFileSync(t, JSON.stringify(d, null, 2));
    fs.renameSync(t, this.file);
  }
  #all(d) {
    return [defaultAccount, ...d.items].map(a => ({ ...a, current: a.id === d.current, limited: (d.limited[a.id] ?? 0) > this.now() }));
  }
  list() { return this.#all(this.#read()); }
  current() { const d = this.#read(), all = this.#all(d); return all.find(a => a.current) ?? all[0]; }
  use(id) {
    const d = this.#read();
    if (id !== DEFAULT_ID && !d.items.some(a => a.id === id)) throw new Error('That account is not in the list.');
    d.current = id; this.#write(d);
    return this.list();
  }
  add(label) {
    const d = this.#read(), id = 'a' + this.now().toString(36) + Math.random().toString(36).slice(2, 6), dir = path.join(this.box, id);
    fs.mkdirSync(dir, { recursive: true });
    const name = String(label ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || `Claude account ${d.items.length + 2}`;
    d.items.push({ id, label: name, dir });
    this.#write(d);
    return { id, label: name, dir };
  }
  remove(id) {
    const d = this.#read(), a = d.items.find(x => x.id === id);
    if (!a) throw new Error('The first account belongs to this computer and cannot be removed here.');
    d.items = d.items.filter(x => x.id !== id);
    if (d.current === id) d.current = DEFAULT_ID;
    delete d.limited[id];
    this.#write(d);
    try { fs.rmSync(a.dir, { recursive: true, force: true }); } catch { /* already gone */ }
    return this.list();
  }
  async statuses() {
    const all = await Promise.all(this.list().map(async a => { const s = await this.readStatus(null, a.dir); return { ...a, ready: s.ready, text: s.text, email: s.email ?? '', who: s.who ?? '' }; }));
    // The browser often signs in the first account again. Two entries for one account share one limit, so say so.
    return all.map(({ who, ...a }, i) => ({ ...a, same: who ? all.slice(0, i).find(b => b.who === who)?.label ?? '' : '' }));
  }

  /** Every account with how much of its session and weekly limit is used. */
  async usage() {
    const seen = await Promise.all((await this.statuses()).map(async a => ({ ...a, usage: a.ready ? await this.readUsage(a.dir) : { windows: [], text: '' } })));
    for (const a of seen) this.noteUsage(a.id, a.usage.windows);
    const now = this.list(); // read again, because an account can be switched while this was loading
    return now.map(a => { const s = seen.find(x => x.id === a.id); return { ...a, ready: s?.ready ?? false, text: s?.text ?? '', usage: s?.usage ?? { windows: [], text: '' } }; });
  }
  /** Real numbers beat the five-hour guess: a full account is skipped until its limit resets, and one with room is used again. */
  noteUsage(id, windows) {
    const main = windows.filter(w => w.id === 'session' || w.id === 'week'); if (!main.length) return;
    const d = this.#read(), until = Math.max(0, ...main.filter(w => w.used >= 100 && w.resets > this.now()).map(w => w.resets));
    if (until) d.limited[id] = until;
    else if (d.limited[id] && main.length === 2 && windows.every(w => w.used < 100)) delete d.limited[id];
    else return;
    this.#write(d);
  }

  /** Runs `claude auth login` in its own window, with this account's config folder. */
  signIn(id) {
    const a = this.list().find(x => x.id === id);
    if (!a) throw new Error('That account is not in the list.');
    const bin = claudeBinary();
    if (!bin || !fs.existsSync(bin)) throw new Error('Claude is missing from this install.');
    if (process.platform === 'win32' && bin.length >= 260) throw new Error('This folder path is too long for Windows. Move ForeGPT somewhere shorter');
    const dir = a.dir ?? path.join(os.homedir(), '.claude');
    if (process.platform !== 'win32') throw new Error(`Sign in from a terminal: CLAUDE_CONFIG_DIR="${dir}" "${bin}" auth login`);
    const safe = a.label.replace(/[^\w -]/g, '');
    const run = path.join(os.tmpdir(), `foregpt-signin-${a.id}.cmd`);
    const lines = ['@echo off', `title ForeGPT Claude sign-in: ${safe}`, ...(a.dir ? [`set "CLAUDE_CONFIG_DIR=${a.dir}"`] : []), 'echo Your browser will open so you can sign in to Claude.', ...(a.dir ? ['echo If it shows your first account, switch to the other account there before you allow it.'] : []), 'echo.', `"${bin}" auth login`, 'echo.', 'echo You can close this window now.', 'pause'];
    fs.writeFileSync(run, lines.join('\r\n') + '\r\n');
    openWindow('ForeGPT Claude sign-in', run).on('error', () => {}).unref();
    return true;
  }

  /** The account to use now: the current one, or the next one with usage left if the current one is used up. */
  pick() {
    const d = this.#read(), all = this.#all(d), cur = all.find(a => a.current) ?? all[0];
    if (!cur.limited) return cur;
    const next = all.find(a => !a.limited && a.id !== cur.id);
    if (next) { d.current = next.id; this.#write(d); return all.find(a => a.id === next.id); }
    return cur;
  }

  /** Marks an account as used up for now, then moves to the next one with usage left. Returns null when there is none. */
  markLimitedAndNext(id) {
    const d = this.#read(), t = this.now();
    d.limited = { ...d.limited, [id]: t + LIMITED_MS };
    for (const [k, v] of Object.entries(d.limited)) if (v <= t) delete d.limited[k];
    const next = this.#all(d).find(a => a.id !== id && !a.limited);
    if (next) d.current = next.id;
    this.#write(d);
    return next ?? null;
  }
}
