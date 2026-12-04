/**
 * DEVELOPMENT-ONLY SYNTHETIC FIXTURE. NOT REAL PATIENTS. NEVER SHIPPED.
 * Generates a tiny contract-conformant dataset in web/fixtures/data so the UI can be developed
 * before the real pipeline output exists. `npm run sync-data` replaces it with the real data.
 * Run: npx vite-node fixtures/make-fixture.ts
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Cohort, Metrics, ModelFile, PatientDetail, TreeNode, CatObs, Obs } from '../src/contract';
import { evaluateRules } from '../src/engine/rules';
import { predictProba, treesFor } from '../src/engine/gbdt';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, 'data');

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const r2 = (v: number, d = 2) => Number(v.toFixed(d));

const featureNames = ['map', 'nee', 'nee_delta6', 'uo_mean6', 'lactate_last', 'hours_on_vaso'];
const leaf = (v: number): TreeNode => ({ leaf_value: v });
const split = (f: number, t: number, dl: boolean, l: TreeNode, r: TreeNode, mt: 'NaN' | 'None' | 'Zero' = 'NaN'): TreeNode => ({
  split_feature: f, threshold: t, decision_type: '<=', default_left: dl, missing_type: mt, left_child: l, right_child: r,
});
const mkTrees = (k: number): TreeNode[] => [
  split(2, 0.02 + k * 0.005, true, split(3, 0.5, false, leaf(-0.2), leaf(-0.9)), split(4, 2.5, true, leaf(0.4), leaf(1.1))),
  split(1, 0.15, true, leaf(-0.5), split(0, 65, false, leaf(0.8), leaf(0.3))),
  split(5, 6, true, leaf(0.1), leaf(-0.15), 'None'),
];

const model: ModelFile = {
  featureNames,
  featureLabels: {
    map: { en: 'MAP (current hour)', ar: 'الضغط الشرياني المتوسط (الساعة الحالية)', unit: 'mmHg' },
    nee: { en: 'Norepinephrine-equivalent dose', ar: 'الجرعة المكافئة للنورإبينفرين', unit: 'mcg/kg/min' },
    nee_delta6: { en: 'NEE change over 6 h', ar: 'تغير NEE خلال 6 ساعات', unit: 'mcg/kg/min' },
    uo_mean6: { en: 'Urine output, 6 h mean', ar: 'متوسط كمية البول خلال 6 ساعات', unit: 'mL/kg/h' },
    lactate_last: { en: 'Last lactate', ar: 'آخر قيمة لاكتات', unit: 'mmol/L' },
    hours_on_vaso: { en: 'Hours on vasopressors', ar: 'ساعات على الرافعات الوعائية', unit: 'h' },
  },
  objective: 'binary',
  baseScore: -1.2,
  trees: mkTrees(0),
  foldModels: { 'fold-0': { baseScore: -1.1, trees: mkTrees(1) }, 'fold-1': { baseScore: -1.3, trees: mkTrees(2) } },
  threshold: { value: 0.3, label: 'FIXTURE threshold (synthetic)' },
  horizonHours: 6,
  target: 'FIXTURE: NEE increase ≥ 0.05 mcg/kg/min or new agent within the next 6 h (synthetic development data).',
};

function makePatient(id: string, source: PatientDetail['source'], modelId: string, n: number, vs: number, scen: 'discordant' | 'stable' | 'lowmap'): PatientDetail {
  const map: (number | null)[] = [], nee: (number | null)[] = [], uo: (number | null)[] = [], agents: string[][] = [];
  const ne: (number | null)[] = [], vaso: (number | null)[] = [], fb: (number | null)[] = [];
  let bal = 0;
  for (let h = 0; h < n; h++) {
    const t = h - vs;
    let d = t < 0 ? 0 : scen === 'discordant' ? 0.05 + Math.max(0, t - 8) * 0.012 : scen === 'stable' ? 0.08 : 0.1 + t * 0.006;
    d = Math.min(d, 0.6);
    const v = scen === 'discordant' && t >= 18 ? 0.03 : null;
    ne.push(t < 0 ? 0 : r2(d, 3));
    vaso.push(v);
    agents.push(t < 0 ? [] : v ? ['norepinephrine', 'vasopressin'] : ['norepinephrine']);
    nee.push(t < 0 ? 0 : r2(d + (v ? v * 2.5 : 0), 3));
    const m = scen === 'lowmap' && t > 10 ? 58 + rnd() * 6 : 66 + rnd() * 8;
    map.push(rnd() < 0.05 ? null : r2(m, 0));
    const u = scen === 'discordant' ? Math.max(0.05, 0.9 - Math.max(0, t - 6) * 0.04) : 0.7 + rnd() * 0.4;
    uo.push(rnd() < 0.2 ? null : r2(u + (rnd() - 0.5) * 0.1, 2));
    bal += 250 + rnd() * 100;
    fb.push(r2(bal, 0));
  }
  const lactate: Obs[] = [];
  for (let h = 2; h < n; h += 5 + Math.floor(rnd() * 4)) lactate.push({ h: r2(h + rnd() * 0.9, 2), v: r2(scen === 'discordant' ? 1.8 + h * 0.06 : 1.4 + rnd() * 0.8, 1) });
  const crt: CatObs[] = [];
  for (let h = 4; h < n; h += 8) crt.push({ h: r2(h + 0.3, 2), v: scen === 'discordant' && h > 24 ? '>2s' : '<2s' });

  const features: (number | null)[][] = [];
  for (let h = 0; h < n; h++) {
    const n6 = h >= 6 ? nee[h - 6] : null;
    let s = 0, k = 0;
    for (let i = Math.max(0, h - 5); i <= h; i++) if (uo[i] != null) { s += uo[i]!; k++; }
    const lac = lactate.filter((o) => o.h < h + 1).pop();
    features.push([map[h], nee[h], n6 != null && nee[h] != null ? r2(nee[h]! - n6, 3) : null, k >= 3 ? r2(s / k, 3) : null, lac ? lac.v : null, Math.max(0, h - vs)]);
  }
  const { trees, baseScore } = treesFor(model, modelId);
  const risk = features.map((x, h) => (h >= vs ? predictProba(trees, baseScore, x) : null));
  const label = nee.map((v, h) => {
    if (h < vs || h + 6 >= n) return null;
    const fut = nee.slice(h + 1, h + 7).filter((x): x is number => x != null);
    return fut.some((x) => x - (v ?? 0) >= 0.05) ? 1 : 0;
  }) as (0 | 1 | null)[];
  const input = { map, nee, agents, uo, fluidBalanceCum: fb, lactate, crt };
  const rulesPy = map.map((_, h) => { const e = evaluateRules(input, h); return [...e.fired, `P:${e.priority}`]; });
  const nulls = () => map.map(() => null);
  return {
    id, source, split: source.startsWith('eICU') ? 'train-cv' : 'external',
    hospital: `SYNTHETIC FIXTURE hospital ${id.slice(-1)} (not real)`,
    age: 50 + Math.floor(rnd() * 35), sex: rnd() < 0.5 ? 'M' : 'F', weightKg: r2(60 + rnd() * 40, 1),
    admissionDx: `FIXTURE — synthetic ${scen} scenario`, sepsis: scen !== 'lowmap', hours: n, vasoStartHour: vs, neeEstimated: scen === 'stable',
    outcome: 'Alive', peakNee: Math.max(...(nee.filter((x) => x != null) as number[])), maxRisk: Math.max(...(risk.filter((x) => x != null) as number[])),
    series: { hour: map.map((_, i) => i), map, hr: map.map(() => r2(85 + rnd() * 20, 0)), spo2: nulls(), rr: nulls(), temp: nulls(), nee, agents, doses: { norepinephrine: ne, vasopressin: vaso }, uo, fluidBalanceCum: fb, gcs: nulls() },
    labs: { lactate, creatinine: [], platelets: [], inr: [], bilirubin: [], bicarbonate: [], wbc: [], pao2: [], fio2: [] },
    crt,
    model: { modelId, risk, features, contrib: features.map((x, h) => (risk[h] == null ? null : featureNames.map((f, i) => ({ f, x: x[i], c: r2((rnd() - 0.4) * 0.8, 3) })).sort((a, b) => Math.abs(b.c) - Math.abs(a.c)))), label },
    rulesPy,
  };
}

const patients = [
  makePatient('FX-E1', 'eICU-CRD Demo 2.0.1', 'fold-0', 60, 6, 'discordant'),
  makePatient('FX-E2', 'eICU-CRD Demo 2.0.1', 'fold-1', 40, 3, 'stable'),
  makePatient('FX-M1', 'MIMIC-IV Demo 2.2', 'final', 50, 8, 'lowmap'),
];
const { series: _s, labs: _l, crt: _c, model: _m, rulesPy: _r, ...summary0 } = patients[0];
void _s; void _l; void _c; void _m; void _r; void summary0;
const cohort: Cohort = {
  meta: {
    generated: new Date(0).toISOString(),
    sources: [
      { name: 'eICU-CRD Demo 2.0.1', url: 'https://physionet.org/content/eicu-crd-demo/2.0.1/', license: 'ODbL 1.0', stays: 2, hospitals: 2 },
      { name: 'MIMIC-IV Demo 2.2', url: 'https://physionet.org/content/mimic-iv-demo/2.2/', license: 'ODbL 1.0', stays: 1, hospitals: 1 },
    ],
    cohortDefinition: 'SYNTHETIC DEVELOPMENT FIXTURE — not real patients. Replace with `npm run sync-data`.',
    nPatients: patients.length,
    nSepsis: patients.filter((p) => p.sepsis).length,
  },
  patients: patients.map(({ series, labs, crt, model, rulesPy, ...s }) => (void series, void labs, void crt, void model, void rulesPy, s)),
};
const block = (n: number) => ({
  nPatients: n, nHospitals: 2, nHours: 100, nPositive: 20, prevalence: 0.2, auroc: 0.7, aurocCI: [0.6, 0.8] as [number, number], auprc: 0.4, auprcCI: [0.3, 0.5] as [number, number], brier: 0.15,
  roc: [{ fpr: 0, tpr: 0 }, { fpr: 0.2, tpr: 0.55 }, { fpr: 0.5, tpr: 0.8 }, { fpr: 1, tpr: 1 }],
  pr: [{ recall: 0, precision: 1 }, { recall: 0.5, precision: 0.45 }, { recall: 1, precision: 0.2 }],
  calibration: [{ pred: 0.1, obs: 0.12, n: 40 }, { pred: 0.3, obs: 0.25, n: 30 }, { pred: 0.6, obs: 0.5, n: 10 }],
  atThreshold: { threshold: 0.3, sensitivity: 0.6, specificity: 0.75, ppv: 0.38, npv: 0.88, alertsPerPatientDay: 3.1 },
});
const metrics: Metrics = {
  target: model.target, horizonHours: 6, internal: block(2), external: { ...block(1), auroc: null, aurocCI: null, auprc: null, auprcCI: null }, rulesBaseline: block(2),
  featureImportance: featureNames.map((f, i) => ({ f, meanAbsShap: r2(0.5 - i * 0.07, 3) })),
  notes: ['SYNTHETIC FIXTURE — these numbers are fake and exist only for UI development.'],
  notesAr: ['بيانات تجريبية مصطنعة — هذه الأرقام غير حقيقية وتستخدم لتطوير الواجهة فقط.'],
};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'patients'), { recursive: true });
writeFileSync(join(OUT, 'cohort.json'), JSON.stringify(cohort));
writeFileSync(join(OUT, 'model.json'), JSON.stringify(model));
writeFileSync(join(OUT, 'metrics.json'), JSON.stringify(metrics));
for (const p of patients) writeFileSync(join(OUT, 'patients', `${p.id}.json`), JSON.stringify(p));
writeFileSync(join(OUT, '.fixture'), 'SYNTHETIC DEVELOPMENT FIXTURE — never ship\n');
console.log(`fixture written to ${OUT} (${patients.length} synthetic patients)`);
