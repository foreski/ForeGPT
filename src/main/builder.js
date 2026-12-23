// Runs messages from start to finish and keeps the chat, plan and pictures up to date.
// Several games can run at once, but only one run per game and one per Studio window.
import crypto from 'node:crypto';
import path from 'node:path';
import { runClaude, runCodex } from './agents.js';
import { cleanTeam, MODELS, ROLES } from './team.js';
import { Saver } from './saver.js';
import { MODE_IDS, systemPrompt } from './prompt.js';
import { careFor } from './policy.js';

const ANSWER_MS = 240000;

export class Builder {
  constructor({ store, studio, gateway, getKey, send, accounts = null, runners = { claude: runClaude, codex: runCodex } }) { Object.assign(this, { store, studio, gateway, getKey, send, accounts, runners }); this.runs = new Map(); }

  get busy() { return this.runs.size > 0; }
  state() { return [...this.runs.values()].map(r => ({ gameId: r.gameId, blocks: r.blocks, started: r.started, auto: !!r.auto })); }
  onWindow(id) { return [...this.runs.values()].some(r => r.studioId === id); }

  stop(gameId) { const r = this.runs.get(gameId); if (!r || r.ended) return; r.ended = true; for (const a of r.asks.values()) a('no'); r.abort.abort(); }
  stopAll() { for (const id of [...this.runs.keys()]) this.stop(id); }
  answer(id, value) { if (['yes', 'no', 'all'].includes(value)) for (const r of this.runs.values()) r.asks.get(id)?.(value); }

  async start({ gameId, text, mode, pictures = [], team = [], lead = null, asked = '' }, auto = null) {
    if (this.runs.has(gameId)) throw new Error('ForeGPT is still working on this game. Stop it first.');
    if (!MODE_IDS.includes(mode) && !(auto && mode === 'judge')) throw new Error('Unknown mode');
    text = String(text ?? '').trim().slice(0, 20000);
    if (!text) throw new Error('Type a message first.');
    const game = this.store.game(gameId); if (!game) throw new Error('That game no longer exists.');
    const studioId = auto?.studioId ?? this.studio.state.selected;
    if (!studioId) throw new Error(this.studio.state.studios.length > 1 ? 'Pick which Studio window to use in the top bar.' : 'Open your place in Roblox Studio first.');
    if (this.onWindow(studioId)) throw new Error('Another game is being built in that Studio window. Open this game in a second window and pick it in the top bar.');
    // The effort menu is for chats. The auto creator leaves it to each model, so Max cannot eat a whole plan unwatched.
    const saved = { ...this.store.settings(), ...(auto && { effort: null }) }, settings = MODELS[lead] ? { ...saved, claudeModel: lead, onlyModel: auto?.model } : saved, crew = (saved.provider === 'claude' && mode !== 'plan' ? cleanTeam(team, saved.spend) : []).map(m => ({ ...m, ...(auto?.model && { model: auto.model }), notes: auto?.teamNotes?.[m.role] ?? [] })), dir = this.store.dir(gameId);
    const pics = pictures.slice(0, 4).map(p => { const name = this.store.saveImage(gameId, 'pictures', p.base64, p.mime); return { mime: p.mime, base64: p.base64, name, file: path.join(dir, 'pictures', name) }; });

    const messages = this.store.messages(gameId);
    messages.push({ role: 'user', text, mode, time: Date.now(), pictures: pics.map(p => p.name), ...(crew.length && { team: crew.map(m => ({ name: ROLES[m.role].name, model: MODELS[m.model] })) }) });
    const reply = { role: 'ai', blocks: [], notes: [], time: Date.now() };
    messages.push(reply);
    this.store.saveMessages(gameId, messages);
    this.store.update(gameId, {});

    // Read at every step, so a change to who gets asked works at once, also in the middle of a message.
    const store = this.store, run = { id: crypto.randomBytes(12).toString('hex'), gameId, mode, request: String(asked || text).slice(0, 20000), get care() { return careFor(store.settings(), auto); }, gameDir: dir, packsDir: this.gateway.packs?.root, studioId, auto, saver: new Saver({ on: settings.saver, shared: settings.provider === 'claude' && (crew.length > 0 || settings.helpers), shrink: this.gateway.shrink }), blocks: reply.blocks, asks: new Map(), abort: new AbortController(), started: Date.now(), ended: false };
    const emit = (kind, data = {}) => this.send('run', { kind, gameId, ...data });
    const put = i => emit('block', { index: i, block: reply.blocks[i] });
    const add = b => { reply.blocks.push(b); put(reply.blocks.length - 1); return reply.blocks.length - 1; };
    let textAt = -1, timer = null;
    const flush = () => { clearTimeout(timer); timer = null; if (textAt >= 0) put(textAt); };
    const save = () => this.store.saveMessages(gameId, messages);

    run.step = s => { flush(); textAt = -1; const i = add({ type: 'step', state: 'busy', ...s, detail: (s.detail ?? '').slice(0, 20000) }); return { note: note => { reply.blocks[i].note = note; put(i); }, finish: (state, error) => { Object.assign(reply.blocks[i], { state, error }); put(i); save(); } }; };
    run.shot = (data, mime) => { try { add({ type: 'shot', file: this.store.saveImage(gameId, 'shots', data, mime) }); } catch { /* unusual image type */ } };
    run.used = t => { if (!reply.notes.includes(t)) { reply.notes.push(t); emit('notes', { notes: reply.notes }); } };
    run.plan = p => { this.store.savePlan(gameId, p); emit('plan', { plan: p }); };
    run.ask = q => new Promise(ok => {
      const id = crypto.randomBytes(8).toString('hex'), i = add({ type: 'ask', id, state: 'open', ...q, detail: (q.detail ?? '').slice(0, 20000) });
      const done = a => { clearTimeout(t); run.asks.delete(id); reply.blocks[i].state = a; put(i); ok(a); };
      const t = setTimeout(() => done('timeout'), ANSWER_MS);
      run.asks.set(id, done); emit('attention');
    });

    this.runs.set(gameId, run); this.gateway.runs.set(run.id, run);
    emit('start', { user: messages.at(-2), started: run.started, auto: !!auto });
    const on = {
      session: id => { if (auto?.fresh) return; const g = this.store.game(gameId); this.store.update(gameId, { sessions: { ...g.sessions, [settings.provider]: id } }); },
      agent: a => { flush(); textAt = -1; const i = add({ type: 'agent', state: 'busy', ...a }); return ok => { reply.blocks[i].state = ok ? 'ok' : 'failed'; put(i); save(); }; },
      compact: n => { run.saver.forget(); flush(); textAt = -1; add({ type: 'note', text: `Shortened the chat to save tokens${n ? `, from ${Math.round(n / 1000)}k` : ''}.` }); },
      thinking: () => emit('thinking'),
      textStart: () => { flush(); textAt = -1; },
      text: t => { if (textAt < 0) textAt = add({ type: 'text', text: '' }); reply.blocks[textAt].text += t; timer ??= setTimeout(flush, 50); },
    };
    // Claude sign-in accounts: each one has its own config folder. With auto-switch on, a used-up account hands over to the next.
    const accounts = settings.provider === 'claude' && settings.claudeAuth === 'signin' ? this.accounts : null;
    const account = accounts ? (settings.autoSwitch ? accounts.pick() : accounts.current()) : null;
    const opts = { text, pictures: pics, settings, key: settings.claudeAuth === 'key' ? this.getKey() : null, account, gameDir: dir, gateway: this.gateway, runId: run.id, signal: run.abort.signal, on, team: crew, spent: auto?.fresh ? 0 : game.spent ?? 0,
      system: systemPrompt({ mode, game, plan: this.store.plan(gameId), memory: this.store.memory(gameId), packs: this.gateway.packs?.list() ?? [], team: crew, auto }) };
    let failed = null;
    try {
      if (settings.provider === 'claude' && settings.claudeAuth === 'key' && !opts.key) throw new Error('Add your Anthropic API key in Settings first.');
      const go = this.runners[settings.provider], resume = auto?.fresh ? undefined : game.sessions?.[settings.provider];
      let r, switched = false, tries = 0;
      for (;;) {
        try {
          try { r = await go({ ...opts, resume: switched ? undefined : resume }); }
          catch (e) {
            // The AI's own record of the chat can expire. Start a new one from the saved chat, only if nothing has happened yet.
            if (!resume || switched || reply.blocks.length || !/no (conversation|rollout|session|thread)|not found/i.test(e.message)) throw e;
            const past = messages.slice(-14, -2).map(m => m.role === 'user' ? `User: ${m.text}` : `You: ${m.blocks.filter(b => b.type === 'text').map(b => b.text).join(' ')}`).join('\n').slice(-12000);
            r = await go({ ...opts, spent: 0, resume: undefined, text: `Earlier in this chat:\n${past}\n\nNow:\n${text}` });
          }
          break;
        } catch (e) {
          // Usage ran out. Mark this account and try the same message on the next one with usage left.
          if (e.code !== 'limit' || !accounts || !settings.autoSwitch || run.ended) throw e;
          const old = opts.account?.label ?? 'This Claude account';
          const next = accounts.markLimitedAndNext(opts.account?.id ?? 'default');
          if (!next || ++tries > accounts.list().length) throw e;
          opts.account = next; switched = true; auto?.read?.clear(); // the new account starts a new chat, so it reads the notes again
          flush(); textAt = -1;
          add({ type: 'note', text: `${old} has run out of usage. Switched to ${next.label}.` });
        }
      }
      reply.tokens = r.tokens; if (r.total && !auto?.fresh) this.store.update(gameId, { spent: r.total });
      if (run.ended) add({ type: 'end', text: 'Stopped. Changes made before you pressed Stop are still in your place.' });
    } catch (e) {
      failed = e; reply.tokens = e.tokens; if (e.total && !auto?.fresh) this.store.update(gameId, { spent: e.total });
      add(run.ended ? { type: 'end', text: 'Stopped. Changes made before you pressed Stop are still in your place.' } : { type: 'error', text: String(e.message) });
    } finally {
      flush(); run.ended = true; for (const a of [...run.asks.values()]) a('no');
      for (const [i, b] of reply.blocks.entries()) if (b.state === 'busy') { b.state = 'declined'; put(i); }
      reply.ms = Date.now() - run.started; reply.saved = run.saver.saved; save();
      this.gateway.runs.delete(run.id); this.runs.delete(gameId);
      emit('end', { message: reply });
    }
    const said = reply.blocks.filter(b => b.type === 'text').map(b => b.text).at(-1) ?? '';
    return { stopped: run.abort.signal.aborted, error: failed && !run.abort.signal.aborted ? { message: String(failed.message), code: failed.code } : null, tokens: reply.tokens ?? 0, saved: run.saver.saved, played: !!run.played, said, shots: reply.blocks.filter(b => b.type === 'shot').map(b => b.file) };
  }
}
