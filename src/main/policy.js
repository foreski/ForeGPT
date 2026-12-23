// Decides which Studio actions run, which need the user's yes, and which never run.
import path from 'node:path';

const HIDDEN = new Set(['list_roblox_studios', 'subagent', 'submit_feedback', 'create_skill', 'edit_skill', 'open_plugin', 'list_plugin_actions',
  'list_plugin_guis', 'capture_plugin_gui', 'list_place', 'open_place', 'close_place', 'get_permissions', 'request_permission_change']);
const READ = new Set(['search_game_tree', 'script_search', 'script_grep', 'script_read', 'inspect_instance', 'get_studio_state', 'get_console_output',
  'screen_capture', 'get_best_practices', 'list_roblox_skills', 'get_roblox_skill', 'search_asset', 'wait_job_finished', 'store_image']);
const PLAY = new Set(['start_stop_play', 'character_navigation', 'user_keyboard_input', 'user_mouse_input', 'video_capture']);
const EDIT = new Set(['execute_luau', 'multi_edit', 'generate_mesh', 'generate_texture', 'generate_material', 'generate_procedural_model', 'generate_scene',
  'generate_avatar', 'generate_animation', 'segment_mesh', 'auto_setup_avatar']);
const ALWAYS_ASK = {
  open_cloud_invoke: 'It changes something on your Roblox account through the web.',
  upload_image: 'It uploads an image to your Roblox account.',
  insert_asset: 'It adds a Creator Store asset made by someone else. These can contain scripts.',
  save_place: 'It saves over the place file that is open in Studio.',
};
const LUAU_RISKS = [
  [/\b(PostAsync|RequestAsync)\b|HttpService[\s\S]{0,80}\bGetAsync\b|\bHttpGet/, 'It talks to a website outside Roblox.'],
  [/\b(SetAsync|UpdateAsync|RemoveAsync|IncrementAsync)\b/, 'It changes saved data, which can include real player saves.'],
  [/\b(SavePlaceAsync|CreatePlaceAsync|CreatePlaceInPlayerInventoryAsync|CreateAssetAsync|CreateAssetVersionAsync|PublishAsync|SaveToRoblox|PublishToRoblox)\b/, 'It publishes or uploads to Roblox.'],
  [/\bPrompt\w*Purchase\w*|\bPerformPurchase/, 'It opens a Robux purchase.'],
  [/\b(ClearAllChildren)\b|(GetService\(\s*["'](Workspace|ServerScriptService|ServerStorage|ReplicatedStorage|StarterGui)["']\s*\)|\bworkspace|\bgame\.\w+)\s*:\s*GetChildren\(\)[\s\S]{0,120}:Destroy\(/, 'It can delete a large part of your place.'],
];
// In Auto Mode these still go to the user: saved player data, publishing and purchases.
const PERSON_CODE = LUAU_RISKS.slice(1, 4);
const OUTSIDE_CODE = [[/\brequire\s*\(\s*\d{4,}/, 'It loads a module from outside your place.'], [/\bloadstring\b/, 'It runs code built from text.'],
  [/\b(LoadAsset|LoadAssetVersion|GetObjects|LoadLocalAsset)\b/, 'It loads an asset from outside your place.'], [/\b[gs]etfenv\b/, 'It uses a function that can hide what code does.']];

const stripComments = s => s.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, ' ').replace(/--[^\n]*/g, ' ');
export function scanLuau(code, rules = [...LUAU_RISKS, ...OUTSIDE_CODE]) {
  const c = stripComments(String(code ?? ''));
  return rules.filter(([re]) => re.test(c)).map(([, why]) => why);
}

export const isHidden = n => HIDDEN.has(n);
export const changesPlace = n => EDIT.has(n) || n === 'insert_asset';

/**
 * care: 'all' asks before every change, 'risky' before risky ones, 'auto' lets a second AI check the risky ones first, 'full' never asks.
 * What is denied stays denied in all of them.
 * @returns {{action:'allow'|'ask'|'deny', reasons:string[], person?:boolean, full?:boolean}} person: only the user can say yes, also in Auto Mode
 */
export function decide(name, args, run) {
  const d = sort(name, args, run);
  if (d.action !== 'ask') return d;
  if (run.care === 'full') return { ...d, action: 'allow', full: true };
  return { ...d, person: needsPerson(name, args) };
}
function needsPerson(name, args) {
  if (name === 'open_cloud_invoke') return String(args.method).toUpperCase() !== 'GET';
  if (name === 'execute_luau') return scanLuau(args.code, PERSON_CODE).length > 0;
  return !EDIT.has(name) && !PLAY.has(name) && name !== 'http_get' && !(name in ALWAYS_ASK);
}
/** Nobody watches an automatic build, so it keeps its own strict rules whatever the user picked for chats. */
export const careFor = (settings, auto) => auto && ['auto', 'full'].includes(settings.care) ? 'risky' : settings.care;

function sort(name, args, { mode, care, gameDir, packsDir }) {
  if (HIDDEN.has(name)) return { action: 'deny', reasons: ['This tool is switched off in ForeGPT.'] };
  if (mode === 'plan' && !READ.has(name)) return { action: 'deny', reasons: ['Plan mode only looks. Finish the plan and let the user start the build.'] };
  if (name === 'store_image') {
    const inside = dir => { const rel = path.relative(dir, path.resolve(String(args.filePath ?? ''))); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
    if (!inside(gameDir) && !(packsDir && inside(packsDir))) return { action: 'deny', reasons: ['Only pictures from this game or an added pack can be used.'] };
  }
  if (name === 'http_get') {
    let host = ''; try { const u = new URL(args.url); if (u.protocol === 'https:') host = u.hostname; } catch { /* asks below */ }
    if (/^(create\.roblox\.com|devforum\.roblox\.com|robloxapi\.github\.io)$/.test(host)) return { action: 'allow', reasons: [] };
    return { action: 'ask', reasons: [`It opens a web page outside the Roblox docs: ${host || args.url}`] };
  }
  if (READ.has(name)) return { action: 'allow', reasons: [] };
  if (mode === 'judge' && !PLAY.has(name) && !(name === 'execute_luau' && ['Client', 'Server'].includes(args.datamodel_type))) return { action: 'deny', reasons: ['A judge does not change the game. Write the problem down for the review.'] };
  if (name === 'upload_image') {
    const own = [].concat(args.imagePaths ?? []), ok = own.length > 0 && own.every(f => { const rel = path.relative(gameDir, path.resolve(String(f))); return path.isAbsolute(String(f)) && rel && !rel.startsWith('..') && !path.isAbsolute(rel) && /\.(png|jpe?g)$/i.test(rel); });
    return { action: 'ask', reasons: [ALWAYS_ASK.upload_image], ownPictures: ok };
  }
  if (ALWAYS_ASK[name]) return { action: 'ask', reasons: [ALWAYS_ASK[name]] };
  let reasons = [];
  if (name === 'execute_luau') reasons = scanLuau(args.code);
  // Game scripts may use data stores and purchases normally, so only outside code is flagged there.
  if (name === 'multi_edit') reasons = scanLuau((args.edits ?? []).map(e => e.new_string).join('\n'), OUTSIDE_CODE);
  if (reasons.length) return { action: 'ask', reasons };
  if (!EDIT.has(name) && !PLAY.has(name)) return { action: 'ask', reasons: ['ForeGPT does not know this Studio tool yet.'] };
  if (care === 'all' && EDIT.has(name)) return { action: 'ask', reasons: ['You asked to approve every change.'], soft: true };
  return { action: 'allow', reasons: [] };
}

/** In an automatic build nobody is there to say yes. Only plain edits and uploading this game's own pictures go through. */
export const allowAlone = (name, d) => !!d.soft || name === 'upload_image' && d.ownPictures === true;

const last = p => String(p ?? '').split(/[./]/).filter(Boolean).pop() ?? '';
/** A short line a person can follow, shown in the chat for each step. */
export function describe(name, a = {}) {
  const q = s => `"${String(s ?? '').slice(0, 60)}"`;
  switch (name) {
    case 'search_game_tree': return 'Looked through the place';
    case 'script_search': case 'script_grep': return 'Searched the scripts';
    case 'script_read': return `Read ${last(a.target_file)}`;
    case 'inspect_instance': return `Inspected ${last(a.path)}`;
    case 'get_studio_state': return 'Checked Studio';
    case 'get_console_output': return 'Read the output log';
    case 'screen_capture': return 'Took a picture';
    case 'execute_luau': return a.datamodel_type === 'Edit' ? 'Changed the place with a script' : `Tested code on the ${String(a.datamodel_type ?? 'game').toLowerCase()}`;
    case 'multi_edit': return `${a.className ? 'Wrote' : 'Edited'} ${last(a.file_path)}`;
    case 'start_stop_play': return a.is_start ? 'Started a playtest' : 'Stopped the playtest';
    case 'character_navigation': return 'Walked the character';
    case 'user_keyboard_input': return 'Pressed keys in the game';
    case 'user_mouse_input': return 'Clicked in the game';
    case 'generate_mesh': return `Modelled ${a.textPrompt ? q(a.textPrompt) : 'from your picture'}`;
    case 'generate_procedural_model': return `Built a model: ${q(a.prompt)}`;
    case 'generate_scene': return `Built a scene: ${q(a.textPrompt)}`;
    case 'search_asset': return `Searched the Creator Store for ${q(a.query)}`;
    case 'insert_asset': return `Add asset ${a.assetId ?? ''}`.trim();
    case 'save_place': return 'Save the place';
    case 'upload_image': return 'Upload an image to Roblox';
    case 'open_cloud_invoke': return `Roblox web request: ${a.method ?? 'GET'} ${a.endpoint ?? ''}`;
    case 'http_get': return `Opened ${a.url ?? 'a page'}`;
    case 'get_best_practices': case 'list_roblox_skills': case 'get_roblox_skill': return 'Checked current Roblox guidance';
    case 'search_notes': return `Checked the notes on ${q(a.query)}`;
    case 'read_note': return `Read the note ${q(a.title)}`;
    case 'set_plan': return 'Wrote the build plan';
    case 'update_step': return `Step ${a.number}: ${({ doing: 'started', done: 'finished', todo: 'reopened' })[a.status] ?? a.status}`;
    case 'submit_review': return 'Reviewed the game';
    case 'remember': return 'Saved a note about this game';
    case 'install_systems': return `Installed ready-made systems: ${(a.names ?? []).join(', ')}`;
    case 'find_pack_files': return `Looked in your packs for ${q(a.query)}`;
    case 'read_pack_file': return `Opened ${String(a.file ?? '').split('/').pop()} from a pack`;
    case 'install_pack_scripts': return `Added ${(a.files ?? []).length} scripts from a pack`;
    case 'run_pack_script': return `Ran ${String(a.file ?? '').split('/').pop()} from a pack`;
    case 'system_example': return `Read how ${a.name} is wired up`;
    default: return name.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
  }
}
