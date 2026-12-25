// Two devices and one night: which results exist only on this device, and how they join the other device's night.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../js/merge.js');
const T0 = 1766660000000, MIN = 60000;
const g = (at, a, b, w = 0, end = at + 15 * MIN) => ({ at, end, t: [a, b], w, mode: 'normal', court: 0 });
const night = (done, more = {}) => ({ done, live: [null, null], players: [], sync: { rev: 3, tried: [], base: [] }, ...more });

test('a result the other device already has is not offered again, whichever way the teams are listed', () => {
  const mine = night([g(T0, [1, 2], [3, 4])]);
  assert.deepEqual(M.onlyHere(mine, [g(T0, [4, 3], [2, 1])]), []);
});
test('a result saved only here is offered, ticked', () => {
  const x = g(T0 + 60 * MIN, [1, 2], [5, 6]), r = M.onlyHere(night([g(T0, [1, 2], [3, 4]), x]), [g(T0, [1, 2], [3, 4])]);
  assert.equal(r.length, 1); assert.equal(r[0].m, x); assert.equal(r[0].on, true); assert.equal(r[0].twin, false);
});
test('a result the other device deleted on purpose does not come back', () => {
  const x = g(T0, [1, 2], [3, 4]), mine = night([x]); mine.sync.base = M.keys([x]);
  assert.deepEqual(M.onlyHere(mine, []), []);
});
test('the same four people at nearly the same time is offered unticked: probably entered on both devices', () => {
  const r = M.onlyHere(night([g(T0, [1, 2], [3, 4])]), [g(T0 + 4 * MIN, [1, 3], [2, 4])]);
  assert.equal(r[0].twin, true); assert.equal(r[0].on, false);
  assert.equal(M.onlyHere(night([g(T0, [1, 2], [3, 4])]), [g(T0 + 90 * MIN, [1, 3], [2, 4])])[0].twin, false);
});
test('adding a result clears the court where the other device still shows that match', () => {
  const x = g(T0, [1, 2], [3, 4]), theirs = night([g(T0 - 30 * MIN, [5, 6], [7, 8])], { live: [{ t: [[1, 2], [3, 4]], w: null, at: T0 }, { t: [[5, 6], [7, 8]], w: null, at: T0 }] });
  M.add(theirs, [x]);
  assert.equal(theirs.done.length, 2); assert.equal(theirs.done[1].w, 0);
  assert.equal(theirs.live[0], null); assert.ok(theirs.live[1]);
});
test('a stored match row compares equal to the match it came from', () => {
  const m = g(T0, [2, 1], [3, 4]), row = { started_at: new Date(T0).toISOString(), ended_at: new Date(m.end).toISOString(), team_a: [2, 1], team_b: [3, 4], winner: 0 };
  assert.deepEqual(M.onlyHere(night([m]), [M.fromStored(row)]), []);
});
test('members who played on another device since this one loaded get their stored rating before a new night opens', () => {
  const T = { players: [{ id: 1, start: 1500, games: 4, sigma: 100 }, { id: 2, start: 1650, games: 4, sigma: 90 }] };
  M.catchUp(T, [{ id: 1, start_mmr: 1560, career_games: 9, start_sigma: 80 }, { id: 2, start_mmr: 1500, career_games: 4, start_sigma: 90 }]);
  assert.deepEqual(T.players[0], { id: 1, start: 1560, games: 9, sigma: 80, sigma0: 80 });
  assert.equal(T.players[1].start, 1650);          // a level picked here and not stored yet stays
});
