/**
 * Browser TreeSHAP (src/engine/shap.ts) vs LightGBM pred_contrib:
 *  (a) full precision, |diff| < 1e-6, on every eligible hour of 12 real patients (2 per model) — fixture from gen_shap_fixture.py
 *  (b) every eligible hour of all 277 patients vs the stored top-6 p.model.contrib (rounded to 4 dp by the pipeline):
 *      same top-6 features, |diff| <= 0.5e-4 + 1e-6 (4-dp rounding + model.json leaf values stored to 8 dp), feature value x = round(feature, 3), and sum(phi) + expected value == raw score.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Cohort, ModelFile, PatientDetail, TreeNode } from '../src/contract';
import { goesLeft, rawScore, treesFor } from '../src/engine/gbdt';
import { expectedValue, hasCounts, shapValues } from '../src/engine/shap';
import { topContrib } from '../src/manual/convert';

const DATA = join(__dirname, '..', 'public', 'data');
const real = existsSync(join(DATA, 'cohort.json')) && !existsSync(join(DATA, '.fixture'));
const load = <T>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;

describe('TreeSHAP on a toy tree', () => {
  const t: TreeNode = {
    split_feature: 0, threshold: 1, decision_type: '<=', default_left: true, missing_type: 'NaN', internal_count: 100,
    left_child: { leaf_value: -1, leaf_count: 30 },
    right_child: { split_feature: 1, threshold: 0, decision_type: '<=', default_left: false, missing_type: 'NaN', internal_count: 70, left_child: { leaf_value: 2, leaf_count: 20 }, right_child: { leaf_value: 4, leaf_count: 50 } },
  };
  it('expected value is count weighted and phi sums to the prediction', () => {
    expect(expectedValue(t)).toBeCloseTo((-30 + 40 + 200) / 100, 12);
    for (const x of [[0, 0], [2, -1], [2, 1], [null, 1], [2, null]] as (number | null)[][]) {
      const phi = shapValues([t], 0, x, 2);
      expect(phi.reduce((a, b) => a + b, 0)).toBeCloseTo(rawScore([t], 0, x), 12);
    }
  });
  it('equals brute-force Shapley values of the cover-weighted conditional expectation (path-dependent definition)', () => {
    // v(S) = E[f(x) | x_S]: follow x at splits on features in S, otherwise average the children weighted by their counts
    const v = (n: TreeNode, x: (number | null)[], S: Set<number>): number => {
      if ('leaf_value' in n && (n as { split_feature?: number }).split_feature === undefined) return (n as { leaf_value: number }).leaf_value;
      const s = n as Extract<TreeNode, { split_feature: number }>;
      if (S.has(s.split_feature)) return goesLeft(s, x[s.split_feature]) ? v(s.left_child, x, S) : v(s.right_child, x, S);
      const c = (m: TreeNode) => ('leaf_count' in m ? m.leaf_count! : (m as { internal_count: number }).internal_count);
      return (c(s.left_child) * v(s.left_child, x, S) + c(s.right_child) * v(s.right_child, x, S)) / s.internal_count!;
    };
    for (const x of [[0, 5], [2, -1], [2, 1], [null, 1], [2, null], [1, 0]] as (number | null)[][]) {
      const phi = shapValues([t], 0, x, 2);
      const sh0 = 0.5 * (v(t, x, new Set([0])) - v(t, x, new Set())) + 0.5 * (v(t, x, new Set([0, 1])) - v(t, x, new Set([1])));
      const sh1 = 0.5 * (v(t, x, new Set([1])) - v(t, x, new Set())) + 0.5 * (v(t, x, new Set([0, 1])) - v(t, x, new Set([0])));
      expect(phi[0]).toBeCloseTo(sh0, 12);
      expect(phi[1]).toBeCloseTo(sh1, 12);
      expect(phi[2]).toBeCloseTo(v(t, x, new Set()), 12);
    }
  });
});

describe.skipIf(!real)('TreeSHAP parity with LightGBM pred_contrib (real data)', () => {
  const model = real ? load<ModelFile>('model.json') : (null as unknown as ModelFile);
  const nF = real ? model.featureNames.length : 0;

  it('model.json trees carry node counts (final + all fold models)', () => {
    expect(hasCounts(model.trees)).toBe(true);
    for (const fm of Object.values(model.foldModels)) expect(hasCounts(fm.trees)).toBe(true);
  });

  it('full precision vs pred_contrib (|diff| < 1e-6), 12 patients', () => {
    const fx = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'shap-full.json'), 'utf8')) as { cases: { id: string; modelId: string; hours: number[]; contrib: number[][]; raw: number[] }[] };
    let n = 0;
    let maxD = 0;
    for (const c of fx.cases) {
      const p = load<PatientDetail>(`patients/${c.id}.json`);
      expect(p.model.modelId).toBe(c.modelId);
      const { trees, baseScore } = treesFor(model, c.modelId);
      c.hours.forEach((h, k) => {
        const phi = shapValues(trees, baseScore, p.model.features[h], nF);
        for (let i = 0; i <= nF; i++) maxD = Math.max(maxD, Math.abs(phi[i] - c.contrib[k][i]));
        maxD = Math.max(maxD, Math.abs(rawScore(trees, baseScore, p.model.features[h]) - c.raw[k]));
        n++;
      });
    }
    console.log(`[parity] SHAP full precision: ${n} patient-hours × ${nF + 1} values, max |diff| = ${maxD.toExponential(2)}`);
    expect(n).toBeGreaterThan(100);
    expect(maxD).toBeLessThan(1e-6);
  });

  it('all patients, all eligible hours: top-6 contributions == stored p.model.contrib; sum(phi) == raw score', () => {
    const cohort = load<Cohort>('cohort.json');
    const bad: string[] = [];
    let n = 0;
    let exact = 0;
    let maxD = 0;
    let maxSum = 0;
    for (const s of cohort.patients) {
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      const { trees, baseScore } = treesFor(model, p.model.modelId);
      p.model.risk.forEach((r, h) => {
        const stored = p.model.contrib[h];
        if (r == null || !stored) return;
        const x = p.model.features[h];
        const phi = shapValues(trees, baseScore, x, nF);
        const raw = rawScore(trees, baseScore, x);
        maxSum = Math.max(maxSum, Math.abs(phi.reduce((a, b) => a + b, 0) - raw));
        const mine = topContrib(phi, x, model.featureNames);
        n++;
        stored.forEach((c, k) => {
          const i = model.featureNames.indexOf(c.f);
          const d = Math.abs(phi[i] - c.c);
          maxD = Math.max(maxD, d);
          if (d > 0.5e-4 + 1e-6) bad.push(`${p.id} h${h} ${c.f}: ts=${phi[i]} py=${c.c}`);
          if (mine[k].f === c.f && mine[k].c === c.c && mine[k].x === c.x) exact++;
          else if (mine[k].f !== c.f && Math.abs(Math.abs(phi[model.featureNames.indexOf(mine[k].f)]) - Math.abs(phi[i])) > 1e-9) bad.push(`${p.id} h${h} rank ${k}: ts=${mine[k].f} py=${c.f}`);
          else if (mine[k].f === c.f && mine[k].x !== c.x) bad.push(`${p.id} h${h} ${c.f}: x ts=${mine[k].x} py=${c.x}`);
        });
      });
    }
    console.log(`[parity] SHAP vs stored contrib: ${n} patient-hours, max |diff| = ${maxD.toExponential(2)} (stored at 4 dp), identical entries ${exact}/${n * 6}, max |sum(phi) − raw| = ${maxSum.toExponential(2)}`);
    if (bad.length) console.error(bad.slice(0, 30).join('\n'));
    expect(bad).toEqual([]);
    expect(maxSum).toBeLessThan(1e-9);
  });
});
