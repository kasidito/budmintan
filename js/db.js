/* Every call to the server (/api, worker/index.ts). Each function throws on error so callers can show it:
   e.code is 23505 name taken, P0002 night not open, CONFLICT another device saved first, 28000 signed out. */
(function (root) {
  'use strict';
  var club = null;             // set by setClub; every club route is scoped to it
  var ROUNDS = 600000;         // PBKDF2. Changing it makes every password invalid.
  var USER = 'bmm-user';       // who is signed in on this device, so an open app keeps working offline
  var WATCH_MS = 8000, TIMEOUT_MS = 25000;

  async function api(method, path, body) {
    var stop = new AbortController(), t = setTimeout(function () { stop.abort(); }, TIMEOUT_MS), r, data = null;
    try {
      r = await fetch('/api' + path, {
        method: method, signal: stop.signal, cache: 'no-store', credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body)
      });
      data = await r.json().catch(function () { return null; });
    } catch (e) { throw stop.signal.aborted ? new Error('network timeout') : e; }
    finally { clearTimeout(t); }
    if (r.ok) return data;
    var err = new Error((data && data.error) || 'server error ' + r.status);
    err.code = data && data.code; err.status = r.status;
    throw err;
  }
  function at(path) { return '/clubs/' + club + path; }
  function iso(ms) { return ms ? new Date(ms).toISOString() : null; }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function newId() { return hex(crypto.getRandomValues(new Uint8Array(16))); }

  /* the password never leaves the device: only 32 bytes stretched from it, salted with the email */
  async function keyFor(email, password) {
    var enc = new TextEncoder();
    var salt = await crypto.subtle.digest('SHA-256', enc.encode('budmintan:v1:' + email.trim().toLowerCase()));
    var base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: ROUNDS }, base, 256));
  }
  function remember(user) { try { if (user) localStorage.setItem(USER, JSON.stringify(user)); else localStorage.removeItem(USER); } catch (e) { } return user; }
  function remembered() { try { return JSON.parse(localStorage.getItem(USER) || 'null'); } catch (e) { return null; } }

  /* past nights come 10 a page */
  async function pages(path, limit, onPage) {
    var after = 0, got = 0;
    do {
      var p = await api('GET', at(path) + (path.indexOf('?') < 0 ? '?' : '&') + 'limit=' + Math.min(10, limit - got) + (after ? '&after=' + after : ''));
      onPage(p); got += p.sessions.length; after = p.next;
    } while (after && got < limit);
  }

  var DB = {
    newId: newId,

    /* auth */
    getUser: async function () {
      try { return remember((await api('GET', '/auth/me')).user); }
      catch (e) { if (e.status) throw e; return remembered(); }                  // no network: whoever was signed in here
    },
    signIn: async function (email, password) { return remember((await api('POST', '/auth/sign-in', { email: email, key: await keyFor(email, password) })).user); },
    signOut: async function () { await api('POST', '/auth/sign-out', {}); remember(null); },
    updatePassword: async function (pw) { return remember((await api('POST', '/auth/password', { key: await keyFor(remembered().email, pw) })).user); },
    /* single-use links: one sets a password, the other makes someone an admin of a club */
    linkInfo: function (token) { return api('POST', '/auth/link-info', { token: token }); },
    useLink: async function (token, email, pw) { return remember((await api('POST', '/auth/link', { token: token, key: await keyFor(email, pw) })).user); },
    inviteInfo: function (token) { return api('POST', '/auth/invite-info', { token: token }); },
    /* pw is null for someone already signed in to that account */
    useInvite: async function (token, email, pw) {
      var r = await api('POST', '/auth/invite', pw == null ? { token: token } : { token: token, key: await keyFor(email, pw) });
      remember(r.user); return r;
    },

    /* clubs: the server returns only the clubs this user runs */
    myClubs: function () { return api('GET', '/clubs'); },
    setClub: function (id) { club = id; },
    createClub: function (name) { return api('POST', '/clubs', { name: name }); },
    renameClub: function (id, name) { return api('PATCH', '/clubs/' + id, { name: name }); },
    leaveClub: function (id) { return api('POST', '/clubs/' + id + '/leave', {}); },
    deleteClub: function (id, name) { return api('POST', '/clubs/' + id + '/delete', { name: name }); },
    /* pair rules of this club: [{id, a, b, kind: 'with'|'apart'}] */
    loadRules: function () { return api('GET', at('/rules')); },
    addRule: function (a, b, kind) { return api('POST', at('/rules'), { a: a, b: b, kind: kind }); },
    deleteRule: function (id) { return api('DELETE', at('/rules/' + id), {}); },
    /* other admins: action list / add / uninvite / remove / reset; add and reset also return the token of a link */
    admins: function (body) { return api('POST', at('/admins'), body); },

    /* players */
    loadPlayers: function () { return api('GET', at('/players')); },
    addPlayer: function (name, level) { return api('POST', at('/players'), { name: name, level: level || 'I' }); },
    updatePlayer: function (id, fields) { return api('PATCH', at('/players/' + id), fields); },
    setPlayerActive: function (id, active) { return DB.updatePlayer(id, { active: active }); },

    /* nights */
    openSession: function () { return api('GET', at('/sessions/open')); },
    createSession: function (title, courtModes, flex) { return api('POST', at('/sessions'), { title: title, court_modes: courtModes, flex: flex }); },
    retitleSession: function (id, title, playedOn) { return api('PATCH', at('/sessions/' + id), { title: title, played_on: playedOn }); },
    /* p.rev is the version this device last saw, p.save_id the id of this save. Returns the new { rev }. */
    sync: function (sessionId, p) { return api('POST', at('/sessions/' + sessionId + '/sync'), p); },
    closeSession: function (sessionId, carry, rev, saveId) { return api('POST', at('/sessions/' + sessionId + '/close'), { rev: rev, save_id: saveId, players: carry }); },
    /* the matches of one night, open or closed */
    nightMatches: async function (id) { return (await api('GET', at('/nights?limit=1&after=' + (id - 1)))).matches.filter(function (m) { return m.session_id === id; }); },
    /* players' live view (QR link): the trimmed picture of tonight and its secret token, see live.html */
    setLive: function (sessionId, token, live) { return api('PUT', at('/sessions/' + sessionId + '/live'), { share_token: token || null, live: token ? live : null }); },
    /* other admin devices: asks every 8 s while the page is visible whether the night moved on from `seen()` = {id, rev} */
    watchNights: function (onRow, seen) {
      var timer = null, off = false, mine = club;
      async function ask() {
        clearTimeout(timer);
        if (off || document.visibilityState !== 'visible') return;
        try {
          var s = seen(), r = await api('GET', '/clubs/' + mine + '/sessions/watch?id=' + (s.id || 0) + '&rev=' + (s.rev || 0));
          if (!off && r.changed && r.session) onRow(r.session);
        } catch (e) { }
        clearTimeout(timer);
        if (!off) timer = setTimeout(ask, WATCH_MS);
      }
      document.addEventListener('visibilitychange', ask);
      timer = setTimeout(ask, WATCH_MS);
      return function () { off = true; clearTimeout(timer); document.removeEventListener('visibilitychange', ask); };
    },

    /* error log from this device (see logError in app.js): short message, stack, tab, version, device; never names */
    log: function (row) { return api('POST', '/logs', row); },

    /* every finished and open match of this club, for the all-time stats page */
    loadAllStats: async function () {
      var out = { sessions: [], matches: [] };
      await pages('/nights', Infinity, function (p) { out.sessions = out.sessions.concat(p.sessions); out.matches = out.matches.concat(p.matches); });
      return out;
    },
    /* every table, for the "download all data" backup */
    exportAll: async function () {
      var out = Object.assign({ exportedAt: new Date().toISOString() }, await api('GET', at('/export')), { sessions: [], session_players: [], matches: [], match_players: [], rating_adjustments: [] });
      await pages('/nights?full=1', Infinity, function (p) {
        ['sessions', 'session_players', 'rating_adjustments'].forEach(function (k) { out[k] = out[k].concat(p[k]); });
        p.matches.forEach(function (m) {
          m.match_players.forEach(function (x) { out.match_players.push(Object.assign({ session_id: m.session_id, seq: m.seq }, x)); });
          delete m.match_players; out.matches.push(m);
        });
      });
      return out;
    },

    /* past sessions, oldest first, in the same shape the app keeps in S.days */
    loadClosedDays: async function (limit) {
      var sess = [], ms = [], names = {};
      var got = await Promise.all([DB.loadPlayers(), pages('/days', limit || 30, function (p) { sess = sess.concat(p.sessions); ms = ms.concat(p.matches); })]);
      got[0].forEach(function (p) { names[p.id] = p.name; });
      var nm = function (id) { return names[id] || '-'; };
      return sess.reverse().map(function (s) {
        if (s.state && s.state.importedDay) return s.state.importedDay;
        var list = ms.filter(function (m) { return m.session_id === s.id; });
        var agg = {};
        list.forEach(function (m) {
          (m.match_players || []).forEach(function (mp) {
            var a = agg[mp.player_id] || (agg[mp.player_id] = { id: mp.player_id, name: nm(mp.player_id), played: 0, win: 0, start: null, mmr: null });
            a.played++; if (mp.won) a.win++;
            if (a.start == null && mp.rating_before != null) a.start = Math.round(+mp.rating_before);
            if (mp.rating_after != null) a.mmr = Math.round(+mp.rating_after);
          });
        });
        var rows = Object.keys(agg).map(function (k) { var a = agg[k]; if (a.start == null) a.start = 1500; if (a.mmr == null) a.mmr = a.start; return a; })
          .sort(function (a, b) { return b.mmr - a.mmr; });
        var label = s.title;
        try { label = new Date(s.played_on + 'T12:00:00').toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { }
        return {
          ts: s.ended_at ? Date.parse(s.ended_at) : 0, date: s.played_on, label: label, count: list.length, players: rows,
          matches: list.map(function (m) { var x = { t: [m.team_a.map(nm), m.team_b.map(nm)], w: m.winner, mode: m.mode }; if (m.score_a != null && m.score_b != null) x.sc = [m.score_a, m.score_b]; return x; })
        };
      });
    },
    /* imports a day that was finished in the old single-page app (names only, no ratings trail) */
    importClosedDay: function (day, idByName) {
      var ids = function (t) { return t.map(function (n) { return idByName[n.toLowerCase()]; }); };
      var ms = day.matches.map(function (m, i) { return { seq: i + 1, mode: m.mode || 'normal', a: ids(m.t[0]), b: ids(m.t[1]), w: m.w }; })
        .filter(function (m) { return m.a.concat(m.b).every(Boolean); });
      return api('POST', at('/sessions/import'), { save_id: newId(), title: day.label + ' (นำเข้า)', day: day, ended_at: iso(day.ts), matches: ms });
    }
  };
  root.DB = DB;
})(window);
