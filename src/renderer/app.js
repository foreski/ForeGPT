import { marked } from '/vendor/marked.js';
import DOMPurify from '/vendor/purify.js';

const { call, on } = window.foregpt;
const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat(9).filter(k => k != null && k !== false)); return e;
}
const ICONS = { gauge: 'M2.500 12a6 6 0 1 1 11 0M8 9.500l3-3.500', pen: 'M13.500 8.500v4a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4M6.500 9.500l.4-2 6-6 1.600 1.600-6 6z', book: 'M8 4C6.500 2.800 4.500 2.500 2 2.500v10c2.500 0 4.500.3 6 1.500 1.500-1.200 3.500-1.500 6-1.500v-10c-2.500 0-4.500.3-6 1.500zM8 4v10',
  gear: 'M2 5h7M13 5h1M2 11h1M7 11h7M9 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M3 11a2 2 0 1 0 4 0 2 2 0 1 0-4 0', plus: 'M8 3v10M3 8h10', up: 'M8 13V3M4 7l4-4 4 4', stop: 'M5 5h6v6H5z', loop: 'M3 7a5 5 0 0 1 8.5-2.500L13 6M13 3v3h-3M13 9a5 5 0 0 1-8.500 2.500L3 10M3 13v-3h3' };
function icon(name) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[name]); s.append(p); return s; }
for (const e of document.querySelectorAll('[data-icon]')) e.prepend(icon(e.dataset.icon));
const btn = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick: attempt(onclick) }, label);
let toastTimer;
function toast(t) { const e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (e.hidden = true), 6000); }
const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

function prose(md) {
  const d = h('div', { class: 'prose' });
  d.innerHTML = DOMPurify.sanitize(marked.parse(md, { gfm: true }), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'svg', 'math'], FORBID_ATTR: ['style', 'id', 'class'] });
  d.addEventListener('click', e => { const a = e.target.closest('a'); if (a) { e.preventDefault(); attempt(() => call('link', a.href))(); } });
  return d;
}

const MODES = [['build', 'Build', 'Build'], ['plan', 'Plan first', 'Plan'], ['fix', 'Fix a bug', 'Fix'], ['playtest', 'Playtest', 'Playtest'], ['review', 'Safety check', 'Check']];
const CARE = [['all', 'Ask every change', 'It asks before every change to your place.'], ['risky', 'Ask when risky', "It asks before web requests, saved player data, uploads, purchases, other people's assets, saving the file and big deletes."],
  ['auto', 'Auto Mode', 'A second AI checks each risky step and lets the safe ones through. It still asks you when it is not sure, and always for saved player data, publishing, purchases and changes to your Roblox account. Uses a little more of your plan.'],
  ['full', 'Full Access', 'It never asks, whatever the step does. Some of it cannot be undone.']];
const EFFORT = [['low', 'Low'], ['medium', 'Medium', 'Recommended'], ['high', 'High'], ['xhigh', 'Extra'], ['max', 'Max', 'Uses far more of your plan']];
const IDEAS = [
  ['Lighthouse keepers', 'Up to four players keep a lamp burning while a storm sends worse and worse things up the stairs.'],
  ['Snail post office', 'Raise mail snails, load them with parcels and send them racing across a tiny garden town.'],
  ['One-block bakery', 'Start with a single oven on a floating tile and grow it into a sky bakery one tile at a time.'],
  ['Museum after dark', 'One player is the guard. The rest are exhibits that can only move when nobody is looking.'],
];
const S = { games: [], game: null, messages: [], plan: null, backups: [], settings: {}, studio: { studios: [] }, ai: null, styles: [], running: new Map(), auto: { games: [], steps: {} }, screen: 'chat', update: { status: 'idle' }, mode: 'build', pics: [], crew: null, models: {}, roles: {} };
const running = () => S.running.get(S.game?.id), isRunning = () => !!running();

// ---- Chat ---------------------------------------------------------------------------------------
const media = (kind, f) => `/media/${S.game.id}/${kind}/${f}`;
function view(src) { const d = $('viewer'); d.replaceChildren(h('img', { src, alt: 'Full size picture' })); d.showModal(); }
$('viewer').onclick = () => $('viewer').close();

function groups(blocks) {
  const out = [];
  blocks.forEach((b, i) => { const last = out.at(-1); if (b.type === 'step' && last?.type === 'step') last.items.push(b); else out.push({ type: b.type, key: i, items: [b] }); });
  return out;
}
function renderGroup(g, live) {
  const b = g.items[0];
  if (g.type === 'text') return prose(b.text);
  if (g.type === 'shot') return h('button', { class: 'shot', type: 'button', onclick: () => view(media('shots', b.file)), 'aria-label': 'Open picture' }, h('img', { src: media('shots', b.file), alt: 'Picture from Studio', loading: 'lazy' }));
  if (g.type === 'error') return h('div', { class: 'error' }, b.text);
  if (g.type === 'agent') return h('div', { class: `agent ${b.state}` }, h('i'), h('p', {}, b.name, ' ', h('span', {}, b.task)), h('small', {}, `${b.model}${{ busy: ', working', ok: ', done', failed: ', did not finish', declined: ', stopped' }[b.state] ?? ''}`));
  if (g.type === 'note') return h('p', { class: 'end' }, b.text);
  if (g.type === 'end') return h('p', { class: 'end' }, b.text);
  if (g.type === 'ask') {
    const said = { yes: 'You allowed this.', all: 'You allowed this and later changes in this message.', no: 'You did not allow this.', timeout: 'No answer in time, so it was skipped.' }[b.state];
    return h('div', { class: 'ask' }, h('h3', {}, b.title), b.reasons.map(r => h('p', {}, r)),
      b.detail && h('details', {}, h('summary', {}, 'Show exactly what it wants to do'), h('pre', { class: 'code' }, b.detail)),
      said || !live ? h('p', { class: 'end' }, said ?? 'Not answered.') : h('div', { class: 'acts' }, btn('Allow', () => call('run:answer', b.id, 'yes'), 'go'), btn("Don't allow", () => call('run:answer', b.id, 'no'), 'plain'), b.soft && btn('Allow all changes in this message', () => call('run:answer', b.id, 'all'), 'plain')));
  }
  const last = g.items.at(-1), n = g.items.length;
  const mark = s => ({ failed: ' (did not work)', declined: ' (skipped)' }[s] ?? '');
  return h('details', { class: 'steps' }, h('summary', {}, h('b', {}, last.label + mark(last.state)), n > 1 ? ` and ${n - 1} more ${n === 2 ? 'step' : 'steps'}` : ''),
    h('ol', {}, g.items.map(s => h('li', { class: s.state }, s.detail || s.error || s.note ? h('details', { class: 'row' }, h('summary', { class: s.state }, s.label + mark(s.state)), s.note && h('p', {}, s.note), s.error && h('p', {}, s.error), s.detail && h('pre', { class: 'code' }, s.detail)) : s.label + mark(s.state)))));
}
function renderAi(m, live, el = h('article', { class: 'msg ai' })) {
  el.parts ??= new Map();
  const next = [];
  for (const g of groups(m.blocks)) {
    const sig = JSON.stringify([g.items, live]); let p = el.parts.get(g.key);
    if (!p || p.sig !== sig) { const node = renderGroup(g, live); if (p?.node.open) node.open = true; p = { sig, node }; el.parts.set(g.key, p); }
    next.push(p.node);
  }
  if (live) { el.work ??= h('div', { class: 'working' }, h('i'), h('span', {}, 'Working')); next.push(el.work); }
  else if (m.ms) next.push(h('div', { class: 'foot' }, `${duration(m.ms)}${m.tokens ? `, ${Math.round(m.tokens / 1000)}k tokens` : ''}${m.saved > 999 ? `, ${Math.round(m.saved / 1000)}k saved` : ''}`, m.notes?.length ? ['. Notes used: ', m.notes.map((t, i) => [i ? ', ' : '', btn(t, () => openLibrary(t))])] : ''));
  // Only touch what changed, so open details and text selection survive updates.
  next.forEach((n, i) => { if (el.childNodes[i] !== n) el.insertBefore(n, el.childNodes[i] ?? null); });
  while (el.childNodes.length > next.length) el.lastChild.remove();
  return el;
}
const duration = ms => ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60000)} min ${Math.round(ms % 60000 / 1000)} s`;
const renderUser = m => h('article', { class: 'msg user' }, m.text, m.pictures?.length ? h('div', { class: 'thumbs' }, m.pictures.map(p => h('img', { src: media('pictures', p), alt: 'Your picture' }))) : null, m.team?.length ? h('small', {}, `Team: ${m.team.map(t => `${t.name} (${t.model})`).join(', ')}`) : null);

function follow(fn) { const c = $('chat'), stick = c.scrollHeight - c.scrollTop - c.clientHeight < 80; fn(); if (stick) c.scrollTop = c.scrollHeight; }
function renderChat() {
  const c = $('chat');
  if (!S.game || !S.messages.length) { c.replaceChildren(renderStart()); c.scrollTop = 0; return; }
  c.replaceChildren(...S.messages.map((m, i) => { if (m.role === 'user') return renderUser(m); const live = isRunning() && i === S.messages.length - 1; const el = renderAi(m, live); if (live) S.live = el; return el; }));
  c.scrollTop = c.scrollHeight;
}
const studioReady = () => !!S.studio.selected;
function renderStart() {
  const todo = [];
  if (S.ai && !S.ai.ready) todo.push(['Connect your AI', S.ai.text + '.', btn('Open settings', openSettings, 'plain')]);
  if (!studioReady()) todo.push(free().length > 1 ? ['Pick a Studio window', 'More than one place is open.', btn('Choose', chooseStudio, 'plain')]
    : S.studio.installed === false ? ['Install Roblox Studio', 'It is free from Roblox.', btn('Get Studio', () => call('link', 'https://create.roblox.com/landing'), 'plain')]
    : ['Open your place in Roblox Studio', 'A new Baseplate is a good start. ForeGPT finds it by itself.', null]);
  return h('div', { class: 'start' }, h('h2', {}, 'What are we building?'), h('p', {}, 'Say it like you would to a friend. ForeGPT builds it in your open Studio place, tries it out and shows you.'),
    todo.length ? h('ul', { class: 'setup' }, todo.map(([t, d, b]) => h('li', {}, h('div', {}, h('strong', {}, t), h('br'), d), b))) : null,
    h('h3', {}, 'Or start from one of these'),
    h('ul', { class: 'ideas' }, IDEAS.map(([t, d]) => h('li', {}, h('button', { type: 'button', onclick: () => { $('text').value = `${t}: ${d}`; grow(); $('text').focus(); } }, h('b', {}, t), h('span', {}, d))))),
    h('h3', {}, 'Menu style'), stylePicker());
}
function stylePicker() {
  const cur = S.game?.style ?? S.draftStyle ?? '';
  return h('div', { class: 'styles' }, S.styles.map(s => h('button', { type: 'button', 'aria-pressed': String(cur === s.id), onclick: attempt(async () => {
    const v = cur === s.id ? '' : s.id;
    if (S.game) S.game = await call('game:update', S.game.id, { style: v }); else S.draftStyle = v;
    renderChat(); renderSheet();
  }) }, h('div', { class: 'sw' }, s.colors.map(c => { const i = h('i'); i.style.background = c; return i; })), s.name)));
}

// ---- Build sheet --------------------------------------------------------------------------------
function renderSheet() {
  const s = $('sheet'); if (!S.game) { s.replaceChildren(h('section', {}, h('h2', {}, 'Build sheet'), h('p', {}, 'The plan, pictures and script copies for your game show up here.'))); return; }
  const shots = S.messages.flatMap(m => m.blocks?.filter(b => b.type === 'shot') ?? []).slice(-6).reverse();
  const p = S.plan, style = S.styles.find(x => x.id === S.game.style);
  s.replaceChildren(...[
    h('section', {}, h('h2', {}, p?.title ?? S.game.name), h('p', {}, p?.pitch ?? 'No plan yet. Choose "Plan first" to talk the idea through before anything is built.'),
      p && h('ol', { class: 'plan' }, p.steps.map((x, i) => h('li', { class: x.status, 'aria-current': x.status === 'doing' ? 'step' : null }, h('div', { class: 'n' }, i + 1), h('div', {}, h('b', {}, x.title), h('span', {}, x.detail), x.status === 'done' && h('em', {}, 'Done')))))),
    shots.length && h('section', {}, h('h3', {}, 'Latest pictures'), h('div', { class: 'shots' }, shots.map(x => h('button', { type: 'button', 'aria-label': 'Open picture', onclick: () => view(media('shots', x.file)) }, h('img', { src: media('shots', x.file), alt: '' }))))),
    S.backups.length && h('section', {}, h('h3', {}, 'Script copies'), h('p', {}, 'Saved before each build. To undo parts and models, use Ctrl+Z in Studio.'),
      h('ul', { class: 'backs' }, S.backups.slice(0, 5).map(b => h('li', {}, `${new Date(b.time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, ${b.count} ${b.count === 1 ? 'script' : 'scripts'}`, btn('Put back', attempt(async () => { const r = await call('backup:restore', S.game.id, b.name); if (r) { toast(`Put back ${r.restored} scripts.${r.skipped.length ? ` Skipped ${r.skipped.length} that could not be matched.` : ''}`); await refreshGame(); } })))))),
    h('section', {}, h('h3', {}, 'This game'), style && h('p', {}, `Menu style: ${style.name}`), h('div', { class: 'manage' }, btn('Rename', rename), btn('Open folder', () => call('game:folder', S.game.id)), btn('Delete', attempt(async () => { if (await call('game:delete', S.game.id)) { S.games = S.games.filter(g => g.id !== S.game.id); await openGame(S.games[0]?.id); } })))),
  ].filter(Boolean));
}
function rename() {
  const i = h('input', { value: S.game.name, maxLength: 60, 'aria-label': 'Game name' }), d = $('settings');
  d.replaceChildren(h('header', {}, h('h2', { id: 'settings-title' }, 'Rename game')), h('form', { class: 'in', onsubmit: attempt(async e => { e.preventDefault(); S.game = await call('game:update', S.game.id, { name: i.value }); Object.assign(S.games.find(g => g.id === S.game.id), S.game); d.close(); renderGames(); renderSheet(); }) }, h('div', { class: 'field' }, i, h('button', { class: 'go' }, 'Rename'))));
  d.showModal(); i.select();
}

// ---- Games --------------------------------------------------------------------------------------
function renderGames() {
  const auto = S.screen === 'auto'; $('games-title').hidden = !S.games.length; $('title').textContent = auto ? 'Auto creator' : S.game?.name ?? ''; $('toggle-sheet').hidden = auto || !S.game; document.body.classList.toggle('nosheet', auto || !S.game || S.hideSheet);
  $('auto').hidden = !auto; $('chat').hidden = $('composer').hidden = auto; $('open-auto').setAttribute('aria-current', String(auto)); $('toggle-sheet').setAttribute('aria-expanded', String(!!S.game && !S.hideSheet));
  $('games').replaceChildren(...S.games.map(g => h('li', {}, h('button', { type: 'button', class: S.running.has(g.id) || isAuto(g.id) ? 'busy' : '', title: g.name, 'aria-current': !auto && g.id === S.game?.id ? 'true' : null, onclick: () => openGame(g.id) }, g.name))));
}
$('toggle-sheet').onclick = () => { S.hideSheet = !S.hideSheet; renderGames(); };
const openGame = attempt(async id => {
  S.screen = 'chat';
  if (!id) Object.assign(S, { game: null, messages: [], plan: null, backups: [] });
  else { Object.assign(S, await call('game:open', id)); if (isRunning()) S.messages.at(-1).blocks = running().blocks; }
  renderGames(); renderChat(); renderSheet(); renderSend();
});
async function refreshGame() { const g = await call('game:open', S.game.id); S.backups = g.backups; renderSheet(); }

// ---- Composer -----------------------------------------------------------------------------------
$('mode').append(...MODES.map(([id, label]) => h('option', { value: id }, label)));
$('mode').onchange = () => { S.mode = $('mode').value; renderSend(); renderCrew(); };
$('care').append(...CARE.map(([id, label, about]) => h('option', { value: id, title: about }, label)));
$('care').onchange = attempt(async () => { try { S.settings = await call('settings:save', { care: $('care').value }); } finally { renderCare(); } });
function renderCare() { $('care').value = S.settings.care; $('care').classList.toggle('full', S.settings.care === 'full'); }
const setEffort = attempt(async p => { S.settings = await call('settings:save', p); renderEffort(); });
function renderEffort() {
  const s = S.settings, claude = s.provider === 'claude', b = $('effort'), now = EFFORT.find(e => e[0] === s.effort);
  b.textContent = now[1] + (claude && s.ultra ? ' + Ultra' : ''); b.setAttribute('aria-label', `Effort: ${b.textContent}`);
  const at = document.activeElement?.dataset.effort;
  $('effort-menu').replaceChildren(h('p', {}, 'Higher effort means more thorough work, but it takes longer and uses your limits faster.'),
    h('div', { role: 'radiogroup', 'aria-label': 'Effort' }, EFFORT.map(([id, label, tag]) => { const e = h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === s.effort), onclick: () => setEffort({ effort: id }) }, label, tag && h('small', { class: id === 'max' ? 'warn' : '' }, tag)); e.dataset.effort = id; return e; })),
    ...(claude ? [h('label', { class: 'switch' }, h('span', {}, 'Ultra build', h('small', {}, 'For big tasks. ForeGPT plans the work, picks a team and runs it.')), h('input', { type: 'checkbox', role: 'switch', checked: s.ultra, 'aria-label': 'Ultra build', onchange: e => setEffort({ ultra: e.target.checked }) }), h('i'))] : []));
  if (at) $('effort-menu').querySelector(`[data-effort="${at}"]`)?.focus();
}
$('model').onchange = attempt(async () => { if (S.crew) { S.crew.lead = $('model').value; renderCrew(); } else S.settings = await call('settings:save', { claudeModel: $('model').value }); });
function renderModel() { const m = $('model'); m.hidden = S.settings.provider !== 'claude'; m.replaceChildren(...Object.entries(S.models).map(([v, t]) => h('option', { value: v }, t))); m.value = S.crew?.lead ?? S.settings.claudeModel; }
function renderSend() { const b = $('send'), busy = isRunning() || isAuto(S.game?.id) || S.planning, t = busy ? 'Stop' : MODES.find(m => m[0] === S.mode)[2]; b.replaceChildren(icon(busy ? 'stop' : 'up')); b.title = t; b.setAttribute('aria-label', t); }
function renderCrew() {
  const c = S.crew, e = $('crew'); e.hidden = !c?.team.length; renderModel(); if (e.hidden) return;
  e.replaceChildren(btn(`Team of ${c.team.length}: ${c.team.map(m => S.roles[m.role].name).join(', ')}${S.mode === 'plan' ? '. Kept for the build' : ''}`, () => openOptimizer(c)), btn('Remove team', () => { S.crew = null; renderCrew(); }));
}
function grow() { const t = $('text'); t.style.height = 'auto'; t.style.height = Math.min(240, t.scrollHeight) + 'px'; }
$('text').addEventListener('input', grow);
$('text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!isRunning() && !isAuto(S.game?.id) && !S.planning) $('composer').requestSubmit(); } });
async function addPics(files) {
  for (const f of files) {
    if (!/^image\/(png|jpeg)$/.test(f.type)) { toast('Use a PNG or JPG picture.'); continue; }
    if (f.size > 4e6) { toast('That picture is over 4 MB. Use a smaller one.'); continue; }
    if (S.pics.length >= 4) { toast('Four pictures is the most per message.'); break; }
    const url = await new Promise(r => { const x = new FileReader(); x.onload = () => r(x.result); x.readAsDataURL(f); });
    S.pics.push({ mime: f.type, base64: url.split(',')[1], url });
  }
  renderPics();
}
function renderPics() { $('pics').replaceChildren(...S.pics.map((p, i) => h('button', { type: 'button', title: 'Remove', 'aria-label': 'Remove picture', onclick: () => { S.pics.splice(i, 1); renderPics(); } }, h('img', { src: p.url, alt: '' })))); }
$('attach').onclick = () => $('file').click();
$('file').onchange = e => { addPics([...e.target.files]); e.target.value = ''; };
$('text').addEventListener('paste', e => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); addPics(f); } });
$('composer').addEventListener('dragover', e => { e.preventDefault(); $('composer').classList.add('drag'); });
$('composer').addEventListener('dragleave', () => $('composer').classList.remove('drag'));
$('composer').addEventListener('drop', e => { e.preventDefault(); $('composer').classList.remove('drag'); addPics([...e.dataTransfer.files]); });
window.addEventListener('dragover', e => e.preventDefault()); window.addEventListener('drop', e => e.preventDefault());
// Ultra build: the optimizer plans the job and picks a team, and the build starts with it straight away.
async function planUltra(text) {
  const mine = (S.planning = {}); renderSend(); toast('Planning the work and picking a team. This can take a minute.');
  try { const r = await call('prompt:optimize', { text, mode: S.mode, gameId: S.game?.id, ultra: true }); return S.planning === mine ? r : null; }
  catch (e) { if (S.planning === mine) throw e; return null; }
  finally { if (S.planning === mine) S.planning = null; renderSend(); }
}
$('composer').onsubmit = attempt(async e => {
  e.preventDefault();
  if (S.planning) { S.planning = null; renderSend(); toast('Stopped planning.'); return call('prompt:cancel'); }
  if (isRunning() || isAuto(S.game?.id)) return call('run:stop', S.game.id);
  const text = $('text').value.trim(); if (!text) return $('text').focus();
  if (S.ai && !S.ai.ready) { openSettings(); throw new Error(`${S.ai.text}. Connect it here first.`); }
  if (!studioReady()) throw new Error(free().length > 1 ? 'Pick which Studio window to use in the top bar.' : 'Open your place in Roblox Studio first.');
  if (!S.game) {
    let g = await call('game:create', text.split(/[:.!?\n]/)[0].slice(0, 40));
    if (S.draftStyle) g = await call('game:update', g.id, { style: S.draftStyle });
    S.draftStyle = ''; S.games.unshift(g); await openGame(g.id);
  }
  let crew = S.crew; const gameId = S.game.id, mode = S.mode, pictures = S.pics.map(({ mime, base64 }) => ({ mime, base64 }));
  const ultra = S.settings.ultra && S.settings.provider === 'claude' && ['build', 'fix'].includes(mode) && !crew;
  if (ultra) { const r = await planUltra(text); if (!r) return; crew = { ...r, lead: S.settings.claudeModel }; }
  await call('run:start', { gameId, text: ultra ? crew.prompt : text, asked: text, mode, pictures, team: crew?.team, lead: crew?.lead });
  if (mode !== 'plan') S.crew = null; renderCrew();
  $('text').value = ''; S.pics = []; renderPics(); grow();
});

// ---- Prompt optimizer ---------------------------------------------------------------------------
const SPENDS = [['save', 'Save usage'], ['balanced', 'Balanced'], ['best', 'Best result']];
$('optimize').onclick = attempt(async () => {
  const text = $('text').value.trim(); if (!text) { $('text').focus(); throw new Error('Type or paste a prompt first, then press Optimize.'); }
  if (S.ai && !S.ai.ready) { openSettings(); throw new Error(`${S.ai.text}. Connect it here first.`); }
  await runOptimizer(text);
});
$('optimizer').addEventListener('close', () => { S.optiRun = null; call('prompt:cancel'); });
const optiHead = title => h('header', {}, h('h2', { id: 'optimizer-title' }, title), btn('Close', () => $('optimizer').close()));
async function runOptimizer(text) {
  const d = $('optimizer'), mine = (S.optiRun = {});
  d.replaceChildren(optiHead('Optimize prompt'), h('div', { class: 'wait' }, h('div', { class: 'working' }, h('i'), h('span', {}, 'Matching your prompt to your notes and packs. This can take a minute.')), btn('Cancel', () => d.close(), 'plain')));
  if (!d.open) d.showModal();
  try { const r = await call('prompt:optimize', { text, mode: S.mode, gameId: S.game?.id }); if (r && S.optiRun === mine) openOptimizer({ ...r, original: text }); }
  catch (e) { if (S.optiRun === mine) { d.close(); throw e; } }
}
function openOptimizer(r) {
  const d = $('optimizer'), team = r.team.map(m => ({ ...m })); let lead = r.lead;
  const pick = (value, onchange, label) => h('select', { 'aria-label': label, onchange: e => onchange(e.target.value) }, Object.entries(S.models).map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  const prompt = h('textarea', { class: 'big', 'aria-label': 'Better prompt', spellcheck: false, value: r.prompt });
  const jobs = h('div', {});
  const names = id => { const m = team.find(x => x.id === id); return m && S.roles[m.role].name; };
  const showJobs = () => jobs.replaceChildren(...(team.length ? team.map((m, i) => { const after = m.after.map(names).filter(Boolean); return h('div', { class: 'job' },
    h('div', {}, h('strong', {}, S.roles[m.role].name), pick(m.model, v => (m.model = v), `Model for ${S.roles[m.role].name}`), btn('Remove', () => { team.splice(i, 1); showJobs(); }, 'quiet')),
    h('textarea', { value: m.task, rows: 3, 'aria-label': `Job for ${S.roles[m.role].name}`, onchange: e => (m.task = e.target.value) }),
    h('p', { class: 'hint' }, [after.length ? `Starts after ${after.join(', ')}.` : 'Can start right away.', m.why].join(' '))); })
    : [h('p', { class: 'hint' }, lead ? 'One agent does all of this. A team would cost more without helping.' : 'Codex works alone, so there is no team here.')]));
  showJobs();
  const list = (title, l) => l?.length ? [h('h3', {}, title), h('ul', {}, l.map(x => h('li', {}, x)))] : null;
  const spend = h('select', { 'aria-label': 'How much to spend', onchange: attempt(async e => { S.settings = await call('settings:save', { spend: e.target.value }); }) }, SPENDS.map(([v, t]) => h('option', { value: v, selected: v === S.settings.spend }, t)));
  d.replaceChildren(optiHead(r.title || 'Better prompt'), h('div', { class: 'opti' },
    h('div', {}, h('h3', {}, 'Better prompt'), h('p', { class: 'hint' }, 'You can edit it before you use it.'), prompt),
    h('div', {}, lead && h('div', { class: 'lead' }, h('div', {}, h('strong', {}, 'Lead'), h('p', { class: 'hint' }, 'Runs the build and puts the parts together.')), pick(lead, v => (lead = v), 'Model for the lead')), jobs,
      list('What changed', r.changes), list('What it assumed', r.assumptions), list('Packs it will use', r.packs), list('Ready-made systems', r.systems),
      r.notes?.length ? [h('h3', {}, 'Notes'), h('ul', {}, r.notes.map(t => h('li', {}, btn(t, () => openLibrary(t), 'wiki'))))] : null)),
    h('footer', {}, lead && spend, btn('Optimize again', attempt(() => runOptimizer(r.original)), 'quiet'), h('span', { class: 'gap' }), btn('Keep mine', () => d.close(), 'plain'),
      btn('Use this prompt', () => { $('text').value = prompt.value; S.crew = lead ? { ...r, prompt: prompt.value, lead, team } : null; renderCrew(); d.close(); grow(); $('text').focus(); }, 'go')));
  if (!d.open) d.showModal();
}

on('run', d => {
  if (d.kind === 'start') { const r = { gameId: d.gameId, started: d.started, blocks: [] }; S.running.set(d.gameId, r); renderGames(); renderSend(); if (S.game?.id === d.gameId) { S.messages.push(d.user, { role: 'ai', blocks: r.blocks, notes: [] }); renderChat(); } return; }
  if (d.kind === 'block' && S.running.has(d.gameId)) { S.running.get(d.gameId).blocks[d.index] = d.block; if (S.game?.id === d.gameId) { follow(() => renderAi(S.messages.at(-1), true, S.live)); if (d.block.type === 'shot') renderSheet(); } return; }
  if (d.kind === 'plan' && S.game?.id === d.gameId) { S.plan = d.plan; renderSheet(); }
  if (d.kind === 'end') { S.running.delete(d.gameId); renderGames(); renderSend(); if (S.game?.id === d.gameId) { S.messages[S.messages.length - 1] = d.message; follow(() => renderAi(d.message, false, S.live)); refreshGame(); } }
});
setInterval(() => { if (isRunning() && S.live?.work) S.live.work.lastChild.textContent = `Working, ${duration(Date.now() - running().started)}`; }, 1000);

// ---- Status -------------------------------------------------------------------------------------
function setStatus(id, state, text) { const e = $(id); e.className = 'status ' + state; e.lastChild.textContent = text; e.title = text; }
function renderStudio() {
  const s = S.studio, cur = s.studios.find(x => x.id === s.selected);
  setStatus('studio', cur ? 'on' : 'off', cur ? `Studio: ${cur.name}` : free().length > 1 ? 'Pick a Studio window' : s.installed === false ? 'Studio is not installed' : 'Studio is not open');
}
on('window', w => document.body.classList.toggle('rounded', w.rounded));
on('studio', s => { S.studio = s; renderStudio(); if (!S.messages.length) renderChat(); });
const free = () => S.studio.studios.filter(s => !s.auto);
function chooseStudio() {
  const d = $('settings');
  d.replaceChildren(h('header', {}, h('h2', { id: 'settings-title' }, 'Studio window'), btn('Close', () => d.close())), h('div', { class: 'in' },
    free().length ? free().map(s => h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'st', checked: s.id === S.studio.selected, onchange: async () => { await call('studio:select', s.id); d.close(); } }), s.name)) : h('p', {}, 'Open a place in Roblox Studio and it will show up here within a few seconds. If it does not, open the Assistant in Studio and check that the Studio MCP server is switched on in its settings.')));
  d.showModal();
}
$('studio').onclick = chooseStudio;
const checkAi = attempt(async () => { S.ai = await call('ai:status'); setStatus('ai', S.ai.ready ? 'on' : 'off', S.ai.text); if (!S.messages.length) renderChat(); });
$('ai').onclick = () => openSettings(); $('open-settings').onclick = () => openSettings(); $('new').onclick = () => { openGame(null); $('text').focus(); };

// ---- Usage --------------------------------------------------------------------------------------
function resetText(t) {
  const min = Math.round((t - Date.now()) / 60000); if (!t) return ''; if (min < 1) return 'Resets now';
  const left = min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} d ${Math.floor(min % 1440 / 60)} h`;
  return `Resets in ${left}, ${new Date(t).toLocaleString([], { ...(min >= 720 && { weekday: 'short' }), hour: 'numeric', minute: '2-digit' })}`;
}
let usageAsk = 0;
function openUsage() {
  const d = $('usage'), s = S.settings, plan = s.provider === 'claude' && s.claudeAuth === 'signin', list = h('div', { 'aria-live': 'polite' });
  const more = h('p', { class: 'hint', hidden: true }, 'You have one Claude account, so there is nothing to switch to yet. ', btn('Add an account', () => { d.close(); openSettings(); }, 'wiki'));
  const bar = (a, w) => h('div', { class: `limit${w.used >= 90 ? ' high' : ''}` }, h('div', {}, h('span', {}, w.label), h('b', {}, `${w.used}% used`)), h('progress', { max: 100, value: w.used, 'aria-label': `${a.label}, ${w.label}` }), h('small', {}, resetText(w.resets)));
  const show = l => {
    more.hidden = l.length > 1;
    list.replaceChildren(...l.map(a => h('section', { class: 'usage' }, h('div', { class: 'pack' }, h('span', {}, h('strong', {}, a.label), h('small', {}, [a.current && 'In use', a.ready ? a.text : 'Not signed in', a.limited && 'Usage ran out'].filter(Boolean).join(' - '))),
      !a.current && a.ready && btn('Use', async () => { await call('accounts:use', a.id); checkAi(); await load(); }, 'plain')), a.usage.windows.map(w => bar(a, w)), a.usage.text && h('p', { class: 'hint' }, a.usage.text))));
  };
  const refresh = btn('Refresh', () => load(), 'plain');
  const load = async () => {
    const mine = ++usageAsk; refresh.disabled = true; if (!list.children.length) list.replaceChildren(h('p', { class: 'hint' }, 'Reading your usage'));
    try { const l = await call('usage:get'); if (mine === usageAsk && l) show(l); }
    catch (e) { if (mine === usageAsk) list.replaceChildren(h('p', { class: 'error' }, e.message)); }
    finally { if (mine === usageAsk) refresh.disabled = false; }
  };
  const flip = async e => { try { S.settings = await call('settings:save', { autoSwitch: e.target.checked }); } finally { e.target.checked = S.settings.autoSwitch; } };
  d.replaceChildren(h('header', {}, h('h2', { id: 'usage-title' }, 'Usage'), h('div', { class: 'acts' }, plan && refresh, btn('Close', () => d.close()))), h('div', { class: 'in' },
    plan ? list : h('p', { class: 'hint' }, s.provider === 'claude' ? 'You are using an Anthropic API key. It is billed for what you use, so it has no session or weekly limit.' : 'Codex does not share its limits with ForeGPT. Session and weekly usage only show for a Claude sign-in.'),
    plan && h('fieldset', {}, h('label', { class: 'switch' }, h('input', { type: 'checkbox', role: 'switch', id: 'autoswitch', checked: s.autoSwitch, onchange: attempt(flip) }), h('i'), 'Auto Switch'),
      h('p', { class: 'hint' }, 'When the account in use reaches a limit, ForeGPT carries on with the next account that still has usage.'), more)));
  if (!d.open) d.showModal(); if (plan) load();
}
$('open-usage').onclick = () => openUsage();

// ---- Settings -----------------------------------------------------------------------------------
let signInWatch = 0;
function openSettings() {
  const d = $('settings'), s = S.settings;
  const save = attempt(async p => { S.settings = await call('settings:save', p); renderModel(); renderCare(); renderEffort(); if ('care' in p && S.settings.care !== p.care) openSettings(); if ('provider' in p || 'claudeAuth' in p) { openSettings(); setStatus('ai', '', 'Checking your AI'); await checkAi(); } });
  const radio = (name, value, label, hint) => h('label', { class: 'opt' }, h('input', { type: 'radio', name, checked: s[name] === value, onchange: () => save({ [name]: value }) }), h('span', {}, label, hint && h('small', {}, hint)));
  const key = h('input', { type: 'password', placeholder: s.hasKey ? 'A key is saved' : 'sk-ant-', 'aria-label': 'Anthropic API key', autocomplete: 'off' });
  const model = h('input', { value: s.codexModel, placeholder: 'Leave empty for the default', 'aria-label': 'Model name', onchange: () => save({ codexModel: model.value.trim() }) });
  const packs = h('div', {});
  const showPacks = l => packs.replaceChildren(...l.map(p => h('div', { class: 'pack' }, h('span', {}, p.name, h('small', {}, `${[[p.notes, 'notes'], [p.code, 'Luau files'], [p.pictures, 'pictures']].filter(([n]) => n).map(([n, w]) => `${n.toLocaleString()} ${w}`).join(', ')}. ${p.license ? 'Has its own licence: ' + p.license.split('/').pop() : 'No licence for the whole pack, so do not share it'}`)), btn('Remove', () => pack('packs:remove', p.id)))));
  const pack = attempt(async (...a) => { showPacks(await call(...a)); });
  pack('packs:list');
  const accountsBox = h('div', {});
  const showAccounts = l => accountsBox.replaceChildren(...l.map(a => h('div', { class: 'pack' },
    h('span', {}, a.label, h('small', {}, [a.current && 'In use', a.limited ? 'Usage ran out. It works again later.' : a.ready ? [a.text, a.email].filter(Boolean).join(', ') : 'Not signed in'].filter(Boolean).join(' - ')), a.same && h('small', { class: 'error' }, `This is the same Claude account as "${a.same}", so it shares its limits. Press Sign in again and pick the other account in your browser.`)),
    h('div', { class: 'acts' }, !a.current && btn('Use', () => acc('accounts:use', a.id), 'plain'), btn(a.ready ? 'Sign in again' : 'Sign in', () => signIn('accounts:signin', a.id), 'plain'), a.id !== 'default' && btn('Remove', () => acc('accounts:remove', a.id))))));
  const acc = attempt(async (...a) => { showAccounts(await call(...a)); });
  // Signing in happens in another window, so the list looks again by itself for a while.
  const signIn = attempt(async (...a) => {
    showAccounts(await call(...a)); toast('A sign-in window opened. Finish signing in there. This list updates by itself.');
    const mine = ++signInWatch;
    for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 5000)); if (mine !== signInWatch || !d.open || !accountsBox.isConnected) return; showAccounts(await call('accounts:list')); }
  });
  if (s.provider === 'claude' && s.claudeAuth === 'signin') acc('accounts:list');
  const accName = h('input', { placeholder: 'Name, for example School', 'aria-label': 'Account name', maxLength: 40 });
  const addAccount = () => { const name = accName.value; accName.value = ''; return signIn('accounts:add', name); };
  const claude = s.provider === 'claude';
  d.replaceChildren(h('header', {}, h('h2', { id: 'settings-title' }, 'Settings'), btn('Close', () => d.close())), h('div', { class: 'in' },
    h('fieldset', {}, h('legend', {}, 'Which AI does the thinking'), radio('provider', 'claude', 'Claude'), radio('provider', 'codex', 'ChatGPT, through Codex', 'Needs the Codex app from OpenAI, installed and signed in.')),
    claude ? h('fieldset', {}, h('legend', {}, 'How to connect Claude'), radio('claudeAuth', 'signin', 'The Claude sign-in already on this computer', 'For your own use. Sign in by running "claude auth login" in a terminal.'), radio('claudeAuth', 'key', 'An Anthropic API key', 'Billed by Anthropic for what you use. Kept encrypted on this computer.'),
      s.claudeAuth === 'key' && h('div', { class: 'field' }, key, btn('Save key', attempt(async () => { S.settings = await call('settings:key', key.value); openSettings(); await checkAi(); }), 'plain'), s.hasKey && btn('Remove', attempt(async () => { S.settings = await call('settings:key', ''); openSettings(); await checkAi(); })))) : null,
    claude && s.claudeAuth === 'signin' ? h('fieldset', {}, h('legend', {}, 'Claude accounts'),
      h('p', { class: 'hint' }, 'Add more Claude accounts, each signed in to its own account. When one runs out of usage, ForeGPT can move to the next one.'), accountsBox,
      h('div', { class: 'field' }, accName, btn('Add account', addAccount, 'plain'), btn('Refresh', () => acc('accounts:list'), 'plain')),
      h('p', { class: 'hint' }, 'Limits and Auto Switch are on the ', btn('Usage screen', () => { d.close(); openUsage(); }, 'wiki'), '.')) : null,
    claude ? h('fieldset', {}, h('legend', {}, 'Helpers'), h('label', { class: 'opt' }, h('input', { type: 'checkbox', checked: s.helpers, onchange: e => save({ helpers: e.target.checked }) }), h('span', {}, 'Use a reviewer and playtester when there is no team', h('small', {}, 'They look at finished work. Uses more of your plan.'))))
      : h('fieldset', {}, h('legend', {}, 'Model'), h('div', { class: 'field' }, model)),
    h('fieldset', {}, h('legend', {}, 'Token optimizer'), h('label', { class: 'opt' }, h('input', { type: 'checkbox', checked: s.saver, onchange: e => save({ saver: e.target.checked }) }), h('span', {}, 'Trim what the AI reads', h('small', {}, 'Folds repeated log lines, cuts very long results, sends smaller pictures and does not send the same text twice. Scripts stay word for word.'))), h('p', { class: 'hint' }, 'Long chats are always shortened at 400,000 tokens. A model with a smaller memory does it sooner.')),
    h('fieldset', {}, h('legend', {}, 'When to ask you first'), CARE.map(([id, label, about]) => radio('care', id, label, about)), h('p', { class: 'hint' }, 'This is for your chats. The auto creator keeps its own rules.')),
    h('fieldset', {}, h('legend', {}, 'Look'), radio('theme', 'system', 'Same as the computer'), radio('theme', 'light', 'Light'), radio('theme', 'dark', 'Dark')),
    h('fieldset', {}, h('legend', {}, 'Knowledge packs'), h('p', { class: 'hint' }, 'Add notes, Luau kits and icons you already have. The AI can then use them. They stay on this computer.'), packs,
      h('div', { class: 'field' }, btn('Add zip files', () => pack('packs:add', 'zip'), 'plain'), btn('Add a folder', () => pack('packs:add', 'folder'), 'plain'))),
    h('fieldset', {}, h('legend', {}, 'Updates'), h('div', { class: 'pack' }, h('span', { id: 'update-text', role: 'status' }), h('div', { class: 'acts', id: 'update-acts' })), h('label', { class: 'opt' }, h('input', { type: 'checkbox', checked: s.autoUpdate, onchange: e => save({ autoUpdate: e.target.checked }) }), h('span', {}, 'Get updates automatically', h('small', {}, 'Looks on GitHub when ForeGPT starts and every four hours. An update is installed when you restart or close ForeGPT.')))),
    h('p', { class: 'hint' }, `ForeGPT ${S.version}. Your games and chats stay on this computer, apart from what is sent to the AI you picked.`)));
  renderUpdate(); if (!d.open) d.showModal();
}

// ---- Updates ------------------------------------------------------------------------------------
const installUpdate = () => call('update:install');
function renderUpdate() {
  const u = S.update, t = $('update-text'); $('update').hidden = u.status !== 'ready'; if (!t) return;
  t.textContent = { idle: 'Not checked yet.', off: u.text, checking: 'Checking for updates', latest: 'You have the newest version.', downloading: `Downloading ${u.version}, ${u.percent}%`, ready: `Version ${u.version} is ready.`, error: u.text }[u.status];
  $('update-acts').replaceChildren(...(u.status === 'ready' ? [btn('Restart and update', installUpdate, 'go')] : ['idle', 'latest', 'error'].includes(u.status) ? [btn('Check now', () => call('update:check'), 'plain')] : []));
}
$('update').onclick = attempt(installUpdate);
on('update', u => { S.update = u; renderUpdate(); });

// ---- Auto creator -------------------------------------------------------------------------------
const isAuto = id => S.auto.games.some(g => g.id === id && ['working', 'waiting'].includes(g.status));
const ORDER = ['idea', 'build', 'assets', 'review', 'cover', 'publish', 'live'], SHORT = { idea: 'Idea', build: 'Build', assets: 'Art', review: 'Review', cover: 'Cover', publish: 'Publish', live: 'Out' };
const count = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`;
on('auto', async a => {
  const names = S.auto.games.map(g => g.id + g.name).join(); S.auto = a;
  if (a.games.map(g => g.id + g.name).join() !== names) S.games = (await call('boot')).games;
  renderGames(); renderSend(); if (S.screen === 'auto') renderAutoGames();
});
$('open-auto').onclick = () => { S.screen = 'auto'; renderGames(); renderAuto(); };
// Asked for every game and each time Loop is switched on. Resolves to a model, 'mix', or null when the user backs out.
const MIX = 'Let ForeGPT choose for each job';
function askModel(title, go) {
  const d = $('automodel'), s = S.settings, claude = s.provider === 'claude'; let picked = null;
  const opts = [...Object.entries(S.models).map(([v, t]) => [v, t, { 'claude-haiku-5-5': 'Uses the least of your plan. Weakest at hard code.', 'claude-sonnet-5-6': 'Good at building, with moderate usage.', 'claude-opus-5-6': 'Strongest, and uses your plan the fastest.' }[v]]), ['mix', MIX, 'Mixes models by job and by your spending setting.']];
  const name = h('input', { value: s.codexModel, placeholder: 'Leave empty for the default', 'aria-label': 'Codex model name' }), start = btn(go, async () => { if (!claude) S.settings = await call('settings:save', { codexModel: name.value.trim() }); picked = claude ? d.querySelector('input:checked')?.value ?? null : 'mix'; d.close(); }, 'go');
  start.disabled = claude;
  d.replaceChildren(h('header', {}, h('h2', { id: 'automodel-title' }, title), btn('Close', () => d.close())),
    h('div', { class: 'in' }, claude ? h('fieldset', {}, h('legend', { class: 'sr' }, 'Model'), opts.map(([v, t, about]) => h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'automodel', value: v, onchange: () => (start.disabled = false) }), h('span', {}, t, h('small', {}, about)))), h('p', { class: 'hint' }, 'One model does everything: the idea, building, its team and the review.'))
      : h('fieldset', {}, h('legend', {}, 'Codex model'), h('div', { class: 'field' }, name))),
    h('footer', {}, h('span', { class: 'gap' }), btn('Cancel', () => d.close(), 'plain'), start));
  d.showModal(); return new Promise(ok => d.addEventListener('close', () => ok(picked), { once: true }));
}
function renderAuto() {
  const s = S.settings, save = attempt(async p => { S.settings = await call('settings:save', p); renderAuto(); });
  const pick = (label, key, opts) => h('label', { class: 'pick' }, h('span', {}, label), h('select', { onchange: e => save({ [key]: Number(e.target.value) }) }, opts.map(([v, t]) => h('option', { value: v, selected: v === s[key] }, t))));
  const box = (key, label, hint) => h('label', { class: 'opt' }, h('input', { type: 'checkbox', checked: s[key], onchange: e => save({ [key]: e.target.checked }) }), h('span', {}, label, h('small', {}, hint)));
  const hint = h('textarea', { rows: 2, value: s.autoHint, placeholder: 'Leave empty and it chooses, or say what you like: cosy, co-op, about the sea', 'aria-label': 'What you would like', onchange: e => call('settings:save', { autoHint: e.target.value }).then(v => (S.settings = v)) });
  const key = h('input', { type: 'password', placeholder: s.hasRobloxKey ? 'A key is saved' : 'Paste your Open Cloud key', 'aria-label': 'Roblox key', autocomplete: 'off' });
  const keyNote = h('p', { class: 'hint' }, s.hasRobloxKey ? 'Checking the key' : 'Without a key, finished games wait for you to publish them from Studio.');
  const showKey = c => { if (!c?.ok) return; const l = [...(s.autoPublish || !s.autoPasses ? c.missing.publish : []), ...(s.autoPasses ? c.missing.passes : []), ...(s.autoImprove ? c.missing.feedback : [])]; keyNote.textContent = l.length ? `The key works, but it still needs: ${l.join(', ')}.` : 'The key works.'; };
  if (s.hasRobloxKey) call('roblox:check').then(showKey, e => { keyNote.textContent = e.message; });
  const saveKey = v => attempt(async () => { const r = await call('roblox:key', v()); S.settings = r.settings; renderAuto(); });
  $('auto').replaceChildren(
    h('div', { class: 'autohead' }, h('h2', {}, 'Let ForeGPT make the game'), h('p', {}, 'It looks at which Roblox games are popular now, thinks of its own game like one of them, builds it, makes the art, plays it, and keeps fixing until a strict review says it is done.'), hint,
      h('div', { class: 'acts' }, btn('Make a game', async () => { if (S.ai && !S.ai.ready) { openSettings(); throw new Error(`${S.ai.text}. Connect it here first.`); } S.settings = await call('settings:save', { autoHint: hint.value }); const model = await askModel('Which model should make this game?', 'Make the game'); if (model) await call('auto:create', hint.value, model); }, 'go'),
        h('label', { class: 'switch' }, h('input', { type: 'checkbox', role: 'switch', id: 'loop', checked: S.auto.loop, onchange: attempt(async e => { const on = e.target.checked; if (on && S.ai && !S.ai.ready) { e.target.checked = false; openSettings(); throw new Error(`${S.ai.text}. Connect it here first.`); } S.settings = await call('settings:save', { autoHint: hint.value }); const model = on ? await askModel('Which model should Loop use?', 'Start Loop') : ''; if (on && !model) { renderAutoGames(); return; } try { await call('auto:loop', on, model); } finally { renderAutoGames(); } }) }), h('i'), h('span', {}, 'Loop')))),
    h('p', { id: 'loop-note', class: 'hint' }),
    h('div', { id: 'auto-games' }),
    h('h3', {}, 'Limits'), h('div', { class: 'picks' }, pick('At the same time', 'autoAtOnce', [[1, '1 game'], [2, '2 games'], [3, '3 games']]), pick('New games a day', 'autoPerDay', [1, 2, 3, 5].map(n => [n, String(n)])), pick('Tokens per game', 'autoBudget', [[20, '20 million'], [50, '50 million'], [100, '100 million'], [0, 'No limit']]), pick('Highest price', 'autoMaxPrice', [49, 99, 199, 499].map(n => [n, `${n} Robux`]))),
    h('p', { class: 'hint' }, 'Each game gets its own Studio window. Three at once needs a strong computer and uses your AI plan quickly. Roblox may hide games that look mass-produced, so a few good ones do better than many.'),
    h('h3', {}, 'What it may do on Roblox alone'), box('autoPublish', 'Publish finished games', 'As private games. You make them public.'), box('autoPasses', 'Make game passes and products', 'They go on sale when the game is public. Roblox never lets anyone delete them.'), box('autoImprove', 'Improve public games from player feedback', 'Publishes updates to your players.'),
    h('h3', {}, 'Roblox key'), h('div', { class: 'field' }, key, btn('Save key', saveKey(() => key.value), 'plain'), s.hasRobloxKey && btn('Remove', saveKey(() => ''))), keyNote,
    h('details', { class: 'steps' }, h('summary', {}, 'How to make a key'), h('ol', { class: 'how' }, h('li', {}, 'Open the ', btn('Roblox credentials page', () => call('link', 'https://create.roblox.com/dashboard/credentials'), 'wiki'), ' and create an API key on your own account, not a group.'), h('li', {}, 'Leave "Restrict by Experience" off, so it also covers games that do not exist yet.'),
      h('li', {}, 'To publish, add: universe (write, publish), universe-places (write), universe.place (write), asset (read, write).'), h('li', {}, 'For passes, add: game-pass (read, write), developer-product (read, write).'), h('li', {}, 'For feedback, add: universe (read), universe.analytics (read).')), h('p', { class: 'hint' }, 'The key is kept encrypted on this computer. The AI never sees it.')));
  renderAutoGames();
}
function renderAutoGames() {
  const box = $('auto-games'); if (!box) return; const a = S.auto, busy = a.games.filter(g => isAuto(g.id)).length;
  $('loop').checked = a.loop; $('loop-note').textContent = a.note || (a.loop ? `Loop is on. ${busy} of ${S.settings.autoAtOnce} being made, ${a.today} of ${S.settings.autoPerDay} started today.` : 'With Loop on, it starts the next game by itself, several at a time if you allow it.');
  box.replaceChildren(...a.games.map(g => {
    const at = ORDER.indexOf({ fix: 'review', improve: 'build' }[g.stage] ?? g.stage), live = isAuto(g.id), avg = g.scores && ['works', 'fun', 'clear', 'looks', 'safe'].reduce((n, k) => n + g.scores[k], 0) / 5;
    return h('article', { class: 'agame is-' + g.status }, h('div', { class: 'top' }, h('div', {}, h('h4', {}, g.name), g.pitch && h('p', {}, g.pitch)),
      h('div', { class: 'acts' }, btn('Open', () => openGame(g.id)), live ? btn('Stop', () => call('auto:stop', g.id), 'plain') : h('span', {}, btn(g.stage === 'live' ? 'Check now' : 'Continue', async () => { const model = g.model || await askModel(`Which model should carry on with ${g.name}?`, 'Continue'); if (model) await call('auto:resume', g.id, model); }, 'plain')))),
      h('ol', { class: 'track', 'aria-label': 'Progress' }, ORDER.map((k, i) => h('li', { class: i < at || (i === at && g.stage === 'live') ? 'done' : i === at ? 'now' : '', 'aria-current': i === at ? 'step' : null }, SHORT[k]))),
      h('p', { class: 'say' }, g.text),
      g.status === 'yours' && h('div', { class: 'acts' }, g.placeId ? btn('Open it on Roblox', () => call('link', `https://create.roblox.com/dashboard/creations/experiences/${g.universeId}/overview`), 'go') : g.file && btn('Show the game file', () => call('auto:file', g.id), 'plain')),
      h('p', { class: 'hint' }, [S.settings.provider === 'claude' && (S.models[g.model] ?? (g.model === 'mix' && 'Mixed models')), g.like && `Inspired by ${g.like}`, g.notes && `${g.notes} ${g.notes === 1 ? 'note' : 'notes'} used`, avg !== null && `Score ${avg.toFixed(1)} of 10`, g.items.length && `${g.items.length} ${g.items.length === 1 ? 'item' : 'items'} to sell`, g.tokens && `${count(g.tokens)} tokens`, g.saved > 999 && `${count(g.saved)} saved`].filter(Boolean).join(', ')));
  }));
}

// ---- Library ------------------------------------------------------------------------------------
const openLibrary = attempt(async title => {
  const d = $('library'), left = h('div', {}), right = h('div', {}), results = h('div', {}), q = h('input', { type: 'search', placeholder: 'Search, or describe a bug', 'aria-label': 'Search the notes' });
  const item = n => h('li', {}, btn([n.title ?? n, n.section && h('small', {}, n.section)], () => show(n.title ?? n)));
  const show = attempt(async t => {
    const n = await call('notes:read', t); if (!n) throw new Error('That note is not in this copy.');
    const linked = s => s.replace(/!\[\[.*?\]\]/g, '').replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, a, b) => `[${(b ?? a).replace(/[[\]]/g, '')}](https://note.invalid/${encodeURIComponent(a.trim())})`);
    const body = prose(linked(n.text));
    if (!n.text.startsWith('# ')) body.prepend(h('h2', {}, n.title));
    if (n.tldr) (body.querySelector('h1,h2') ?? body.firstChild).after(h('div', { class: 'key' }, prose(linked(n.tldr))));
    for (const a of body.querySelectorAll('a[href^="https://note.invalid/"]')) a.replaceWith(h('button', { type: 'button', class: 'wiki', onclick: () => show(decodeURIComponent(a.getAttribute('href').slice(21))) }, a.textContent));
    right.replaceChildren(body); right.scrollTop = 0;
  });
  const browse = async () => results.replaceChildren(...(await call('notes:sections')).map(s => h('details', {}, h('summary', {}, `${s.name} (${s.titles.length})`), h('ul', {}, s.titles.map(item)))));
  let t; q.oninput = () => { clearTimeout(t); t = setTimeout(attempt(async () => { if (!q.value.trim()) return browse(); const r = await call('notes:search', q.value); results.replaceChildren(r.notes.length ? h('ul', {}, r.notes.map(item)) : h('p', { class: 'hint' }, 'Nothing matches. Try other words.')); }), 150); };
  left.append(h('div', { class: 'find' }, q), results);
  right.append(h('h2', {}, `${S.source.notes.toLocaleString()} Roblox notes`), h('p', {}, 'The AI checks these before it builds. You can read them too.'),
    h('p', { class: 'hint' }, `From ${S.source.name} ${S.source.version} by LihFolk, shared under `, btn('CC BY 4.0', () => call('link', 'https://creativecommons.org/licenses/by/4.0/'), 'wiki'), '. ', btn('Source', () => call('link', 'https://github.com/lihfolk-cy/v2-vault'), 'wiki'), '. Used unchanged. LihFolk does not endorse ForeGPT.'),
    h('p', { class: 'hint' }, 'Also includes ', btn('roblox-dev', () => call('link', 'https://github.com/ivar-anon/roblox-dev'), 'wiki'), ' by Ivar, under the MIT License.'));
  d.replaceChildren(h('header', {}, h('h2', { id: 'library-title' }, 'Roblox notes'), btn('Close', () => d.close())), h('div', { class: 'lib' }, left, right));
  d.showModal(); await browse(); if (typeof title === 'string') show(title); else q.focus();
});
$('open-library').onclick = () => openLibrary();

// ---- Start --------------------------------------------------------------------------------------
const boot = await call('boot');
Object.assign(S, boot, { running: new Map(boot.running.map(r => [r.gameId, r])) });
if (boot.platform === 'darwin') document.body.classList.add('mac');
if (boot.rounded) document.body.classList.add('rounded');
renderStudio(); renderSend(); renderModel(); renderCare(); renderEffort(); S.update = await call('update:get'); renderUpdate(); await openGame([...S.running.keys()][0] ?? S.games[0]?.id); checkAi();
window.addEventListener('focus', () => { if (S.ai && !S.ai.ready) checkAi(); });
