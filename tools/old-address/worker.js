/* The app's first address, budmintan.budmintan.workers.dev: bookmarks, home-screen icons and invitation links carry on to
   the new one. The part after # never reaches a server; the browser keeps it across the redirect. */
const NEW = 'https://app.budmintan.workers.dev';
export default {
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return Response.json({ error: 'moved' }, { status: 410 });       // a page still open from before
    return new Response(null, { status: 302, headers: { location: NEW + url.pathname + url.search, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  },
};
