// Client for Roblox's own Studio MCP server, which ships with Roblox Studio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export function findStudioServer() {
  if (process.platform === 'darwin') {
    const c = ['/Applications', path.join(os.homedir(), 'Applications')].map(d => path.join(d, 'RobloxStudio.app/Contents/MacOS/StudioMCP'));
    return c.find(p => fs.existsSync(p)) ?? null;
  }
  if (process.platform !== 'win32') return null;
  const root = path.join(process.env.LOCALAPPDATA ?? '', 'Roblox', 'Versions');
  if (!fs.existsSync(root)) return null;
  return fs.readdirSync(root).map(d => path.join(root, d, 'StudioMCP.exe')).filter(p => fs.existsSync(p))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
}

export const textOf = r => (r?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');

export class Studio extends EventEmitter {
  constructor() { super(); this.state = { installed: true, connected: false, studios: [], selected: null }; this.tools = []; this.reserved = new Set(); }

  start() { this.stopped = false; this.#tick(); }
  async stop() { this.stopped = true; clearTimeout(this.timer); await this.client?.close().catch(() => {}); }

  async #tick() {
    try { await this.refresh(); } catch { this.#set({ connected: false, studios: [], selected: null }); }
    if (!this.stopped) this.timer = setTimeout(() => this.#tick(), this.state.studios.length ? 6000 : 3000);
  }

  #set(patch) {
    const next = { ...this.state, ...patch };
    if (JSON.stringify(next) !== JSON.stringify(this.state)) { this.state = next; this.emit('state', next); }
  }

  connect() { return (this.connecting ??= this.#connect().catch(e => { this.connecting = null; throw e; })); }
  async #connect() {
    const command = findStudioServer();
    if (!command) { this.#set({ installed: false }); throw new Error('Roblox Studio was not found on this computer.'); }
    const client = new Client({ name: 'foregpt', version: '0.1.0' });
    client.onclose = () => { this.client = null; this.connecting = null; };
    await client.connect(new StdioClientTransport({ command, args: [], stderr: 'ignore' }));
    this.client = client;
    this.tools = (await client.listTools()).tools;
    this.#set({ installed: true, connected: true });
    return client;
  }

  async refresh() {
    const c = await this.connect();
    const r = await c.callTool({ name: 'list_roblox_studios', arguments: {} }, undefined, { timeout: 15000 });
    let studios = [];
    try { studios = JSON.parse(textOf(r)).studios ?? []; } catch { /* no Studio open */ }
    // Windows the auto creator works in are marked, and never become the user's window by themselves.
    studios = studios.map(s => ({ id: s.id, name: s.name, mode: s.mode, ...(this.reserved.has(s.id) && { auto: true }) }));
    const free = studios.filter(s => !s.auto);
    const selected = free.some(s => s.id === this.state.selected) ? this.state.selected : (free.length === 1 ? free[0].id : null);
    this.#set({ connected: true, studios, selected });
    return this.state;
  }

  select(id) { if (this.state.studios.some(s => s.id === id && !s.auto)) this.#set({ selected: id }); }

  reserve(id) { this.reserved.add(id); this.#set({ studios: this.state.studios.map(s => s.id === id ? { ...s, auto: true } : s), selected: this.state.selected === id ? null : this.state.selected }); }
  release(id) { this.reserved.delete(id); this.#set({ studios: this.state.studios.map(({ auto, ...s }) => s.id === id ? s : auto ? { ...s, auto } : s) }); }

  /** Starts one more Studio window on its start page and waits until it can be used. */
  async openWindow(signal, wait = 180000) {
    const server = findStudioServer(); if (!server) throw new Error('Roblox Studio was not found on this computer.');
    await this.refresh(); const before = new Set(this.state.studios.map(s => s.id));
    const exe = path.join(path.dirname(server), process.platform === 'win32' ? 'RobloxStudioBeta.exe' : 'RobloxStudio');
    const child = spawn(exe, [], { detached: true, stdio: 'ignore' }); let failed; child.on('error', e => { failed = e; }); child.unref(); this.lastPid = child.pid;
    for (const end = Date.now() + wait; Date.now() < end;) {
      await new Promise(r => setTimeout(r, 2000));
      if (signal?.aborted) throw new Error('Stopped.');
      if (failed) throw new Error(`Roblox Studio could not start (${failed.message}).`);
      await this.refresh().catch(() => {});
      const fresh = this.state.studios.find(s => !before.has(s.id)); if (fresh) return fresh.id;
    }
    throw new Error('A new Studio window opened but did not connect. Sign in to Studio, and check that the Studio MCP server is on in its Assistant settings.');
  }

  /** Every call goes to one fixed Studio window, so work can never land in a different open place. */
  async call(name, args = {}, studioId = this.state.selected, timeout = 280000) {
    if (!studioId) throw new Error(this.state.studios.length > 1 ? 'Several Studio windows are open. Ask the user to pick one in the top bar.' : 'Roblox Studio is not open. Ask the user to open their place in Studio.');
    const c = await this.connect();
    return c.callTool({ name, arguments: { ...args, studio_id: studioId } }, undefined, { timeout });
  }
}
