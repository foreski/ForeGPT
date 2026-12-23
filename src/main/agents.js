// Runs one message through the chosen AI. Both runners speak to the same gateway and send back the same events.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { COMPACT_AT } from './saver.js';
import { agentDefinitions, cleanTeam, MODELS, ROLES } from './team.js';

const require = createRequire(import.meta.url);
const unpacked = p => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

export function claudeBinary() {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  try { return unpacked(path.join(path.dirname(require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)), exe)); } catch { return null; }
}
function claudeEnv(key, configDir) {
  // Start clean, so a key left in the environment is never billed by surprise.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_|ANTHROPIC_)/.test(k)));
  env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = '1'; // the lead waits for its team instead of finishing without it
  if (key) env.ANTHROPIC_API_KEY = key;
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir; // one account, one sign-in folder
  return env;
}

export function claudeStatus(key, configDir) {
  if (key) return Promise.resolve({ ready: true, text: 'Anthropic API key' });
  const bin = claudeBinary();
  return new Promise(ok => {
    if (!bin || !fs.existsSync(bin)) return ok({ ready: false, text: 'Claude is missing from this install' });
    if (process.platform === 'win32' && bin.length >= 260) return ok({ ready: false, text: 'This folder path is too long for Windows. Move ForeGPT somewhere shorter' });
    execFile(bin, ['auth', 'status'], { env: claudeEnv(null, configDir), windowsHide: true, timeout: 90000 }, (e, out) => { // the first start after installing can be slow while antivirus scans it
      try { const s = JSON.parse(out); ok(s.loggedIn ? { ready: true, text: s.subscriptionType ? `Claude ${s.subscriptionType[0].toUpperCase()}${s.subscriptionType.slice(1)}` : 'Claude', email: s.email ?? '', who: s.email ? `${s.email} ${s.orgId ?? ''}` : '' } : { ready: false, text: 'Claude is not signed in' }); }
      catch { ok({ ready: false, text: e?.killed ? 'Claude took too long to start. Click here to try again' : 'Claude could not start' }); }
    });
  });
}

// How full each limit of a Claude plan is. Session is the 5-hour limit. Opening a chat without sending anything costs no usage.
const WINDOWS = [['five_hour', 'session', 'Session'], ['seven_day', 'week', 'Weekly'], ['seven_day_opus', 'week-opus', 'Weekly, Opus'], ['seven_day_sonnet', 'week-sonnet', 'Weekly, Sonnet']];
export function readUsage(u) {
  const row = (id, label, w) => typeof w?.utilization === 'number' ? { id, label, used: Math.min(100, Math.max(0, Math.round(w.utilization))), resets: Date.parse(w.resets_at ?? '') || null } : null;
  const r = u?.rate_limits, rows = r ? [...WINDOWS.map(([k, id, label]) => row(id, label, r[k])), ...(r.model_scoped ?? []).map(m => row(`week-${String(m.display_name).toLowerCase()}`, `Weekly, ${m.display_name}`, m))].filter(Boolean) : [];
  const windows = rows.filter((w, i) => rows.findIndex(x => x.id === w.id) === i);
  return { windows, text: windows.length ? '' : u?.rate_limits_available === false ? 'This sign-in has no plan limits to show.' : 'Claude did not report any usage. Try again in a minute.' };
}
export async function claudeUsage(configDir, { ask = query, ms = 60000 } = {}) {
  const abort = new AbortController(); let finish, timer; const finished = new Promise(r => (finish = r));
  async function* input() { await finished; } // never sends a message
  const q = ask({ prompt: input(), options: { abortController: abort, cwd: os.tmpdir(), tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [], persistSession: false, env: claudeEnv(null, configDir), pathToClaudeCodeExecutable: claudeBinary() ?? undefined } });
  try {
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Claude took too long to answer.')), ms); });
    // The SDK marks this call as experimental, so a missing or changed answer must only leave the bars out.
    return readUsage(await Promise.race([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), late]));
  } catch (e) { return { windows: [], text: `Usage could not be read. ${String(e?.message ?? e).slice(0, 200)}` }; }
  finally { clearTimeout(timer); finish(); abort.abort(); q.close?.(); }
}

const helperTeam = settings => cleanTeam([{ role: 'reviewer', task: 'Check finished server code and remotes. Use after building something that touches money, saves or combat.' },
  { role: 'playtester', task: 'Play the finished work and report. Use after a build is put together.' }], settings.spend).map(m => settings.onlyModel ? { ...m, model: settings.onlyModel } : m);

export async function runClaude({ text, pictures, system, settings, key, account = null, gameDir, resume, gateway, runId, signal, on, team, spent = 0 }) {
  const abort = new AbortController();
  signal.addEventListener('abort', () => abort.abort(), { once: true });
  const server = name => ({ type: 'http', url: gateway.url(runId, name), headers: { Authorization: `Bearer ${gateway.token}` }, alwaysLoad: true, timeout: 600000 });
  const content = [
    ...pictures.map(p => ({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.base64 } })),
    { type: 'text', text: withPictures(text, pictures) },
  ];
  const crew = team?.length ? team : settings.helpers ? helperTeam(settings) : [], jobs = new Map();
  let finish; const finished = new Promise(r => (finish = r));
  async function* input() { yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }; await finished; }
  const q = query({
    prompt: input(),
    options: {
      abortController: abort, cwd: gameDir, model: settings.claudeModel, ...(settings.effort && { effort: settings.effort }), systemPrompt: system, includePartialMessages: true,
      tools: crew.length ? ['ToolSearch', 'Agent'] : ['ToolSearch'], agents: crew.length ? agentDefinitions(crew, settings.effort) : undefined,
      mcpServers: { studio: server('studio'), workshop: server('workshop') }, strictMcpConfig: true, settingSources: [],
      permissionMode: 'default', maxTurns: 150, settings: { autoCompactEnabled: true, autoCompactWindow: COMPACT_AT }, env: claudeEnv(key, account?.dir), pathToClaudeCodeExecutable: claudeBinary() ?? undefined,
      ...(resume ? { resume } : {}),
      // The gateway does the real checking. Nothing outside it is allowed here.
      canUseTool: async (name, args) => /^mcp__(studio|workshop)__/.test(name) || (crew.length && name === 'Agent' && crew.some(m => m.id === args.subagent_type)) || name === 'ToolSearch'
        ? { behavior: 'allow', updatedInput: name === 'Agent' ? { ...args, model: undefined } : args } : { behavior: 'deny', message: 'Only the studio and workshop tools are available.' },
    },
  });
  let result = null, problem = null;
  try {
    for await (const m of q) {
      if (m.type === 'system' && m.subtype === 'init') {
        on.session(m.session_id);
        const bad = m.mcp_servers?.filter(s => s.status === 'failed') ?? [];
        if (bad.length) throw new Error('The AI could not reach the Studio tools. Restart ForeGPT and try again.');
      } else if (m.type === 'system' && m.subtype === 'compact_boundary') on.compact?.(m.compact_metadata?.pre_tokens);
      else if (m.parent_tool_use_id) continue;
      else if (m.type === 'stream_event') {
        const e = m.event;
        if (e.type === 'content_block_start' && e.content_block.type === 'text') on.textStart();
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') on.text(e.delta.text);
        if (e.type === 'content_block_start' && e.content_block.type === 'thinking') on.thinking();
      } else if (m.type === 'assistant' || m.type === 'user') {
        if (m.error) problem = m.error;
        for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
          if (c.type === 'tool_use' && c.name === 'Agent') { const a = crew.find(x => x.id === c.input?.subagent_type); if (a) jobs.set(c.id, on.agent({ id: a.id, name: ROLES[a.role].name, model: MODELS[a.model], task: String(c.input.description ?? a.task) })); }
          else if (c.type === 'tool_result' && jobs.has(c.tool_use_id)) { jobs.get(c.tool_use_id)(!c.is_error); jobs.delete(c.tool_use_id); }
        }
      }
      else if (m.type === 'result') { result = m; break; }
    }
  } finally { finish(); q.close?.(); }
  if (signal.aborted) return {};
  if (!result) throw new Error('The AI stopped without an answer.');
  // modelUsage covers the whole team, and carries on from earlier messages in the same chat.
  const total = Object.values(result.modelUsage ?? {}).reduce((n, u) => n + (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0) + (u.outputTokens ?? 0), 0);
  const tokens = total >= spent ? total - spent : total;
  if (result.is_error || result.subtype !== 'success') throw Object.assign(new Error(friendly(problem, result)), { code: codeOf(problem, result), tokens, total });
  return { tokens, total };
}

function codeOf(problem, r) {
  const raw = `${r.result ?? ''} ${r.errors?.join(' ') ?? ''}`;
  if (r.subtype === 'error_max_turns') return 'long';
  if (problem === 'authentication_failed' || problem === 'billing_error') return 'account';
  return problem === 'rate_limit' || /limit/i.test(raw) && /reset|usage/i.test(raw) ? 'limit' : undefined;
}
function friendly(problem, r) {
  const raw = r.result || r.errors?.join(' ') || r.subtype;
  if (problem === 'authentication_failed' || /log ?in|authenticat/i.test(raw)) return 'Claude is not signed in, or the API key is wrong. Open Settings to fix it.';
  if (problem === 'rate_limit' || /limit/i.test(raw) && /reset|usage/i.test(raw)) return `Your Claude plan has reached its limit for now. ${raw}`;
  if (problem === 'billing_error') return 'Your Anthropic account needs credit before it can continue.';
  if (r.subtype === 'error_max_turns') return 'This was a long one, so it paused. Say "continue" to carry on.';
  return raw;
}
const withPictures = (text, pics) => pics.length ? `${text}\n\n(Attached pictures, usable with store_image: ${pics.map(p => p.file).join(' ; ')})` : text;

// ---- ChatGPT, through the Codex command line app the user installed and signed in to ------------

export function findCodex() {
  const dirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter);
  if (process.platform === 'win32') {
    dirs.unshift(path.join(process.env.APPDATA ?? '', 'npm'));
    for (const d of dirs) {
      if (fs.existsSync(path.join(d, 'codex.exe'))) return { cmd: path.join(d, 'codex.exe'), pre: [], env: {} };
      const js = path.join(d, 'node_modules/@openai/codex/bin/codex.js');
      if (fs.existsSync(js)) return { cmd: process.execPath, pre: [js], env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} };
    }
    return null;
  }
  dirs.push('/usr/local/bin', '/opt/homebrew/bin');
  const d = dirs.find(d => d && fs.existsSync(path.join(d, 'codex')));
  return d ? { cmd: path.join(d, 'codex'), pre: [], env: {} } : null;
}

export function codexStatus() {
  const c = findCodex();
  if (!c) return Promise.resolve({ ready: false, text: 'Codex is not installed' });
  return new Promise(ok => execFile(c.cmd, [...c.pre, 'login', 'status'], { env: { ...process.env, ...c.env }, windowsHide: true, timeout: 20000 }, e => ok(e ? { ready: false, text: 'Codex is not signed in' } : { ready: true, text: 'ChatGPT (Codex)' })));
}

export function codexArgs({ gateway, runId, resume, model, effort, pictures }) {
  const cfg = [];
  for (const s of ['studio', 'workshop']) cfg.push(`mcp_servers.${s}.url="${gateway.url(runId, s)}"`, `mcp_servers.${s}.bearer_token_env_var="FOREGPT_TOKEN"`, `mcp_servers.${s}.tool_timeout_sec=600`, `mcp_servers.${s}.required=true`, `mcp_servers.${s}.default_tools_approval_mode="approve"`);
  cfg.push('sandbox_mode="read-only"', 'approval_policy="never"', 'features.shell_tool=false', `model_auto_compact_token_limit=${COMPACT_AT}`, ...(effort ? [`model_reasoning_effort="${effort}"`] : []));
  return ['exec', ...(resume ? ['resume'] : []), '--json', '--ignore-user-config', '--skip-git-repo-check', ...cfg.flatMap(c => ['-c', c]), ...(model ? ['-m', model] : []), ...pictures.flatMap(p => ['-i', p.file]), ...(resume ? [resume] : []), '-'];
}

export async function runCodex({ text, pictures, system, settings, gameDir, resume, gateway, runId, signal, on }) {
  const c = findCodex();
  if (!c) throw new Error('Codex is not installed. Open Settings to see how to add it.');
  const child = spawn(c.cmd, [...c.pre, ...codexArgs({ gateway, runId, resume, model: settings.codexModel, effort: settings.effort, pictures })], { cwd: gameDir, windowsHide: true, env: { ...process.env, ...c.env, FOREGPT_TOKEN: gateway.token } });
  const stop = () => process.platform === 'win32' ? execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {}) : child.kill();
  signal.addEventListener('abort', stop, { once: true });
  child.stdin.on('error', () => {});
  child.stdin.end(`<instructions>\n${system}\n</instructions>\n\n${withPictures(text, pictures)}`);
  let buf = '', err = '', problem = '', tokens = 0;
  child.stderr.on('data', d => { err = (err + d).slice(-3000); });
  child.stdout.setEncoding('utf8').on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e.type === 'thread.started') on.session(e.thread_id);
      else if (e.type === 'item.completed' && e.item?.type === 'agent_message') { on.textStart(); on.text(e.item.text); }
      else if (e.type === 'item.started' && e.item?.type === 'reasoning') on.thinking();
      else if (e.type === 'turn.failed') problem = e.error?.message ?? 'Codex stopped with an error.';
      else if (e.type === 'error') problem = e.message;
      else if (e.type === 'turn.completed') { problem = ''; tokens = (e.usage?.input_tokens ?? 0) + (e.usage?.output_tokens ?? 0); }
    }
  });
  const code = await new Promise((ok, no) => { child.on('error', no); child.on('close', ok); });
  if (signal.aborted) return {};
  if (problem || code) throw Object.assign(new Error(problem || err.trim().split('\n').pop() || `Codex stopped (code ${code}).`), { code: /limit/i.test(problem) ? 'limit' : undefined, tokens });
  return { tokens };
}

// ---- One question, one structured answer, no tools ----------------------------------------------

export async function askJson({ settings, key, account = null, system, text, schema, cwd, signal, model = 'claude-sonnet-5-6' }) {
  if (settings.provider === 'codex') return askCodex({ settings, system, text, schema, cwd, signal });
  const abort = new AbortController(); signal.addEventListener('abort', () => abort.abort(), { once: true });
  const q = query({ prompt: text, options: { abortController: abort, cwd, model, effort: 'low', systemPrompt: system, tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [],
    persistSession: false, maxTurns: 6, outputFormat: { type: 'json_schema', schema }, env: claudeEnv(key, account?.dir), pathToClaudeCodeExecutable: claudeBinary() ?? undefined } });
  let problem = null;
  for await (const m of q) {
    if (m.type === 'assistant' && m.error) problem = m.error;
    if (m.type === 'result') { if (m.is_error || m.subtype !== 'success') throw Object.assign(new Error(friendly(problem, m)), { code: codeOf(problem, m) }); return m.structured_output; }
  }
  throw new Error('The AI stopped without an answer.');
}

async function askCodex({ settings, system, text, schema, cwd, signal }) {
  const c = findCodex(); if (!c) throw new Error('Codex is not installed. Open Settings to see how to add it.');
  const tag = randomBytes(4).toString('hex'), file = path.join(cwd, `ask-${tag}.json`), out = path.join(cwd, `answer-${tag}.json`);
  fs.writeFileSync(file, JSON.stringify(schema)); fs.rmSync(out, { force: true });
  const args = ['exec', '--ignore-user-config', '--skip-git-repo-check', '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"', '-c', 'features.shell_tool=false', '--output-schema', file, '-o', out, ...(settings.codexModel ? ['-m', settings.codexModel] : []), '-'];
  const child = spawn(c.cmd, [...c.pre, ...args], { cwd, windowsHide: true, env: { ...process.env, ...c.env } });
  signal.addEventListener('abort', () => process.platform === 'win32' ? execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {}) : child.kill(), { once: true });
  let err = ''; child.stderr.on('data', d => { err = (err + d).slice(-2000); }); child.stdout.resume(); child.stdin.on('error', () => {});
  child.stdin.end(`<instructions>\n${system}\n</instructions>\n\n${text}`);
  const code = await new Promise((ok, no) => { child.on('error', no); child.on('close', ok); });
  if (code) throw Object.assign(new Error(err.trim().split('\n').pop() || `Codex stopped (code ${code}).`), { code: /usage limit/i.test(err) ? 'limit' : undefined });
  try { return JSON.parse(fs.readFileSync(out, 'utf8')); } finally { for (const f of [file, out]) fs.rmSync(f, { force: true }); }
}
