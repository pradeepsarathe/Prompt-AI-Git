// Builds site/glossary-defs.json from the glossary pages, so a "what is X"
// search can show our own plain definition first (web review, 21 Dec).
// Run: node tools/glossary-defs.mjs   (tests/run.mjs checks it is current)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'site', 'glossary');
const dec = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&#8217;/g, '\u2019').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

export function buildDefs() {
  return readdirSync(DIR).filter(f => f.endsWith('.html')).sort().map(f => {
    const html = readFileSync(join(DIR, f), 'utf8');
    const slug = f.replace(/\.html$/, '');
    const def = dec((html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '').trim();
    const h1 = dec((html.match(/<h1[^>]*>([^<]*)/) || [])[1] || '').trim();
    const name = h1.replace(/^What does (.*?) mean in AI\??$/i, '$1').replace(/^What (?:is|are)\s+(?:an?\s+|the\s+)?/i, '').replace(/\?$/, '').trim() || slug;
    const keys = new Set([slug.replace(/-/g, ' '), name.toLowerCase()]);
    const alias = def.match(/\u2014\s*([^\u2014]{3,60}?)\s*\u2014/);
    if (alias) keys.add(alias[1].toLowerCase().replace(/[()]/g, '').trim());
    const paren = name.match(/^(.*?)\s*\((.*)\)$/);
    if (paren) { keys.add(paren[1].toLowerCase()); keys.add(paren[2].toLowerCase()); }
    return { u: '/glossary/' + slug, n: name, d: def, k: [...keys].filter(Boolean) };
  }).filter(x => x.d);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const defs = buildDefs();
  writeFileSync(join(ROOT, 'site', 'glossary-defs.json'), JSON.stringify(defs) + '\n');
  console.log('Wrote site/glossary-defs.json with', defs.length, 'terms');
}
