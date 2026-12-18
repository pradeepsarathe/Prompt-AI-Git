/* pai-playground.js — "Try it here" panel for the 50 prompt pages.
   Self-wiring: does nothing unless the page has a #prompt-text block.
   Loaded on demand by pai-chrome.js, so no HTML edits per prompt page.
   Posts to /api/run-prompt (Workers AI, rate-limited per IP).           */
(function () {
  'use strict';
  var pre = document.getElementById('prompt-text');
  if (!pre) return;
  var box = document.querySelector('.p-box');
  if (!box) return;

  var TEMPLATE = pre.textContent.trim();
  // Library prompts mark their variable parts as [PASTE TEXT], [YOUR ROLE]…
  var holders = (TEMPLATE.match(/\[[^\]\n]{2,48}\]/g) || []).filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 3);

  var css = document.createElement('style');
  css.textContent = [
    '.pg{background:var(--card);border:1px solid var(--border-soft);border-radius:14px;box-shadow:var(--shadow);padding:18px 22px 20px;margin:0 0 18px;}',
    '.pg-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:4px;}',
    '.pg-h h2{font-family:var(--serif);font-size:1.05rem;font-weight:600;}',
    '.pg-h .pg-tag{font-size:0.62rem;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:var(--accent);background:var(--accent-subtle);border-radius:11px;padding:3px 9px;}',
    '.pg-lead{font-size:0.82rem;color:var(--text-3);line-height:1.55;margin-bottom:14px;}',
    '.pg-f{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;}',
    '.pg-f label{font-size:0.76rem;font-weight:600;color:var(--text-2);}',
    '.pg-f textarea{font-family:inherit;font-size:0.88rem;line-height:1.55;color:var(--text);background:var(--bg-subtle);border:1px solid var(--border-soft);border-radius:10px;padding:11px 13px;resize:vertical;min-height:82px;width:100%;box-sizing:border-box;}',
    '.pg-f textarea:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:var(--accent);}',
    '.pg-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}',
    '.pg-run{display:inline-flex;align-items:center;gap:8px;padding:10px 20px;border-radius:20px;border:none;background:var(--accent);color:#fff;font-family:inherit;font-weight:600;font-size:0.88rem;cursor:pointer;}',
    ':root[data-theme="dark"] .pg-run{color:#17181c;}',
    '.pg-run:hover{background:var(--accent-2);}',
    '.pg-run:disabled{opacity:0.55;cursor:default;}',
    '.pg-note{font-size:0.74rem;color:var(--text-3);line-height:1.5;}',
    '.pg-spin{width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,.45);border-top-color:#fff;animation:pgspin .8s linear infinite;}',
    '@keyframes pgspin{to{transform:rotate(360deg);}}',
    '.pg-out{margin-top:16px;border-top:1px solid var(--border-soft);padding-top:15px;display:none;}',
    '.pg-out.on{display:block;}',
    '.pg-out h3{font-size:0.64rem;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:var(--text-3);margin-bottom:9px;}',
    '.pg-text{font-family:var(--serif);font-size:0.95rem;line-height:1.72;color:var(--text);white-space:pre-wrap;}',
    '.pg-err{font-size:0.86rem;line-height:1.6;color:#b3261e;}',
    '.pg-after{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px;}',
    '.pg-mini{font-family:inherit;font-size:0.78rem;font-weight:600;color:var(--accent);background:none;border:none;padding:0;cursor:pointer;}',
    '.pg-mini:hover{color:var(--accent-2);}'
  ].join('');
  document.head.appendChild(css);

  var pg = document.createElement('section');
  pg.className = 'pg';
  pg.setAttribute('aria-label', 'Run this prompt');

  var fields = holders.length ? holders : ['[YOUR TEXT]'];
  var fieldHTML = fields.map(function (h, i) {
    var label = h.replace(/^\[|\]$/g, '').toLowerCase();
    label = label.charAt(0).toUpperCase() + label.slice(1);
    if (/^paste text$/i.test(label)) label = 'Paste your text';
    return '<div class="pg-f"><label for="pg-in-' + i + '">' + label + '</label>' +
      '<textarea id="pg-in-' + i + '" placeholder="Paste or type here — this replaces ' + h + ' in the prompt."></textarea></div>';
  }).join('');

  pg.innerHTML =
    '<div class="pg-h"><h2>Try it here</h2><span class="pg-tag">No sign-up</span></div>' +
    '<p class="pg-lead">Fill in your own details and run the prompt without leaving the page.</p>' +
    fieldHTML +
    '<div class="pg-row"><button class="pg-run" id="pg-run" type="button">Run the prompt</button>' +
    '<span class="pg-note">Runs on a small free model. For your real work, copy it into Claude or ChatGPT above — they answer better.</span></div>' +
    '<div class="pg-out" id="pg-out"></div>';

  box.parentNode.insertBefore(pg, box.nextSibling);

  var btn = document.getElementById('pg-run');
  var out = document.getElementById('pg-out');
  var busy = false;

  function values() {
    return fields.map(function (h, i) {
      return (document.getElementById('pg-in-' + i).value || '').trim();
    });
  }

  function compose(vals) {
    var text = TEMPLATE;
    if (holders.length) {
      holders.forEach(function (h, i) {
        if (!vals[i]) return;
        text = text.split(h).join(vals[i]);
      });
      return { prompt: text, input: '' };
    }
    return { prompt: text, input: vals[0] || '' };
  }

  function show(html, cls) {
    out.className = 'pg-out on';
    out.innerHTML = '<h3>Result</h3><div class="' + (cls || 'pg-text') + '" id="pg-body"></div>';
    document.getElementById('pg-body').textContent = html;
  }

  btn.addEventListener('click', function () {
    if (busy) return;
    var vals = values();
    if (!vals.some(Boolean)) {
      var first = document.getElementById('pg-in-0');
      if (first) first.focus();
      if (window.toast) toast('Add your own text first — the prompt needs something to work on');
      return;
    }
    var payload = compose(vals);
    busy = true;
    btn.disabled = true;
    btn.innerHTML = '<span class="pg-spin"></span>Thinking…';
    out.className = 'pg-out on';
    out.innerHTML = '<h3>Result</h3><div class="pg-note">Working — a first run usually takes 5–15 seconds.</div>';

    try { fetch('/api/event?n=playground_run', { method: 'GET', keepalive: true }); } catch (e) {}

    fetch('/api/run-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: payload.prompt, input: payload.input, slug: location.pathname }),
    }).then(function (r) {
      return r.json().then(function (d) { return { ok: r.ok, d: d }; });
    }).then(function (res) {
      if (!res.ok || !res.d.output) {
        show(res.d.error || 'That did not go through. Copy the prompt into Claude or ChatGPT instead.', 'pg-err');
        return;
      }
      show(res.d.output);
      var after = document.createElement('div');
      after.className = 'pg-after';
      after.innerHTML = '<button class="pg-mini" type="button" id="pg-copy">Copy result</button>' +
        '<span class="pg-note">Generated by a small open model — check anything factual before you use it.</span>';
      out.appendChild(after);
      document.getElementById('pg-copy').addEventListener('click', function () {
        var t = document.getElementById('pg-body').textContent;
        (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject())
          .then(function () { if (window.toast) toast('Result copied'); }, function () { if (window.toast) toast('Copy failed — select the text manually'); });
      });
    }).catch(function () {
      show('Network hiccup — try again, or copy the prompt into Claude or ChatGPT above.', 'pg-err');
    }).then(function () {
      busy = false;
      btn.disabled = false;
      btn.textContent = 'Run the prompt';
    });
  });
})();
