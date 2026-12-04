#!/usr/bin/env node
/** Post-build guard: dist must contain real data only, relative URLs only, and no external hosts except Google Fonts. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
let ok = true;
const fail = (m) => { console.error(`check-dist: ${m}`); ok = false; };

if (!existsSync(join(dist, 'index.html'))) fail('dist/index.html missing');
if (!existsSync(join(dist, 'data', 'cohort.json'))) fail('dist/data/cohort.json missing — run `npm run sync-data` before building');
if (existsSync(join(dist, 'data', '.fixture'))) {
  if (process.env.ALLOW_FIXTURE_BUILD === '1') console.warn('check-dist: WARNING — dist contains the SYNTHETIC FIXTURE (allowed by ALLOW_FIXTURE_BUILD=1). Do not publish.');
  else fail('dist contains the SYNTHETIC FIXTURE data. Run `npm run sync-data` (real data) and rebuild, or set ALLOW_FIXTURE_BUILD=1 for a dev build.');
}
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = existsSync(dist) ? walk(dist) : [];
const allowed = /^(https:\/\/fonts\.(googleapis|gstatic)\.com|https:\/\/physionet\.org|http:\/\/www\.w3\.org|https:\/\/opendatacommons\.org|https:\/\/doi\.org|https:\/\/react\.dev|https:\/\/reactjs\.org)/;
for (const f of files.filter((f) => /\.(html|js|css)$/.test(f))) {
  const txt = readFileSync(f, 'utf8');
  for (const m of txt.matchAll(/https?:\/\/[a-zA-Z0-9.-]+[^\s"'`)<>]*/g)) {
    if (!allowed.test(m[0])) fail(`${f.replace(dist, 'dist')}: unexpected external URL ${m[0].slice(0, 80)}`);
  }
}
const html = existsSync(join(dist, 'index.html')) ? readFileSync(join(dist, 'index.html'), 'utf8') : '';
if (/(src|href)="\/(?!\/)/.test(html)) fail('index.html contains absolute-path asset URLs (base must be ./)');
const size = files.reduce((s, f) => s + statSync(f).size, 0);
console.log(`check-dist: ${files.length} files, ${(size / 1e6).toFixed(1)} MB total`);
if (!ok) process.exit(1);
console.log('check-dist: OK');
