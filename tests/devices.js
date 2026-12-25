/* Two devices and one night, with one of them offline or behind. Run: node tests/devices.js (parts: see tests/parts.js)
   Device A is an 11-inch iPad on its side, device B a second iPad or a phone, signed in as the same admin, against the real Worker on a local D1. */
const run = require('./parts');
const { IPAD, PHONE } = require('./browser');
const fs = require('fs');
const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
let app, check;
const saved = p => p.waitForSelector('#syncPill.saved', { timeout: 15000 });
const S = p => p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('bmm-cache-u1-1')) return JSON.parse(localStorage.getItem(k)).S; return null; });
const open = d => d.sessions.find(s => s.status === 'open');
const matchesOf = (d, s) => d.matches.filter(m => m.session_id === s.id);
const win = async (p, ci, s = 0) => { await p.click(`[data-act=win][data-ci="${ci}"][data-s="${s}"]`); await p.click(`[data-act=save][data-ci="${ci}"]`); };
const wake = p => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));       // asks the server now instead of within 8 s

async function device(browser, scheme, kind = IPAD) {
  const ctx = await browser.newContext({ ...kind, colorScheme: scheme || 'light' }), p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  p.on('console', m => { if (/Content Security Policy/i.test(m.text())) p.errors.push(m.text()); });
  await p.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await p.goto(app.base); await p.waitForSelector('#loginForm');
  await p.fill('#email', 'admin@example.com'); await p.fill('#password', 'correct-horse'); await p.click('#loginForm button');
  await p.waitForSelector('#gate', { state: 'hidden' });
  return p;
}
/* both devices on the same night: 10 people, two courts playing */
async function evening(browser, scheme, second) {
  await app.reset();
  const a = await device(browser, scheme);
  await a.click('#setBtn'); await a.click('[data-act="courts-"]');
  await a.click('[data-tab=people]');
  await a.fill('#nameIn', '1. ชิน\n2. โฟล์ค\n3. เดือน\n4. นัทซ้าย\n5. เปตอง\n6. ป๊อป\n7. Ard\n8. ภู\n9. กร\n10. ตรัย');
  await a.click('#addForm button[type=submit]'); await saved(a);
  await a.click('[data-tab=play]'); await a.click('[data-act=fill]:visible'); await saved(a);
  const b = await device(browser, scheme, second);
  await b.waitForFunction(() => document.querySelectorAll('.match').length === 2);
  return [a, b];
}
const done = async (...ps) => { check('no script or security-policy errors', ps.every(p => !p.errors.length), ps.flatMap(p => p.errors).join(' | ')); for (const p of ps) await p.context().close(); };
/* the question must be readable and tappable on every device that can meet it */
async function audit(p, label) {
  const was = p.viewportSize();
  for (const [name, size] of [['phone', PHONE.viewport], ['ipad', IPAD.viewport], ['ipad portrait', { width: 820, height: 1180 }]]) { await p.setViewportSize(size); await look(p, label + ' ' + name); }
  await p.setViewportSize(was);
}
async function look(p, label) {
  await p.evaluate(axe);
  const bad = await p.evaluate(async () => (await window.axe.run(document.querySelector('.modal') || document, { runOnly: { type: 'rule', values: ['color-contrast', 'target-size', 'label', 'aria-dialog-name', 'button-name'] }, resultTypes: ['violations'] })).violations.map(v => v.id + ': ' + v.nodes[0].target));
  const small = await p.$$eval('.modal button, .modal label', els => els.filter(e => e.getBoundingClientRect().height < 43.5).length);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('.modalbox')].some(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().bottom > innerHeight));
  check(label + ': readable, big enough to tap, fits the screen', !bad.length && !small && !wide, JSON.stringify({ bad, small, wide }));
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/' + label.replace(/\W+/g, '-') + '.png' });
}

async function offlineWhileOtherSaves(browser) {
  const [a, b] = await evening(browser, 'light', PHONE);
  await b.context().setOffline(true);
  await win(b, 0);
  await win(a, 1); await saved(a);
  await b.context().setOffline(false);
  await b.waitForSelector('.mergebox');
  check('conflict: the result only this device has is offered, ticked', (await b.$$('.mitem')).length === 1 && await b.isChecked('.mitem input') && (await b.textContent('.mergebox')).includes('อีกเครื่องบันทึกไปก่อน'));
  await audit(b, 'conflict light');
  await b.reload(); await b.waitForSelector('.mergebox');
  check('conflict: closing the app before answering loses nothing', (await b.$$('.mitem')).length === 1);
  await b.click('[data-act=merge-ok]'); await b.waitForSelector('.mergebox', { state: 'detached' }); await saved(b);
  const d = await app.db(), ms = matchesOf(d, open(d));
  check('conflict: both results are stored once', ms.length === 2 && d.match_players.length === 8, ms.length);
  check('conflict: the court that match was on is empty again', open(d).state.live.filter(Boolean).length === 0, JSON.stringify(open(d).state.live));
  await wake(a); await a.waitForFunction(() => document.querySelector('#doneCount').textContent === '2', null, { timeout: 12000 }).catch(() => {});
  check('conflict: the other device follows', (await a.textContent('#doneCount')) === '2');
  await done(a, b);
}
async function bothTypedTheSame(browser) {
  const [a, b] = await evening(browser);
  await b.context().setOffline(true); await win(b, 0);
  await win(a, 0); await saved(a);
  await b.context().setOffline(false); await saved(b);
  const d = await app.db();
  check('the same match typed on both devices is stored once, without asking', matchesOf(d, open(d)).length === 1 && !(await b.$('.mergebox')));
  // no result at stake: the newer night is taken and the person is told
  await b.context().setOffline(true); await b.click('[data-act=mode][data-ci="0"]');
  await a.click('[data-act=mode][data-ci="1"]'); await saved(a);
  await b.context().setOffline(false); await saved(b);
  check('a lost tap is explained', (await b.textContent('#toast')).includes('ใช้ข้อมูลล่าสุดแล้ว'));
  check('both devices show the same night', JSON.stringify((await S(a)).courts) === JSON.stringify((await S(b)).courts));
  await done(a, b);
}
async function closedElsewhere(browser) {
  const [a, b] = await evening(browser, 'dark');
  await win(a, 0); await saved(a);
  await wake(b); await b.waitForFunction(() => document.querySelector('#doneCount').textContent === '1', null, { timeout: 12000 });
  await b.context().setOffline(true); await win(b, 1);
  await a.click('#setBtn'); await a.click('[data-act=end]'); await a.click('[data-act=end]');
  await a.waitForFunction(() => !document.querySelector('.busy')); await saved(a);
  const before = (await app.db()).players;
  await b.context().setOffline(false); await b.waitForSelector('.mergebox');
  check('closed night: only the match missing from it is offered', (await b.$$('.mitem')).length === 1 && (await b.textContent('.mergebox')).includes('คืนนี้จบไปแล้ว'));
  check('closed night: nothing was sent before the answer', (await app.db()).sessions.length === 1 && JSON.stringify((await app.db()).players.map(p => p.start_mmr)) === JSON.stringify(before.map(p => p.start_mmr)));
  await audit(b, 'closed dark');
  await b.click('[data-act=merge-ok]'); await b.waitForSelector('.mergebox', { state: 'detached' }); await saved(b);
  let d = await app.db();
  check('closed night: a new night holds just that match', d.sessions.length === 2 && matchesOf(d, open(d)).length === 1 && d.matches.length === 2, d.matches.length);
  check('closed night: ratings carried by the closing are kept', before.some(p => p.start_mmr !== 1500) && before.every(p => d.players.find(x => x.id === p.id).start_mmr === p.start_mmr), JSON.stringify(d.players.map(p => p.start_mmr)));
  check('closed night: games already counted stay counted', before.every(p => d.players.find(x => x.id === p.id).career_games === p.career_games));
  await done(a, b);
}
async function closedThenDropped(browser) {
  const [a, b] = await evening(browser);
  await win(a, 0); await saved(a);
  await b.context().setOffline(true); await win(b, 1); await b.waitForSelector('#syncPill.offline, #syncPill.error');
  await a.click('#setBtn'); await a.click('[data-act=end]'); await a.click('[data-act=end]'); await a.waitForFunction(() => !document.querySelector('.busy')); await saved(a);
  await b.context().setOffline(false); await b.reload({ waitUntil: 'load' }); await b.waitForSelector('.mergebox');
  check('reopening the app after the night was closed still asks about the unsaved result', (await b.$$('.mitem')).length === 1);
  await b.click('[data-act=merge-drop]'); await b.click('[data-act=merge-drop]'); await b.waitForSelector('.mergebox', { state: 'detached' });
  const d = await app.db();
  check('"ไม่เก็บ" leaves the closed night alone and opens none', d.sessions.length === 1 && d.matches.length === 1);
  await b.reload(); await b.waitForSelector('#app:not([hidden])'); await b.waitForTimeout(600);
  check('and does not ask again', !(await b.$('.mergebox')));
  // a device that slept through a whole night must not put old ratings back when it opens the next one
  const mmr = d.players.map(p => p.start_mmr);
  await a.click('[data-tab=people]'); await a.fill('#nameIn', 'ชิน\nโฟล์ค\nเดือน\nนัทซ้าย'); await a.click('#addForm button[type=submit]'); await saved(a);
  check('the next night starts from the carried ratings', JSON.stringify((await app.db()).players.map(p => p.start_mmr)) === JSON.stringify(mmr));
  await done(a, b);
}
/* the app is swiped away while a result is on its way: before it reaches the server, and after it was stored but not answered */
async function goneWhileSaving(browser) {
  for (const lands of [false, true]) {
    const label = lands ? 'closed before the answer came back' : 'closed before the save arrived';
    const [a, b] = await evening(browser); await b.context().close();
    let sent; const onItsWay = new Promise(r => { sent = r; });
    await a.route('**/sync', async r => { if (lands) await r.fetch(); sent(); });          // never answered
    await win(a, 0); await onItsWay;
    await a.evaluate(() => { Storage.prototype.setItem = () => {}; });                       // killed: the page gets no time to write anything more
    await a.unroute('**/sync'); await a.reload(); await a.waitForSelector('#app:not([hidden])'); await saved(a);
    const d = await app.db();
    check(label + ': the result is still there after reopening', (await a.textContent('#doneCount')) === '1', await a.textContent('#doneCount'));
    check(label + ': it is stored exactly once', d.matches.length === 1 && d.sessions.length === 1, d.matches.length);
    await done(a);
  }
}
async function sleptThroughANight(browser) {
  await app.reset();
  const b = await device(browser); await b.route('**/sessions/watch**', r => r.abort());                   // B sees nothing of A's night
  const a = await device(browser);
  await a.click('[data-tab=people]'); await a.fill('#nameIn', 'ชิน\nโฟล์ค\nเดือน\nนัทซ้าย'); await a.click('#addForm button[type=submit]'); await saved(a);
  await a.click('[data-tab=play]'); await a.click('[data-act=fill]:visible'); await win(a, 0); await saved(a);
  await a.click('#setBtn'); await a.click('[data-act=end]'); await a.click('[data-act=end]'); await a.waitForFunction(() => !document.querySelector('.busy')); await saved(a);
  const mmr = (await app.db()).players.map(p => [p.start_mmr, p.career_games, p.start_sigma]);
  await b.click('[data-tab=people]'); await b.fill('#nameIn', 'ชิน\nโฟล์ค\nเดือน\nนัทซ้าย'); await b.click('#addForm button[type=submit]'); await saved(b);
  const d = await app.db();
  check('a device that missed a whole night opens the next one with the new ratings', d.sessions.length === 2 && JSON.stringify(d.players.map(p => [p.start_mmr, p.career_games, p.start_sigma])) === JSON.stringify(mmr), JSON.stringify(d.players.slice(0, 4)));
  await done(a, b);
}
async function lostAnswers(browser) {
  const [a, b] = await evening(browser);
  await b.context().close();
  let drop = 1;                       // the save lands, but the phone never hears back
  await a.route('**/sync', async r => { if (drop-- > 0) { await r.fetch(); await r.abort(); } else await r.continue(); });
  await win(a, 0); await a.waitForSelector('#syncPill.error, #syncPill.offline', { timeout: 8000 });
  await win(a, 1);
  await a.click('#syncPill'); await saved(a);
  let d = await app.db();
  check('a save whose answer was lost is recognised as our own: no question, nothing twice', matchesOf(d, open(d)).length === 2 && !(await a.$('.mergebox')));
  let dropClose = 1;
  await a.route('**/close', async r => { if (dropClose-- > 0) { await r.fetch(); await r.abort(); } else await r.continue(); });
  await a.route('**/sessions/watch**', r => r.abort());       // the admin presses again before the next check notices; the other order is closeAnswerLost
  await a.click('#setBtn');
  await a.click('[data-act=end]'); await a.click('[data-act=end]'); await a.waitForSelector('#toast:has-text("จบเกมไม่สำเร็จ")');
  const mmr = (await app.db()).players.map(p => p.start_mmr);
  await a.click('[data-act=end]'); await a.click('[data-act=end]'); await a.waitForSelector('#toast:has-text("จบเกมแล้ว")');
  d = await app.db();
  check('ending the night twice because the answer was lost counts it once', d.sessions.length === 1 && d.sessions[0].status === 'closed' && JSON.stringify(d.players.map(p => p.start_mmr)) === JSON.stringify(mmr));
  await done(a);
}
async function closeAnswerLost(browser) {
  const [a, b] = await evening(browser);
  await b.context().close();
  await win(a, 0); await saved(a);
  await a.route('**/close', async r => { await r.fetch(); await r.abort(); });
  await a.click('#setBtn');
  await a.click('[data-act=end]'); await a.click('[data-act=end]'); await a.waitForSelector('#toast:has-text("จบเกม")');
  await wake(a);
  await a.waitForFunction(() => document.querySelector('#date').textContent.includes('ยังไม่เปิดคืน'), null, { timeout: 12000 });
  const text = await a.textContent('#toast');
  check('when the check finds our own closing landed, it says so and does not blame another device', text.includes('จบเกมแล้ว') && !text.includes('อีกเครื่อง'), text);
  await done(a);
}
async function openedElsewhere(browser) {
  await app.reset();
  const a = await device(browser), b = await device(browser);
  await b.context().setOffline(true);
  await b.click('[data-tab=people]'); await b.fill('#nameIn', 'กร\nตรัย\nบีม\nYiip'); await b.click('#addForm button[type=submit]');
  await b.click('[data-tab=play]'); await b.click('[data-act=fill]:visible'); await win(b, 0);
  await a.click('[data-tab=people]'); await a.fill('#nameIn', 'ชิน\nโฟล์ค\nเดือน\nนัทซ้าย'); await a.click('#addForm button[type=submit]'); await saved(a);
  await b.context().setOffline(false); await b.waitForSelector('.mergebox');
  await b.click('[data-act=merge-ok]'); await b.waitForSelector('.mergebox', { state: 'detached' }); await saved(b);
  const d = await app.db();
  check('two devices opening tonight separately end up on one night with everything', d.sessions.length === 1 && d.matches.length === 1 && open(d).state.players.filter(p => p.active).length >= 4);
  // signed out while a save is waiting
  await app.sql('delete from auth_sessions'); await b.click('[data-act=mode][data-ci="0"]');
  await b.waitForSelector('#loginForm', { timeout: 8000 });
  await b.fill('#email', 'admin@example.com'); await b.fill('#password', 'correct-horse'); await b.click('#loginForm button');
  await b.waitForSelector('#gate', { state: 'hidden' }); await saved(b);
  check('signing in again saves what was waiting', open(await app.db()).court_modes[0] === 'competitive');
  await done(a, b);
}

const part = (...scenes) => async (browser, a, c) => { app = a; check = c; for (const scene of scenes) await scene(browser); };
run(__filename, [part(offlineWhileOtherSaves, bothTypedTheSame, lostAnswers), part(closedElsewhere, openedElsewhere, goneWhileSaving), part(closedThenDropped, sleptThroughANight, closeAnswerLost)]);
