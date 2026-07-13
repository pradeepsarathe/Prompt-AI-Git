/* ════════════════════════════════════════════════════════════════════
   PromptAI — pai-actions.js (CSP prep, 2026-07-13)
   Site-wide event delegation that replaces inline on*="" handler
   attributes, so `script-src-attr 'none'` can be enforced. Markup
   declares intent with data attributes; the handlers stay the same
   window-scoped functions each page already defines:

     data-act="fn"                click  → fn(event, el)
     data-act="fn" data-arg="x"   click  → fn("x", el, event)
     data-act="fn" data-val="1"   click  → fn(el.value, el, event)
     data-act-submit="fn"         submit → fn(event, el)
     data-act-input="fn"          input  → same arg rules as click
     data-act-change="fn"         change → same
     data-act-key="fn"            keydown→ fn(event, el)
     data-prevent="1"             preventDefault() before dispatch
     data-prevent="found"         preventDefault() only if fn exists
     data-onerror="hide|hidedisp|remove|fallback"  img error fallback
     data-media-swap="1"          on <link media="print">: flip to
                                  media="all" once the CSS loads
                                  (non-blocking fonts without onload=)

   Specials that need no window fn: print, track (data-arg = funnel
   event name), selfClose (data-arg = close fn, fires only when the
   click landed on the element itself), blurOnEnter.

   Delegation runs in the CAPTURE phase so handlers that call
   e.stopPropagation() (the menu toggles) still shield the document
   level "click outside closes" listeners, exactly like the old
   inline attributes did. A handler returning false preventDefaults,
   preserving the old `return fn(event)` form semantics. A missing
   submit handler also preventDefaults so an email never leaks into
   the URL via a native GET submit.
   Load this before the other pai-*.js scripts. Handlers resolve
   lazily at event time, so script order beyond that doesn't matter.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__paiActions) return; window.__paiActions = 1;

  var SPECIAL = {
    print: function () { window.print(); },
    track: function (ev, el, arg) { try { window.PAI && PAI.event && PAI.event(arg); } catch (e) {} },
    selfClose: function (ev, el, arg) { if (ev.target === el) { var f = window[arg]; if (typeof f === 'function') f(); } },
    blurOnEnter: function (ev, el) { if (ev.key === 'Enter' && el.blur) el.blur(); }
  };

  function dispatch(attr, ev) {
    var t = ev.target;
    var el = t && t.closest ? t.closest('[' + attr + ']') : null;
    if (!el) return;
    var name = el.getAttribute(attr);
    var arg = el.getAttribute('data-arg');
    var fn = SPECIAL[name] || window[name];
    var has = typeof fn === 'function';
    var prevent = el.getAttribute('data-prevent');
    if (prevent === '1' || (prevent === 'found' && has)) ev.preventDefault();
    if (!has) { if (attr === 'data-act-submit') ev.preventDefault(); return; }
    var res;
    if (SPECIAL[name]) res = fn(ev, el, arg);
    else if (el.hasAttribute('data-val')) res = fn(el.value, el, ev);
    else if (arg !== null) res = fn(arg, el, ev);
    else res = fn(ev, el);
    if (res === false) ev.preventDefault();
  }

  document.addEventListener('click', function (e) { dispatch('data-act', e); }, true);
  document.addEventListener('submit', function (e) { dispatch('data-act-submit', e); }, true);
  document.addEventListener('input', function (e) { dispatch('data-act-input', e); }, true);
  document.addEventListener('change', function (e) { dispatch('data-act-change', e); }, true);
  document.addEventListener('keydown', function (e) { dispatch('data-act-key', e); }, true);

  // Image fallbacks (error doesn't bubble, but capture sees it).
  document.addEventListener('error', function (e) {
    var el = e.target; if (!el || !el.getAttribute) return;
    var k = el.getAttribute('data-onerror'); if (!k) return;
    if (k === 'remove') { if (el.remove) el.remove(); else if (el.parentNode) el.parentNode.removeChild(el); }
    else if (k === 'hide') el.style.visibility = 'hidden';
    else if (k === 'hidedisp') el.style.display = 'none';
    else if (k === 'fallback') { if (window.paiImgFallback) window.paiImgFallback(el); else el.style.visibility = 'hidden'; }
  }, true);

  // Non-blocking font stylesheets without an inline onload= attribute.
  function swapMedia() {
    var links = document.querySelectorAll('link[data-media-swap]');
    for (var i = 0; i < links.length; i++) (function (l) {
      if ((l.getAttribute('media') || '') !== 'print') return;
      var done = function () { l.media = 'all'; };
      if (l.sheet) { done(); return; }
      l.addEventListener('load', done);
      setTimeout(function () { if (l.sheet) done(); }, 2500); // safety net
    })(links[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', swapMedia);
  else swapMedia();
})();
