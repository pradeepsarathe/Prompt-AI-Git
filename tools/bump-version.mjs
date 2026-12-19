// tools/bump-version.mjs — new cache number for the site's scripts in one go.
// Architecture step 3 (18 Dec 2026). Before this, the ?v= number was typed by
// hand in ~15 pages and sw.js, and a missed page kept an old script.
//
//   node tools/bump-version.mjs            # new number = today + next letter
//   node tools/bump-version.mjs 20261218b  # or name it
//
// It changes every "pai-<name>.js?v=<old>" / ".css?v=<old>" in the HTML pages
// and sw.js to the new number, and raises sw.js VERSION ('pai-vNN') by one so
// returning visitors drop the old saved copies. tests/run.mjs checks that all
// numbers agree afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site'); // the website's files (architecture step 2)
const SKIP = new Set(['.git', 'node_modules', 'android', 'uploads', 'screenshots', 'tests', 'functions', 'tools']);
const REF = /(pai-[a-z-]+\.(?:js|css))\?v=([A-Za-z0-9]+)/g;

export function htmlFiles(dir = SITE) {
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (SKIP.has(f) || f.startsWith('.')) continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) out.push(...htmlFiles(p));
    else if (f.endsWith('.html')) out.push(p);
  }
  return out;
}

export function currentStamp() {
  const sw = fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8');
  const m = sw.match(/pai-app\.js\?v=([A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

function nextStamp(old) {
  const d = new Date();
  const today = d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
  if (old && old.startsWith(today)) {
    const letter = old.slice(8) || 'a';
    return today + String.fromCharCode(letter.charCodeAt(0) + 1);
  }
  return today + 'a';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const old = currentStamp();
  const stamp = process.argv[2] || nextStamp(old);
  if (!/^[A-Za-z0-9]+$/.test(stamp)) { console.error('Use letters and digits only.'); process.exit(1); }
  let files = 0, refs = 0;
  // 19 Dec review: the server-built pages (/issues, /issue/<day>, /topic/<x>, /learn) load the
  // same scripts from functions/lib/page.js, which still asked for 15 Dec copies.
  for (const f of [...htmlFiles(), path.join(SITE, 'sw.js'), path.join(ROOT, 'functions', 'lib', 'page.js')]) {
    const t = fs.readFileSync(f, 'utf8');
    let n = 0;
    let out = t.replace(REF, (all, name) => { n++; return name + '?v=' + stamp; });
    if (f.endsWith('sw.js') && stamp !== old) out = out.replace(/const VERSION = 'pai-v(\d+)';/, (a, v) => "const VERSION = 'pai-v" + (Number(v) + 1) + "';");
    if (out !== t) { fs.writeFileSync(f, out); files++; refs += n; }
  }
  const ver = (fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1];
  console.log('Cache number ' + old + ' -> ' + stamp + ' in ' + refs + ' places across ' + files + ' files; sw.js VERSION now ' + ver + '.');
}
