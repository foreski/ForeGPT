// Cuts the rounded tile out of build/icon-source.webp and writes build/icon.png (512 px) and src/renderer/logo.png (64 px). Run with: npm run icon
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
const TILE = { x: 109, y: 115, w: 1036, h: 1025, r: 239 }; // where the tile sits in the source picture
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 512, height: 512, show: false });
  await w.loadURL('data:text/html,<p>');
  const src = fs.readFileSync('build/icon-source.webp').toString('base64');
  const [icon, logo] = await w.webContents.executeJavaScript(`(async () => {
    const t = ${JSON.stringify(TILE)}, i = new Image(); i.src = 'data:image/webp;base64,${src}'; await i.decode();
    const draw = (size, f) => { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; f(g); return c; };
    const cut = draw(1036, g => { g.beginPath(); g.roundRect(0, (1036 - t.h) / 2, t.w, t.h, t.r); g.clip(); g.drawImage(i, -t.x, (1036 - t.h) / 2 - t.y); });
    const at = (size, pad) => draw(size, g => g.drawImage(cut, pad, pad, size - 2 * pad, size - 2 * pad)).toDataURL('image/png');
    return [at(512, 8), at(64, 0)];
  })()`);
  const save = (f, url) => fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
  save('build/icon.png', icon); save('src/renderer/logo.png', logo); app.quit();
}).catch(e => { console.error(e); app.exit(1); });
