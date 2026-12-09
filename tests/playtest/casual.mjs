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
// WebGPU under SwiftShader screenshots blank, so hide navigator.gpu and let the runtime use WebGL2.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader', ...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]')] });
const close = () => browser.close();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.5, reducedMotion: 'reduce' });
await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }));
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' || m.type()==='warning') console.log('console', m.type(), m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
let n = 0; const t0 = Date.now(); const T = () => ((Date.now()-t0)/1000).toFixed(0)+'s';
const shot = async (label) => { const f = `${out}/${String(++n).padStart(2, '0')}.png`; await page.screenshot({ path: f, timeout: 120000 }).catch(() => console.log('shotfail')); console.log(`shot ${f} ${label} t=${T()}`); };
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
await until(/Play/);
await press('F1', 1000); await el(/^Graphics$/, 'combobox'); console.log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('#starhermit-access [role=option]')].map((e) => e.getAttribute('aria-label') || e.textContent)))); await el(/quantum|lowest|minimum|very low|^low/i, 'option'); await el(/^Back$/);
console.log('gfx set', T()); await shot('title');
await mouse(640, 421); if (!(await until(/Launch/, 20000))) { await mouse(640, 421); await until(/Launch/); }
console.log('setup', T()); await shot('setup');
await mouse(490, 632); if (!(await until(/Auto|Confirm/i, 20000))) { await mouse(490, 632); await until(/Auto|Confirm/i); }
console.log('placement', T()); await shot('placement'); console.log(JSON.stringify(await names()));
await press('KeyA', 800); await shot('deployed'); await el(/confirm/i); await until(/Fire/, 60000);
await page.waitForTimeout(2000); console.log('battle', T()); await shot('battle'); console.log(JSON.stringify(await names())); await dump('battle'); await anns();
for (const [x,y] of [[640,400],[520,300],[760,500]]) { await mouse(x,y); await page.waitForTimeout(1000); console.log('mouse', x, y, JSON.stringify(await names())); await anns(); }
await shot('armed');
await mouse(760,500); await page.waitForTimeout(5000); await shot('after 2nd click'); await anns(); await dump('after');
let shots = 0;
while ((Date.now() - t0) < 300000) {
  const b = await names(); if (b.some((t) => /retry|change mode|play again|rematch/i.test(t))) break;
  await press('KeyH', 150); await press('Enter', 500); shots++;
  await anns(); if (shots % 8 === 2) await shot('shot ' + shots);
}
console.log('hint shots', shots, T()); await shot('end'); await dump('end'); console.log(JSON.stringify(await names())); await anns();
await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
await until(/Daily/); await el(/Daily Signal/); await until(/Launch/); await page.waitForTimeout(1000); await shot('daily'); await dump('daily');
await el(/^Launch$/); await page.waitForTimeout(5000); await shot('daily placement'); await dump('daily placement');
await close(); server.close();
