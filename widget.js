/* PromptAI widget loader (Dec 2026) — https://promptai.in/widget
 *
 * Paste on any site:
 *   <div class="promptai-widget"></div>
 *   <script src="https://promptai.in/widget.js" async></script>
 *
 * Options on the div (all optional):
 *   data-theme="light | dark | auto"   data-bullets="0-5" (default 3)
 *   data-headlines="0-4" (default 3)   data-width="420" (max width in px)
 *
 * It puts a small PromptAI box (today's lead story, the 60-second bullets
 * and a few headlines) in an <iframe>, so it can't touch the host page's
 * styles or scripts, and sets the frame's height to fit. No cookies.
 */
(function () {
  'use strict';
  var me = document.currentScript;
  var base = 'https://promptai.in';
  try { if (me && me.src) base = new URL(me.src).origin; } catch (e) {}
  var host = '';
  try { host = location.hostname; } catch (e) {}

  var frames = {};
  if (!window.__promptaiWidgetListener) {
    window.__promptaiWidgetListener = true;
    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || d.type !== 'promptai-widget-height' || typeof d.height !== 'number') return;
      var reg = window.__promptaiWidgetFrames || {};
      var f = reg[d.id];
      if (!f || ev.source !== f.contentWindow) return;
      f.style.height = Math.max(120, Math.min(1600, Math.round(d.height))) + 'px';
    });
  }
  window.__promptaiWidgetFrames = window.__promptaiWidgetFrames || frames;
  frames = window.__promptaiWidgetFrames;

  function pick(el, name, re, dflt) {
    var v = (el.getAttribute('data-' + name) || '').trim();
    return re.test(v) ? v : dflt;
  }

  function mount(el) {
    if (el.getAttribute('data-promptai-ready')) return;
    el.setAttribute('data-promptai-ready', '1');
    var id = 'paw' + Math.random().toString(36).slice(2, 9);
    var theme = pick(el, 'theme', /^(light|dark|auto)$/, 'light');
    var bullets = pick(el, 'bullets', /^[0-5]$/, '3');
    var headlines = pick(el, 'headlines', /^[0-4]$/, '3');
    var width = parseInt(pick(el, 'width', /^\d{3,4}$/, '420'), 10);
    var src = base + '/embed/today?theme=' + theme + '&bullets=' + bullets + '&headlines=' + headlines +
      '&id=' + id + (host ? '&host=' + encodeURIComponent(host) : '');
    var f = document.createElement('iframe');
    f.src = src;
    f.title = 'PromptAI: Today in AI';
    f.loading = 'lazy';
    f.setAttribute('scrolling', 'no');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.style.cssText = 'display:block;width:100%;max-width:' + Math.max(260, Math.min(1200, width)) + 'px;height:480px;border:0;border-radius:14px;background:transparent;overflow:hidden';
    frames[id] = f;
    el.appendChild(f);
  }

  var boxes = document.querySelectorAll('.promptai-widget');
  if (boxes.length) { for (var i = 0; i < boxes.length; i++) mount(boxes[i]); return; }
  // no box on the page: put one right where the script tag is
  if (me && me.parentNode) {
    var d = document.createElement('div');
    d.className = 'promptai-widget';
    me.parentNode.insertBefore(d, me);
    mount(d);
  }
})();
