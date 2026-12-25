#!/usr/bin/env node
/* Makes a single-use, 24-hour link with which someone sets a password. For the owner's first sign-in, or a club whose only
   admin forgot theirs; everyone else gets a link from another admin in Settings.
   node tools/password-link.js <email> [--env=staging]     (needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID)
   Prints the link: send it to that person only, and never store it in this repo. */
const { execFileSync } = require('child_process'), crypto = require('crypto');
const args = process.argv.slice(2), env = (args.find(a => a.startsWith('--env=')) || '').slice(6), email = (args.find(a => !a.startsWith('--')) || '').trim().toLowerCase();
if (!/^[^\s'"\\]+@[^\s'"\\]+$/.test(email)) { console.error('usage: node tools/password-link.js <email> [--env=staging]'); process.exit(1); }
const token = crypto.randomBytes(32).toString('base64url'), hash = crypto.createHash('sha256').update(token).digest('hex');
const command = `insert into password_links (token_hash, user_id, expires_at) select '${hash}', id, ${Date.now() + 86400e3} from users where email = '${email}' returning user_id`;
const out = JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--remote', '--json', ...(env ? ['--env', env] : []), '--command', command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
if (!out[0].results.length) { console.error('no account with that email'); process.exit(1); }
console.log(`https://${env ? 'budmintan-' + env : 'app'}.budmintan.workers.dev/#password=${token}`);
