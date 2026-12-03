// Renders renderer/logo.svg into assets/icon.png and assets/icon.ico.
// Run with: npm run icon
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'renderer', 'logo.svg'), 'utf8');

async function render(win, size, tile) {
  const bg = tile
    ? `<div style="position:absolute;inset:${size * 0.02}px;border-radius:${size * 0.22}px;background:radial-gradient(circle at 50% 35%,#3b1f55,#140b20 75%)"></div>`
    : '';
  const html = `<html><body style="margin:0;width:${size}px;height:${size}px;overflow:hidden;background:transparent">
    ${bg}<img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"
    style="position:absolute;left:${size * 0.06}px;top:${size * 0.04}px;width:${size * 0.88}px;height:${size * 0.88}px"></body></html>`;
  win.setContentSize(size, size);
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
  await new Promise(r => setTimeout(r, 150));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  return img.resize({ width: size, height: size, quality: 'best' }).toPNG();
}

function ico(pngs) {
  const count = pngs.length;
  const header = Buffer.alloc(6 + 16 * count);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(count, 4);
  let offset = header.length;
  pngs.forEach(([size, buf], i) => {
    const o = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, o);
    header.writeUInt8(size >= 256 ? 0 : size, o + 1);
    header.writeUInt16LE(1, o + 4); header.writeUInt16LE(32, o + 6);
    header.writeUInt32LE(buf.length, o + 8); header.writeUInt32LE(offset, o + 12);
    offset += buf.length;
  });
  return Buffer.concat([header, ...pngs.map(p => p[1])]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const s of sizes) pngs.push([s, await render(win, s, true)]);
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'assets', 'icon.png'), pngs[pngs.length - 1][1]);
  fs.writeFileSync(path.join(root, 'assets', 'icon.ico'), ico(pngs));
  fs.writeFileSync(path.join(root, 'assets', 'logo-512.png'), await render(win, 512, false));
  console.log('icons written');
  app.quit();
});
