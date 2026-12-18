/* ════════════════════════════════════════════════════════════════════
   pai-learn.js — Learn AI v2: step-level progress on learning paths.
   Loaded on /learn, /learn/<slug> (server shell) and education.html.

   • Progress lives in localStorage `pai_learn`:
       { "<slug>": { done:[stepIdx…], t:<ms> } }
   • When pai-account.js is present, every change is mirrored into the
     account's `learning` list (the previously-unused field) as
       { url:"https://promptai.in/learn/<slug>", title:"<Path> — 2 of 5 steps",
         src:"Learning path · <Level>", steps:[…], total:5 }
     so progress syncs across devices and shows in the account sheet.
   • On boot, account data is adopted for any path with no local record.

   Page hooks (all optional — script no-ops where they're absent):
   • #learn-progress[data-learn-slug]  → progress header on /learn/<slug>
   • article.learn-step[data-step]     → per-step "Mark done" toggle
   • [data-learn-path]                 → progress chip on /learn hub cards
   • .path-card .path-open[href*="/learn/"] → chip + step ticks on education.html
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var KEY = 'pai_learn';

  var PATHS = {
    'use-ai-productively':  { title: 'Use AI productively',  level: 'Beginner',     total: 5 },
    'build-ai-applications':{ title: 'Build AI applications',level: 'Intermediate', total: 5 },
    'research-ai-systems':  { title: 'Research AI systems',  level: 'Advanced',     total: 5 },
  };

  function store() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  function doneList(slug) { var r = store()[slug]; return (r && r.done) || []; }

  function setStep(slug, i, on) {
    var s = store();
    var set = (s[slug] && s[slug].done || []).filter(function (x) { return x !== i; });
    if (on) set.push(i);
    set.sort(function (a, b) { return a - b; });
    s[slug] = { done: set, t: Date.now() };
    save(s);
    syncToAccount(slug, s[slug]);
    return set;
  }

  function syncToAccount(slug, rec) {
    var p = PATHS[slug];
    if (!p || !window.paiAccount) return;
    window.paiAccount.record('learning', {
      url: 'https://promptai.in/learn/' + slug,
      title: p.title + ' — ' + rec.done.length + ' of ' + p.total + ' steps',
      src: 'Learning path · ' + p.level,
      steps: rec.done, total: p.total,
    });
  }

  // adopt account copies for paths we have no local record of (new device)
  function adoptFromAccount() {
    if (!window.paiAccount) return false;
    var changed = false;
    try {
      var d = window.paiAccount.getData();
      var s = store();
      (d.learning || []).forEach(function (x) {
        var m = /\/learn\/([a-z-]+)/.exec(x.url || '');
        if (m && PATHS[m[1]] && Array.isArray(x.steps) && !s[m[1]]) {
          s[m[1]] = { done: x.steps.slice(), t: x.learnedAt || Date.now() };
          changed = true;
        }
      });
      if (changed) save(s);
    } catch (e) {}
    return changed;
  }

  // ── styles ────────────────────────────────────────────
  var css = document.createElement('style');
  css.textContent =
    '.lp-head{border:1px solid var(--border-soft,#e8eaed);border-radius:12px;padding:14px 16px;margin:16px 0 4px;background:var(--bg-subtle,rgba(127,127,127,.06))}' +
    '.lp-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}' +
    '.lp-label{font-size:.8rem;font-weight:600;color:var(--text,inherit)}' +
    '.lp-label b{color:var(--accent,#1a73e8)}' +
    '.lp-reset{font-size:.72rem;color:var(--text-3,#6b7177);background:none;border:none;cursor:pointer;padding:0;text-decoration:underline;font-family:inherit}' +
    '.lp-track{height:6px;border-radius:3px;background:var(--border-soft,#e8eaed);margin-top:9px;overflow:hidden}' +
    '.lp-fill{height:100%;border-radius:3px;background:var(--accent,#1a73e8);transition:width .25s ease}' +
    '.lp-done-note{font-size:.78rem;color:var(--accent,#1a73e8);font-weight:600;margin-top:8px;display:none}' +
    '.lp-step-btn{display:inline-flex;align-items:center;gap:6px;margin-top:8px;font:inherit;font-size:.78rem;font-weight:600;' +
      'color:var(--text-2,#5f6368);background:none;border:1.5px solid var(--border-soft,#e8eaed);border-radius:999px;padding:5px 13px;cursor:pointer}' +
    '.lp-step-btn:hover{border-color:var(--accent,#1a73e8);color:var(--accent,#1a73e8)}' +
    '.lp-step-btn[aria-pressed="true"]{background:var(--accent,#1a73e8);border-color:var(--accent,#1a73e8);color:#fff}' +
    '.learn-step.lp-done h3{color:var(--text-3,#6b7177)}' +
    '.lp-chip{display:block;margin-top:10px}' +
    '.lp-chip .lp-track{margin-top:5px}' +
    '.lp-chip .lp-mini{font-size:.74rem;color:var(--text-3,#6b7177);font-weight:500}' +
    '.lp-chip .lp-mini b{color:var(--accent,#1a73e8)}' +
    '.path-steps li.lp-tick::before{content:"✓";background:var(--lvl,var(--accent,#1a73e8));color:#fff;border-color:transparent;font-size:.68rem}' +
    '@media print{.lp-step-btn,.lp-reset{display:none}}';
  document.head.appendChild(css);

  // ── /learn/<slug> detail page ─────────────────────────
  function initDetail() {
    var head = document.getElementById('learn-progress');
    if (!head) return;
    var slug = head.getAttribute('data-learn-slug');
    var total = parseInt(head.getAttribute('data-total'), 10) || (PATHS[slug] && PATHS[slug].total) || 5;
    var level = head.getAttribute('data-level') || '';
    var steps = [].slice.call(document.querySelectorAll('.learn-step'));

    head.className = 'lp-head';
    head.innerHTML =
      '<div class="lp-row"><span class="lp-label">Your progress · ' + level + '</span>' +
      '<button class="lp-reset" type="button">Reset progress</button></div>' +
      '<div class="lp-track"><div class="lp-fill" style="width:0%"></div></div>' +
      '<div class="lp-done-note">✓ Path complete — nice work. Pick your next path on the Learn AI hub.</div>';
    var label = head.querySelector('.lp-label');
    var fill = head.querySelector('.lp-fill');
    var note = head.querySelector('.lp-done-note');

    function paint() {
      var done = doneList(slug);
      label.innerHTML = 'Your progress · ' + level + ' — <b>' + done.length + ' of ' + total + ' steps</b>';
      fill.style.width = Math.round(done.length / total * 100) + '%';
      note.style.display = done.length >= total ? 'block' : 'none';
      steps.forEach(function (el) {
        var i = parseInt(el.getAttribute('data-step'), 10);
        var on = done.indexOf(i) !== -1;
        el.classList.toggle('lp-done', on);
        var b = el.querySelector('.lp-step-btn');
        if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? '✓ Done' : 'Mark step done'; }
      });
    }

    steps.forEach(function (el) {
      var i = parseInt(el.getAttribute('data-step'), 10);
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'lp-step-btn'; b.textContent = 'Mark step done';
      b.addEventListener('click', function () {
        var on = b.getAttribute('aria-pressed') !== 'true';
        setStep(slug, i, on);
        paint();
        if (on && doneList(slug).length >= total && window.toast) window.toast('Path complete 🎉');
      });
      el.appendChild(b);
    });

    head.querySelector('.lp-reset').addEventListener('click', function () {
      if (!confirm('Reset your progress on this path?')) return;
      var s = store(); s[slug] = { done: [], t: Date.now() }; save(s);
      syncToAccount(slug, s[slug]); paint();
    });

    paint();
    return paint;
  }

  // ── chips on /learn hub cards + education.html path cards ──
  function chipHTML(slug) {
    var p = PATHS[slug]; if (!p) return '';
    var n = doneList(slug).length;
    if (!n) return '';
    var pct = Math.round(n / p.total * 100);
    return '<span class="lp-mini">' + (n >= p.total ? '<b>✓ Path complete</b>' : '<b>' + n + ' of ' + p.total + '</b> steps done') + '</span>' +
      '<div class="lp-track"><div class="lp-fill" style="width:' + pct + '%"></div></div>';
  }

  function initCards() {
    // /learn hub (server) cards
    [].slice.call(document.querySelectorAll('[data-learn-path]')).forEach(function (card) {
      var slug = card.getAttribute('data-learn-path');
      var html = chipHTML(slug);
      var old = card.querySelector('.lp-chip');
      if (old) old.remove();
      if (html) {
        var d = document.createElement('div');
        d.className = 'lp-chip'; d.innerHTML = html;
        card.appendChild(d);
      }
    });
    // education.html path cards (identified by their "Open the full guide" link)
    [].slice.call(document.querySelectorAll('.path-card .path-open')).forEach(function (a) {
      var m = /\/learn\/([a-z-]+)/.exec(a.getAttribute('href') || '');
      if (!m) return;
      var slug = m[1];
      var card = a.closest('.path-card');
      var html = chipHTML(slug);
      var old = card.querySelector('.lp-chip');
      if (old) old.remove();
      if (html) {
        var d = document.createElement('div');
        d.className = 'lp-chip'; d.innerHTML = html;
        a.parentNode.insertBefore(d, a);
      }
      // tick completed steps in the card's numbered list
      var done = doneList(slug);
      [].slice.call(card.querySelectorAll('.path-steps li')).forEach(function (li, i) {
        li.classList.toggle('lp-tick', done.indexOf(i) !== -1);
      });
    });
  }

  // ── boot ──────────────────────────────────────────────
  function boot() {
    adoptFromAccount();
    var repaintDetail = initDetail();
    initCards();
    // after a fresh account pull (sign-in on a new device), adopt + repaint
    if (window.paiAccount && window.paiAccount.pullData) {
      window.paiAccount.pullData().then(function () {
        if (adoptFromAccount()) { if (repaintDetail) repaintDetail(); initCards(); }
      }).catch(function () {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
