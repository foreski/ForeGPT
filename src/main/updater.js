// Gets new versions from the app's GitHub Releases. The installer only runs when the user restarts or closes ForeGPT.
const FIRST_MS = 10000, EVERY_MS = 4 * 3600000;
const friendly = e => {
  const m = String(e?.message ?? e);
  if (/sha512|checksum/i.test(m)) return 'The download did not match the release, so it was thrown away. Try again later.';
  if (/\b404\b|No published versions|Unable to find latest version|Cannot find latest/i.test(m)) return 'No release was found on GitHub.';
  if (/ENOTFOUND|ECONN|ETIMEDOUT|ERR_(INTERNET|NAME|NETWORK|CONNECTION|TIMED)|net::/i.test(m)) return 'GitHub could not be reached. Check your internet.';
  return `The update did not work: ${m.split('\n')[0].slice(0, 160)}`;
};

export class Updater {
  constructor({ source = null, enabled = () => true, busy = () => false, changed = () => {} }) {
    Object.assign(this, { source, enabled, busy, changed }); this.state = source ? { status: 'idle' } : { status: 'off', text: 'Updates work in the installed app.' };
    if (!source) return;
    Object.assign(source, { autoDownload: true, autoInstallOnAppQuit: true, allowDowngrade: false, logger: null });
    source.on('update-available', i => this.#set({ status: 'downloading', version: i.version, percent: 0 }));
    source.on('update-not-available', () => this.#set({ status: 'latest' }));
    source.on('download-progress', p => { const percent = Math.floor(p.percent); if (percent !== this.state.percent) this.#set({ ...this.state, status: 'downloading', percent }); });
    source.on('update-downloaded', i => this.#set({ status: 'ready', version: i.version }));
    source.on('error', e => this.#set({ status: 'error', text: friendly(e) }));
  }
  #set(s) { this.state = s; this.changed(s); }

  start() {
    if (!this.source) return;
    const look = () => { if (this.enabled()) this.check(); };
    this.timers = [setTimeout(look, FIRST_MS), setInterval(look, EVERY_MS)];
  }
  stop() { clearTimeout(this.timers?.[0]); clearInterval(this.timers?.[1]); }

  async check() {
    if (!this.source || ['checking', 'downloading', 'ready'].includes(this.state.status)) return this.state;
    this.#set({ status: 'checking' });
    // Problems with the download arrive through the error event above.
    try { const r = await this.source.checkForUpdates(); r?.downloadPromise?.catch(() => {}); } catch (e) { this.#set({ status: 'error', text: friendly(e) }); }
    return this.state;
  }
  install() {
    if (this.state.status !== 'ready') throw new Error('There is no update ready.');
    if (this.busy()) throw new Error('ForeGPT is still working on a game. Stop it or let it finish, then update.');
    setImmediate(() => this.source.quitAndInstall(true, true)); return true;
  }
}
