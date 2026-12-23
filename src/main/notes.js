// Which notes an automatic build has to use at each step. Nobody is there to say "check the notes", so the app does:
// their key points go into the prompt, and the gateway refuses changes and verdicts until the notes are read.
const LOOP = 'Core Loops and Session Design', START = 'First-Time User Experience and Onboarding', RETURN = 'Retention and Return Hooks';
const SAVES = 'DataStore Fundamentals', REMOTES = 'Remote Abuse Patterns and Rate Limiting in Practice', SHOP = 'Developer Products and ProcessReceipt';
const SCREENS = 'Responsive UI for Phone Tablet Console and PC', MAPS = 'Level Design for Roblox', LIGHT = 'Stylized Lighting Recipes';
const SOUND = 'Sound Design for Games', JUICE = 'Juice on a Budget - Mobile and Low-End', COVER = 'Thumbnails Icons and Store Page';

const DESIGN = /^(Game Design and Genres|Gameplay Systems|Genre Systems End to End|Viral and Trend Game Teardowns|Case Studies of Top Roblox Games|Pack: )/;
// Blender, plugins, business and AI tool notes do not help an AI that only has the Studio tools.
const ELSEWHERE = /Blender|3D Modeling|Modelling|AI Tools|MCP|Pipelines|Plugins|Resource Library|Business|Team Collaboration|Community|Marketing|Production|Overview|Guides|Atlas|Rigs/;
const MIN_SCORE = 8;

const find = (k, query, limit, fits) => k.search(String(query ?? '').slice(0, 2000), 40).filter(n => n.score >= MIN_SCORE && fits(n.section)).slice(0, limit).map(n => n.title);
const useful = s => !ELSEWHERE.test(s);

/** Titles the lead has to read, and per role the ones that go to an agent when the team has that role. Only notes that exist. */
export function notesFor(k, step, { hint = '', idea = null, review = null, feedback = null, roles = [] } = {}) {
  const about = idea ? `${idea.pitch} ${idea.loop} ${idea.twist}` : hint, sells = idea?.items?.length ? [SHOP] : [];
  let lead = [], team = {};
  if (step === 'idea') lead = [LOOP, START, RETURN, 'Viral Game Anatomy - Hooks, Loops and Timing', ...find(k, about, 3, s => DESIGN.test(s))];
  if (step === 'build') { lead = [LOOP, START, ...find(k, about, 2, s => DESIGN.test(s))]; team = { scripter: [SAVES, REMOTES, ...sells], ui: [SCREENS], world: [MAPS], effects: [JUICE] }; }
  if (step === 'assets') lead = [LIGHT, SOUND, JUICE];
  if (step === 'review') lead = [START, REMOTES, SAVES, ...sells];
  if (step === 'fix') lead = [...(review?.problems ?? []).flatMap(p => find(k, p.text, 1, useful)).slice(0, 4), ...(review?.fun < 7 ? [LOOP] : []), ...(review?.clear < 7 ? [START] : []), ...(review?.looks < 7 ? [LIGHT] : []), ...(review?.safe < 7 ? [REMOTES] : [])];
  if (step === 'cover') lead = [COVER];
  if (step === 'improve') lead = [RETURN, ...find(k, feedback?.report, 3, useful)];
  if (step === 'fix' && !lead.length) lead = [LOOP];
  const real = l => [...new Set(l.map(t => k.read(t)?.title).filter(Boolean))];
  // Without an agent for a job, the lead does it, so the lead reads its notes.
  const mine = Object.entries(team).filter(([r]) => !roles.includes(r)).flatMap(([, l]) => l);
  return { lead: real([...lead, ...mine]), team: Object.fromEntries(Object.entries(team).filter(([r]) => roles.includes(r)).map(([r, l]) => [r, real(l)])) };
}

/** The key points of each note, short enough to sit in the prompt. */
export const keyPoints = (k, titles) => titles.map(t => { const n = k.read(t); return `## ${n.title}\n${n.tldr || n.content.replace(/^#.*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 500)}`; }).join('\n\n');
export const unread = auto => (auto?.notes ?? []).filter(t => !auto.read.has(t));
