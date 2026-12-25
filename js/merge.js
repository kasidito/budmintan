/* Two devices, one night. Pure functions, no screen and no network.
   T.sync = { rev, tried, base }: the night's version this device last saw, the ids of saves whose answer never came,
   and the matches that were in that version (so a match the other device deleted is not mistaken for a new one). */
(function (root) {
  'use strict';
  var TWIN_MS = 20 * 60000;
  function four(m) { return m.t[0].concat(m.t[1]).slice().sort(function (a, b) { return a - b; }).join('-'); }
  function when(m) { return m.end || m.at || 0; }
  /* a match is the draw it came from: when it was drawn and who was on court */
  function key(m) { return (m.at || 0) + ':' + four(m); }
  function keys(done) { return (done || []).map(key); }
  function fresh(row) { return { rev: row ? row.rev : 0, tried: [], base: row && row.state ? keys(row.state.done) : [] }; }
  function fromStored(r) {
    return { at: r.started_at ? Date.parse(r.started_at) : null, end: r.ended_at ? Date.parse(r.ended_at) : null, t: [r.team_a, r.team_b], w: r.winner };
  }
  /* results of `mine` that `theirs` (a list of matches) lacks. twin: the same four people around the same time, probably
     typed on both devices, so it starts unticked. */
  function onlyHere(mine, theirs) {
    var have = {}, base = {};
    keys(theirs).forEach(function (k) { have[k] = 1; });
    ((mine.sync && mine.sync.base) || []).forEach(function (k) { base[k] = 1; });
    return mine.done.filter(function (m) { return !have[key(m)] && !base[key(m)]; }).map(function (m) {
      var twin = theirs.some(function (x) { return four(x) === four(m) && Math.abs(when(x) - when(m)) <= TWIN_MS; });
      return { m: m, twin: twin, on: !twin };
    });
  }
  function add(T, matches) {
    var got = {};
    matches.forEach(function (m) { T.done.push(m); got[key(m)] = 1; });
    T.live = T.live.map(function (c) { return c && got[key(c)] ? null : c; });
  }
  /* before opening a night: anyone who has played more games than this device knows about has a newer stored rating. True if someone did. */
  function catchUp(T, rows) {
    var by = {}, moved = false; rows.forEach(function (r) { by[r.id] = r; });
    T.players.forEach(function (p) {
      var r = by[p.id]; if (!r || !(r.career_games > (p.games || 0))) return;
      moved = true; p.start = r.start_mmr; p.games = r.career_games; p.sigma = p.sigma0 = r.start_sigma == null ? null : +r.start_sigma;
    });
    return moved;
  }
  var Merge = { key: key, keys: keys, fresh: fresh, fromStored: fromStored, onlyHere: onlyHere, add: add, catchUp: catchUp };
  if (typeof module !== 'undefined' && module.exports) module.exports = Merge;
  else root.Merge = Merge;
})(typeof window !== 'undefined' ? window : this);
