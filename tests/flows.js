/* Second end-to-end pass: the flows smoke.js does not cover, at phone width.
   Run: node tests/flows.js (all parts at once) or PART=2 node tests/flows.js (one part, see tests/parts.js) */
const run = require('./parts');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let app, check;

/* a fresh device and a fresh database */
async function newPage(browser, base, width, height) {
  await app.reset();
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.goto(base);
  return page;
}
async function signIn(page) {
  await page.waitForSelector('#loginForm');
  await page.fill('#email', 'admin@example.com');
  await page.fill('#password', 'correct-horse');
  await page.click('#loginForm button');
  await page.waitForSelector('#gate', { state: 'hidden' });
}
const db = () => app.db();
const until = async (test, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) if (test(await app.db())) return true; return false; };
const busyDone = page => page.waitForFunction(() => !document.querySelector('.busy'));
const saved = page => page.waitForSelector('#syncPill.saved', { timeout: 8000 });
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const viewText = page => page.textContent('#view');

async function devices(browser, base) {

  /* ---------- self-update: a newer index.html on the server makes the app reload past the cache ---------- */
  {
    const pu = await newPage(browser, base, 390, 844);
    await pu.waitForSelector('#loginForm');
    await pu.waitForTimeout(3600);
    check('same version on the server: no reload', !/[?&]v=/.test(pu.url()));
    await pu.route('**/index.html?check=*', async r => {
      const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\?v=\w+/g, '?v=999999999999');
      await r.fulfill({ body: html, contentType: 'text/html' });
    });
    await pu.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await pu.waitForURL(/[?&]v=999999999999/, { timeout: 5000 }).catch(() => {});
    check('newer version on the server: the app reloads at a fresh URL', /[?&]v=999999999999/.test(pu.url()), pu.url());
    await pu.waitForTimeout(3600);
    check('and does not loop when the stamp still differs', /[?&]v=999999999999$/.test(pu.url().split('#')[0]));
    await pu.context().close();
  }

  /* ---------- courtside basics: long-court flag, queue reasons, last-saved time, rank progress, screen-on switch ---------- */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pc = await ctx.newPage();
    await pc.clock.install({ time: new Date('2026-10-21T20:00:00+07:00') });
    await pc.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await pc.goto(base);
    await signIn(pc);
    await pc.click('[data-tab=people]');
    await pc.fill('#nameIn', '1. ก\n2. ข\n3. ค\n4. ง\n5. จ\n6. ฉ\n7. ช\n8. ซ\n9. ฌ\n10. ญ');
    await pc.click('#addForm button[type=submit]');
    await pc.waitForSelector('#toast:not([hidden])');
    await pc.evaluate(() => { const b = document.querySelector('[data-act=new-done]'); if (b) b.click(); });
    await pc.click('[data-tab=play]');
    await pc.evaluate(() => document.querySelector('[data-act=fill]:not([disabled])').click());
    check('queue chips say games and wait', /ยังไม่เล่น|เกม/.test(await pc.textContent('.chips')));
    check('no court is flagged at the start', !(await pc.$('.court.long')));
    await pc.clock.runFor(21 * 60 * 1000);
    check('a court playing over 20 minutes is flagged without a re-render', (await pc.$$('.court.long')).length >= 1 && (await pc.$$('.badge.warn')).length >= 1);
    check('the banner names the longest court', /นานสุด สนาม \d · 2\d น\./.test(await pc.textContent('.board .longest')), await pc.textContent('.board .longest'));
    check('chips now show the wait', /รอ 2\d น\./.test(await pc.textContent('.chips')), await pc.textContent('.chips'));
    await pc.click('[data-act=win][data-ci="0"][data-s="0"]');
    await pc.click('[data-act=save][data-ci="0"]');
    await pc.clock.runFor(3000);
    await pc.waitForSelector('#syncPill.saved');
    check('the status pill shows when it last saved', /บันทึก \d+:\d\d/.test(await pc.getAttribute('#syncPill', 'title') || '') || /บันทึก \d+:\d\d/.test(await pc.textContent('#syncPill')), await pc.textContent('#syncPill'));
    await pc.click('[data-tab=rank]');
    const rk = await pc.textContent('.rklist');
    check('ranking shows certainty and distance to the next bird', /นิ่ง \d+%/.test(rk) && /อีก \d+ ถึง/.test(rk), rk.slice(0, 160));
    await pc.waitForFunction(() => [...document.querySelectorAll('.bird img')].every(i => i.complete));
    check('bird emblems are pictures that load', await pc.evaluate(() => { const im = [...document.querySelectorAll('.bird img')]; return im.length > 0 && im.every(i => i.naturalWidth > 0); }));
    await pc.click('#setBtn');
    check('settings has the keep-screen-on switch', !!(await pc.$('[data-act=wakesw]')));
    await ctx.close();
  }

  /* ---------- error log and the report button ---------- */
  {
    const pl = await newPage(browser, base, 390, 844);
    await signIn(pl);
    await pl.click('[data-tab=people]');
    await pl.fill('#nameIn', 'Logtester\nก้อง');
    await pl.click('#addForm button[type=submit]');
    await saved(pl);
    await pl.click('[data-tab=play]');
    // an unexpected error that happens to carry a member's name and an email
    await pl.evaluate(() => setTimeout(() => { throw new Error('boom near Logtester for someone@example.com'); }, 0));
    await pl.evaluate(() => { Promise.reject(new Error('lost promise')); });
    await until(d => d.client_logs.length >= 2);
    const logs = (await db(pl)).client_logs || [];
    const boom = logs.find(l => /boom/.test(l.message));
    check('an unexpected error is written to client_logs', !!boom, JSON.stringify(logs));
    check('an unhandled promise rejection is logged too', logs.some(l => l.kind === 'rejection' && /lost promise/.test(l.message)));
    check('the log has club, tab, version and device', !!boom && boom.club_id === 1 && boom.tab === 'play' && /^\d+$/.test(boom.app_version || '') && /\d+x\d+/.test(boom.device || ''), JSON.stringify(boom));
    check('names and emails are cut out of the log', !!boom && !/Logtester|someone@/.test(boom.message + (boom.detail || '')) && /<ชื่อ>/.test(boom.message) && /<email>/.test(boom.message), boom && boom.message);
    await pl.evaluate(() => setTimeout(() => { throw new Error('boom near Logtester for someone@example.com'); }, 0));
    await pl.waitForTimeout(400);
    check('the same error is not logged twice in a row', ((await db(pl)).client_logs || []).filter(l => /boom/.test(l.message)).length === 1);
    // a save the server refuses (not a network problem) is logged as kind sync, and the app keeps retrying
    await pl.evaluate(() => { window.__realSync = DB.sync; DB.sync = async () => { const e = new Error('permission denied for table matches'); e.code = '42501'; throw e; }; });
    await pl.click('[data-tab=people]');
    await pl.fill('#nameIn', 'Synctester');
    await pl.click('#addForm button[type=submit]');
    await pl.waitForSelector('#syncPill.error', { timeout: 8000 }).catch(() => {});
    await until(d => d.client_logs.some(l => l.kind === 'sync'));
    const syncLog = ((await db(pl)).client_logs || []).find(l => l.kind === 'sync');
    check('a refused save is logged as sync with its code', !!syncLog && /permission denied/.test(syncLog.message) && /42501/.test(syncLog.detail || ''), JSON.stringify(syncLog));
    await pl.evaluate(() => { DB.sync = window.__realSync; });
    await pl.click('#syncPill');
    await saved(pl);
    await pl.click('#setBtn');
    await pl.evaluate(() => { window.__shared = []; navigator.share = t => { window.__shared.push(t.text); return Promise.resolve(); }; });
    await pl.click('[data-act=report]');
    await pl.waitForFunction(() => window.__shared.length > 0, null, { timeout: 3000 }).catch(() => {});
    const rep = await pl.evaluate(() => window.__shared[0] || '');
    check('report button shares version, sync state and recent errors', /Budmintan รายงานปัญหา/.test(rep) && /เวอร์ชัน: \d+/.test(rep) && /บันทึก: /.test(rep) && /boom/.test(rep) && /lost promise/.test(rep), rep.slice(0, 400));
    check('the report holds no member names', !/Logtester|ก้อง/.test(rep));
    check('pressing report also leaves a report row', await until(d => d.client_logs.some(l => l.kind === 'report')));
    check('settings shows how many errors are kept', /มีข้อผิดพลาดเก็บไว้ \d+ รายการ/.test(await viewText(pl)));
    await pl.context().close();
  }

  /* ---------- two admin devices follow each other; players' live view by QR ---------- */
  {
    await app.reset();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const open = async url => {
      const pg = await ctx.newPage(); pg.errors = []; pg.on('pageerror', e => pg.errors.push(e.message));
      await pg.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
      await pg.goto(url); return pg;
    };
    const a = await open(base);
    await signIn(a);
    await a.click('[data-tab=people]');
    await a.fill('#nameIn', '1. ก\n2. ข\n3. ค\n4. ง\n5. จ\n6. ฉ\n7. ช\n8. ซ\n9. ฌ\n10. ญ');
    await a.click('#addForm button[type=submit]');
    await a.waitForSelector('#syncPill.saved', { timeout: 8000 });
    const b = await open(base);                       // second device: already signed in on this browser
    await b.waitForSelector('#app:not([hidden])');
    await b.click('[data-tab=play]');
    await a.click('[data-tab=play]');
    await a.evaluate(() => document.querySelector('[data-act=fill]:not([disabled])').click());
    await a.waitForSelector('#syncPill.saved', { timeout: 8000 });
    await b.waitForFunction(() => document.querySelectorAll('.match').length === 2, null, { timeout: 12000 }).catch(() => {});
    check('device B shows the courts device A just drew, without a refresh', (await b.$$('.match')).length === 2);
    await b.click('[data-act=win][data-ci="0"][data-s="0"]');
    await b.click('[data-act=save][data-ci="0"]');
    await b.waitForSelector('#syncPill.saved', { timeout: 8000 });
    await a.waitForFunction(() => document.querySelector('#doneCount') && document.querySelector('#doneCount').textContent === '1', null, { timeout: 12000 }).catch(() => {});
    check('device A sees the result saved on device B', (await a.textContent('#doneCount')) === '1');
    await a.click('[data-act=live-open]');
    await a.waitForSelector('.livebox .qr svg', { timeout: 5000 });
    check('the QR for players is drawn', !!(await a.$('.livebox .qr svg')));
    const link = await a.textContent('.livelink');
    check('the link carries a long random token', /live\.html#[a-z0-9]{16,}$/.test(link), link);
    await a.waitForSelector('#syncPill.saved', { timeout: 8000 });
    const c = await open(base + 'live.html#' + link.split('#')[1]);
    await c.waitForSelector('.lcourt', { timeout: 8000 }).catch(() => {});
    const lt = await c.textContent('#live');
    check('the players\' page shows courts, next and the queue', (await c.$$('.lcourt')).length >= 2 && lt.includes('รอลงสนาม') && lt.includes('ลงต่อ'), lt.slice(0, 160));
    check('the players\' page shows no MMR', !/MMR|\b1[0-9]{3}\b/.test(lt));
    check('the players\' page fits a phone', await noSideScroll(c));
    await a.click('[data-act=live-new]');
    await a.waitForSelector('#syncPill.saved', { timeout: 8000 });
    await a.waitForTimeout(300);
    await c.reload(); await c.waitForSelector('text=ลิงก์นี้ใช้ไม่ได้แล้ว', { timeout: 5000 }).catch(() => {});
    check('after "เปลี่ยนลิงก์" the old link stops working', (await c.textContent('#live')).includes('ลิงก์นี้ใช้ไม่ได้แล้ว'));
    check('no script errors on two devices and the players\' page', a.errors.length + b.errors.length + c.errors.length === 0, a.errors.concat(b.errors, c.errors).join(' | '));
    await ctx.close();
  }

}
/* a full evening, on a phone and on the 11-inch iPad on its side */
const evening = (label, width, height) => async (browser, base) => {
  const page = await newPage(browser, base, width, height);
  const fits = async what => check(`${label}: ${what} fits, no sideways scroll`, await noSideScroll(page));
  await fits('sign-in');
  await signIn(page);

  await page.click('[data-tab=people]');
  await page.fill('#nameIn', '1. ชิน\n2. โฟล์ค\n3. เดือน\n4. นัทซ้าย\n5. เปตอง\n6. ป๊อป\n7. Ard\n8. ภู\n9. กร\n10. ตรัย');
  await page.click('#addForm button[type=submit]');
  await page.waitForSelector('#toast:not([hidden])');
  check('check-in 10 from a numbered list', (await page.textContent('#toast')).includes('เช็กอิน 10'));

  // a numbered post is the whole list: pasting it again without ภู takes ภู out (one undo step)
  const checkedCount = () => page.$$eval('.row input[data-act=toggle]:checked', e => e.length);
  await page.fill('#nameIn', 'พุธ 21 ตค 20:00 - 22:00\n1. ชิน\n2. โฟล์ค\n3. เดือน\n4. นัทซ้าย\n5. เปตอง\n6. ป๊อป\n7. Ard\n8. \n9. กร\n10. ตรัย\n14.\n------\nถอนชื่อหลังอังคารเที่ยง');
  await page.click('#addForm button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('input[data-act=toggle][data-id="8"]').checked);
  check('numbered post sets who is here: ภู not in it is taken out', (await checkedCount()) === 9 && (await page.textContent('#toast')).includes('เอาออก 1 คนที่ไม่อยู่ในโพสต์ (ภู)'));
  await page.click('#toast [data-act=undo]');
  await page.waitForFunction(() => document.querySelector('input[data-act=toggle][data-id="8"]').checked);
  check('undo brings ภู back', (await checkedCount()) === 10);
  await page.fill('#nameIn', 'ชิน');
  await page.click('#addForm button[type=submit]');
  await page.waitForSelector('#toast:not([hidden])');
  check('a plain (unnumbered) list only adds, never takes anyone out', (await checkedCount()) === 10);

  await page.selectOption('select[data-id="2"]', 'A');
  await page.selectOption('select[data-id="10"]', 'N');
  await saved(page);
  let d = await db(page);
  check('level changes saved to players', d.players.find(p => p.id === 2).level === 'A' && d.players.find(p => p.id === 10).start_mmr === 1350);

  check('delete buttons are hidden until "ลบสมาชิก" is pressed', (await page.$('[data-act=remove]')) === null);
  await page.click('[data-act=editmembers]');
  await page.click('[data-act=remove][data-id="13"]');
  await page.waitForSelector('#toast:not([hidden])');
  await saved(page);
  d = await db(page);
  const names = await page.$$eval('.row .who b', els => els.map(e => e.textContent));
  check('removing an unplayed member archives them (history kept)', d.players.find(p => p.id === 13).active === false && !names.includes('ตั้ง'), names.join(','));

  // settings: courts and modes
  await page.click('#setBtn');
  await page.click('[data-act="courts-"]');
  await page.click('[data-act=setmode][data-ci="0"][data-mode=competitive]');
  await page.click('[data-act=setmode][data-ci="1"][data-mode=social]');
  await fits('settings');
  await page.click('[data-tab=play]');
  check('court count reduced to 2', (await page.$$('.court')).length === 2);

  // fill, then undo
  await page.click('[data-act=fill]:visible');
  check('fill draws 2 courts and leaves 2 in the queue', (await page.$$('.match')).length === 2 && (await page.$$('.chip')).length === 2);
  await fits('courts');
  await page.click('#toast [data-act=undo]');
  check('undo fill empties the courts again', (await page.$$('.match')).length === 0);
  await page.click('[data-act=fill]:visible');

  // save then undo, check DB follows
  await page.click('[data-act=win][data-ci="0"][data-s="1"]');
  await page.click('[data-act=save][data-ci="0"]');
  await saved(page);
  check('saved match reaches DB with its court mode', (await db(page)).matches.length === 1 && (await db(page)).matches[0].mode === 'competitive');
  await page.click('#toast [data-act=undo]');
  await saved(page);
  check('undo save removes the match from DB', (await db(page)).matches.length === 0);
  check('undo restores the court with the winner still picked', await page.$('.team.win') !== null);
  await page.click('[data-act=save][data-ci="0"]');

  // check a player out who is on court -> stale court
  const onCourt = await page.$eval('[data-act=pick][data-ci="1"][data-s="0"][data-i="0"]', el => [...el.childNodes].find(n => n.nodeType === 3).textContent);
  await page.click('[data-tab=people]');
  const rowSwitch = await page.$$eval('.row', (rows, name) => { const r = rows.find(x => x.querySelector('.who b').textContent === name); return r ? r.querySelector('input[data-act=toggle]').dataset.id : null; }, onCourt.replace(/MMR.*$/, ''));
  await page.$eval(`input[data-act=toggle][data-id="${rowSwitch}"]`, el => { el.scrollIntoView({ block: 'center' }); el.click(); });
  await page.click('[data-tab=play]');
  check('checking out someone on court flags that court', (await viewText(page)).includes('ปิดสถานะเล่นแล้ว'));
  check('a flagged court cannot be saved', (await page.$('[data-act=save][data-ci="1"]')) === null);
  await page.click('[data-act=fill]:visible');
  check('fill redraws the flagged court and both courts are playing', (await page.$$('.match')).length === 2 && !(await viewText(page)).includes('ปิดสถานะเล่นแล้ว'));

  // late arrival gets catch-up credit: play enough that everyone has at least one match
  for (let k = 0; k < 4; k++) {
    for (const ci of [0, 1]) {
      if (await page.$(`[data-act=win][data-ci="${ci}"][data-s="0"]`)) {
        await page.click(`[data-act=win][data-ci="${ci}"][data-s="0"]`);
        await page.click(`[data-act=save][data-ci="${ci}"]`);
      }
    }
    await page.click('[data-act=fill]:visible');
  }
  await page.click('[data-tab=people]');
  await page.fill('#nameIn', 'บีม');
  await page.click('#addForm button[type=submit]');
  await page.waitForSelector('#toast:not([hidden])');
  await saved(page);
  d = await db(page);
  const openId = d.sessions.find(s => s.status === 'open').id;
  const ids = d.matches.filter(m => m.session_id === openId).map(m => m.id);
  const playedBy = id => d.match_players.filter(mp => ids.includes(mp.match_id) && mp.player_id === id).length;
  const others = d.session_players.filter(x => x.session_id === openId && x.active && x.player_id !== 11);
  const lowest = Math.min(...others.map(x => x.base + playedBy(x.player_id)));
  const sp = d.session_players.find(x => x.session_id === openId && x.player_id === 11);
  check('late arrival starts level with the lowest active player', sp && sp.base === lowest, JSON.stringify({ sp, lowest }));

  // rank edit
  await page.click('[data-tab=rank]');
  await page.click('.rklist [data-act=edit-mmr]');   // any listed player (who was checked out above is random)
  await page.fill('#mmrIn', '1800');
  await page.click('#mmrForm button[type=submit]');
  await saved(page);
  check('manual MMR edit shows and is stored', (await viewText(page)).includes('1800') && (await db(page)).rating_adjustments.length === 1);
  await fits('ranking');

  // summary: delete a match
  await page.click('[data-tab=sum]');
  const before = (await db(page)).matches.length;
  await page.click('[data-act=hdel][data-i="0"]');
  check('first tap on delete only asks to confirm', (await page.textContent('[data-act=hdel][data-i="0"]')).includes('กดอีกครั้ง') && (await db(page)).matches.length === before);
  await page.click('[data-act=hdel][data-i="0"]');
  await saved(page);
  check('second tap deletes the match and DB follows', (await db(page)).matches.length === before - 1);
  await fits('summary');

  // header sun/moon button flips the theme; Settings keeps อัตโนมัติ
  await page.click('[data-tab=play]');
  check('theme button sits between undo and settings', await page.evaluate(() => { const ids = [...document.querySelectorAll('.hicons > *')].map(e => e.id); return ids.indexOf('themeBtn') === ids.indexOf('undoBtn') + 1 && ids.indexOf('setBtn') === ids.indexOf('themeBtn') + 1; }));
  const bgBefore = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.click('#themeBtn');
  const after = await page.evaluate(() => [document.documentElement.getAttribute('data-theme'), getComputedStyle(document.body).backgroundColor]);
  check('tapping it switches light and dark', after[0] === 'dark' && after[1] !== bgBefore, JSON.stringify(after));
  check('the icon turns into a sun in dark mode', (await page.getAttribute('#themeBtn use', 'href')) === '#i-sun');
  await page.click('#themeBtn');
  check('tapping again goes back to light', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light');
  check('board mode is gone', !(await page.$('#boardBtn')) && !(await page.$('[data-act=boardsw]')));
  await page.click('#setBtn'); await page.click('[data-act=theme][data-v=auto]'); await page.click('[data-tab=play]');

  // session closed elsewhere (another device ended the night)
  await app.sql("update sessions set status = 'closed', state = null, rev = rev + 1 where status = 'open'");
  await page.click('[data-act=mode][data-ci="0"]');
  await page.waitForSelector('#toast:has-text("อีกเครื่องจบคืนนี้แล้ว")', { timeout: 12000 }).catch(() => {});
  d = await db(page);
  check('if the night was closed elsewhere, nothing is sent again and no new night opens', d.sessions.length === 1 && d.sessions[0].status === 'closed' && (await page.textContent('#date')).includes('ยังไม่เปิดคืน'), JSON.stringify(d.sessions.map(s => s.status)));
  await page.click('[data-tab=people]');
  await page.fill('#nameIn', 'ชิน\nโฟล์ค\nเดือน\nนัทซ้าย');
  await page.click('#addForm button[type=submit]');
  await saved(page);
  check('the next check-in opens the next night', (await db(page)).sessions.filter(s => s.status === 'open').length === 1);

  // reset
  await page.click('#setBtn');
  await page.click('[data-act=reset]');
  await page.click('[data-act=reset]');
  await saved(page);
  d = await db(page);
  check('reset clears tonight only', d.matches.filter(m => m.session_id === d.sessions.find(s => s.status === 'open').id).length === 0 && d.players.find(p => p.id === 2).start_mmr === 1650);
  check(`${label}: no script errors`, page.errors.length === 0, page.errors.join(' | '));
};
async function laterFeatures(browser, base) {
  const p4 = await newPage(browser, base, 1180, 820);
  await signIn(p4);
  // a night opened on an earlier day but never used moves to today
  check('unused night from an earlier day is not left with an old date', (await p4.textContent('#date')).includes('ยังไม่เปิดคืน') || (await p4.textContent('#date')).startsWith('คืน'));
  await p4.click('#setBtn');
  await p4.click('[data-act="courts-"]');          // 2 courts before the post arrives
  await p4.click('[data-tab=people]');
  await p4.fill('#nameIn', 'พุธ 21 ตค 20:00 - 22:00  3 สนาม\n1. ชิน\n2. โฟล์ค\n3. เดือน\n14.\n------\nถอนชื่อหลังอังคารเที่ยงแล้วไม่มีคนแทนหารค่าสนามนะคะ');
  await p4.click('#addForm button[type=submit]');
  await p4.waitForSelector('#toast:not([hidden])');
  check('pasting the post sets the court count from "3 สนาม"', (await p4.textContent('#toast')).includes('ตั้ง 3 สนาม'));
  check('people not here yet are tucked away', !(await p4.isVisible('[data-act=checkall]')));
  await p4.click('details:has([data-act=checkall]) > summary');
  await p4.click('[data-act=checkall]');
  await p4.click('[data-tab=play]');
  const hint = await p4.textContent('.slot .next');
  check('empty court shows who goes on next', hint && hint.includes('ถัดไป'), hint);
  check('only the first empty court promises names', (await p4.$$('.slot .next')).length === 1 && (await p4.textContent('#view')).includes('คิวต่อจากสนาม 1'));
  await p4.click('[data-act=draw][data-ci="0"]');
  const firstFour = hint.replace('ถัดไป', '').split(/,\s*/).map(x => x.trim().replace(/โหมดนี้.*$/, '')).filter(Boolean);
  const court1 = await p4.$$eval('[data-ci="0"].pl', els => els.map(e => [...e.childNodes].find(n => n.nodeType === 3).textContent));
  check('the hinted players are exactly the ones drawn onto court 1', firstFour.length === 4 && firstFour.every(n => court1.includes(n)), JSON.stringify({ firstFour, court1 }));
  await p4.click('.fill-inline');

  // multi-step undo from the header, long after the toast is gone
  await p4.click('[data-act=win][data-ci="0"][data-s="0"]');
  await p4.click('[data-act=save][data-ci="0"]');
  await p4.click('[data-act=draw][data-ci="0"]');
  await p4.waitForTimeout(10500);                // an undo toast stays 10 s, then expires
  // steps so far: draw court 1, fill the rest, save court 1, draw court 1
  check('toast has gone but header undo is available', !(await p4.isVisible('#toast')) && !(await p4.isDisabled('#undoBtn')));
  await p4.click('#undoBtn');                    // undo the draw
  check('undo 1 empties court 1 again', (await p4.$('[data-act=draw][data-ci="0"]')) !== null);
  await p4.click('#undoBtn');                    // undo the save
  check('undo 2 brings back the result', (await p4.textContent('#doneCount')) === '0' && (await p4.$('.team.win')) !== null);
  await p4.click('#undoBtn');                    // undo the fill
  check('undo 3 removes the courts filled together', (await p4.$$('.match')).length === 1);
  await p4.click('#undoBtn');                    // undo the first draw
  check('undo 4 goes back to empty courts', (await p4.$$('.match')).length === 0);
  check('undo stack is now empty', await p4.isDisabled('#undoBtn') || (await p4.getAttribute('#undoBtn', 'title')).includes('ย้อนกลับ'));

  // a night with one result: LINE summary, then End day stores MMR and uncertainty for next time
  await p4.evaluate(() => { window.__shared = []; navigator.share = t => { window.__shared.push(t.text); return Promise.resolve(); }; });
  await p4.click('[data-tab=play]');
  await p4.click('.fill-inline');
  await p4.click('[data-act=win][data-ci="0"][data-s="1"]');
  await p4.click('[data-act=save][data-ci="0"]');
  await p4.click('[data-tab=sum]');
  await p4.click('[data-act=share-night]');
  const shared = await p4.evaluate(() => window.__shared[0] || '');
  check('LINE summary lists the ranking and games per person', shared.includes('อันดับ') && shared.includes('เล่นคนละ 1 เกม') && shared.includes('Budmintan'), shared.slice(0, 120));
  check('LINE summary has no emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(shared));
  await p4.click('#setBtn');
  await p4.click('[data-act=end]'); await p4.click('[data-act=end]');
  await p4.waitForFunction(() => !document.querySelector('.busy'));
  d = await db(p4);
  check('End day stores each player\'s uncertainty for next time', d.players.filter(p => p.club_id === 1 && p.start_sigma != null).length >= 4);
  await p4.click('[data-tab=sum]');
  await p4.click('details:has([data-act=share-day]) > summary');
  await p4.click('[data-act=share-day]');
  check('a finished night can be shared too', (await p4.evaluate(() => window.__shared.length)) === 2);
  await p4.click('[data-act=sumview][data-v=all]');
  await p4.waitForSelector('.srow2');
  check('all-nights stats list everyone who played', (await p4.$$('.srow2')).length >= 4);
  await p4.click('.srow2');
  check('opening a player shows partner and streak facts', (await p4.textContent('.statdetail')).includes('ชนะติดกันมากสุด'));
  await p4.click('.statdetail [data-act=card]');
  await p4.waitForSelector('.modal .cardimg');
  const cardSize = await p4.$eval('.modal .cardimg', im => im.complete ? [im.naturalWidth, im.naturalHeight] : [0, 0]);
  check('rank card is drawn as a 1080x1350 picture', cardSize[0] === 1080 && cardSize[1] === 1350, JSON.stringify(cardSize));
  check('rank card can be downloaded', (await p4.getAttribute('.modal a[download]', 'download')).endsWith('.png'));
  check('rank card screen fits on a phone', await noSideScroll(p4));
  await p4.click('[data-act=card-close]');
  check('closing the card removes it', !(await p4.$('.modal')));
  const h2hIds = await p4.$$eval('select[data-act=h2h][data-i="0"] option', os => os.map(o => o.value).filter(Boolean));
  await p4.selectOption('select[data-act=h2h][data-i="0"]', h2hIds[0]);
  await p4.selectOption('select[data-act=h2h][data-i="1"]', h2hIds[1]);
  const h2hText = await p4.textContent('.h2h');
  check('head-to-head shows a result for two picked members', /ชนะกันเอง|ยังไม่เคยลงสนามเดียวกัน/.test(h2hText) && /เป็นคู่กัน|ยังไม่เคยลงสนาม/.test(h2hText), h2hText.slice(0, 160));
  await p4.click('[data-act=sumview][data-v=month]');
  await p4.waitForSelector('.award');
  check('month view shows the five award boards', (await p4.$$('.award')).length === 5 && (await p4.textContent('.monthbar')).length > 3);
  check('month view lists everyone who played this month', (await p4.$$('.mrow')).length >= 4);
  check('month view fits on a phone', await noSideScroll(p4));
  await p4.click('[data-act=share-month]');
  const monthShared = await p4.evaluate(() => window.__shared[window.__shared.length - 1] || '');
  check('month recap for LINE has the boards and no emoji', monthShared.startsWith('สรุปเดือน') && monthShared.includes('ขยันสุด') && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(monthShared), monthShared.slice(0, 160));
  await p4.click('#setBtn');

  // download all data
  const [dl] = await Promise.all([p4.waitForEvent('download'), p4.click('[data-act=export]')]);
  const file = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check('download contains every table', ['players', 'sessions', 'matches', 'match_players', 'session_players', 'rating_adjustments'].every(k => Array.isArray(file[k])) && file.matches.length >= 1);

  // change password
  await p4.fill('#newPw', 'short');
  await p4.click('#pwForm button[type=submit]');
  check('short new password is refused by the form', !(await p4.$eval('#newPw', el => el.checkValidity())) && !(await p4.textContent('#toast')).includes('เปลี่ยนรหัสผ่านแล้ว'));
  await p4.fill('#newPw', 'a-much-longer-pass');
  await p4.click('#pwForm button[type=submit]');
  await p4.waitForSelector('text=เปลี่ยนรหัสผ่านแล้ว');
  await p4.click('[data-act=logout]');
  await p4.waitForSelector('#loginForm');
  await p4.fill('#email', 'admin@example.com'); await p4.fill('#password', 'a-much-longer-pass'); await p4.click('#loginForm button');
  await p4.waitForSelector('#gate', { state: 'hidden' });
  check('the changed password signs in', await p4.isVisible('#app'));
  check('no script errors on new-feature run', p4.errors.length === 0, p4.errors.join(' | '));

  // forgot password and recovery link
  const p5 = await newPage(browser, base, 390, 844);
  await p5.click('[data-act=forgot]');
  check('forgot password says to ask another admin for a link', (await p5.textContent('#gate')).includes('ให้ผู้ดูแลคนอื่นในก๊วนส่งลิงก์'));
  await p5.click('[data-act=tologin]');
  await p5.waitForSelector('#loginForm');
  const hash = await app.passwordLink('u1');
  await p5.goto(base + '#' + hash);                 // the same tab: only the part after # changes
  await p5.waitForSelector('#recoverForm');
  await p5.fill('#rpw', 'brand-new-pass');
  await p5.fill('#rpw2', 'different-pass');
  await p5.click('#recoverForm button[type=submit]');
  check('recovery screen catches mismatched passwords', (await p5.textContent('.err')).includes('ไม่ตรงกัน'));
  await p5.fill('#rpw', 'brand-new-pass');
  await p5.fill('#rpw2', 'brand-new-pass');
  await p5.click('#recoverForm button[type=submit]');
  await p5.waitForSelector('#gate', { state: 'hidden' });
  check('after setting a new password the admin lands in the app', await p5.isVisible('#app') && !p5.url().includes('password='));
  await p5.goto(base + '#' + hash);
  await p5.waitForSelector('#toast:has-text("ลิงก์นี้หมดอายุหรือใช้ไปแล้ว")', { timeout: 8000 }).catch(() => {});
  check('a used link is refused, and a signed-in admin stays in', await p5.isVisible('#app') && (await p5.textContent('#toast')).includes('ลิงก์นี้หมดอายุหรือใช้ไปแล้ว'));
  check('no script errors on password run', p5.errors.length === 0, p5.errors.join(' | '));

}
async function clubsAndAdmins(browser, base) {
  /* ---------- import a backup from the old single-page app ---------- */
  const old = {
    v: 4, nextId: 4, flex: 4, board: false,
    courts: [{ mode: 'normal' }, { mode: 'social' }],
    players: [
      { id: 1, name: 'ชิน', active: true, base: 0, level: 'A', start: 1700, games: 0, freeSince: 0 },
      { id: 2, name: 'โฟล์ค', active: true, base: 0, level: 'I', start: 1500, games: 0, freeSince: 0 },
      { id: 3, name: 'มิวใหม่', active: true, base: 0, level: 'N', start: 1300, games: 0, freeSince: 0 },
      { id: 4, name: 'เดือน', active: true, base: 0, level: 'I', start: 1500, games: 0, freeSince: 0 }
    ],
    live: [null, null],
    done: [{ t: [[1, 2], [3, 4]], w: 0, mode: 'normal', court: 0, at: Date.now() - 900000, end: Date.now() - 60000 }],
    adj: [],
    days: [{ ts: Date.now() - 86400000, label: 'วันพุธที่ 14 ตุลาคม 2569', count: 1, players: [{ name: 'ชิน', played: 1, win: 1, mmr: 1520, start: 1500 }], matches: [{ t: [['ชิน', 'โฟล์ค'], ['มิวใหม่', 'เดือน']], w: 0, mode: 'normal' }] }]
  };
  const p2 = await newPage(browser, base, 1180, 820);
  await signIn(p2);
  await p2.click('#setBtn');
  await p2.click('details:has(#importForm) > summary');
  await p2.fill('#impText', JSON.stringify(old));
  await p2.click('#importForm button[type=submit]');
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  await saved(p2);
  d = await db(p2);
  const open = d.sessions.find(s => s.status === 'open');
  check('import adds unknown names as members', d.players.some(p => p.name === 'มิวใหม่'));
  check('import brings tonight\'s matches into the open night', d.matches.filter(m => m.session_id === open.id).length === 1);
  check('import stores past days as closed nights', d.sessions.some(s => s.status === 'closed' && s.title.includes('นำเข้า')));
  await p2.click('[data-tab=sum]');
  check('imported past day shows in history', (await viewText(p2)).includes('14 ตุลาคม'));
  check('no script errors on import run', p2.errors.length === 0, p2.errors.join(' | '));

  /* ---------- edit a member's name and MMR, admins, theme ---------- */
  await p2.click('[data-tab=people]');
  const firstId = await p2.$eval('[data-act=edit-player]', b => b.dataset.id);
  const oldName = (await db(p2)).players.find(p => String(p.id) === firstId).name;
  await p2.click(`[data-act=edit-player][data-id="${firstId}"]`);
  await p2.fill('#pName', 'ชื่อใหม่');
  await p2.fill('#pMmr', '1777');
  await p2.click('#playerForm button[type=submit]');
  await p2.waitForSelector('#playerForm', { state: 'detached' });
  await saved(p2);
  d = await db(p2);
  check('rename is written to the players table', d.players.find(p => String(p.id) === firstId).name === 'ชื่อใหม่', oldName);
  check('MMR edit from the member editor is stored as an adjustment', d.rating_adjustments.some(r => String(r.player_id) === firstId && r.to_mmr === 1777));
  check('renamed member shows the new name and MMR', (await viewText(p2)).includes('ชื่อใหม่') && (await viewText(p2)).includes('1777'));
  const other = d.players.find(p => String(p.id) !== firstId);
  await p2.click(`[data-act=edit-player][data-id="${other.id}"]`);
  await p2.fill('#pName', 'ชื่อใหม่');
  await p2.click('#playerForm button[type=submit]');
  await p2.waitForSelector('#toast:not([hidden])');
  check('duplicate name is refused', (await p2.textContent('#toast')).includes('มีชื่อ') && (await db(p2)).players.find(p => p.id === other.id).name === other.name);
  await p2.click('[data-act=edit-player-cancel]');

  await p2.click('#setBtn');
  await p2.waitForSelector('#adminAddForm');
  check('admins card lists the signed-in admin', (await viewText(p2)).includes('admin@example.com'));
  const invite = async (email) => {            // returns the link shown to the admin
    await p2.fill('#admEmail', email);
    await p2.click('#adminAddForm button[type=submit]');
    await p2.waitForSelector('.livelink');
    const url = await p2.textContent('.livelink');
    await p2.click('[data-act=link-close]');
    return url;
  };
  const accept = async (url, pw) => {          // another person, on their own phone
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), g = await ctx.newPage();
    await g.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await g.goto(url); await g.waitForSelector('#inviteForm');
    const text = await g.textContent('#gate');
    await g.fill('#ipw', pw); if (await g.$('#ipw2')) await g.fill('#ipw2', pw);
    await g.click('#inviteForm button[type=submit]');
    await g.waitForSelector('#gate', { state: 'hidden' });
    return { ctx, g, text };
  };
  const inv1 = await invite('helper@example.com');
  check('inviting shows a single-use link and the pending invitation', /#invite=[\w-]{43}$/.test(inv1) && (await viewText(p2)).includes('รอรับคำเชิญ') && !(await db(p2)).users.some(a => a.email === 'helper@example.com'), inv1);
  await p2.click('[data-act=invite-again]');
  await p2.waitForSelector('.livelink');
  const inv2 = await p2.textContent('.livelink');
  await p2.click('[data-act=link-close]');
  check('a new link replaces the old one', inv2 !== inv1 && (await db(p2)).club_invites.length === 1);
  const helper = await accept(inv2, 'helper-pass-1');
  check('the invited person sees the club and email, sets a password and lands in the club', helper.text.includes('ก๊วนแบด') && helper.text.includes('helper@example.com') && (await helper.g.textContent('#date')).includes('ก๊วนแบด'), helper.text);
  await helper.ctx.close();
  await p2.click('[data-tab=play]'); await p2.click('#setBtn'); await p2.reload(); await p2.waitForSelector('#app:not([hidden])'); await p2.click('#setBtn'); await p2.waitForSelector('.alist');
  const helperId = ((await db(p2)).users.find(a => a.email === 'helper@example.com') || {}).id;
  check('new admin is added to this club', (await db(p2)).club_admins.some(a => a.user_id === helperId && a.club_id === 1) && (await viewText(p2)).includes('helper@example.com'));
  await p2.setViewportSize({ width: 390, height: 844 });
  const admRows = await p2.$$eval('.alist .arow', rows => rows.map(r => ({ h: Math.round(r.getBoundingClientRect().height), w: Math.round(r.querySelector('.who').getBoundingClientRect().width) })));
  check('admin rows keep the email on one line with room (no squeezed column)', admRows.length >= 2 && admRows.every(r => r.h < 140 && r.w > 150), JSON.stringify(admRows));
  await p2.setViewportSize({ width: 1180, height: 820 });
  await p2.click(`[data-act=admin-reset][data-id="${helperId}"]`);
  await p2.waitForSelector('.livelink');
  const reset = await p2.textContent('.livelink');
  await p2.click('[data-act=link-close]');
  check('admin can make a password link for another admin', /#password=[\w-]{43}$/.test(reset), reset);
  check('own row has no remove button', (await p2.$('[data-act=admin-remove][data-id="u1"]')) === null);
  await p2.click(`[data-act=admin-remove][data-id="${helperId}"]`);
  await p2.click(`[data-act=admin-remove][data-id="${helperId}"]`);
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  check('removing an admin takes two taps and works', !(await db(p2)).club_admins.some(a => a.user_id === helperId));

  /* ---------- clubs: a second club is fully separate ---------- */
  await p2.click('details.sdetails:has(#newClubForm) > summary');
  await p2.fill('#newClubName', 'ก๊วนสอง');
  await p2.click('#newClubForm button[type=submit]');
  await p2.waitForSelector('#addForm');
  check('new club opens on the players tab with nobody in it', !(await viewText(p2)).includes('ชิน') && (await p2.textContent('#date')).includes('ก๊วนสอง'));
  await p2.fill('#nameIn', 'เอ\nบี\nโฟล์ค');
  await p2.click('#addForm button[type=submit]');
  await p2.waitForSelector('#toast:has-text("เช็กอิน")');
  d = await db(p2);
  check('a name that exists in another club is a new member here', d.players.filter(p => p.name === 'โฟล์ค').length === 2 && d.players.filter(p => p.club_id === 2).length === 3, JSON.stringify(d.players.filter(p => p.club_id !== 1)) + ' toast=' + (await p2.textContent('#toast')));
  await p2.click('#setBtn');
  const second = await accept(await invite('club2@example.com'), 'club-two-pass');
  await second.g.click('[data-tab=people]');
  const seen = await second.g.$$eval('.row .who b', els => els.map(e => e.textContent));
  check('an admin of the second club sees only its players', seen.length === 3 && seen.includes('เอ') && !seen.includes('ตั้ง'), seen.join(','));
  await second.g.click('#setBtn');
  check('they cannot switch to the first club', (await second.g.$('[data-act=club-switch]')) === null);
  await second.ctx.close();
  await p2.click('[data-act=club-switch]');
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  await p2.click('[data-tab=people]');
  const back = await p2.$$eval('.row .who b', els => els.map(e => e.textContent));
  check('the owner can switch back and the first club is intact', back.includes('ตั้ง') && !back.includes('เอ'), back.join(','));

  /* ---------- check-in: near spellings are asked about, aliases are remembered ---------- */
  await p2.fill('#nameIn', '1. นัท ซ้าย\n2. ป็อป');
  await p2.click('#addForm button[type=submit]');
  await p2.waitForSelector('.askcard');
  check('near spellings are asked about instead of added', (await p2.$$('.askrow')).length === 2 && !(await db(p2)).players.some(p => p.name === 'นัท ซ้าย'));
  await p2.click('.askrow:has-text("นัท ซ้าย") [data-act=ask-same]');
  await p2.click('.askrow:has-text("ป็อป") [data-act=ask-new]');
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  d = await db(p2);
  check('"ใช่" remembers the spelling on the member', (d.players.find(p => p.name === 'นัทซ้าย' && p.club_id === 1).aliases || []).includes('นัท ซ้าย'));
  check('"คนใหม่" adds a separate member', d.players.some(p => p.name === 'ป็อป' && p.club_id === 1));
  await p2.fill('#nameIn', 'นัท ซ้าย');
  await p2.click('#addForm button[type=submit]');
  await p2.waitForSelector('#toast:not([hidden])');
  check('next time the remembered spelling checks in without asking', !(await p2.$('.askcard')));

  /* ---------- adding a member while offline ---------- */
  await p2.context().setOffline(true);
  await p2.fill('#nameIn', 'คนออฟไลน์');
  await p2.click('#addForm button[type=submit]');
  // not the toast: the one from the check-in before is still on screen
  await p2.waitForFunction(() => { const t = document.querySelector('#view').textContent; return t.includes('คนออฟไลน์') && t.includes('รอบันทึก'); }, null, { timeout: 15000 }).catch(() => {});
  check('offline check-in keeps the new member locally', (await p2.textContent('#view')).includes('คนออฟไลน์') && (await p2.textContent('#view')).includes('รอบันทึก'));
  await p2.context().setOffline(false);
  await p2.click('#syncPill');
  await p2.waitForSelector('#syncPill.saved', { timeout: 15000 });
  d = await db(p2);
  const off = d.players.find(p => p.name === 'คนออฟไลน์');
  check('back online, the member is saved with a real id and joins tonight', off && off.id > 0 && d.session_players.some(x => x.player_id === off.id) && !d.session_players.some(x => x.player_id < 0));
  check('the waiting tag is gone', !(await p2.textContent('#view')).includes('รอบันทึก'));

  /* ---------- leave a club, delete a test club ---------- */
  await p2.click('#setBtn');
  await p2.click('[data-act=club-switch]');
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  await p2.click('#setBtn');
  await p2.click('details.sdetails:has([data-act=club-leave]) > summary');
  await p2.click('[data-act=club-leave]'); await p2.click('[data-act=club-leave]');
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  d = await db(p2);
  check('leaving a club removes only this admin from it', !d.club_admins.some(x => x.club_id === 2 && x.user_id === 'u1') && d.club_admins.some(x => x.club_id === 2) && d.players.some(p => p.club_id === 2));
  check('after leaving, the app is back on the remaining club', (await p2.textContent('#date')).includes('ก๊วนแบด'));
  await p2.click('#setBtn');
  await p2.click('details.sdetails:has(#newClubForm) > summary');
  await p2.fill('#newClubName', 'ทดลอง');
  await p2.click('#newClubForm button[type=submit]');
  await p2.waitForSelector('#addForm');
  await p2.fill('#nameIn', 'x1\nx2');
  await p2.click('#addForm button[type=submit]');
  await p2.waitForSelector('#toast:not([hidden])');
  await p2.click('#setBtn');
  await p2.click('details.sdetails:has(#deleteClubForm) > summary');
  await p2.fill('#delClubName', 'ผิดชื่อ');
  await p2.click('#deleteClubForm button[type=submit]');
  check('deleting needs the exact club name', (await db(p2)).clubs.some(c => c.name === 'ทดลอง'));
  await p2.fill('#delClubName', 'ทดลอง');
  await p2.click('#deleteClubForm button[type=submit]');
  await p2.waitForFunction(() => !document.querySelector('.busy') && document.querySelector('#date').textContent.includes('ก๊วนแบด'));
  d = await db(p2);
  check('deleting a club removes it with its members', !d.clubs.some(c => c.name === 'ทดลอง') && !d.players.some(p => p.name === 'x1'));
  await p2.click('#setBtn');
  await p2.click('details.sdetails:has(.sbody p) > summary').catch(() => {});
  check('the last club cannot be left or deleted', (await p2.$('[data-act=club-leave]')) === null && (await p2.$('#deleteClubForm')) === null);

  /* ---------- pair rules and optional scores ---------- */
  await p2.click('[data-tab=people]');
  const idOf = async n => (await db(p2)).players.find(p => p.name === n && p.club_id === 1).id;
  await p2.selectOption('#ruleA', String(await idOf('Ard')));
  await p2.selectOption('#ruleB', String(await idOf('ภู')));
  await p2.selectOption('#ruleKind', 'with');
  await p2.click('#ruleForm button[type=submit]');
  await p2.waitForFunction(() => !document.querySelector('.busy'));
  await p2.selectOption('#ruleA', String(await idOf('เดือน')));
  await p2.selectOption('#ruleB', String(await idOf('กร')));
  await p2.selectOption('#ruleKind', 'apart');
  await p2.click('#ruleForm button[type=submit]');
  await p2.waitForSelector('[data-act=rule-del] >> nth=1');
  check('pair rules are saved for the club', (await db(p2)).pair_rules.length === 2 && (await viewText(p2)).includes('เล่นคู่กันเสมอ'));
  await p2.evaluate(() => { const b = document.querySelector('[data-act=checkall]'); if (b) b.click(); });
  await p2.click('[data-tab=play]');
  await p2.evaluate(() => { const b = document.querySelector('[data-act=fill]:not([disabled])'); if (b) b.click(); });
  await p2.waitForTimeout(200);
  const courtsNow = await p2.$$eval('.match', els => els.map(m => [...m.querySelectorAll('.team')].map(t => [...t.querySelectorAll('.pl')].map(b => [...b.childNodes].find(n => n.nodeType === 3).textContent))));
  const flat = c => c[0].concat(c[1]);
  check('rules hold on the courts', courtsNow.length > 0 && courtsNow.every(c => !(flat(c).includes('เดือน') && flat(c).includes('กร')) && (!(flat(c).includes('Ard') || flat(c).includes('ภู')) || c.some(t => t.includes('Ard') && t.includes('ภู')))), JSON.stringify(courtsNow));
  await p2.fill('[data-act=score][data-ci="0"][data-s="0"]', '21');
  await p2.fill('[data-act=score][data-ci="0"][data-s="1"]', '15');
  await p2.click('h2');                                   // leave the score boxes
  await p2.waitForSelector('[data-act=save][data-ci="0"]');
  check('typing the score picks the winner', (await p2.$('.match >> nth=0')).$('.team.win') !== null && (await p2.textContent('[data-act=save][data-ci="0"]')).includes('ชนะ'));
  await p2.click('[data-act=save][data-ci="0"]');
  await saved(p2);
  d = await db(p2);
  check('the score is stored with the match', d.matches.some(m => m.score_a === 21 && m.score_b === 15));
  await p2.click('[data-tab=sum]');
  check('history shows the score', (await viewText(p2)).includes('21–15'));
  await p2.click('[data-tab=people]');
  await p2.click('[data-act=rule-del]');
  check('a rule can be removed', await until(d => d.pair_rules.length === 1));

  await p2.click('#setBtn');
  await p2.click('[data-act=theme][data-v=dark]');
  check('theme switch sets dark', (await p2.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await p2.reload();
  await p2.waitForSelector('#app:not([hidden])');
  check('theme choice survives a reload', (await p2.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await p2.click('#setBtn');
  await p2.click('[data-act=theme][data-v=auto]');
  check('auto theme removes the override', (await p2.evaluate(() => document.documentElement.dataset.theme)) === undefined);
  check('no script errors in edit/admin/theme run', p2.errors.length === 0, p2.errors.join(' | '));

  /* ---------- a signed-in user who is not an admin ---------- */
  const p3 = await newPage(browser, base, 390, 844);
  await app.sql("insert into users (id, email) values ('u9', 'stranger@example.com')");
  await app.setPassword('stranger@example.com', 'correct-horse');
  await p3.fill('#email', 'stranger@example.com');
  await p3.fill('#password', 'correct-horse');
  await p3.click('#loginForm button');
  await p3.waitForSelector('text=บัญชีนี้ยังไม่ใช่ผู้ดูแล');
  check('non-admin is stopped with a clear message', !(await p3.isVisible('#app')));
  await p3.click('[data-act=logout]');
  await p3.waitForSelector('#loginForm');
  check('non-admin can sign out', true);
}

run(__filename, [devices, evening('phone', 390, 844), evening('ipad', 1180, 820), laterFeatures, clubsAndAdmins].map(part => (browser, a, c) => { app = a; check = c; return part(browser, a.base); }));
