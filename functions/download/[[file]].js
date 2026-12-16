// functions/download/[[file]].js
// promptai.in/download/PromptAI.apk: the Android app, served from our own site.
// GitHub sends release files from a separate server (release-assets.githubusercontent.com)
// that some phones and Indian networks can't reach ("site can't be reached", 16 Dec).
// Cloudflare fetches the newest build from the GitHub release and hands it over from
// promptai.in. A copy is kept in Cloudflare's edge cache for 10 minutes, so a new build
// shows up within 10 minutes. No KV is read or written.
const SRC = 'https://github.com/pradeepsarathe/Prompt-AI-Git/releases/download/android-latest/PromptAI.apk';
const HEADERS = {
  'content-type': 'application/vnd.android.package-archive',
  'content-disposition': 'attachment; filename="PromptAI.apk"',
  'cache-control': 'public, max-age=600',
  'x-robots-tag': 'noindex',
};

export async function onRequest({ request, waitUntil }) {
  const url = new URL(request.url);
  if (!/^\/download\/promptai\.apk$/i.test(url.pathname)) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  const cache = caches.default;
  const key = new Request(url.origin + '/download/PromptAI.apk', { method: 'GET' });
  let res = null;
  try { res = await cache.match(key); } catch (e) {}
  if (!res) {
    let body = null;
    try {
      const r = await fetch(SRC, { redirect: 'follow', headers: { 'user-agent': 'promptai.in download' } });
      if (r.ok) body = await r.arrayBuffer();
    } catch (e) {}
    // GitHub unreachable from Cloudflare: send the visitor to GitHub as before
    if (!body || body.byteLength < 1000) return Response.redirect(SRC, 302);
    res = new Response(body, { headers: HEADERS });
    try { waitUntil(cache.put(key, res.clone())); } catch (e) {}
  }
  if (request.method === 'HEAD') return new Response(null, { headers: res.headers });
  return res;
}
