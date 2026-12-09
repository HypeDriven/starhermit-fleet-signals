import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';
const dir = resolve('.');
const out = 'out/playtest/casual'; mkdirSync(out, { recursive: true });
function findPW() { const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); } throw new Error('no pw'); }
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.opus': 'audio/ogg', '.ogg': 'audio/ogg' };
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
const { launchChrome } = await import(join(homedir(), 'games/tools/gpu-chrome.mjs'));
const { browser, close } = await launchChrome(chromium);
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.5, reducedMotion: 'reduce' });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' || m.type()==='warning') console.log('console', m.type(), m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
let n = 0; const t0 = Date.now(); const T = () => ((Date.now()-t0)/1000).toFixed(0)+'s';
const shot = async (label) => { return; // blank under software WebGPU
 const f = `${out}/${String(++n).padStart(2, '0')}.png`; await page.screenshot({ path: f, timeout: 120000 }).catch(() => console.log('shotfail')); console.log(`shot ${f} ${label} t=${T()}`); };
const buttons = () => page.locator('#starhermit-access').getByRole('button').allInnerTexts().catch(() => []);
const text = () => page.evaluate(() => document.querySelector('#starhermit-access')?.innerText.replace(/\n+/g,' | ') ?? '');
const dump = async (l) => console.log(l, T(), (await text()).slice(0, 900));
// real mouse click on the widget's overlay box
const click = async (name) => { const b = page.locator('#starhermit-access').getByRole('button', { name }).first();
  try { await b.waitFor({ state: 'attached', timeout: 8000 }); const r = await b.boundingBox(); console.log('click', name, JSON.stringify(r), T());
    if (r && r.width > 4) { await page.mouse.move(r.x + r.width/2, r.y + r.height/2); await page.waitForTimeout(200); await page.mouse.down(); await page.waitForTimeout(150); await page.mouse.up(); }
    else await b.evaluate((e) => e.click());
    await page.waitForTimeout(1200); return true; } catch { console.log('missing', name, JSON.stringify(await buttons())); return false; } };
const key = async (k) => { await page.keyboard.down(k); await page.waitForTimeout(150); await page.keyboard.up(k); await page.waitForTimeout(600); };
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
console.log('ready', T());
await page.evaluate(() => { window.__ann = []; new MutationObserver((ms) => { for (const m of ms) { const t = (m.target.textContent || '').trim(); if (/fire|Incoming|Final score|Hint|target|locked|armed|sunk|[A-J]\d/i.test(t) && t.length < 160 && window.__ann[window.__ann.length - 1] !== t) window.__ann.push(t); } }).observe(document, { subtree: true, childList: true, characterData: true }); });
const anns = async () => { const a = await page.evaluate(() => window.__ann.splice(0)); if (a.length) console.log('ann', T(), JSON.stringify(a)); return a; };
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const press = async (k, w = 200) => { await page.keyboard.down(k); await frames(); await page.waitForTimeout(60); await page.keyboard.up(k); await frames(); await page.waitForTimeout(w); };
const until = async (re, ms = 40000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await text() + ' ' + (await names()).join(' '))) return true; await page.waitForTimeout(500); } console.log('timeout waiting', String(re)); return false; };
const names = () => page.evaluate(() => [...document.querySelectorAll('#starhermit-access [role=button]')].map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
const el = async (re, role = 'button') => { const b = page.locator('#starhermit-access').getByRole(role, { name: re }).first(); if (!(await b.waitFor({ state: 'attached', timeout: 15000 }).then(() => true, () => false))) { console.log('missing', String(re)); return false; } await b.evaluate((e) => e.click()); await frames(); await page.waitForTimeout(500); return true; };
const mouse = async (x, y) => { await page.mouse.move(x, y); await frames(); await page.mouse.down(); await frames(); await page.waitForTimeout(80); await page.mouse.up(); await frames(); };
await until(/Play/); await page.waitForTimeout(2000); console.log('title usable', T());
await press('F1', 1000); await el(/^Graphics$/, 'combobox'); const opts = await page.evaluate(() => [...document.querySelectorAll('#starhermit-access [role=option]')].map((e) => e.getAttribute('aria-label') || e.textContent)); console.log('levels', JSON.stringify(opts));
if (opts.some((o) => /quantum/i.test(o))) await el(/quantum/i, 'option'); await el(/^Back$/); await until(/Play/); await page.waitForTimeout(1000); console.log('gfx done', T());
await mouse(640, 421); if (!(await until(/Launch/, 8000))) { console.log('press dropped: Play'); await mouse(640, 421); await until(/Launch/); }
await page.waitForTimeout(800); await mouse(490, 632); if (!(await until(/Auto-deploy/, 8000))) { console.log('press dropped: Launch', JSON.stringify(await names())); await el(/^Launch$/); await until(/Auto-deploy/); }
console.log('placement', T()); await page.waitForTimeout(1000); await el(/Auto-deploy/); await page.waitForTimeout(2000);
for (let i = 0; i < 5; i++) { if ((await names()).some((t) => /^Fire/.test(t))) break; console.log('confirm try', i, T()); if (i % 2) await press('Enter', 300); else await el(/Confirm deployment/); await until(/Fire/, 9000); }
await page.waitForTimeout(1500);
console.log('battle', T(), JSON.stringify(await names())); await dump('battle'); await anns();
let fired = 0, over = false; const matchStart = Date.now(); const log = [];
const isOver = async () => (await names()).some((t) => /retry|change mode|play again|rematch/i.test(t));
while (!over && Date.now() - t0 < 440000) {
  const n = await names();
  if (n.some((t) => /^Fire [A-H]\d/.test(t))) { await press('Enter', 100); fired++; }
  else if (n.includes('Hint (H)')) await press('KeyH', 100);
  await page.waitForTimeout(500);
  for (const a of await anns()) if (!/Your fleet|Signals log/.test(a)) log.push(a);
  const x = await text(); const m = x.match(/Enemy fleet: \d\/5 sunk.*?Your shots \| (\d+) \| Accuracy \| (\d+%)/); if (m && m[1] % 4 === 0) console.log('progress', T(), m[0].slice(0, 400));
  over = await isOver();
}
console.log('match over', over, 'enter presses', fired, 'battle secs', (Date.now() - matchStart) / 1000);
await page.waitForTimeout(2500); await anns(); await dump('end'); console.log(JSON.stringify(await names()));
await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
await until(/Daily/); await page.waitForTimeout(1500); await dump('title after reload'); console.log(JSON.stringify(await names()));
await el(/Daily Signal/); await until(/Launch/); await dump('daily'); await el(/^Launch$/); await page.waitForTimeout(5000); await dump('daily placement');
await close(); server.close();
