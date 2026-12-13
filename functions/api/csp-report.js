// functions/api/csp-report.js
// POST /api/csp-report — sink for Content-Security-Policy-Report-Only reports.
//
// The Report-Only CSP in _headers points report-uri here. Nothing is blocked
// (Report-Only never blocks); this just lets you SEE what a future enforced
// policy would break, so you can tighten it safely. Aggregates by violated
// directive into a small rolling sample (at most one write an hour). View at
// /metrics. First-party only; we store directive + blocked-URI host, no PII.

function noContent() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST' || !env.STATS) return noContent();
  try {
    const raw = await request.text();
    if (!raw) return noContent();
    let body;
    try { body = JSON.parse(raw); } catch (e) { return noContent(); }

    // Browsers send either {"csp-report":{...}} or the reporting-API array form.
    const reports = Array.isArray(body) ? body.map((r) => r.body || r) : [body['csp-report'] || body];
    // Storage budget (Dec 2026): reports used to cost up to 2 storage writes
    // each, on every page view, against the free plan's 1,000 writes a day.
    // Now at most one sample write per hour per Cloudflare data centre: an
    // edge-cache marker says whether this hour's sample was already saved.
    const r = reports.find(Boolean);
    if (!r) return noContent();
    const directive = String(r['violated-directive'] || r['effectiveDirective'] || r.effectiveDirective || 'unknown')
      .split(' ')[0].replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'unknown';
    const blocked = String(r['blocked-uri'] || r.blockedURL || '').slice(0, 200);

    const hour = new Date().toISOString().slice(0, 13);
    const markerUrl = 'https://promptai.in/__cache/csp-sampled/' + hour;
    let cache = null;
    try { cache = caches.default; } catch (e) {}
    if (!cache) return noContent();
    {
      try { if (await cache.match(markerUrl)) return noContent(); } catch (e) {}
      try { await cache.put(markerUrl, new Response('1', { headers: { 'Cache-Control': 'public, max-age=3700' } })); } catch (e) {}
    }
    // Rolling sample (last 25) so you can see WHAT got flagged at /metrics.
    try {
      const sraw = await env.STATS.get('csp:samples');
      const arr = sraw ? JSON.parse(sraw) : [];
      arr.unshift({ at: new Date().toISOString(), directive, blocked });
      await env.STATS.put('csp:samples', JSON.stringify(arr.slice(0, 25)), { expirationTtl: 60 * 60 * 24 * 30 });
    } catch (e) {}
  } catch (e) { /* swallow */ }
  return noContent();
}
