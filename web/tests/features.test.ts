/**
 * Feature-engineering parity: web/src/engine/features.ts recomputes the 38 model features for EVERY hour of EVERY real patient
 * from the exported patient JSON (series, labs, crt, age) and must equal p.model.features (Python build.py, rounded to 4 dp).
 * Also: NEE recomputed from the per-agent doses equals the exported NEE and agents (contract formula).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Cohort, ModelFile, PatientDetail } from '../src/contract';
import { FEATURES, featuresRounded, isEligible, slope } from '../src/engine/features';
import { pyRound } from '../src/engine/pyround';
import { AGENTS, agentsFromDoses, neeFromDoses, normDoses } from '../src/engine/nee';

const DATA = join(__dirname, '..', 'public', 'data');
const real = existsSync(join(DATA, 'cohort.json')) && !existsSync(join(DATA, '.fixture'));
const load = <T>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;

describe('pyRound (Python round semantics)', () => {
  it('rounds exact binary ties half-to-even and everything else to nearest', () => {
    expect(pyRound(0.125, 2)).toBe(0.12);
    expect(pyRound(0.375, 2)).toBe(0.38);
    expect(pyRound(0.03125, 4)).toBe(0.0312);
    expect(pyRound(0.09375, 4)).toBe(0.0938);
    expect(pyRound(2.5)).toBe(2);
    expect(pyRound(3.5)).toBe(4);
    expect(pyRound(-2.5)).toBe(-2);
    expect(pyRound(1.005, 2)).toBe(1); // 1.005 is stored as 1.00499999…
    expect(pyRound(0.1 + 0.2, 4)).toBe(0.3);
    expect(pyRound(-0.03125, 4)).toBe(-0.0312);
    expect(pyRound(123.456789, 4)).toBe(123.4568);
  });
});

describe('slope (np.polyfit degree 1 over non-null points)', () => {
  it('matches hand-computed least squares and needs >= 3 points', () => {
    expect(slope([1, 2])).toBeNull();
    expect(slope([null, 1, null, 2])).toBeNull();
    expect(slope([60, 62, 64, 66])).toBeCloseTo(2, 12);
    expect(slope([70, null, 64, 61])).toBeCloseTo(-3, 12); // x = 0, 2, 3 (index within the window)
  });
});

describe.skipIf(!real)('features parity with build.py (real data)', () => {
  const cohort = real ? load<Cohort>('cohort.json') : ({ patients: [] } as unknown as Cohort);
  const model = real ? load<ModelFile>('model.json') : (null as unknown as ModelFile);

  it('FEATURES order equals model.json featureNames', () => {
    expect([...FEATURES]).toEqual(model.featureNames);
  });

  it(`all 38 features, every hour, all ${cohort.patients.length} patients`, () => {
    const mismatches: string[] = [];
    let hours = 0;
    for (const s of cohort.patients) {
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      for (let h = 0; h < p.hours; h++) {
        hours++;
        const ts = featuresRounded({ series: p.series, labs: p.labs, crt: p.crt, age: p.age }, h);
        const py = p.model.features[h];
        for (let i = 0; i < FEATURES.length; i++) {
          if (!Object.is(ts[i] ?? null, py[i] ?? null) && !(ts[i] === 0 && py[i] === 0)) mismatches.push(`${p.id} h${h} ${FEATURES[i]}: TS=${ts[i]} PY=${py[i]}`);
        }
        // eligibility mirrors the pipeline: risk exported exactly on eligible hours
        if (isEligible(p.series.nee, h) !== (p.model.risk[h] != null)) mismatches.push(`${p.id} h${h}: eligibility differs`);
      }
    }
    console.log(`[parity] features: ${hours} patient-hours × ${FEATURES.length} features, mismatches = ${mismatches.length}`);
    if (mismatches.length) console.error(mismatches.slice(0, 40).join('\n'));
    expect(mismatches).toEqual([]);
  });

  it('NEE and agents recomputed from per-agent doses equal the exported series', () => {
    const mismatches: string[] = [];
    let hours = 0;
    for (const s of cohort.patients) {
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      expect(Object.keys(p.series.doses).sort()).toEqual([...AGENTS].sort());
      for (let h = 0; h < p.hours; h++) {
        hours++;
        const d = normDoses(Object.fromEntries(AGENTS.map((a) => [a, p.series.doses[a][h]])));
        for (const a of AGENTS) if (d[a] !== (p.series.doses[a][h] ?? 0)) mismatches.push(`${p.id} h${h} dose ${a} not 4-dp`);
        if (neeFromDoses(d) !== p.series.nee[h]) mismatches.push(`${p.id} h${h}: nee TS=${neeFromDoses(d)} PY=${p.series.nee[h]}`);
        if (agentsFromDoses(d).join(',') !== p.series.agents[h].join(',')) mismatches.push(`${p.id} h${h}: agents differ`);
      }
    }
    console.log(`[parity] NEE from doses: ${hours} patient-hours, mismatches = ${mismatches.length}`);
    if (mismatches.length) console.error(mismatches.slice(0, 20).join('\n'));
    expect(mismatches).toEqual([]);
  });
});
