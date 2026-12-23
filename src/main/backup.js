// Saves every script in the place before a build changes it, and can put them back.
import { textOf } from './studio.js';
import { luauString } from './knowledge.js';

const COLLECT = offset => `
local ES, HS = game:GetService("EncodingService"), game:GetService("HttpService")
local out = {}
for _, root in {"Workspace","ReplicatedFirst","ReplicatedStorage","ServerScriptService","ServerStorage","StarterGui","StarterPack","StarterPlayer"} do
	for _, d in game:GetService(root):GetDescendants() do
		if d:IsA("LuaSourceContainer") then
			local path, at = {}, d
			while at ~= game do table.insert(path, 1, at.Name) at = at.Parent end
			table.insert(out, { path = path, class = d.ClassName, source = (d :: any).Source })
		end
	end
end
local s = buffer.tostring(ES:Base64Encode(buffer.fromstring(HS:JSONEncode(out))))
return #s .. ":" .. string.sub(s, ${offset + 1}, ${offset + 80000})`;

const run = async (studio, id, code) => {
  const r = await studio.call('execute_luau', { datamodel_type: 'Edit', code }, id);
  if (r.isError) throw new Error(textOf(r).slice(0, 300));
  return textOf(r);
};

export async function collectScripts(studio, id) {
  let data = '', total = 1;
  while (data.length < total) {
    const m = (await run(studio, id, COLLECT(data.length))).match(/(\d+):([A-Za-z0-9+/=]*)/);
    if (!m) throw new Error('Studio gave an unexpected answer while saving the scripts.');
    total = +m[1]; if (!m[2] && total) throw new Error('The scripts changed while they were being saved.');
    data += m[2];
  }
  const v = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
  return Array.isArray(v) ? v : [];
}

/** Writes one script at a path of names. Existing scripts are updated, missing folders are created. */
export function writeScriptLuau(path, cls, source, { overwrite = true } = {}) {
  if (!['ModuleScript', 'Script', 'LocalScript'].includes(cls)) throw new Error('Unknown script class');
  return `
local path = game:GetService("HttpService"):JSONDecode(${luauString(JSON.stringify(path))})
local at: Instance = game:GetService(path[1])
for i = 2, #path - 1 do
	local nextAt = at:FindFirstChild(path[i])
	if not nextAt then nextAt = Instance.new("Folder") nextAt.Name = path[i] nextAt.Parent = at end
	at = nextAt
end
local target = at:FindFirstChild(path[#path])
if target and target.ClassName ~= "${cls}" then return "SKIPPED: something else has that name" end
if target and not ${overwrite} then return "KEPT" end
local isNew = target == nil
target = target or Instance.new("${cls}")
target.Name = path[#path]
local source = ${luauString(source)}
if isNew then (target :: any).Source = source target.Parent = at
else game:GetService("ScriptEditorService"):UpdateSourceAsync(target :: any, function() return source end) end
return isNew and "CREATED" or "UPDATED"`;
}

export async function restoreScripts(studio, id, scripts) {
  const seen = new Map();
  for (const s of scripts) seen.set(s.path.join('\0'), (seen.get(s.path.join('\0')) ?? 0) + 1);
  const res = { restored: 0, skipped: [] };
  for (const s of scripts) {
    // Two scripts with the same path cannot be told apart, so they are left alone.
    if (seen.get(s.path.join('\0')) > 1) { res.skipped.push(s.path.join('.')); continue; }
    const out = await run(studio, id, writeScriptLuau(s.path, s.class, s.source));
    out.includes('SKIPPED') ? res.skipped.push(s.path.join('.')) : res.restored++;
  }
  return res;
}
