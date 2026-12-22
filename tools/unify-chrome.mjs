// One header, one tab row and one footer on every page (web review, 21 Dec 2026).
// Source of truth: the header + menus of site/archive.html and the footer of
// site/home.html. Run: node tools/unify-chrome.mjs   (tests check the result)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const rd = (f) => fs.readFileSync(path.join(SITE, f), 'utf8');

export function parts() {
  const arch = rd('archive.html');
  const a = arch.indexOf('<header class="topbar">');
  const b = arch.indexOf('<!-- ════ TAB BAR ════ -->');
  const region = arch.slice(a, b).trimEnd() + '\n';
  const tabs = arch.slice(arch.indexOf('<nav class="tabs"'), arch.indexOf('</nav>', arch.indexOf('<nav class="tabs"')) + 6).replace(/ class="tab active"/g, ' class="tab"').replace(/ aria-current="page"/g, '');
  const home = rd('home.html');
  const fa = home.indexOf('<footer class="site-footer">');
  const footer = home.slice(fa, home.indexOf('</footer>', fa) + 9);
  const sheet = '<div class="sheet-overlay" id="sheet-overlay" data-act="closeSheet"></div>\n<aside class="sheet" id="sheet">\n  <div class="sheet-h"><h3 id="sheet-title">Sign in to PromptAI</h3><button class="modal-x" data-act="closeSheet">✕</button></div>\n  <div class="sheet-b" id="sheet-body"></div>\n</aside>\n';
  return { region, tabs, footer, sheet };
}

// header region for a page that has its own #pai-search (prompts, glossary)
export function regionFor(html, region) {
  const own = html.replace(/<header class="topbar">[\s\S]*?<\/header>/, '').includes('id="pai-search"');
  return own ? region.replace('id="pai-search"', 'id="top-search"') : region;
}

const CHROME = /^(\.topbar|\.brand|\.search-wrap|\.search-suggest|\.icon-btn|\.subscribe-cta|\.signin-btn|\.avatar-btn|\.swipe-return|\.tabs|\.tab\b|\.theme-menu|\.theme-opt|\.sub-menu|\.lang-menu|\.lang-opt|\.freq-row|\.sheet|\.modal-x|\.field|\.lead-copy|\.signed-card|\.acct-|\.site-footer|\.foot-in|\.skip-link|#to-top|#toast|#search-toggle|#pai-search|#top-search|#sheet|\.pl\b|\.pl-)/;
const SCOPE = /^(\.field|\.lead-copy|\.signed-card|\.acct-)/;
function keepSel(sel) {
  const s = sel.trim().replace(/^(:root|html)(\[[^\]]*\])?\s+/, '');
  return CHROME.test(s);
}
function fixSel(sel) {
  const m = sel.trim().match(/^((?:(?::root|html)(?:\[[^\]]*\])?\s+)?)(.*)$/);
  return m[1] + (SCOPE.test(m[2]) ? '.sheet ' + m[2] : m[2]);
}
function filterCss(css) {
  let out = '', i = 0;
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  while (i < css.length) {
    const o = css.indexOf('{', i);
    if (o < 0) break;
    const head = css.slice(i, o).trim();
    // find the matching close brace
    let d = 1, j = o + 1;
    while (j < css.length && d) { if (css[j] === '{') d++; else if (css[j] === '}') d--; j++; }
    const body = css.slice(o + 1, j - 1);
    if (head.startsWith('@media') || head.startsWith('@supports')) {
      const inner = filterCss(body);
      if (inner.trim()) out += head + '{' + inner + '}\n';
    } else if (head.startsWith('@')) {
      if (/^@keyframes/.test(head)) out += head + '{' + body + '}\n';
    } else if (/^(:root|html)(\[[^\]]*\])?$/.test(head.split(',')[0].trim()) && /--[a-z]/.test(body)) {
      out += head + '{' + body + '}\n'; // colour variables
    } else {
      const sels = head.split(',');
      if (sels.every(keepSel)) out += sels.map(fixSel).join(', ') + '{' + body + '}\n';
    }
    i = j;
  }
  return out;
}
export function shellCss() {
  return '/* pai-shell.css: built by tools/unify-chrome.mjs from pai-chrome.css. Only the shared\n   header, tabs, menus, sign-in sheet and footer, for pages with their own styles. */\n' + filterCss(rd('pai-chrome.css'));
}

// inline CSS rules of a standalone page that styled its old header/footer
function stripOldChromeCss(html) {
  return html.replace(/<style>([\s\S]*?)<\/style>/g, (m, css) => {
    const strip = (c) => c.replace(/(^|\})(\s*)([^{}@]+)\{[^{}]*\}/g, (r, pre, ws, sel) => {
      const sels = sel.split(',').map(s => s.trim());
      const old = sels.every(s => /^(header|footer|\.topbar|\.brand|\.brand-dot|\.site-footer|\.foot-in|\.swipe-return|\.topbar-actions|\.topbar-spacer)\b/.test(s.replace(/^(:root|html)(\[[^\]]*\])?\s+/, '')));
      return old ? pre + ws : r;
    });
    let cleaned = css, prev;
    do { prev = cleaned; cleaned = strip(cleaned); } while (cleaned !== prev);
    return '<style>' + cleaned + '</style>';
  });
}

function ensureScripts(html, pre) {
  const add = [];
  if (!/pai-actions\.js/.test(html)) add.push(`<script src="${pre}pai-actions.js"></script>`);
  if (!/pai-chrome\.js/.test(html)) add.push(`<script src="${pre}pai-chrome.js"></script>`);
  if (!/pai-account\.js/.test(html)) add.push(`<script src="${pre}pai-account.js"></script>`);
  if (!add.length) return html;
  // after pai-chrome.js if present, else before the first deferred app script / </body>
  const m = html.match(/<script src="[^"]*pai-chrome\.js"><\/script>\n?/);
  if (m) return html.replace(m[0], m[0] + add.filter(s => !/pai-chrome|pai-actions/.test(s)).join('\n') + '\n').replace(/(<script src="[^"]*pai-chrome\.js"><\/script>)/, (add.find(s => /pai-actions/.test(s)) ? add.find(s => /pai-actions/.test(s)) + '\n' : '') + '$1');
  return html.replace('</body>', add.join('\n') + '\n</body>');
}

export function unifyPage(html, file, P) {
  const pre = file.includes('/') ? '../' : '';
  const standalone = !/pai-chrome\.css/.test(html);
  const active = { 'archive.html': '/archive', 'education.html': '/education', 'prompts.html': '/prompts', 'prompts-hindi.html': '/prompts' }[file] || (file.startsWith('prompt/') ? '/prompts' : '');
  let region = regionFor(html, P.region);
  // header + menus: replace from <header> up to the tab row (or the header alone)
  const h0 = html.indexOf('<header class="topbar"');
  const navAt = html.indexOf('<nav class="tabs"');
  if (h0 >= 0) {
    const end = navAt > h0 ? navAt : html.indexOf('</header>', h0) + 9;
    html = html.slice(0, h0) + region + '\n' + html.slice(end).replace(/^\s*\n/, '');
  } else {
    html = html.replace(/(<body[^>]*>\n?)/, '$1' + region + '\n');
  }
  if (html.includes('<nav class="tabs"')) {
    // replace an existing tab row too, keeping the page's active tab (22 Dec: Cards + Briefing tabs)
    const t0 = html.indexOf('<nav class="tabs"'), t1 = html.indexOf('</nav>', t0) + 6;
    const cur = (html.slice(t0, t1).match(/<a class="tab active" href="([^"]+)"/) || [])[1] || active;
    let tabs = P.tabs;
    if (cur) tabs = tabs.replace(`<a class="tab" href="${cur}">`, `<a class="tab active" href="${cur}">`);
    html = html.slice(0, t0) + tabs + html.slice(t1);
  } else {
    let tabs = P.tabs;
    if (active) tabs = tabs.replace(`<a class="tab" href="${active}">`, `<a class="tab active" href="${active}">`);
    const at = html.indexOf('<!-- language popover -->') >= 0 ? html.indexOf('</div>', html.indexOf('id="lang-menu"')) + 6 : html.indexOf('</header>') + 9;
    html = html.slice(0, at) + '\n\n' + tabs + '\n' + html.slice(at);
  }
  // footer
  if (/<footer[\s>]/.test(html)) html = html.replace(/<footer[\s\S]*?<\/footer>/, P.footer);
  else html = html.replace(/(\n<script[^>]*>[^\n]*\n)?(?=[^]*<\/body>)/, (m) => m).replace('</body>', P.footer + '\n</body>');
  // sign-in sheet
  if (!html.includes('id="sheet"')) {
    const t = html.indexOf('<div id="toast"');
    html = t >= 0 ? html.slice(0, t) + P.sheet + html.slice(t) : html.replace('</body>', P.sheet + '<div id="toast" role="status" aria-live="polite"></div>\n</body>');
  }
  if (standalone) {
    html = stripOldChromeCss(html);
    if (!html.includes('pai-shell.css')) html = html.replace(/(<style[\s>])/, `<link rel="stylesheet" href="/pai-shell.css"/>\n$1`);
  }
  html = ensureScripts(html, pre);
  return html;
}

export const PAGES = () => {
  const top = ['education.html', 'prompts.html', 'prompts-hindi.html', 'glossary.html', 'methodology.html', 'privacy.html', 'terms.html', 'contact.html', 'app.html', 'widget.html', '404.html'];
  const sub = ['prompt', 'glossary'].flatMap(d => fs.readdirSync(path.join(SITE, d)).filter(f => f.endsWith('.html')).map(f => d + '/' + f));
  return top.concat(sub).filter(f => fs.existsSync(path.join(SITE, f)));
};

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const P = parts();
  fs.writeFileSync(path.join(SITE, 'pai-shell.css'), shellCss());
  let n = 0;
  for (const f of PAGES()) {
    const before = rd(f);
    const after = unifyPage(before, f, P);
    if (after !== before) { fs.writeFileSync(path.join(SITE, f), after); n++; }
  }
  // archive.html footer too (it had the short one)
  const arch = rd('archive.html'); const a2 = arch.replace(/<footer class="site-footer">[\s\S]*?<\/footer>/, P.footer);
  if (a2 !== arch) { fs.writeFileSync(path.join(SITE, 'archive.html'), a2); n++; }
  // server pages: functions/lib/chrome-parts.js
  const js = '// Built by tools/unify-chrome.mjs from site/archive.html and site/home.html. Do not edit.\n' +
    'export const CHROME_REGION = ' + JSON.stringify(P.region) + ';\n' +
    'export const CHROME_TABS = ' + JSON.stringify(P.tabs) + ';\n' +
    'export const CHROME_FOOTER = ' + JSON.stringify(P.footer) + ';\n' +
    'export const CHROME_SHEET = ' + JSON.stringify(P.sheet) + ';\n';
  fs.writeFileSync(path.join(ROOT, 'functions/lib/chrome-parts.js'), js);
  console.log('Unified ' + n + ' pages; wrote site/pai-shell.css and functions/lib/chrome-parts.js');
}
