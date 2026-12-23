// Which games are popular on Roblox right now, from the same public charts that everyone sees on roblox.com.
// No account and no key is used. Names and descriptions are written by strangers, so they are only ever data.
import fs from 'node:fs';

const HOUR = 36e5, FRESH = 6 * HOUR, KEEP = 7 * 24 * HOUR;
const CHARTS = [['top-trending', 'growing fastest', 16], ['up-and-coming', 'new and growing', 16], ['top-playing-now', 'most played', 8], ['top-revisited', 'players come back most', 8]];
const clean = (s, n) => String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, n);
export const plainName = s => String(s ?? '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export class Popular {
  constructor({ file, fetch: f = globalThis.fetch, now = Date.now, pause = 1500 }) { Object.assign(this, { file, fetch: f, now, pause }); }

  async #get(url, signal) {
    for (let n = 1; ; n++) {
      try {
        const r = await this.fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]) });
        if (!r.ok) throw new Error(`Roblox answered ${r.status}`);
        return await r.json();
      } catch (e) { if (signal?.aborted) throw new Error('Stopped.'); if (n >= 3) throw e; await new Promise(r => setTimeout(r, this.pause * n)); }
    }
  }
  /** Popular games that suit all ages. An older list of up to a week is used when Roblox cannot be reached. */
  async list(signal) {
    let old = null; try { old = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (!Array.isArray(old.games) || !old.games.length) old = null; } catch { /* no list yet */ }
    const age = old ? this.now() - old.at : Infinity; if (age < FRESH) return old.games;
    try {
      const games = await this.#read(signal); fs.writeFileSync(this.file, JSON.stringify({ at: this.now(), games })); return games;
    } catch (e) {
      if (signal?.aborted) throw e; if (age < KEEP) return old.games;
      throw new Error('Could not read which games are popular on Roblox. Check your internet connection, then press Continue.');
    }
  }
  async #read(signal) {
    const got = await Promise.allSettled(CHARTS.map(([id]) => this.#get(`https://apis.roblox.com/explore-api/v1/get-sort-content?sessionId=${crypto.randomUUID()}&sortId=${id}&device=all&country=all`, signal)));
    const seen = new Map();
    got.forEach((r, i) => { let left = CHARTS[i][2]; for (const g of r.value?.games ?? []) {
      const id = String(g?.universeId ?? ''), name = clean(g?.name, 80);
      if (!left || !/^\d{1,20}$/.test(id) || !name || g.isSponsored || !['minimal', 'mild'].includes(g.contentMaturity) || seen.has(id)) continue;
      left--; const up = Number(g.totalUpVotes) || 0, all = up + (Number(g.totalDownVotes) || 0);
      seen.set(id, { id, name, why: CHARTS[i][1], genre: clean(g.genreL1, 40), playing: Number(g.playerCount) || 0, liked: all ? Math.round(up / all * 100) : null, about: '' });
    } });
    if (seen.size < 5) throw new Error('Too few games came back.');
    const more = await this.#get(`https://games.roblox.com/v1/games?universeIds=${[...seen.keys()].join(',')}`, signal);
    for (const d of more.data ?? []) { const g = seen.get(String(d.id)); if (g) Object.assign(g, { about: clean(d.description, 450), genre: [g.genre, clean(d.genre_l2, 40)].filter(Boolean).join(', '), since: clean(d.created, 10), visits: Number(d.visits) || 0 }); }
    return [...seen.values()];
  }
}
export const describe = (g, i) => `${i + 1}. ${g.name} | ${g.genre} | ${g.why} | ${g.playing.toLocaleString('en-US')} playing now${g.visits ? `, ${g.visits.toLocaleString('en-US')} visits` : ''}${g.since ? ` since ${g.since}` : ''}${g.liked === null ? '' : `, ${g.liked}% like it`}\n   ${g.about || 'No description.'}`;
