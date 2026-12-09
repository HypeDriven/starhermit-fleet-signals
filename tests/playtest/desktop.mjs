import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const dir = resolve('.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const OUT = 'out/playtest/desktop'; mkdirSync(OUT, { recursive: true });
const base = JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]');
// Headless WebGL: WebGPU on SwiftShader screenshots blank, so hide navigator.gpu.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle', ...base] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }); window.__ann = []; let last = ''; new MutationObserver((ms) => { for (const m of ms) { const t = (m.target.textContent || '').trim(); if (/^(You fire|Incoming fire|Hint:|Defeat|Victory)|Final score|calls the/i.test(t) && t.length < 200 && t !== last) { window.__ann.push(t); last = t; } } }).observe(document, { subtree: true, childList: true, characterData: true }); });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text().slice(0, 200)}`); });
const T = () => Math.round(process.uptime());
let n = 0;
const shot = async (tag = '') => { await page.waitForTimeout(300); await page.screenshot({ path: join(OUT, `${String(++n).padStart(2, '0')}.png`), timeout: 60000 }).catch(() => console.log('shotfail')); console.log(`shot ${n} ${tag} @${T()}s`); };
const els = () => page.evaluate(() => [...document.querySelectorAll('#starhermit-access [role]')].map((e) => { const r = e.getBoundingClientRect(); return `${e.getAttribute('role')}:${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 80)}${e.getAttribute('aria-disabled') === 'true' ? ' (off)' : ''}${r.width > 2 ? ` @${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)}` : ''}`; }));
const dump = async (t) => console.log(`[${t} @${T()}s] ${(await els()).filter((x) => !/^group/.test(x)).join(' | ').slice(0, 1500)}`);
const text = () => page.evaluate(() => (document.querySelector('#starhermit-access')?.innerText || '').replace(/\n+/g, ' | '));
const btn = (re, role = 'button') => page.locator('#starhermit-access').getByRole(role, { name: re }).first();
const tree = async () => (await els()).join('|');
const click = async (re, role = 'button', wait = 8000) => {
  const b = btn(re, role);
  if (!(await b.waitFor({ state: 'attached', timeout: wait }).then(() => true, () => false))) { console.log('MISSING', role, String(re)); return false; }
  const before = await tree();
  for (let a = 0; a < 3; a++) {
    if (!(await b.count())) break;
    const r = await b.boundingBox().catch(() => null);
    if (r && r.width > 4 && a < 2) { await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); }
    else await b.evaluate((e) => e.click());
    const t0 = Date.now(); while (Date.now() - t0 < 6000 && await tree() === before) await page.waitForTimeout(250);
    if (await tree() !== before) break;
    console.log('press had no effect', String(re), a);
  }
  await page.waitForTimeout(500); console.log('click', String(re), `@${T()}s`); return true;
};
const has = async (re) => (await page.locator('#starhermit-access').getByRole('button', { name: re }).count()) > 0;
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const key = async (k, w = 60) => { await page.keyboard.down(k); await frames(); await page.keyboard.up(k); await frames(); await page.waitForTimeout(w); };
const ann = () => page.evaluate(() => window.__ann.slice());
const over = () => has(/^(Retry|Next stage|Change mode|Play again)/);

// ---- my own targeting: placement-density hunt, lines through hits
function makeBoard(g, fleet) {
  const st = { g, remaining: [...fleet], known: new Map(), cur: null };
  st.choose = () => {
    const w = new Array(g * g).fill(0);
    const hits = [...st.known].filter(([, v]) => v === 'hit').map(([c]) => c);
    for (const len of st.remaining) for (let y = 0; y < g; y++) for (let x = 0; x < g; x++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
      if (x + dx * (len - 1) >= g || y + dy * (len - 1) >= g) continue;
      const cells = Array.from({ length: len }, (_, i) => (y + dy * i) * g + x + dx * i);
      if (cells.some((c) => ['miss', 'sunk', 'mine'].includes(st.known.get(c)))) continue;
      const k = cells.filter((c) => st.known.get(c) === 'hit').length;
      if (hits.length && !k) continue;
      for (const c of cells) if (!st.known.has(c)) w[c] += 1 + 20 * k * k;
    }
    let best = -1; for (let c = 0; c < g * g; c++) if (!st.known.has(c) && (best < 0 || w[c] > w[best])) best = c;
    return best;
  };
  st.record = (cell, msg) => {
    if (/open water/.test(msg)) st.known.set(cell, 'miss');
    else if (/mine/.test(msg)) st.known.set(cell, 'mine');
    else if (/sunk/.test(msg)) {
      st.known.set(cell, 'sunk');
      const len = [['Carrier', 5], ['Cruiser', 4], ['Frigate', 3], ['Skiff', 3], ['Dart', 2]].find(([s]) => msg.includes(s))?.[1] || 2;
      const i = st.remaining.indexOf(len); if (i >= 0) st.remaining.splice(i, 1);
      const x = cell % g, y = Math.floor(cell / g);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const run = []; for (let k = 1; k < len; k++) { const nx = x + dx * k, ny = y + dy * k; if (nx < 0 || ny < 0 || nx >= g || ny >= g || st.known.get(ny * g + nx) !== 'hit') break; run.push(ny * g + nx); }
        if (run.length === len - 1) { run.forEach((c) => st.known.set(c, 'sunk')); break; }
      }
    } else st.known.set(cell, 'hit');
  };
  return st;
}
const nameOf = (c, g) => 'ABCDEFGHIJ'[c % g] + (Math.floor(c / g) + 1);
const cellOf = (s, g) => (Number(s.slice(1)) - 1) * g + 'ABCDEFGHIJ'.indexOf(s[0]);
async function home() { for (let i = 0; i < 9; i++) { await key('ArrowLeft', 0); await key('ArrowUp', 0); } }
async function moveTo(b, c) {
  if (b.cur === null) { await home(); b.cur = 0; }
  let x = b.cur % b.g, y = Math.floor(b.cur / b.g); const tx = c % b.g, ty = Math.floor(c / b.g);
  while (x < tx) { await key('ArrowRight', 20); x++; } while (x > tx) { await key('ArrowLeft', 20); x--; }
  while (y < ty) { await key('ArrowDown', 20); y++; } while (y > ty) { await key('ArrowUp', 20); y--; }
  b.cur = c;
}
// consume new announcements: my shots update the board
let seen = 0;
async function absorb(b) {
  const a = await ann(); const fresh = a.slice(seen); seen = a.length; let mine = 0;
  for (const m of fresh) { console.log('  >', m); const r = m.match(/^You fire at ([A-J]\d+)/); if (r) { b.record(cellOf(r[1], b.g), m); mine++; } }
  return { mine, fresh };
}
async function waitReply(b, ms) { const t = Date.now(); let got = { mine: 0, fresh: [] }; while (Date.now() - t < ms) { const r = await absorb(b); got.mine += r.mine; got.fresh.push(...r.fresh); if (got.mine && got.fresh.some((m) => /^Incoming|Final score/.test(m))) break; if (got.mine && await over()) break; await page.waitForTimeout(250); } await page.waitForTimeout(700); return got; }
async function battle(label, b, every, deadline) {
  let fails = 0;
  for (let t = 1; t <= 100; t++) {
    if (await over()) { console.log(label, 'OVER at turn', t); break; }
    if (T() > deadline) { console.log(label, 'time budget at turn', t); break; }
    const c = b.choose(); await moveTo(b, c);
    await key('Enter', 150); if (t === 3) await shot(label + ' armed ' + nameOf(c, b.g)); await key('Enter', 100);
    const r = await waitReply(b, 9000);
    if (!r.mine) { console.log('no shot registered at', nameOf(c, b.g)); b.cur = null; if (++fails > 3) { await shot(label + ' stuck'); await dump('stuck'); break; } } else fails = 0;
    if (t % every === 0) await shot(`${label} turn ${t}`);
  }
  await page.waitForTimeout(3000); await absorb(b); await shot(label + ' end'); await dump(label + ' end'); console.log(label, 'TEXT', (await text()).slice(0, 900));
}
async function deploy(label) {
  await btn(/Confirm deployment/).waitFor({ state: 'attached', timeout: 40000 });
  await page.waitForTimeout(1000); await shot(label + ' placement');
  await click(/^Auto-deploy/); await shot(label + ' deployed');
  await click(/Confirm deployment/); await page.waitForTimeout(3000);
  if (await has(/Confirm deployment/)) await click(/Confirm deployment/);
  await page.waitForTimeout(2000); await shot(label + ' battle'); await dump(label + ' battle');
}
const toTitle = async () => {
  for (let i = 0; i < 6; i++) {
    if (await has(/^Daily Signal/)) return;
    if (await click(/Change mode|Main menu|Leave|Quit|^Title/i, 'button', 300)) continue;
    if (await click(/^Back$/, 'button', 300)) continue;
    await key('Escape', 1200); await dump('esc');
  }
};
const choose = async (box, option) => { await click(box, 'combobox'); await dump('options'); await click(option, 'option', 5000); };
const part = async (name, fn) => { try { console.log('=== ' + name + ` @${T()}s`); await fn(); } catch (e) { console.log('FAIL', name, e.message.slice(0, 300)); await shot('fail ' + name); } await toTitle().catch(() => {}); };

await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await btn(/^Play$/).waitFor({ state: 'attached', timeout: 90000 });
await page.waitForTimeout(3000); await shot('title');
const STD = [5, 4, 3, 3, 2];
const parts = (process.env.PARTS || 'hard,commander,journey').split(',');
if (parts.includes('hard')) await part('hard', async () => {
  await click(/^Practice$/); await choose(/Opponent difficulty/, /Admiral|hard/i); await shot('setup hard');
  await click(/^Launch$/); await deploy('hard');
  const b = makeBoard(8, STD);
  // two shots with the real mouse
  for (const [x, y] of [[650, 400], [790, 500]]) { await page.mouse.move(x, y); await page.waitForTimeout(300); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); await page.waitForTimeout(600); await shot(`mouse armed ${x},${y}`); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); const r = await waitReply(b, 8000); console.log('mouse shot registered', r.mine); }
  await page.mouse.move(5, 450);
  await battle('hard', b, 8, 220);
});
if (parts.includes('commander')) await part('commander', async () => {
  await click(/^Practice$/); await choose(/Shot rule/, /Commander/i); await choose(/Opponent difficulty/, /Admiral|hard/i); await shot('commander setup');
  await click(/^Launch$/); await deploy('cmd');
  const b = makeBoard(8, STD);
  await page.mouse.move(5, 450);
  await click(/Commander strike|Airstrike|Torpedo|Bombardment/i); await shot('strike armed'); await dump('armed');
  await page.mouse.move(5, 450); await moveTo(b, cellOf('C4', 8)); await key('Enter', 600); await shot('airstrike preview');
  await key('Enter', 200); await waitReply(b, 10000); await shot('airstrike result');
  b.cur = null;
  await battle('cmd', b, 10, 340);
});
if (parts.includes('journey')) await part('journey', async () => {
  await click(/^Journey/); await shot('journey grid'); await dump('journey');
  await click(/^1\b|Stage 1\b/i); await page.waitForTimeout(1000); await shot('stage 1 setup'); await dump('stage1');
  if (await has(/^Launch$/)) await click(/^Launch$/);
  await deploy('journey');
  const b = makeBoard(6, [3, 2, 2]);
  await page.mouse.move(5, 450);
  await battle('journey', b, 8, 420);
});
console.log('problems', problems.slice(0, 10));
await browser.close(); server.close();
