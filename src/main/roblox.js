// The few things ForeGPT may do on Roblox itself, with the user's own Open Cloud key.
// The AI never sees the key and cannot call this file. Only the auto creator does, after the user switched it on.
import fs from 'node:fs';
import path from 'node:path';

const HOST = 'https://apis.roblox.com';
export const BLANK_TEMPLATE = 95206881; // Roblox's own Baseplate
// What the key needs, and what each part is for. Shown in Settings.
export const NEEDS = {
  publish: [['universe', 'write'], ['universe', 'publish'], ['universe-places', 'write'], ['universe.place', 'write'], ['asset', 'read'], ['asset', 'write']],
  passes: [['game-pass', 'read'], ['game-pass', 'write'], ['developer-product', 'read'], ['developer-product', 'write']],
  feedback: [['universe', 'read'], ['universe.analytics', 'read']],
};
const wait = (ms, signal) => new Promise((ok, no) => {
  if (signal?.aborted) return no(new Error('Stopped.'));
  const t = setTimeout(done, ms); function done() { signal?.removeEventListener('abort', stop); ok(); } function stop() { clearTimeout(t); no(new Error('Stopped.')); }
  signal?.addEventListener('abort', stop, { once: true });
});
const id = v => { const s = String(v ?? ''); if (!/^\d{1,20}$/.test(s) || s === '0') throw new Error('Roblox did not send back a usable id.'); return s; };

export class Roblox {
  constructor({ getKey, fetch: f = globalThis.fetch, pause = 2000 }) { Object.assign(this, { getKey, fetch: f, pause }); }

  async #send(method, url, { json, form, signal, tries = 4 } = {}) {
    const key = this.getKey(); if (!key) throw new Error('Add your Roblox key in the auto creator first.');
    for (let n = 1; ; n++) {
      const body = form ? form() : json ? JSON.stringify(json) : undefined;
      let r;
      try { r = await this.fetch(HOST + url, { method, redirect: 'error', headers: { 'x-api-key': key, ...(json && { 'content-type': 'application/json' }) }, body, signal: AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]) }); }
      catch (e) { if (signal?.aborted) throw new Error('Stopped.'); if (method === 'GET' && n < tries) { await wait(this.pause * n, signal); continue; } throw new Error('Roblox could not be reached. Check your internet connection.'); }
      const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
      if (r.ok) return { status: r.status, data: data ?? {} };
      // Only a busy answer is safe to repeat: anything else might already have made something.
      if ((r.status === 429 || (method === 'GET' && r.status >= 500)) && n < tries) { await wait(Math.min(60000, (Number(r.headers.get('retry-after')) || this.pause / 1000 * 2 ** n) * 1000), signal); continue; }
      const why = String(data?.message ?? data?.error?.message ?? data?.errors?.[0]?.message ?? data?.errorMessage ?? '').slice(0, 300);
      const e = new Error(r.status === 401 ? 'Roblox did not accept your key. It may be expired. Make a new one and save it.' : r.status === 403 ? `Your Roblox key is not allowed to do this${why ? `: ${why}` : ''}. Check its permissions.` : r.status === 429 ? 'Roblox says there were too many requests today. Try again later.' : `Roblox said no (${r.status})${why ? `: ${why}` : ''}.`);
      e.status = r.status; if (r.status === 401 || r.status === 403) e.code = 'account'; throw e;
    }
  }

  /** Looks the key up. Returns who it belongs to and which permissions are missing. */
  async check(key = this.getKey()) {
    if (!key) return { ok: false, text: 'No Roblox key yet' };
    let r; try { r = await this.fetch(`${HOST}/api-keys/v1/introspect`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apiKey: key }), signal: AbortSignal.timeout(20000) }); } catch { throw new Error('Roblox could not be reached to check the key.'); }
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error('Roblox does not know that key.');
    if (d.enabled === false || d.expired) throw new Error('That key is switched off or expired.');
    const has = (name, op) => (d.scopes ?? []).some(s => s.name === name && (s.operations ?? []).includes(op));
    const missing = Object.fromEntries(Object.entries(NEEDS).map(([k, l]) => [k, l.filter(([n, o]) => !has(n, o)).map(([n, o]) => `${n}:${o}`)]));
    return { ok: true, userId: id(d.authorizedUserId), missing };
  }

  /** Makes a new private game. Nobody can play it until the user releases it. */
  async createGame(signal) {
    const { data } = await this.#send('POST', '/universes/v1/universes/create', { json: { templatePlaceId: BLANK_TEMPLATE, isPublish: false }, signal });
    return { universeId: id(data.universeId), placeId: id(data.rootPlaceId) };
  }
  async setDetails({ universeId, placeId }, { name, description }, signal) {
    await this.#send('PATCH', `/cloud/v2/universes/${id(universeId)}/places/${id(placeId)}?updateMask=displayName,description`, { json: { displayName: name, description }, signal });
  }
  async publish(placeId, file, signal) {
    const xml = /\.rbxlx$/i.test(file), bytes = fs.readFileSync(file);
    const { data } = await this.#send('PATCH', `/assets/v1/assets/${id(placeId)}`, { signal, form: () => { const f = new FormData(); f.set('request', JSON.stringify({ assetId: Number(placeId), assetType: 'Place', published: true })); f.set('fileContent', new Blob([bytes], { type: xml ? 'application/xml' : 'application/octet-stream' }), path.basename(file)); return f; } });
    const r = await this.#operation(data, signal);
    if (r.isPublished === false) throw new Error('Roblox saved the new version but did not publish it.');
    return r;
  }
  async #operation(op, signal) {
    for (let n = 0; n < 60; n++) {
      if (op.error) throw new Error(`Roblox could not finish the upload: ${String(op.error.message ?? '').slice(0, 300)}`);
      if (op.done) return op.response ?? {};
      const m = /^operations\/([\w-]+)$/.exec(op.path ?? '') ?? (op.operationId && [0, op.operationId]); if (!m) throw new Error('Roblox gave an answer ForeGPT does not understand.');
      await wait(this.pause, signal); op = { path: op.path, operationId: op.operationId, ...(await this.#send('GET', `/assets/v1/operations/${m[1]}`, { signal })).data };
    }
    throw new Error('Roblox is still working on the upload. Try again in a few minutes.');
  }
  async uploadImage(userId, name, png, signal) {
    const { data } = await this.#send('POST', '/assets/v1/assets', { signal, form: () => { const f = new FormData(); f.set('request', JSON.stringify({ assetType: 'Image', displayName: name.slice(0, 50), description: '', creationContext: { creator: { userId: String(userId) }, assetPrivacy: 'OpenUse' } })); f.set('fileContent', new Blob([png], { type: 'image/png' }), 'picture.png'); return f; } });
    return id((await this.#operation(data, signal)).assetId);
  }
  async #setAsset(placeId, mask, patch, signal) {
    await this.#send('PATCH', `/assets/v1/assets/${id(placeId)}?updateMask=${mask}`, { signal, form: () => { const f = new FormData(); f.set('request', JSON.stringify({ assetId: Number(placeId), ...patch })); return f; } });
  }
  setIcon(placeId, image, signal) { return this.#setAsset(placeId, 'icon', { icon: `assets/${id(image)}` }, signal); }
  setThumbnail(placeId, image, altText, signal) { return this.#setAsset(placeId, 'previews', { previews: [{ asset: `assets/${id(image)}`, altText }] }, signal); }

  // ---- Passes and products. They can never be deleted, so one with the same name is always reused.
  async listItems(universeId, kind, signal) {
    const pass = kind === 'pass', out = []; let token = '';
    do {
      const { data } = await this.#send('GET', pass ? `/game-passes/v1/universes/${id(universeId)}/game-passes/creator?pageSize=50${token && `&pageToken=${encodeURIComponent(token)}`}` : `/developer-products/v2/universes/${id(universeId)}/developer-products/creator?pageSize=50${token && `&pageToken=${encodeURIComponent(token)}`}`, { signal });
      out.push(...(pass ? data.gamePasses : data.developerProducts) ?? []); token = data.nextPageToken ?? '';
    } while (token && out.length < 500);
    return out.map(x => ({ id: String(pass ? x.gamePassId : x.productId), name: x.name, onSale: !!x.isForSale }));
  }
  async createItem(universeId, { kind, name, description, price }, signal) {
    const same = (await this.listItems(universeId, kind, signal)).find(x => x.name === name); if (same) return same.id;
    const url = kind === 'pass' ? `/game-passes/v1/universes/${id(universeId)}/game-passes` : `/developer-products/v2/universes/${id(universeId)}/developer-products`;
    const { data } = await this.#send('POST', url, { signal, tries: 1, form: () => fields({ name, description, price, isForSale: false }) });
    return id(kind === 'pass' ? data.gamePassId : data.productId);
  }
  async sell(universeId, { kind, id: item, price }, signal) {
    const url = kind === 'pass' ? `/game-passes/v1/universes/${id(universeId)}/game-passes/${id(item)}` : `/developer-products/v2/universes/${id(universeId)}/developer-products/${id(item)}`;
    await this.#send('PATCH', url, { signal, form: () => fields({ price, isForSale: true }) });
  }

  // ---- What players think. All of this text is written by strangers.
  async isPublic(universeId, signal) { return (await this.#send('GET', `/cloud/v2/universes/${id(universeId)}`, { signal })).data.visibility === 'PUBLIC'; }
  async feedback(universeId, signal) {
    const { data } = await this.#send('GET', `/universe-analytics-insights/v2/universes/${id(universeId)}/insights?insightTypes=INSIGHT_TYPE_PLAYER_FEEDBACK_REPORT_7_DAYS`, { signal });
    const out = { count: 0, report: '', quotes: [] };
    walk(data.insights ?? [], (k, v) => {
      if (k === 'totalNumberOfExamples') out.count = Math.max(out.count, Number(v) || 0);
      if (k === 'generatedReport' && typeof v === 'string' && !out.report) out.report = plain(v, 4000);
      if (k === 'playerFeedbackExample' && typeof v === 'string' && out.quotes.length < 30) out.quotes.push(plain(v, 200));
    });
    out.count = Math.max(out.count, out.quotes.length); return out;
  }
  async metric(universeId, metric, signal) {
    const end = new Date(), start = new Date(end - 7 * 864e5);
    let r = await this.#send('POST', `/analytics-query-api/v1/universes/${id(universeId)}/metrics`, { json: { metric, granularity: 'OneDay', startTime: start.toISOString(), endTime: end.toISOString() }, signal });
    for (let n = 0; n < 20 && !r.data.done; n++) {
      const p = String(r.data.path ?? '').replace(/^\//, ''); if (!/^[\w./-]+$/.test(p) || p.includes('..')) return null;
      await wait(this.pause, signal); r = await this.#send('GET', `/analytics-query-api/${p}`, { signal });
    }
    const pts = (r.data.response?.values ?? []).flatMap(v => v.dataPoints ?? []).map(p => Number(p.value)).filter(Number.isFinite);
    return pts.length ? pts.reduce((a, b) => a + b, 0) / pts.length : null;
  }
}
const fields = o => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const plain = (s, n) => s.replace(/[\u0000-\u001f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
function walk(v, see) { if (Array.isArray(v)) v.forEach(x => walk(x, see)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { see(k, x); walk(x, see); } }
