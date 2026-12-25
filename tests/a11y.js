/* Accessibility pass: axe-core (colour contrast, WCAG target size) plus our own 44 px tap-target rule,
   on every screen, phone and 11-inch iPad on its side, light and dark.
   Run: node tests/a11y.js   (part of npm run e2e) */
const run = require('./parts');
const { IPAD, PHONE } = require('./browser');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
let app, check;

// 44 px rule: every visible control; .modechip and label.sw carry an invisible ring (::after) that adds 16 px
const small = () => [...document.querySelectorAll('button, a[href], select, summary, input:not([type=checkbox]), label.sw')]
  .filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.toast'))
  .map(e => { const b = e.getBoundingClientRect(), ring = e.matches('.modechip, label.sw') ? 16 : 0; return { e, w: b.width + ring, h: b.height + ring }; })
  .filter(x => x.w < 43.5 || x.h < 43.5)
  .map(x => (x.e.dataset.act || x.e.className || x.e.tagName) + ' ' + Math.round(x.w) + 'x' + Math.round(x.h));

async function audit(page, label) {
  await page.evaluate(axe);
  const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast', 'target-size'] }, resultTypes: ['violations'] })).violations
    .map(v => v.id + ': ' + v.nodes.slice(0, 4).map(n => n.target.join(' ') + (n.any[0] && n.any[0].data && n.any[0].data.contrastRatio ? ' (' + n.any[0].data.contrastRatio + ')' : '')).join(', ')));
  check(`${label}: axe contrast and target size`, r.length === 0, r.join(' | '));
  // Thai text: no letter-spacing, and line-height at least 1.3x the font size where Thai can be clipped
  const thai = await page.evaluate(() => {
    const bad = new Set();
    document.querySelectorAll('body *').forEach(e => {
      if (!e.getClientRects().length) return;
      const own = [...e.childNodes].some(n => n.nodeType === 3 && /[\u0E00-\u0E7F]/.test(n.textContent));
      if (!own) return;
      const cs = getComputedStyle(e), fs = parseFloat(cs.fontSize);
      if (cs.letterSpacing !== 'normal' && parseFloat(cs.letterSpacing) !== 0) bad.add('letter-spacing on ' + (e.className || e.tagName));
      const lh = cs.lineHeight === 'normal' ? fs * 1.4 : parseFloat(cs.lineHeight);
      if (/hidden|clip/.test(cs.overflow + cs.overflowY) && lh < fs * 1.3) bad.add('tight clipped line on ' + (e.className || e.tagName));
    });
    return [...bad];
  });
  check(`${label}: Thai text has room for tone marks and no letter-spacing`, thai.length === 0, thai.join(', '));
  const s = [...new Set(await page.evaluate(`(${small.toString()})()`))];
  check(`${label}: every control is at least 44 px`, s.length === 0, s.join(', '));
}

async function screens(browser, base, label, device, scheme) {
  await app.reset();
  const ctx = await browser.newContext({ ...device, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.goto(base);
  const shot = async n => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${label.replace('/', '-')}-${n}.png` }); };
  const gate = async (hash, sel, n) => { await page.goto('about:blank'); await page.goto(base + '#' + hash); await page.waitForSelector(sel); await audit(page, label + ' ' + n); await shot(n); };
  await page.waitForSelector('#loginForm'); await audit(page, label + ' sign-in');
  await page.click('[data-act=forgot]'); await audit(page, label + ' forgot password'); await shot('forgot');
  await gate(await app.passwordLink('u1'), '#recoverForm', 'set password');
  await gate(await app.inviteLink('new@example.com'), '#ipw2', 'invitation new');
  await app.sql("insert into users (id, email) values ('u2', 'known@example.com')");
  await gate(await app.inviteLink('known@example.com'), '#inviteForm', 'invitation known');
  await page.goto('about:blank'); await page.goto(base); await page.waitForSelector('#loginForm');
  await page.fill('#email', 'admin@example.com'); await page.fill('#password', 'correct-horse'); await page.click('#loginForm button');
  await page.waitForSelector('#gate', { state: 'hidden' });
  await page.click('[data-tab=people]');
  await page.fill('#nameIn', '1. ชิน\n2. โฟล์ค\n3. เดือน\n4. นัทซ้าย\n5. เปตอง\n6. ป๊อป\n7. Ard\n8. ภู\n9. กร\n10. ตรัย\n11. บีม\n12. ตั้ง\n13. มิว\n14. แบงค์');
  await page.click('#addForm button[type=submit]'); await page.waitForTimeout(300);
  await page.evaluate(() => { const b = document.querySelector('[data-act=new-done]'); if (b) b.click(); });
  await page.click('[data-tab=play]');
  await page.evaluate(() => document.querySelector('[data-act=fill]:not([disabled])').click());
  await page.evaluate(() => { const w = document.querySelector('[data-act=win][data-ci="0"][data-s="0"]'); if (w) w.click(); });
  await page.waitForTimeout(150);
  await audit(page, label + ' courts');
  for (const t of ['people', 'rank', 'sum']) { await page.click(`[data-tab=${t}]`); await page.waitForTimeout(150); await audit(page, label + ' ' + t); }
  await page.click('#setBtn'); await page.waitForTimeout(150);
  await page.waitForSelector('.alist'); await audit(page, label + ' settings');
  await page.evaluate(() => document.querySelector('.alist').scrollIntoView({ block: 'center' })); await shot('admins');
  await page.fill('#admEmail', 'friend@example.com'); await page.click('#adminAddForm button[type=submit]'); await page.waitForSelector('.livelink');
  await audit(page, label + ' invitation link'); await shot('link');
  await ctx.close();
}

const part = (...a) => (browser, server, c) => { app = server; check = c; return screens(browser, app.base, ...a); };
run(__filename, [part('phone/light', PHONE, 'light'), part('phone/dark', PHONE, 'dark'), part('ipad/light', IPAD, 'light'), part('ipad/dark', IPAD, 'dark')]);
