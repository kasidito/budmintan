#!/usr/bin/env node
/* The daily copies made by worker/backup.ts. Add --env=staging for the test site.
     node tools/backup.js list                          the days there are
     node tools/backup.js sql <day> <out.sql>           a copy as SQL, for an EMPTY database that has the migrations
     node tools/backup.js check <day> <database name>   compares every value of a copy with a database
   The steps of a restore are in docs/BACKUP.md. The SQL holds names and emails: keep it outside this public repo.
   Nothing printed here contains them. */
'use strict';
const fs = require('fs'), { execFileSync } = require('child_process');
const { kept } = require('../worker/backup-tables.json');
const MAX = 90_000, SEP = '\n-- next\n';                 // D1 takes statements up to 100 KB; values can hold line breaks, so SEP splits, not lines

const bytes = s => Buffer.byteLength(s);
const ordered = copies => Object.keys(kept).flatMap(t => copies.filter(c => c.tbl === t).sort((a, b) => a.part - b.part));
const rowOf = cols => `'(' || ${JSON.parse(cols).map(c => `quote("${c}")`).join(" || ', ' || ")} || ')'`;      // as worker/backup.ts writes it
function toSql(copies) {
  const out = [];
  for (const c of ordered(copies)) {
    const head = `insert into ${c.tbl} (${JSON.parse(c.cols).join(', ')}) values\n`, rows = JSON.parse(c.data), room = MAX - bytes(head);
    if (rows.length !== c.row_count) throw new Error('the copy of ' + c.tbl + ' is damaged');
    let now = [], size = 0;
    const flush = () => { if (now.length) out.push(head + now.join(',\n') + ';'); now = []; size = 0; };
    for (const r of rows) {
      const n = bytes(r) + 2;
      if (n > room) throw new Error('a row of ' + c.tbl + ' is too big for one statement');
      if (size + n > room) flush();
      now.push(r); size += n;
    }
    flush();
  }
  return out.join(SEP) + '\n';
}
const statements = text => text.split(SEP).filter(s => s.trim());
module.exports = { toSql, statements };

if (require.main === module) {
  const args = process.argv.slice(2), env = args.filter(a => a.startsWith('--env=')).flatMap(a => ['--env', a.slice(6)]), [what, day, target] = args.filter(a => !a.startsWith('--'));
  const ask = (db, command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', db, '--remote', '--json', ...env, '--command', command], { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] }));
  const load = () => { const r = ask('BACKUP', `select * from copies where day = '${day}' and day in (select day from days)`)[0].results; if (!r.length) { console.error('no complete copy of ' + day); process.exit(1); } return r; };
  const ready = /^\d{4}-\d\d-\d\d$/.test(day || '') && target;
  if (what === 'list') {
    for (const d of ask('BACKUP', 'select d.day, d.made_at, d.row_count, sum(length(c.data)) as size from days d join copies c on c.day = d.day group by d.day order by d.day')[0].results) {
      console.log(`${d.day}  ${String(d.row_count).padStart(7)} rows  ${String(Math.ceil(d.size / 1024)).padStart(6)} KB  made ${d.made_at}`);
    }
  } else if (what === 'sql' && ready) {
    const c = load(); fs.writeFileSync(target, toSql(c), { mode: 0o600 });
    console.log(c.reduce((s, x) => s + x.row_count, 0) + ' rows written to ' + target);
  } else if (what === 'check' && ready) {
    const want = ordered(load()), names = [...new Set(want.map(c => c.tbl))]; let bad = 0;
    const have = ask(target, names.map(t => `select ${rowOf(want.find(c => c.tbl === t).cols)} as r from ${t}`).join('; '));
    names.forEach((t, i) => {
      const a = new Set(want.filter(c => c.tbl === t).flatMap(c => JSON.parse(c.data))), b = new Set(have[i].results.map(x => x.r));
      const off = a.symmetricDifference(b).size; bad += off;
      console.log(t.padEnd(20) + String(a.size).padStart(7) + ' in the copy' + String(b.size).padStart(7) + ' in the database' + (off ? '   DIFFERENT: ' + off : ''));
    });
    console.log(bad ? bad + ' rows differ' : 'every value is the same'); process.exit(bad ? 1 : 0);
  } else { console.error('usage: backup.js list | sql <day> <out.sql> | check <day> <database name>   [--env=staging]'); process.exit(1); }
}
