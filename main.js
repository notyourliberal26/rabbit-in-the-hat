// Rabbit in the Hat: Commander Night table app (Electron main process).
const { app, BrowserWindow, ipcMain, net, powerSaveBlocker, session } = require('electron');
const path = require('path');
const fs = require('fs');

// Test runs keep their data apart and open quietly where they are told to.
if (process.env.RABBIT_USERDATA) app.setPath('userData', path.resolve(process.env.RABBIT_USERDATA));
const TEST_BOUNDS = process.env.RABBIT_TEST_BOUNDS; // "x,y,w,h"

const dataDir = () => app.getPath('userData');
const STORES = new Set(['roster', 'games', 'current', 'settings']);

function readStore(name) {
  if (!STORES.has(name)) throw new Error('unknown store ' + name);
  const file = path.join(dataDir(), name + '.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeStore(name, value) {
  if (!STORES.has(name)) throw new Error('unknown store ' + name);
  const file = path.join(dataDir(), name + '.json');
  if (value === null) { try { fs.unlinkSync(file); } catch {} return true; }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  fs.renameSync(tmp, file);
  return true;
}

// Scryfall asks for a real User-Agent and Accept header, and about 10 requests a second at most.
const scryCache = new Map();
let lastScry = 0;
async function scryfall(pathAndQuery) {
  if (scryCache.has(pathAndQuery)) return scryCache.get(pathAndQuery);
  const wait = lastScry + 110 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastScry = Date.now();
  const res = await net.fetch('https://api.scryfall.com' + pathAndQuery, {
    headers: { 'User-Agent': 'RabbitInTheHat/0.1', Accept: 'application/json' }
  });
  const body = await res.json();
  if (res.ok) scryCache.set(pathAndQuery, body);
  return body;
}

function createWindow() {
  const opts = {
    width: 1366, height: 768, minWidth: 900, minHeight: 560,
    backgroundColor: '#120c1a',
    title: 'Rabbit in the Hat',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  };
  if (TEST_BOUNDS) {
    const [x, y, w, h] = TEST_BOUNDS.split(',').map(Number);
    Object.assign(opts, { x, y, width: w, height: h });
  }
  const win = new BrowserWindow(opts);
  win.setMenu(null);
  win.webContents.setVisualZoomLevelLimits(1, 1);
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) win.webContents.toggleDevTools();
  });
  win.once('ready-to-show', () => {
    if (TEST_BOUNDS) { win.showInactive(); return; }
    win.maximize();
    win.show();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

ipcMain.handle('store:get', (_e, name) => readStore(name));
ipcMain.handle('store:set', (_e, name, value) => writeStore(name, value));
ipcMain.handle('scry:autocomplete', async (_e, q) => {
  if (!q || q.length < 2) return [];
  const r = await scryfall('/cards/autocomplete?q=' + encodeURIComponent(q));
  return r.data || [];
});
ipcMain.handle('scry:named', async (_e, name) => {
  const r = await scryfall('/cards/named?fuzzy=' + encodeURIComponent(name));
  if (r.object === 'error') return { error: r.details || 'Card not found' };
  return r;
});
// The mascot: an animated file wins over the still one if it has been dropped into assets/.
const MASCOT_FILES = ['mascot.webm', 'mascot.mp4', 'mascot.gif', 'mascot-animated.webp', 'mascot.webp'];
ipcMain.handle('app:mascot', () => {
  const f = MASCOT_FILES.find(n => fs.existsSync(path.join(__dirname, 'assets', n)));
  return f ? '../assets/' + f : null;
});
// Dev-only tools (mascot action panel) are on when running from source, off in a packed build.
ipcMain.handle('app:dev', () => !app.isPackaged);
// Keep the display awake while a game is on screen.
let awakeId = null;
ipcMain.handle('app:awake', (_e, on) => {
  if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-display-sleep');
  if (!on && awakeId !== null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
  return awakeId !== null;
});
ipcMain.handle('app:fullscreen', e => {
  const win = BrowserWindow.fromWebContents(e.sender);
  win.setFullScreen(!win.isFullScreen());
  return win.isFullScreen();
});

// The only thing the page may ask for is the microphone (voice commands). Nothing is recorded or sent.
app.whenReady().then(() => {
  const micOnly = (permission, details) => permission === 'media' && !(details?.mediaTypes || []).includes('video') && details?.mediaType !== 'video';
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) => done(micOnly(permission, details)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, _origin, details) => micOnly(permission, details));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
