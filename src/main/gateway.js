// A local MCP endpoint that sits between the AI and Roblox Studio. Every provider goes through the same checks here.
import http from 'node:http';
import crypto from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { allowAlone, changesPlace, decide, describe, isHidden } from './policy.js';
import { collectScripts, writeScriptLuau } from './backup.js';
import { textOf } from './studio.js';
import { unread } from './notes.js';

const say = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const tool = (name, description, properties, required = Object.keys(properties)) => ({ name, description, inputSchema: { type: 'object', properties, required } });

const WORKSHOP = [
  tool('search_notes', 'Search the Roblox notes by task or by what a bug looks like, in plain words. Returns the best notes with their key points, and known causes and fixes for matching bugs.', { query: str('The task or symptom, in plain words') }),
  tool('read_note', 'Read a note by its exact title. Give a heading to get only that section, which is usually enough.', { title: str('Exact note title'), heading: str('Section heading, for example "Common mistakes"') }, ['title']),
  tool('set_plan', 'Write or replace the build plan the user sees. Use 3 to 8 steps.', {
    title: str('Short name for the game or change'), pitch: str('One sentence on what makes it fun'),
    steps: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'object', properties: { title: str('2 to 5 words'), detail: str('What the player can see or do when it is finished') }, required: ['title', 'detail'] } },
  }),
  tool('update_step', 'Mark a plan step as doing, done or todo.', { number: { type: 'integer', minimum: 1 }, status: str('New status', { enum: ['todo', 'doing', 'done'] }) }),
  tool('remember', 'Save one lasting fact about this game for later chats: a decision, a name, a limit, or where something lives.', { fact: str('One sentence') }),
  tool('install_systems', 'Put ready-made, reviewed Luau systems into the place without retyping them. Dependencies come along. Existing scripts with the same name are kept. Available: PlayerData, Policy, Currency, Inventory, Rewards, Receipts, Shop, EggHatch, Codes, DailyRewards, Rebirth, Quests, Leaderboard. They still need a main Script that starts them: see system_example.', { names: { type: 'array', items: { type: 'string' }, minItems: 1 } }),
  tool('system_example', 'Example server and client code that wires up one ready-made system, or "Main" for all of them in the right order.', { name: str('System name or Main') }),
];
const PACK_TOOLS = [
  tool('find_pack_files', 'Find files in the knowledge packs the user added: Luau screens and kits, reference pictures and icons. Matches words in the file name, for example "shop ui luau" or "coin 256px".', { query: str('Words from the file name') }),
  tool('read_pack_file', 'Read one pack file. Pictures are shown to you, so look at the reference pictures before copying a style.', { file: str('Path from find_pack_files'), start: { type: 'integer', minimum: 0, description: 'Character to start from, for long files' } }, ['file']),
  tool('install_pack_scripts', 'Put Luau files from a pack into the place without retyping them. Existing scripts with the same name are kept. A name ending in .client.luau becomes a LocalScript, .server.luau a Script, anything else a ModuleScript.', { files: { type: 'array', minItems: 1, maxItems: 40, items: { type: 'object', properties: { file: str('Path from find_pack_files'), path: { type: 'array', minItems: 2, items: { type: 'string' }, description: 'Where it goes, service first and script name last, for example ["ReplicatedStorage", "ScreenKit"]' } }, required: ['file', 'path'] } } }),
  tool('run_pack_script', 'Run one Luau builder or installer from a pack in Edit mode, for guides that say to paste a file into the command bar. Read it first.', { file: str('Path from find_pack_files') }),
];
export const SCORES = ['works', 'fun', 'clear', 'looks', 'safe'];
const REVIEW_TOOL = tool('submit_review', 'Give your verdict on this game after you have played it. Be strict and honest: 5 is average, 8 is good enough for strangers to enjoy.', {
  ...Object.fromEntries([['works', 'No errors, nothing stuck, the loop can be repeated'], ['fun', 'The loop is worth repeating and there is something to aim for'], ['clear', 'A new player knows what to do in the first minute, on phone too'], ['looks', 'It reads as designed: no floating parts, gaps, clipped text or plain grey boxes'], ['safe', 'The server checks everything, saves cannot be lost, purchases are handled right']].map(([k, d]) => [k, { type: 'integer', minimum: 0, maximum: 10, description: d }])),
  problems: { type: 'array', maxItems: 8, items: { type: 'object', properties: { must: { type: 'boolean', description: 'True if it has to be fixed before players see it' }, text: str('The problem, where it is, and how to fix it') }, required: ['must', 'text'] } },
});
// Long, rarely needed tools are loaded on demand where the AI supports it.
const COMMON = new Set(['search_game_tree', 'script_read', 'script_grep', 'inspect_instance', 'execute_luau', 'multi_edit', 'screen_capture', 'start_stop_play',
  'get_console_output', 'character_navigation', 'user_keyboard_input', 'user_mouse_input', 'get_best_practices']);

const readFirst = a => `Read the required notes first. Call read_note for: ${unread(a).map(t => `"${t}"`).join(', ')}. Then do this again, following them.`;

export function studioTools(tools) {
  return tools.filter(t => !isHidden(t.name)).map(t => {
    const { studio_id, ...properties } = t.inputSchema.properties ?? {};
    return {
      name: t.name,
      description: (t.description ?? '').replace(/\n*Before planning a Roblox system or writing code[\s\S]*$/, '').trim(),
      inputSchema: { ...t.inputSchema, properties, required: (t.inputSchema.required ?? []).filter(r => r !== 'studio_id') },
      _meta: { 'anthropic/alwaysLoad': COMMON.has(t.name) },
    };
  });
}

export class Gateway {
  constructor({ studio, knowledge, modules, store, packs = null, shrink = null, check = null }) { Object.assign(this, { studio, knowledge, modules, store, packs, shrink, check }); this.token = crypto.randomBytes(32).toString('hex'); this.runs = new Map(); }

  async listen() {
    this.http = http.createServer((req, res) => this.#serve(req, res).catch(e => { if (!res.headersSent) res.writeHead(500); res.end(String(e.message)); }));
    this.http.requestTimeout = 0;
    await new Promise((ok, no) => this.http.once('error', no).listen(0, '127.0.0.1', ok));
    this.port = this.http.address().port;
  }
  close() { this.http?.close(); this.http?.closeAllConnections(); }
  url(runId, server) { return `http://127.0.0.1:${this.port}/${runId}/${server}`; }

  async #serve(req, res) {
    const auth = Buffer.from(req.headers.authorization ?? ''), want = Buffer.from('Bearer ' + this.token);
    if (req.headers.host !== `127.0.0.1:${this.port}` || req.headers.origin || auth.length !== want.length || !crypto.timingSafeEqual(auth, want)) { res.writeHead(403).end(); return; }
    const [, runId, name] = req.url.split('/');
    const run = this.runs.get(runId);
    if (!run || !['studio', 'workshop'].includes(name)) { res.writeHead(404).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const server = new Server({ name, version: '0.1.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      if (name === 'studio') await this.studio.connect().catch(() => {});
      return { tools: name === 'studio' ? studioTools(this.studio.tools) : [...WORKSHOP, ...(this.packs?.list().length ? PACK_TOOLS : []), ...(run.auto?.review ? [REVIEW_TOOL] : [])] };
    });
    server.setRequestHandler(CallToolRequestSchema, async r => this.call(run, name, r.params.name, r.params.arguments ?? {}));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }

  async call(run, server, name, args) {
    if (run.ended) return say('This task was stopped by the user.', true);
    const step = run.step({ label: describe(name, args), tool: name, detail: detailOf(name, args) });
    try {
      const r = await (server === 'studio' ? this.#studio(run, name, args, step) : this.#workshop(run, name, args, step));
      for (const c of r.content ?? []) if (c.type === 'image' && server === 'studio') run.shot(c.data, c.mimeType);
      if (name === 'start_stop_play' && !r.isError) { run.playing = !!args.is_start; run.played ||= run.playing; }
      step.finish(r.isError ? (r.declined ? 'declined' : 'failed') : 'ok', r.isError ? textOf(r).slice(0, 600) : undefined);
      return { content: run.saver ? run.saver.pack(name, args, r.content ?? [], { still: !run.playing }) : r.content, isError: r.isError };
    } catch (e) {
      step.finish('failed', String(e.message).slice(0, 600));
      return say(`That did not work: ${e.message}`, true);
    }
  }

  async #permit(run, name, args, step) {
    if (changesPlace(name) && unread(run.auto).length) return { ...say(readFirst(run.auto), true), declined: true };
    const d = decide(name, args, run);
    if (d.action === 'allow') { if (d.full) step?.note?.(`Full Access allowed this. ${d.reasons.join(' ')}`); return null; }
    if (d.action === 'deny') return { ...say(d.reasons.join(' '), true), declined: true };
    if (run.auto) return allowAlone(name, d) ? null : { ...say(`${d.reasons.join(' ')} Nobody is here to approve that in an automatic build, so it is not available. Reach the goal another way, or leave it out and say so.`, true), declined: true };
    if (d.soft && run.trustEdits) return null;
    const reasons = [...d.reasons];
    if (run.care === 'auto' && !d.person && this.check) {
      const v = await this.check({ request: run.request, title: describe(name, args), reasons, detail: detailOf(name, args), signal: run.abort?.signal });
      if (run.ended) return { ...say('This task was stopped by the user.', true), declined: true };
      if (v.allow) { step?.note?.(`Auto Mode allowed this. ${v.why}`); return null; }
      if (v.why) reasons.push(`Auto Mode wants you to decide: ${v.why}`);
    }
    const a = await run.ask({ title: describe(name, args), reasons, detail: detailOf(name, args), soft: !!d.soft });
    if (a === 'all' && d.soft) run.trustEdits = true;
    if (a === 'yes' || a === 'all') return null;
    return { ...say(a === 'timeout' ? 'The user has not answered yet. Stop here, finish what does not need this, and ask them in your reply.' : 'The user said no to this. Do not try another way to do the same thing.', true), declined: true };
  }

  async #writeScripts(run, files) {
    await this.#backup(run);
    const lines = [];
    for (const f of files) {
      if (run.ended) break;
      const r = await this.studio.call('execute_luau', { datamodel_type: 'Edit', code: writeScriptLuau(f.path, f.cls, f.source, { overwrite: false }) }, run.studioId);
      const t = textOf(r); lines.push(`${f.path.join('.')}: ${r.isError ? 'FAILED ' + t.slice(0, 200) : /CREATED|KEPT|SKIPPED[^"]*/.exec(t)?.[0] ?? t.slice(0, 100)}`);
    }
    return lines;
  }

  /** One copy of all scripts is kept before the first change of each message. */
  #backup(run) {
    return (run.backup ??= collectScripts(this.studio, run.studioId).then(s => { if (s.length) this.store.saveBackup(run.gameId, s); }));
  }

  async #studio(run, name, args, step) {
    if (!this.studio.tools.some(t => t.name === name)) return say('There is no tool with that name.', true);
    const no = await this.#permit(run, name, args, step);
    if (no) return no;
    if (run.ended) return say('This task was stopped by the user.', true);
    if (changesPlace(name) && (args.datamodel_type ?? 'Edit') === 'Edit') {
      try { await this.#backup(run); } catch (e) { run.backup = null; return say(`Nothing was changed, because the safety copy of the scripts could not be made (${e.message}). If a playtest is running, stop it first.`, true); }
    }
    return this.studio.call(name, args, run.studioId);
  }

  async #workshop(run, name, a, step) {
    switch (name) {
      case 'search_notes': {
        await this.knowledge.load();
        const q = String(a.query ?? ''), notes = this.knowledge.search(q, 4), bugs = this.knowledge.findSymptoms(q, 2);
        const out = notes.map(n => `## ${n.title}\n${n.tldr || 'Sections: ' + n.heads.slice(0, 8).join('; ')}`);
        if (bugs.length) out.unshift('## Known problems that look like this\n' + bugs.map(b => `- ${b.symptom}\n  Cause: ${b.cause}\n  Fix: ${b.fix}\n  Notes: ${b.notes.join('; ')}`).join('\n'));
        return say(out.join('\n\n') || 'No note matches. Use get_best_practices for the Roblox docs.');
      }
      case 'read_note': {
        await this.knowledge.load();
        const n = this.knowledge.read(a.title, a.heading);
        if (!n) return say(`No note has that title. Closest: ${this.knowledge.search(a.title, 3).map(x => x.title).join('; ')}`, true);
        if (!n.text) return say(`No section matches. Sections: ${n.heads.join('; ')}`, true);
        run.used(n.title); run.auto?.read?.add(n.title);
        return say(n.text.length > 24000 ? `${n.text.slice(0, 24000)}\n\n[Cut here. Ask for one section: ${n.heads.join('; ')}]` : n.text);
      }
      case 'set_plan': {
        const steps = (a.steps ?? []).slice(0, 10).map(s => ({ title: String(s.title), detail: String(s.detail), status: 'todo' }));
        if (!steps.length) return say('A plan needs at least one step.', true);
        run.plan({ title: String(a.title), pitch: String(a.pitch), steps });
        return say('The user can see the plan now.');
      }
      case 'update_step': {
        const p = this.store.plan(run.gameId), s = p?.steps[a.number - 1];
        if (!s || !['todo', 'doing', 'done'].includes(a.status)) return say('There is no such step.', true);
        s.status = a.status; run.plan(p); return say('Updated.');
      }
      case 'submit_review': {
        if (!run.auto?.review) return say('There is no tool with that name.', true);
        if (unread(run.auto).length) return say(readFirst(run.auto), true);
        if (!run.played) return say('Play the game first: start a playtest, try the main loop, then review.', true);
        const score = k => Math.max(0, Math.min(10, Number(a[k]) || 0));
        run.auto.review({ ...Object.fromEntries(SCORES.map(k => [k, score(k)])), problems: (Array.isArray(a.problems) ? a.problems : []).slice(0, 8).map(p => ({ must: p.must === true, text: String(p.text ?? '').slice(0, 400) })).filter(p => p.text) });
        return say('Review saved. Stop the playtest if it is still running, then finish.');
      }
      case 'remember': this.store.remember(run.gameId, a.fact); return say('Saved.');
      case 'system_example': return say(this.modules.example(String(a.name).replace(/\W/g, '')) || `No example. Available: Main, ${this.modules.list().join(', ')}`);
      case 'install_systems': {
        const files = this.modules.resolve(a.names ?? []);
        const no = await this.#permit(run, 'multi_edit', { edits: [] }, step); if (no) return no;
        const lines = await this.#writeScripts(run, files.map(f => ({ path: [...f.path, f.name], cls: 'ModuleScript', source: f.source })));
        return say(lines.join('\n') + '\n\nNext: edit ReplicatedStorage.LihFolkConfig for this game, then add one server Script that starts the systems. system_example "Main" shows the order. These modules are reviewed but have not been tested in this place, so playtest them.', lines.some(l => l.includes('FAILED')));
      }
      case 'find_pack_files': return say(this.packs?.find(a.query).join('\n') || 'No pack file matches those words.');
      case 'read_pack_file': {
        const file = String(a.file);
        if (/\.(png|jpe?g|webp|gif)$/i.test(file)) { const i = this.packs.image(file); return { content: [{ type: 'image', data: i.data, mimeType: i.mimeType }, { type: 'text', text: `Saved at ${i.path}` }] }; }
        const t = this.packs.text(file), at = Math.max(0, Number(a.start) || 0), end = at + 24000;
        return say(t.slice(at, end) + (t.length > end ? `\n\n[${t.length} characters in total. Continue with start ${end}.]` : ''));
      }
      case 'install_pack_scripts': {
        const files = (a.files ?? []).map(f => {
          const p = (f.path ?? []).map(String); if (p.length < 2) throw new Error('Each file needs a place to go and a name.');
          return { path: p, source: this.packs.luau(String(f.file)), cls: /\.client\.luau?$/i.test(f.file) ? 'LocalScript' : /\.server\.luau?$/i.test(f.file) ? 'Script' : 'ModuleScript' };
        });
        const no = await this.#permit(run, 'multi_edit', { file_path: files.map(f => f.path.at(-1)).join(', '), edits: files.map(f => ({ new_string: f.source })) }, step); if (no) return no;
        const lines = await this.#writeScripts(run, files);
        return say(lines.join('\n') + '\n\nThese scripts come from a pack the user added and have not been tested in this place, so playtest them.', lines.some(l => l.includes('FAILED')));
      }
      case 'run_pack_script': return this.#studio(run, 'execute_luau', { datamodel_type: 'Edit', code: this.packs.luau(String(a.file)) }, step);
      default: return say('There is no tool with that name.', true);
    }
  }
}

function detailOf(name, a) {
  if (name === 'execute_luau') return a.code;
  if (name === 'multi_edit') return (a.edits ?? []).map(e => e.new_string).join('\n\n');
  const s = JSON.stringify(a, null, 2);
  return s === '{}' ? '' : s;
}
