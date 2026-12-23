// The token optimizer. Every tool answer passes through here on its way to the AI.
// It only drops text the AI does not need. Script source is never reworded, because edits must match it exactly.
export const COMPACT_AT = 400000; // the chat is always shortened at this size, for both providers

const LIMIT = { get_console_output: 9000, search_game_tree: 16000, inspect_instance: 12000, script_grep: 14000, script_search: 12000, search_asset: 8000, execute_luau: 14000, http_get: 24000, get_best_practices: 24000, get_roblox_skill: 30000 };
const EXACT = new Set(['script_read', 'read_note', 'read_pack_file', 'system_example', 'get_roblox_skill']);
const REPEATS = new Set(['script_read', 'search_game_tree', 'inspect_instance', 'script_grep', 'script_search', 'read_note', 'read_pack_file', 'system_example', 'get_best_practices', 'get_roblox_skill', 'list_roblox_skills', 'http_get', 'search_notes', 'find_pack_files']);
export const tokensOf = s => Math.ceil(s.length / 4);
const pictureTokens = (w, h) => Math.ceil(w * h / 750);

/** Repeated log lines become one line with a count, even when their times differ. */
export function foldLines(text) {
  const out = []; let last = null, n = 0;
  const close = () => { if (n > 1) out[out.length - 1] += `  (x${n})`; };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd(), key = line.replace(/^\W*\d{1,2}:\d{2}:\d{2}(\.\d+)?\W*/, '');
    if (key === last) { if (key) n++; continue; }
    close(); out.push(line); last = key; n = 1;
  }
  close(); return out.join('\n');
}
function tidy(name, text) {
  if (EXACT.has(name)) return text;
  const t = text.trim();
  if (/^[[{]/.test(t)) try { return JSON.stringify(JSON.parse(t)); } catch { /* not JSON */ }
  return foldLines(text);
}
function cut(name, text) {
  const max = LIMIT[name]; if (!max || text.length <= max) return text;
  // The newest log lines matter most. For everything else the start does.
  const head = name === 'get_console_output' ? Math.floor(max * .25) : Math.floor(max * .85), tail = max - head;
  return `${text.slice(0, head)}\n[${text.length - max} characters left out to save tokens. Ask for something narrower to see them.]\n${text.slice(-tail)}`;
}

export class Saver {
  /** @param shrink turns a picture into a smaller one: (base64, mime) => {data, mime, from:[w,h], to:[w,h]} or null */
  constructor({ on = true, shared = false, shrink = null } = {}) { Object.assign(this, { on, shared, shrink }); this.saved = 0; this.seen = new Map(); }

  /** The AI's memory was shortened, so nothing can be assumed to be in it any more. */
  forget() { this.seen.clear(); }

  /** Pictures stay full size during a playtest, because clicks are aimed with them. */
  pack(name, args, content, { still = false } = {}) {
    if (!this.on) return content;
    return content.map(c => c.type === 'text' ? { ...c, text: this.#text(name, args, c.text) } : c.type === 'image' && still ? this.#picture(c) : c);
  }
  #text(name, args, text) {
    const small = cut(name, tidy(name, text)); this.saved += Math.max(0, tokensOf(text) - tokensOf(small));
    // Agents in a team do not share a memory, so "same as before" would be wrong for them.
    if (this.shared || !REPEATS.has(name) || small.length < 800) return small;
    const key = name + JSON.stringify(args);
    if (this.seen.get(key) === small) { // told once; asking again gives the full text
      this.seen.delete(key); this.saved += tokensOf(small);
      return 'Unchanged since you read it earlier in this task. If you no longer have it, call this again and you get the full text.';
    }
    this.seen.set(key, small); return small;
  }
  #picture(c) {
    try {
      const s = this.shrink?.(c.data, c.mimeType); if (!s) return c;
      this.saved += Math.max(0, pictureTokens(...s.from) - pictureTokens(...s.to));
      return { ...c, data: s.data, mimeType: s.mime };
    } catch { return c; }
  }
}
