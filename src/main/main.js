import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, protocol, safeStorage, session, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { Studio } from './studio.js';
import { Knowledge, Modules } from './knowledge.js';
import { Gateway } from './gateway.js';
import { Builder } from './builder.js';
import { askJson, claudeStatus, codexStatus } from './agents.js';
import { MODE_IDS } from './prompt.js';
import { restoreScripts, collectScripts } from './backup.js';
import { optimize } from './optimizer.js';
import { MODELS, ROLES } from './team.js';
import { Packs } from './packs.js';
import { Popular } from './popular.js';
import { UI_STYLES } from './styles.js';
import { Auto } from './auto.js';
import { Roblox } from './roblox.js';
import { Accounts } from './accounts.js';
import { autoCheck } from './autocheck.js';
import { Updater } from './updater.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '../..');
const ORIGIN = 'app://foregpt';
const VENDOR = {
  'marked.js': 'marked/lib/marked.esm.js', 'purify.js': 'dompurify/dist/purify.es.mjs',
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; base-uri 'none'; form-action 'none'";
const LINKS = /^https:\/\/(create\.roblox\.com|devforum\.roblox\.com|claude\.com|code\.claude\.com|platform\.claude\.com|developers\.openai\.com|creativecommons\.org|github\.com\/lihfolk-cy|github\.com\/ivar-anon)(\/|$)/;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

let optimizing = null, win, packs, store, studio, knowledge, gateway, builder, auto, roblox, accounts, updater;
const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

function serveFile(url) {
  const p = decodeURIComponent(new URL(url).pathname);
  const media = p.match(/^\/media\/([a-f0-9]{12})\/(shots|pictures)\/([\w-]+\.(?:png|jpg|webp))$/);
  if (media) return path.join(store.dir(media[1]), media[2], media[3]);
  const v = p.match(/^\/vendor\/([\w.-]+)$/);
  if (v) return VENDOR[v[1]] ? path.join(ROOT, 'node_modules', VENDOR[v[1]]) : null;
  const base = path.join(ROOT, 'src/renderer'), f = path.normalize(path.join(base, p === '/' ? 'index.html' : p));
  return f.startsWith(base + path.sep) ? f : null;
}

const keyFile = (name = 'anthropic') => path.join(store.root, `${name}-key.bin`);
function getKey(name = 'anthropic') { try { return safeStorage.decryptString(fs.readFileSync(keyFile(name))); } catch { return null; } }
function setKey(k, name = 'anthropic') {
  if (!k) { fs.rmSync(keyFile(name), { force: true }); return; }
  if (name === 'anthropic' && !/^sk-ant-[\w-]{20,}$/.test(k)) throw new Error('That does not look like an Anthropic API key. It starts with sk-ant-.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot store the key safely, so it was not saved.');
  fs.writeFileSync(keyFile(name), safeStorage.encryptString(k));
}
const aiStatus = async () => {
  const s = store.settings(); if (s.provider === 'codex') return codexStatus();
  if (s.claudeAuth === 'key') return getKey() ? claudeStatus(true) : { ready: false, text: 'No API key yet' };
  const a = accounts.current(), r = await claudeStatus(null, a.dir);
  return { ...r, text: accounts.list().length > 1 ? `${r.text} - ${a.label}` : r.text };
};
const publicSettings = () => ({ ...store.settings(), hasKey: fs.existsSync(keyFile()), hasRobloxKey: fs.existsSync(keyFile('roblox')) });
const aiKey = s => { if (s.provider !== 'claude' || s.claudeAuth !== 'key') return null; const k = getKey(); if (!k) throw Object.assign(new Error('Add your Anthropic API key in Settings first.'), { code: 'account' }); return k; };
// One question to Claude. On a usage limit, it moves to the next account with usage left and asks again.
async function askClaude(q) {
  const s = store.settings();
  for (;;) {
    const account = s.provider === 'claude' && s.claudeAuth === 'signin' ? accounts.current() : null;
    try { return await askJson({ ...q, settings: s, key: aiKey(s), cwd: store.root, account }); }
    catch (e) {
      if (e.code !== 'limit' || !account || !s.autoSwitch) throw e;
      if (!accounts.markLimitedAndNext(account.id)) throw e;
    }
  }
}

// Pictures from Studio are bigger than the AI needs. The copy in the chat stays full size.
function shrink(data) {
  const i = nativeImage.createFromBuffer(Buffer.from(data, 'base64')), { width: w, height: h } = i.getSize(), max = 1024;
  if (Math.max(w, h) <= max) return null;
  const k = max / Math.max(w, h), to = [Math.round(w * k), Math.round(h * k)];
  return { data: i.resize({ width: to[0], height: to[1], quality: 'best' }).toJPEG(82).toString('base64'), mime: 'image/jpeg', from: [w, h], to };
}
function crop(file, w, h) {
  const i = nativeImage.createFromPath(file), s = i.getSize(); if (!s.width) throw new Error('The cover picture could not be read.');
  const k = Math.min(s.width / w, s.height / h), cw = Math.floor(w * k), ch = Math.floor(h * k);
  return i.crop({ x: (s.width - cw) >> 1, y: (s.height - ch) >> 1, width: cw, height: ch }).resize({ width: w, height: h, quality: 'best' }).toPNG();
}
// Each of these lets ForeGPT act on the user's Roblox account alone, so switching one on is always confirmed here.
const ALONE = {
  autoPublish: ['Let ForeGPT publish finished games by itself?', 'After a game passes its review, ForeGPT creates a new private game on your Roblox account, uploads the place, its name, description and pictures, and publishes it. It makes at most five new games a day.\n\nNew games stay private until you answer the content questions on Roblox and make them public. Pictures and models made for a game are uploaded to your account.'],
  autoPasses: ['Let ForeGPT make passes and products by itself?', 'ForeGPT creates up to four game passes or products per game, up to the price you set. Roblox does not let anyone delete these. They go on sale by themselves once you have made the game public.'],
  autoImprove: ['Let ForeGPT update public games by itself?', 'Once a day ForeGPT reads player feedback. When there is enough, it changes the game, reviews it, and publishes the update to your players without asking. That can happen every three days at most.'],
};
const FULL = ['Turn on Full Access?', "In your chats, the AI will never stop to ask you. That includes changing saved player data, publishing, making passes, uploading, saving over your place file, adding other people's assets, opening websites and deleting large parts of your place. Some of that cannot be undone.\n\nThe auto creator keeps its own rules. You can switch this off at any time, and it works at once."];
async function saveSettings(p) {
  const now = store.settings();
  if (p?.care === 'full' && now.care !== 'full') {
    const { response } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Turn on Full Access', 'Cancel'], defaultId: 1, cancelId: 1, message: FULL[0], detail: FULL[1] });
    if (response !== 0) return publicSettings();
  }
  for (const k of Object.keys(ALONE)) if (p?.[k] === true && !now[k]) {
    const { response } = await dialog.showMessageBox(win, { type: 'question', buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1, message: ALONE[k][0], detail: ALONE[k][1] });
    if (response !== 0) return publicSettings();
  }
  store.saveSettings(p); applyTheme(); auto.changed(); return publicSettings();
}

function handle(name, fn) {
  ipcMain.handle(name, async (e, ...a) => {
    if (!e.senderFrame?.url.startsWith(ORIGIN + '/')) throw new Error('Blocked');
    try { return { ok: true, value: await fn(...a) }; } catch (err) { return { ok: false, error: String(err.message) }; }
  });
}
function applyTheme() {
  nativeTheme.themeSource = store.settings().theme;
  const dark = nativeTheme.shouldUseDarkColors;
  if (process.platform !== 'darwin') win?.setTitleBarOverlay?.({ color: '#00000000', symbolColor: dark ? '#ececec' : '#1c1c1c', height: 42 });
}
const busyWith = id => builder.runs.has(id) || auto.isAuto(id);
const anyBusy = () => { if (builder.busy || auto.jobs.size) throw new Error('Stop the running games first.'); };

function registerIpc() {
  handle('boot', async () => ({ games: store.list(), settings: publicSettings(), studio: studio.state, styles: UI_STYLES, models: MODELS, roles: Object.fromEntries(Object.entries(ROLES).map(([id, r]) => [id, { name: r.name, does: r.does }])), running: builder.state(), auto: auto.state(), version: app.getVersion(), platform: process.platform, rounded: CUT_CORNERS && !win.isMaximized(),
    source: JSON.parse(fs.readFileSync(path.join(knowledge.root, 'source.json'), 'utf8')) }));
  handle('ai:status', aiStatus);
  handle('game:create', n => store.create(n));
  handle('game:open', id => ({ game: store.game(id), messages: store.messages(id), plan: store.plan(id), backups: store.backups(id) }));
  handle('game:update', (id, p) => store.update(id, { ...(p.name !== undefined && { name: p.name }), ...(p.style !== undefined && { style: String(p.style) }) }));
  handle('game:delete', async id => {
    if (busyWith(id)) throw new Error('Stop the running task first.');
    const { response } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Move to recycle bin', 'Keep it'], defaultId: 1, cancelId: 1, message: `Delete "${store.game(id).name}" from ForeGPT?`, detail: 'The chat, plan, pictures and script copies go to the recycle bin. Your Roblox place is not touched.' });
    if (response !== 0) return false;
    await shell.trashItem(store.dir(id)); return true;
  });
  handle('game:folder', async id => { await shell.openPath(store.dir(id)); });
  handle('run:start', a => { if (auto.isAuto(a?.gameId)) throw new Error('The auto creator is working on this game. Stop it first to take over.'); const p = builder.start(a); return Promise.race([p, new Promise(r => setTimeout(r, 300))]).then(() => true); });
  handle('prompt:optimize', async ({ text, mode, gameId, ultra }) => {
    const settings = store.settings(), key = aiKey(settings);
    optimizing?.abort(); const mine = (optimizing = new AbortController());
    try {
      return await optimize({ text, mode: MODE_IDS.includes(mode) ? mode : 'build', game: gameId ? store.game(gameId) : null, plan: gameId ? store.plan(gameId) : null, knowledge, packs, systems: gateway.modules.list(), settings, ultra: ultra === true,
        ask: q => askClaude({ ...q, signal: mine.signal }) });
    } catch (e) { if (mine.signal.aborted) return null; throw e; } finally { if (optimizing === mine) optimizing = null; }
  });
  handle('prompt:cancel', () => optimizing?.abort());
  handle('run:stop', id => { if (auto.isAuto(id)) auto.stop(id); else builder.stop(id); });
  handle('run:answer', (id, v) => builder.answer(id, v));
  handle('studio:select', id => studio.select(id));
  handle('settings:save', saveSettings);
  handle('auto:create', (hint, model) => { if (store.settings().claudeAuth === 'key') aiKey(store.settings()); return auto.create(hint, model); });
  handle('auto:resume', (id, model) => auto.resume(id, model));
  handle('auto:stop', id => auto.stop(id));
  handle('auto:loop', (on, model) => auto.setLoop(on, model));
  handle('auto:file', id => { shell.showItemInFolder(path.join(store.dir(id), auto.get(id).file ?? 'game.rbxlx')); });
  handle('roblox:check', () => roblox.check());
  handle('roblox:key', async k => { k = String(k ?? '').trim(); const r = k ? await roblox.check(k) : { ok: false, text: 'No Roblox key yet' }; setKey(k, 'roblox'); return { settings: publicSettings(), check: r }; });
  handle('settings:key', k => { setKey(String(k ?? '').trim()); return publicSettings(); });
  handle('update:get', () => updater.state);
  handle('update:check', () => updater.check());
  handle('update:install', () => updater.install());
  handle('accounts:list', () => accounts.statuses());
  // Only a Claude sign-in has session and weekly limits. An API key is billed per use, and Codex does not report its limits here.
  handle('usage:get', () => { const s = store.settings(); return s.provider === 'claude' && s.claudeAuth === 'signin' ? accounts.usage() : null; });
  handle('accounts:add', async label => { const a = accounts.add(label); accounts.signIn(a.id); return accounts.statuses(); });
  handle('accounts:remove', id => { accounts.remove(id); return accounts.statuses(); });
  handle('accounts:use', id => { accounts.use(id); return accounts.statuses(); });
  handle('accounts:signin', id => { accounts.signIn(id); return accounts.statuses(); });
  handle('notes:sections', async () => (await knowledge.load()).sections());
  handle('notes:search', async q => { await knowledge.load(); return { notes: knowledge.search(String(q), 20).map(({ heads, ...n }) => n), bugs: knowledge.findSymptoms(String(q), 3) }; });
  handle('notes:read', async t => { await knowledge.load(); const n = knowledge.read(t); return n && { title: n.title, section: n.section, tldr: n.tldr, text: n.text }; });
  handle('packs:list', () => packs.list());
  handle('packs:add', async kind => {
    anyBusy();
    const { canceled, filePaths } = await dialog.showOpenDialog(win, kind === 'folder' ? { title: 'Add a pack folder', properties: ['openDirectory'] } : { title: 'Add pack zip files', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Zip files', extensions: ['zip'] }] });
    if (canceled) return packs.list();
    for (const f of filePaths) try { packs.add(f); } catch (e) { throw new Error(`${path.basename(f)}: ${e.message}`); } finally { await knowledge.reload(); }
    return packs.list();
  });
  handle('packs:remove', async id => {
    anyBusy();
    const { response } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Remove', 'Keep it'], defaultId: 1, cancelId: 1, message: 'Remove this pack from ForeGPT?', detail: 'ForeGPT\'s copy is deleted. The zip or folder you added it from stays where it is.' });
    if (response === 0) { packs.remove(id); await knowledge.reload(); }
    return packs.list();
  });
  handle('backup:restore', async (id, name) => {
    anyBusy();
    const target = studio.state.studios.find(s => s.id === studio.state.selected);
    if (!target) throw new Error('Open your place in Roblox Studio first.');
    const scripts = store.backup(id, name);
    const { response } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Put scripts back', 'Cancel'], defaultId: 1, cancelId: 1, message: `Put ${scripts.length} scripts back into "${target.name}"?`, detail: 'Scripts with the same name and place are changed back to the saved version. Newer scripts stay. A copy of the scripts as they are now is saved first.' });
    if (response !== 0) return null;
    const now = await collectScripts(studio, target.id); if (now.length) store.saveBackup(id, now);
    return restoreScripts(studio, target.id, scripts);
  });
  handle('link', url => { if (!LINKS.test(url)) throw new Error('That link is not on the allowed list.'); return shell.openExternal(url); });
}

// Windows 11 and macOS round windows themselves. Windows 10 does not, so the corners are cut off here.
const CUT_CORNERS = process.platform === 'win32' && Number(os.release().split('.')[2]) < 22000, RADIUS = 12, EDGE = 0;
function roundCorners() {
  if (!CUT_CORNERS || win.isDestroyed() || win.isMinimized()) return;
  const [w, h] = win.getSize();
  if (win.isMaximized() || win.isFullScreen()) return win.setShape([]);
  win.setShape(Array.from({ length: RADIUS + 1 }, (_, y) => { const x = Math.round(RADIUS - Math.sqrt(RADIUS ** 2 - Math.max(0, RADIUS - y - .5) ** 2)); return { x: x + EDGE, y, width: w - 2 * x, height: h - 2 * y }; }));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 860, minHeight: 560, show: false, title: 'ForeGPT', backgroundColor: nativeTheme.shouldUseDarkColors ? '#161616' : '#f4f4f3',
    icon: path.join(ROOT, 'build/icon.png'), titleBarStyle: 'hidden', thickFrame: !CUT_CORNERS, titleBarOverlay: process.platform === 'darwin' ? true : { height: 42, color: '#00000000' },
    webPreferences: { preload: path.join(ROOT, 'src/preload/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu?.();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  for (const e of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(e, () => { roundCorners(); send('window', { rounded: CUT_CORNERS && !win.isMaximized() && !win.isFullScreen() }); });
  roundCorners();
  win.once('ready-to-show', () => win.show());
  win.loadURL(ORIGIN + '/index.html');
  applyTheme();
}

app.whenReady().then(async () => {
  store = new Store(app.getPath('userData'));
  const kroot = app.isPackaged ? path.join(process.resourcesPath, 'knowledge') : path.join(ROOT, 'resources/knowledge');
  packs = new Packs(app.isPackaged ? path.join(store.root, 'packs') : path.join(ROOT, 'packs'));
  knowledge = new Knowledge(kroot, packs); studio = new Studio();
  gateway = new Gateway({ studio, knowledge, modules: new Modules(kroot), store, packs, shrink, check: q => autoCheck(askClaude, q) });
  await gateway.listen();
  accounts = new Accounts({ root: store.root });
  builder = new Builder({ store, studio, gateway, getKey, accounts, send: (ch, d) => { if (d.kind === 'attention' && !win.isFocused()) win.flashFrame(true); send(ch, d); } });
  roblox = new Roblox({ getKey: () => getKey('roblox') });
  auto = new Auto({ store, studio, builder, roblox, knowledge, popular: new Popular({ file: path.join(store.root, 'popular.json') }), crop, send, ask: askClaude });
  // Loaded only in the installed app, which is the only one that can replace itself.
  updater = new Updater({ source: app.isPackaged ? (await import('electron-updater')).default.autoUpdater : null, enabled: () => store.settings().autoUpdate, busy: () => builder.busy || auto.jobs.size > 0, changed: s => send('update', s) });
  protocol.handle('app', async req => {
    const f = serveFile(req.url);
    if (!f) return new Response('Not found', { status: 404 });
    try { return new Response(await fs.promises.readFile(f), { headers: { 'content-type': TYPES[path.extname(f)] ?? (f.endsWith('.mjs') ? TYPES['.js'] : 'application/octet-stream'), 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } }); }
    catch { return new Response('Not found', { status: 404 }); }
  });
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  registerIpc();
  studio.on('state', s => send('studio', s));
  nativeTheme.on('updated', applyTheme);
  createWindow();
  studio.start(); auto.start(); updater.start();
  knowledge.load().catch(e => console.error(e));
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
}).catch(e => { dialog.showErrorBox('ForeGPT could not start', String(e.message)); app.quit(); });

app.on('window-all-closed', () => app.quit());
let closing = false;
app.on('will-quit', e => { if (closing) return; closing = true; e.preventDefault(); auto?.stopAll(true); builder?.stopAll(); gateway?.close(); Promise.race([studio?.stop(), new Promise(r => setTimeout(r, 2000))]).finally(() => app.exit()); });
