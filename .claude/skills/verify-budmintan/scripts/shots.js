#!/usr/bin/env node
/* Opens the real app against the fake Supabase, plays part of a night, and takes a screenshot of every tab.
   node .claude/skills/verify-budmintan/scripts/shots.js [outDir] [--only=phone-light,ipad-dark] */
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.resolve(__dirname, '../../../..');
const { launch } = require(path.join(root, 'tests/browser'));
const args = process.argv.slice(2);
const only = (args.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const out = path.resolve(args.find(a => !a.startsWith('--')) || path.join(os.tmpdir(), 'budmintan-shots'));
const fake = fs.readFileSync(path.join(root, 'tests/fake-supabase.js'), 'utf8');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, buf) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': types[path.extname(p)] || 'text/plain' }); res.end(buf); });
});
const sizes = { phone: { width: 390, height: 844 }, ipad: { width: 820, height: 1180 }, 'ipad-land': { width: 1180, height: 820 } };
const runs = Object.keys(sizes).flatMap(s => ['light', 'dark'].map(t => ({ name: s + '-' + t, size: sizes[s], theme: t }))).filter(r => !only.length || only.includes(r.name));

async function night(browser, run, base) {
  const page = await browser.newPage({ viewport: run.size, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(t => localStorage.setItem('bmm-theme', t), run.theme);
  await page.route('**/supabase.js', r => r.fulfill({ body: fake, contentType: 'application/javascript' }));
  const shot = async n => { await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(150); await page.screenshot({ path: path.join(out, `${run.name}-${n}.png`), fullPage: true }); };
  await page.goto(base);
  await page.waitForSelector('#loginForm');
  await shot('0-login');
  await page.fill('#email', 'admin@example.com');
  await page.fill('#password', 'correct-horse');
  await page.click('#loginForm button');
  await page.waitForSelector('#app:not([hidden])');
  await page.click('[data-tab=people]');
  await page.fill('#nameIn', '2 สนาม\n' + ['ชิน', 'โฟล์ค', 'เดือน', 'นัทซ้าย', 'เปตอง', 'ป๊อป', 'Ard', 'ภู', 'กร', 'ตรัย'].map((n, i) => `${i + 1}. ${n}`).join('\n'));
  await page.click('#addForm button[type=submit]');
  await page.click('[data-tab=play]');
  await page.click('[data-act=fill]:visible');
  await page.click('[data-act=win][data-ci="0"][data-s="0"]');
  await page.click('[data-act=save][data-ci="0"]');
  await page.waitForSelector('#syncPill.saved', { timeout: 8000 });
  const db = await page.evaluate(() => window.__fakeDb());
  if (db.matches.length !== 1 || db.match_players.length !== 4) errors.push('saved result did not reach the database');
  await shot('1-courts');
  for (const [i, t] of ['people', 'rank', 'sum', 'set'].entries()) {
    await page.click(t === 'set' ? '#setBtn' : `[data-tab=${t}]`);
    await shot(`${i + 2}-${t}`);
  }
  await page.close();
  return errors;
}

(async () => {
  if (!runs.length) throw new Error('--only matched nothing; names are ' + Object.keys(sizes).flatMap(s => [s + '-light', s + '-dark']).join(', '));
  fs.mkdirSync(out, { recursive: true });
  await new Promise(r => server.listen(0, r));
  const browser = await launch();
  let bad = 0;
  for (const run of runs) {
    const errors = await night(browser, run, `http://localhost:${server.address().port}/`);
    console.log((errors.length ? 'FAIL ' : 'ok   ') + run.name + (errors.length ? '  -> ' + errors.join(' | ') : ''));
    bad += errors.length;
  }
  await browser.close(); server.close();
  console.log('screenshots: ' + out);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
