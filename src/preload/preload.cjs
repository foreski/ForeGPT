const { contextBridge, ipcRenderer } = require('electron');
const CALLS = ['boot', 'ai:status', 'game:create', 'game:open', 'game:update', 'game:delete', 'game:folder', 'run:start', 'prompt:optimize', 'prompt:cancel', 'run:stop', 'run:answer', 'studio:select',
  'settings:save', 'settings:key', 'notes:sections', 'notes:search', 'notes:read', 'backup:restore', 'packs:list', 'packs:add', 'packs:remove', 'link',
  'auto:create', 'auto:resume', 'auto:stop', 'auto:loop', 'auto:file', 'roblox:check', 'roblox:key',
  'accounts:list', 'accounts:add', 'accounts:remove', 'accounts:use', 'accounts:signin', 'usage:get', 'update:get', 'update:check', 'update:install'];
contextBridge.exposeInMainWorld('foregpt', {
  async call(name, ...args) {
    if (!CALLS.includes(name)) throw new Error('Unknown call');
    const r = await ipcRenderer.invoke(name, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  },
  on(name, fn) { if (['run', 'studio', 'window', 'auto', 'update'].includes(name)) ipcRenderer.on(name, (_e, d) => fn(d)); },
});
