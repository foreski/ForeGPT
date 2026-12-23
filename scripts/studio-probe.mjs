// Read-only check of the Studio connection. Prints tool schemas named on the command line.
import { Studio, textOf } from '../src/main/studio.js';
const s = new Studio();
await s.refresh();
console.log(s.state, s.tools.length, 'tools');
for (const n of process.argv.slice(2)) { const t = s.tools.find(t => t.name === n); console.log('\n##', n, '\n', t?.description, '\n', JSON.stringify(t?.inputSchema)); }
if (s.state.selected) {
  let r = await s.call('execute_luau', { datamodel_type: 'Edit', code: `local o = {} for _, n in {"Workspace","ServerScriptService","ServerStorage","ReplicatedStorage","StarterGui","StarterPack","StarterPlayer","Lighting"} do local d = game:GetService(n):GetDescendants() table.insert(o, n .. "=" .. #d) end return table.concat(o, " ")` });
  console.log(textOf(r));
  r = await s.call('execute_luau', { datamodel_type: 'Edit', code: `return string.rep("0123456789", 30000)` });
  console.log('300 KB result comes back as', textOf(r).length, 'characters');
}
await s.stop(); process.exit(0);
