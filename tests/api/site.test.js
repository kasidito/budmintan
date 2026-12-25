// The static half of the Worker: the app's files are served, with their security headers, and nothing else from the repo is.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, server } from './helpers.js';
import { readFileSync } from 'node:fs';
let base;
before(async () => { await start(); base = (await server.listen()).url.origin; });
after(stop);
const get = (path, init) => fetch(base + path, init);

test('every file the two pages load is served', async () => {
  for (const page of ['index.html', 'live.html']) {
    const html = readFileSync(new URL('../../' + page, import.meta.url), 'utf8');
    const links = [...html.matchAll(/(?:src|href)="((?!https?:|#|data:)[^"]+)"/g)].map(m => '/' + m[1]);
    assert.ok(links.length > 2);
    for (const link of ['/' + page, '/js/qrcode.js', '/img/birds/phoenix.webp', ...links]) { const r = await get(link); await r.arrayBuffer(); assert.equal(r.status, 200, link); }
  }
});
test('nothing else in the repo is public', async () => {
  for (const path of ['/CLAUDE.md', '/README.md', '/docs/MIGRATION.md', '/docs/', '/package.json', '/wrangler.jsonc', '/worker/index.ts', '/d1/migrations/0001_init.sql', '/tests/smoke.js',
    '/tools/stamp.js', '/supabase/migrations/', '/.git/config', '/.claude/settings.json', '/.assetsignore', '/_headers', '/node_modules/wrangler/package.json', '/.dev.vars']) {
    const r = await get(path); await r.arrayBuffer(); assert.equal(r.status, 404, path);
  }
});
test('pages carry a policy that runs only our own scripts and cannot be framed', async () => {
  for (const path of ['/', '/live']) {
    const r = await get(path); await r.arrayBuffer(); const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'self';/); assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.match(r.headers.get('cache-control'), /max-age=0/);
  }
});
test('pages hold no inline script and nothing from another site but the font', () => {
  for (const page of ['index.html', 'live.html']) {
    const html = readFileSync(new URL('../../' + page, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/); assert.doesNotMatch(html, /\son\w+="/);
    for (const [, host] of html.matchAll(/(?:src|href)="https?:\/\/([^/"]+)/g)) assert.match(host, /^fonts\.(googleapis|gstatic)\.com$/);
  }
});
