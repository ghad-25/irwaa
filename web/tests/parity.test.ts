/**
 * Parity tests against the REAL pipeline output in public/data:
 *  (3) TS rules (fired ids + priority, mapLower=65, dataset CRT only) == rulesPy[h] for every hour of every patient
 *  (4) in-browser GBDT risk == model.risk[h] (|diff| < 1e-3) for every eligible hour of every patient
 * Skipped (with a message) when public/data is missing or is the synthetic fixture.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Cohort, ModelFile, PatientDetail } from '../src/contract';
import { evaluateRules } from '../src/engine/rules';
import { predictProba, treesFor } from '../src/engine/gbdt';

const DATA = join(__dirname, '..', 'public', 'data');
const hasData = existsSync(join(DATA, 'cohort.json'));
const isFixture = existsSync(join(DATA, '.fixture'));
const real = hasData && !isFixture;
if (!real) console.warn(`[parity] SKIPPED: ${hasData ? 'public/data is the synthetic fixture' : 'no data in public/data'} — run \`npm run sync-data\` once the pipeline output exists.`);

const load = <T>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;

describe.skipIf(!real)('parity with the Python pipeline (real data)', () => {
  const cohort = real ? load<Cohort>('cohort.json') : ({ patients: [] } as unknown as Cohort);
  const model = real ? load<ModelFile>('model.json') : (null as unknown as ModelFile);

  it(`rules: TS fired ids + priority == rulesPy for all ${cohort.patients.length} patients`, () => {
    const mismatches: string[] = [];
    let hours = 0;
    for (const s of cohort.patients) {
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      const inp = { ...p.series, lactate: p.labs.lactate, crt: p.crt };
      for (let h = 0; h < p.hours; h++) {
        const e = evaluateRules(inp, h, { mapLower: 65 });
        const ts = [...e.fired, `P:${e.priority}`].join(',');
        const py = (p.rulesPy[h] ?? []).join(',');
        hours++;
        if (ts !== py) mismatches.push(`${p.id} h${h}: TS=[${ts}] PY=[${py}]`);
      }
    }
    if (mismatches.length) console.error(`[parity] rules mismatches: ${mismatches.length}/${hours} hours\n` + mismatches.slice(0, 40).join('\n'));
    else console.log(`[parity] rules: ${hours} patient-hours identical`);
    expect(mismatches).toEqual([]);
  });

  it(`gbdt: browser risk == model.risk (|diff| < 1e-3) for all patients`, () => {
    const mismatches: string[] = [];
    let n = 0;
    let maxDiff = 0;
    for (const s of cohort.patients) {
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      const { trees, baseScore } = treesFor(model, p.model.modelId);
      p.model.risk.forEach((r, h) => {
        if (r == null) return;
        const b = predictProba(trees, baseScore, p.model.features[h]);
        const d = Math.abs(b - r);
        maxDiff = Math.max(maxDiff, d);
        n++;
        if (!(d < 1e-3)) mismatches.push(`${p.id} h${h} (${p.model.modelId}): browser=${b.toFixed(6)} pipeline=${r.toFixed(6)}`);
      });
    }
    console.log(`[parity] gbdt: ${n} scored hours, max |diff| = ${maxDiff.toExponential(2)}, mismatches = ${mismatches.length}`);
    if (mismatches.length) console.error(mismatches.slice(0, 40).join('\n'));
    expect(mismatches).toEqual([]);
  });
});

describe.skipIf(!real || !existsSync(join(DATA, 'ward.json')))('ward.json consistency with patient files (real data)', () => {
  it('ward.pr[h] == P: element of rulesPy[h]; score/map/nee/uo/risk/lactate equal the patient file', () => {
    const cohort = load<Cohort>('cohort.json');
    const ward = load<{ patients: { id: string; map: (number | null)[]; nee: (number | null)[]; uo: (number | null)[]; risk: (number | null)[]; pr: string[]; score: number[]; lactate: { h: number; v: number }[] }[] }>('ward.json');
    const byId = new Map(ward.patients.map((w) => [w.id, w]));
    const mismatches: string[] = [];
    let hours = 0;
    for (const s of cohort.patients) {
      const w = byId.get(s.id);
      if (!w) {
        mismatches.push(`${s.id}: missing from ward.json`);
        continue;
      }
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      const inp = { ...p.series, lactate: p.labs.lactate, crt: p.crt };
      if (JSON.stringify(w.lactate) !== JSON.stringify(p.labs.lactate)) mismatches.push(`${s.id}: lactate differs`);
      for (let h = 0; h < p.hours; h++) {
        hours++;
        const py = (p.rulesPy[h] ?? []).find((x) => x.startsWith('P:'))?.slice(2);
        const e = evaluateRules(inp, h, { mapLower: 65 });
        if (w.pr[h] !== py) mismatches.push(`${s.id} h${h}: ward.pr=${w.pr[h]} rulesPy=${py}`);
        if (w.score[h] !== e.score) mismatches.push(`${s.id} h${h}: ward.score=${w.score[h]} ts=${e.score}`);
        for (const k of ['map', 'nee', 'uo'] as const) if (w[k][h] !== p.series[k][h]) mismatches.push(`${s.id} h${h}: ${k} ${w[k][h]} vs ${p.series[k][h]}`);
        if (w.risk[h] !== p.model.risk[h]) mismatches.push(`${s.id} h${h}: risk ${w.risk[h]} vs ${p.model.risk[h]}`);
      }
    }
    if (mismatches.length) console.error(`[parity] ward.json mismatches: ${mismatches.length}\n` + mismatches.slice(0, 30).join('\n'));
    else console.log(`[parity] ward.json: ${hours} patient-hours consistent (priority, score, MAP, NEE, UO, risk, lactate)`);
    expect(mismatches).toEqual([]);
  });
});
