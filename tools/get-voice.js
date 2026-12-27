// Fetches the offline speech engine for voice commands and prepares it for the app.   npm run voice
//   renderer/voice/engine.js    the worker out of vosk-browser (Apache 2.0), as a plain file so the page needs no eval
//   assets/voice/model.tar.gz   small US English model (Apache 2.0, alphacephei.com)
//   assets/voice/words.txt      every word that model knows, to check player names against
// None of these are in git. Downloads are checked against known hashes. Does nothing if all three are there.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const ENGINE = path.join(ROOT, 'renderer/voice/engine.js'), MODEL = path.join(ROOT, 'assets/voice/model.tar.gz'), WORDS = path.join(ROOT, 'assets/voice/words.txt');
const NAME = 'vosk-model-small-en-us-0.15';
const SOURCES = {
  model: { url: `https://alphacephei.com/vosk/models/${NAME}.zip`, sha256: '30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498' },
  engine: { url: 'https://registry.npmjs.org/vosk-browser/-/vosk-browser-0.0.8.tgz', sha256: 'fd16fc7e64c935d7a79cf07c8f67d84232b6485376a59144af8a234979a9a4b4' }
};
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';

async function download({ url, sha256 }, file) {
  console.log('downloading', url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = crypto.createHash('sha256').update(buf).digest('hex');
  if (got !== sha256) throw new Error(`${url}: hash is ${got}, expected ${sha256}`);
  fs.writeFileSync(file, buf);
}

// the word list sits inside the grammar graph as an OpenFst symbol table
function symbols(buf) {
  const magic = Buffer.alloc(4); magic.writeInt32LE(2125658996);
  let p = buf.indexOf(magic) + 4;
  if (p < 4) throw new Error('no word table in the model');
  const str = () => { const n = buf.readInt32LE(p); p += 4 + n; return buf.toString('utf8', p - n, p); };
  str(); p += 8;
  const n = Number(buf.readBigInt64LE(p)); p += 8;
  const out = [];
  for (let i = 0; i < n; i++) { out.push(str()); p += 8; }
  return out.filter(w => /^[a-z']+$/.test(w));
}

(async () => {
  if ([ENGINE, MODEL, WORDS].every(f => fs.existsSync(f))) { console.log('voice engine is already in place'); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rabbit-voice-'));
  try {
    for (const f of [ENGINE, MODEL]) fs.mkdirSync(path.dirname(f), { recursive: true });
    await Promise.all([download(SOURCES.model, path.join(tmp, 'm.zip')), download(SOURCES.engine, path.join(tmp, 'e.tgz'))]);
    execFileSync(TAR, ['-xf', 'm.zip'], { cwd: tmp });
    execFileSync(TAR, ['-xf', 'e.tgz'], { cwd: tmp });
    const lib = fs.readFileSync(path.join(tmp, 'package/dist/vosk.js'), 'utf8');
    fs.writeFileSync(ENGINE, Buffer.from(lib.match(/createBase64WorkerFactory\('([^']+)'/)[1], 'base64'));
    fs.writeFileSync(WORDS, symbols(fs.readFileSync(path.join(tmp, NAME, 'graph/Gr.fst'))).join('\n'));
    execFileSync(TAR, ['--format', 'ustar', '-czf', 'model.tar.gz', NAME], { cwd: tmp });
    fs.copyFileSync(path.join(tmp, 'model.tar.gz'), MODEL);
    console.log('voice engine ready');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e.message); process.exit(1); });
