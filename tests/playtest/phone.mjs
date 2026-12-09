import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';
const dir = resolve('.');
const OUT = 'out/playtest/phone'; mkdirSync(OUT, { recursive: true });
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.opus': 'audio/ogg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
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
const gpuChrome = existsSync(join(homedir(), 'games/tools/gpu-chrome.mjs')) ? join(homedir(), 'games/tools/gpu-chrome.mjs') : join(dir, '..', 'tools', 'gpu-chrome.mjs');
const { launchChrome } = await import(gpuChrome);
process.env.CHROME_EXTRA_ARGS = JSON.stringify([...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]'), '--use-angle=swiftshader']);
const { browser, close } = await launchChrome(chromium);
const W = 390, H = 844;
const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
await page.goto(url + "?webgl2=1&quality=quantum", { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
let n = 0;
const T0 = Date.now(); const sec = () => Math.round((Date.now() - T0) / 1000);
const shot = async (label = '') => { n++; await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/${String(n).padStart(2, '0')}.png`, timeout: 120000 }); console.log(`shot ${n} ${label} @${sec()}s`); };
const els = () => page.evaluate(() => [...document.querySelectorAll('#starhermit-access [role]')].map((e) => { const r = e.getBoundingClientRect(); return `${e.getAttribute('role')}:${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 100)}${e.getAttribute('aria-disabled') === 'true' ? ' (off)' : ''}${r.width > 2 ? ` @${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)}` : ''}`; }));
const tree = async () => (await els()).join(' | ');
const dump = async (l) => console.log(`[${l} @${sec()}s] ${await tree()}`);
const btn = (re, role = 'button') => page.locator('#starhermit-access').getByRole(role, { name: re }).first();
const changed = async (before, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await tree() !== before) return true; await page.waitForTimeout(250); } return false; };
const act = async (re, role = 'button', wait = 8000) => {
  const b = btn(re, role);
  if (!(await b.waitFor({ state: 'attached', timeout: wait }).then(() => true, () => false))) { console.log('MISSING', role, String(re)); return false; }
  const before = await tree(); await b.evaluate((e) => e.click());
  if (!(await changed(before, 12000))) { console.log('retry press', String(re)); if (await b.count()) await b.evaluate((e) => e.click()); await changed(before); }
  await page.waitForTimeout(800); console.log('press', String(re), `@${sec()}s`); return true;
};
const tap = async (x, y, w = 1200) => { await page.touchscreen.tap(x, y); await page.waitForTimeout(w); };
const has = async (re) => (await page.locator('#starhermit-access').getByRole('button', { name: re }).count()) > 0;
await import('./phone-steps.mjs').then((m) => m.default({ page, shot, dump, act, tap, has, els, tree, sec, btn }));
await close(); server.close();
