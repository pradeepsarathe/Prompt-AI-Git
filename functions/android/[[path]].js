// The android/ folder holds the source of the Android app. It is in the repo
// for GitHub to build, not for visitors: keep it off promptai.in.
export function onRequest() {
  return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex' } });
}
