#!/usr/bin/env node
/**
 * Copy pipeline output into web/public/data (served at ./data/...).
 *   npm run sync-data            -> copies $PG_DATA_DIR or <repo>/out/data (REAL data)
 *   npm run use-fixtures         -> copies web/fixtures/data (SYNTHETIC, development only; marked with .fixture)
 */
import { cpSync, existsSync, readdirSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = process.argv.includes('--fixtures');
const src = fixtures ? join(web, 'fixtures', 'data') : resolve(process.env.PG_DATA_DIR || join(web, '..', 'out', 'data'));
const dst = join(web, 'public', 'data');

const required = ['cohort.json', 'model.json', 'metrics.json', 'patients'];
const missing = required.filter((f) => !existsSync(join(src, f)));
if (missing.length) {
  console.error(`sync-data: source ${src} is missing: ${missing.join(', ')}`);
  if (fixtures) console.error('Run: npx vite-node fixtures/make-fixture.ts');
  process.exit(1);
}
const cohort = JSON.parse(readFileSync(join(src, 'cohort.json'), 'utf8'));
const files = new Set(readdirSync(join(src, 'patients')));
const absent = cohort.patients.filter((p) => !files.has(`${p.id}.json`)).map((p) => p.id);
if (absent.length) {
  console.error(`sync-data: ${absent.length} patient files listed in cohort.json are missing: ${absent.slice(0, 10).join(', ')}`);
  process.exit(1);
}
rmSync(dst, { recursive: true, force: true });
mkdirSync(dirname(dst), { recursive: true });
cpSync(src, dst, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });
console.log(`sync-data: copied ${fixtures ? 'SYNTHETIC FIXTURE' : 'REAL'} data from ${src} -> ${dst} (${cohort.patients.length} patients)`);
