/* Runs before anything is painted. A file of its own because the site's security policy allows no inline script. */
(function () {
  'use strict';
  // the app moved here from GitHub Pages (docs/MIGRATION.md): bookmarks and old links carry on to the new address
  if (/\.github\.io$/.test(location.hostname)) {
    location.replace('https://budmintan.budmintan.workers.dev/' + (/live\.html$/.test(location.pathname) ? 'live.html' : '') + location.hash);
    return;
  }
  try {                                                  // theme chosen in Settings (per device)
    var t = localStorage.getItem('bmm-theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { }
})();
