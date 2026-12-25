/* Runs a long UI suite as independent parts, each with its own browser, Worker and database, at the same time.
   `node tests/flows.js` runs every part, `PART=2 node tests/flows.js` only the second. */
const { spawn } = require('child_process');
const { launch } = require('./browser');
const { start } = require('./app-server');

/* parts: functions (browser, app, check) => Promise */
module.exports = async function run(file, parts) {
  const only = Number(process.env.PART || 0);
  if (!only) {
    let ok = 0, all = 0, failed = false;
    await Promise.all(parts.map((_, i) => new Promise(done => {
      let out = '';
      const child = spawn(process.execPath, [file, ...process.argv.slice(2)], { env: { ...process.env, PART: String(i + 1) } });
      child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
      child.on('close', code => {
        const m = /(\d+)\/(\d+) passed/.exec(out);
        if (m) { ok += +m[1]; all += +m[2]; }
        if (code || !m) failed = true;
        console.log(`--- part ${i + 1}\n${out.replace(/\n\d+\/\d+ passed\n/, '')}`); done();
      });
    })));
    console.log(`\n${ok}/${all} passed`);
    process.exit(failed ? 1 : 0);
  }
  const results = [];
  const check = (name, cond, detail) => { results.push({ name, ok: !!cond, detail }); return !!cond; };
  const app = await start(), browser = await launch();
  try { await parts[only - 1](browser, app, check); }
  catch (e) { check(`part ${only} ran to the end`, false, e.stack.split('\n').slice(0, 8).join('\n')); }
  await browser.close(); await app.close();
  results.forEach(r => console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name + (r.ok || r.detail == null ? '' : '  -> ' + r.detail)));
  const good = results.filter(r => r.ok).length;
  console.log(`\n${good}/${results.length} passed`);
  process.exit(good === results.length ? 0 : 1);
};
