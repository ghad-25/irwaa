/**
 * Manual patient -> contract PatientDetail, computed entirely in the browser with the same engines the pipeline uses:
 *   NEE from doses (nee.ts), leak-free urine rates (uo.ts), cumulative fluid balance, the 38 features (features.ts, 4 dp),
 *   risk from the FINAL model (gbdt.ts) on pipeline-eligible hours (NEE > 0, h >= 1) and exact TreeSHAP (shap.ts).
 * Also: prefill a manual patient from the first N hours of a dataset patient ("start from a real case").
 */
import type { ModelFile, Obs, PatientDetail, TopContrib } from '../contract';
import { featuresRounded, isEligible } from '../engine/features';
import { rawScore, sigmoid, treesFor } from '../engine/gbdt';
import { AGENTS, agentsFromDoses, neeFromDoses, normDoses, type Agent } from '../engine/nee';
import { pyRound } from '../engine/pyround';
import { shapValues } from '../engine/shap';
import { uoSeriesFromHourly } from '../engine/uo';
import { LAB_TYPES, emptyRow, type ManualPatient, type ManualRow } from './types';

export const MANUAL_SOURCE = 'Manual entry' as const;
export const MANUAL_MODEL_ID = 'final';

const DOSE_FIELD: Record<Agent, keyof ManualRow> = { norepinephrine: 'ne', epinephrine: 'epi', phenylephrine: 'phe', dopamine: 'dopa', vasopressin: 'vaso' };

export function rowDoses(r: ManualRow) {
  return normDoses(Object.fromEntries(AGENTS.map((a) => [a, r[DOSE_FIELD[a]] as number | null])) as Record<Agent, number | null>);
}

/** Top-k SHAP contributions in the pipeline's export format: sorted by |c| (desc, stable), x = feature rounded to 3 dp, c to 4 dp. */
export function topContrib(phi: readonly number[], x: readonly (number | null)[], names: readonly string[], k = 6): TopContrib[] {
  const idx = names.map((_, i) => i).sort((a, b) => Math.abs(phi[b]) - Math.abs(phi[a]) || a - b);
  return idx.slice(0, k).map((i) => ({ f: names[i], x: x[i] == null ? null : pyRound(x[i] as number, 3), c: pyRound(phi[i], 4) }));
}

const r2 = (x: number | null, d: number) => (x == null ? null : pyRound(x, d));

/** Cumulative net fluid balance as the pipeline builds it: null until the first entry, then round(running sum). */
export function fluidCumFromHourly(net: readonly (number | null)[]): (number | null)[] {
  let cum = 0;
  let started = false;
  return net.map((v) => {
    if (v != null && Number.isFinite(v)) {
      cum += v;
      started = true;
    }
    return started ? pyRound(cum, 0) : null;
  });
}

export interface ConvertOptions {
  /** compute per-hour SHAP top-6 (default true; the ward list does not need it) */
  contrib?: boolean;
}

export function manualToDetail(mp: ManualPatient, model: Pick<ModelFile, 'trees' | 'baseScore' | 'foldModels' | 'featureNames'>, opts: ConvertOptions = {}): PatientDetail {
  const rows = mp.rows;
  const n = rows.length;
  const col = (k: keyof ManualRow) => rows.map((r) => (typeof r[k] === 'number' && Number.isFinite(r[k] as number) ? (r[k] as number) : null));

  const doses = Object.fromEntries(AGENTS.map((a) => [a, [] as number[]])) as Record<Agent, number[]>;
  const nee: number[] = [];
  const agents: string[][] = [];
  for (const r of rows) {
    const d = rowDoses(r);
    for (const a of AGENTS) doses[a].push(d[a]);
    nee.push(neeFromDoses(d));
    agents.push(agentsFromDoses(d));
  }

  // urine: hours copied from a dataset patient keep that patient's derived rates; entered hours are derived like the pipeline
  const wt = mp.weightKg != null && mp.weightKg > 0 ? mp.weightKg : null;
  const derived = wt != null ? uoSeriesFromHourly(rows.map((r) => (r.copiedUo ? null : r.urineMl)), wt, n) : null;
  const uo = rows.map((r, h) => (r.copiedUo ? r.copiedUo.uo : derived ? derived.uo[h] : null));
  const uo3 = rows.map((r, h) => (r.copiedUo ? r.copiedUo.uo3 : derived ? derived.uo3[h] : null));
  const uoCharts6 = rows.map((r, h) => (r.copiedUo ? r.copiedUo.uoCharts6 : derived ? derived.uoCharts6[h] : 0));

  const labs = Object.fromEntries(LAB_TYPES.map((t) => [t, [] as Obs[]])) as PatientDetail['labs'];
  const sortedLabs = mp.labs.map((o, i) => ({ o, i })).sort((a, b) => a.o.h - b.o.h || a.i - b.i);
  for (const { o } of sortedLabs) if (labs[o.type]) labs[o.type].push({ h: pyRound(o.h, 2), v: pyRound(o.v, 2) });
  const crt = mp.crt
    .map((o, i) => ({ o, i }))
    .sort((a, b) => a.o.h - b.o.h || a.i - b.i)
    .map(({ o }) => ({ ...o, h: pyRound(o.h, 2) }));

  const series: PatientDetail['series'] = {
    hour: rows.map((_, h) => h),
    map: col('map'),
    hr: col('hr'),
    spo2: col('spo2'),
    rr: col('rr'),
    temp: col('temp'),
    nee,
    agents,
    doses,
    uo,
    uo3,
    uoCharts6,
    fluidBalanceCum: fluidCumFromHourly(col('fluidMl')),
    gcs: col('gcs'),
  };

  const { trees, baseScore } = treesFor(model, MANUAL_MODEL_ID);
  const features = rows.map((_, h) => featuresRounded({ series, labs, crt, age: mp.age }, h));
  const risk: (number | null)[] = [];
  const contrib: (TopContrib[] | null)[] = [];
  const nF = model.featureNames.length;
  for (let h = 0; h < n; h++) {
    if (!isEligible(nee, h)) {
      risk.push(null);
      contrib.push(null);
      continue;
    }
    risk.push(pyRound(sigmoid(rawScore(trees, baseScore, features[h])), 4));
    contrib.push(opts.contrib === false ? null : topContrib(shapValues(trees, baseScore, features[h], nF), features[h], model.featureNames));
  }
  const firstVaso = nee.findIndex((v) => v > 0);
  const scored = risk.filter((x): x is number => x != null);
  return {
    id: mp.id,
    label: mp.label,
    source: MANUAL_SOURCE,
    split: 'manual',
    hospital: '',
    age: mp.age,
    sex: mp.sex,
    weightKg: mp.weightKg,
    admissionDx: mp.admissionDx,
    sepsis: mp.sepsis,
    neeEstimated: false,
    hours: n,
    vasoStartHour: firstVaso >= 0 ? firstVaso : n, // n = no vasopressor yet
    outcome: null,
    peakNee: n ? r2(Math.max(...nee), 3) : null,
    maxRisk: scored.length ? r2(Math.max(...scored), 4) : null,
    series,
    labs,
    crt,
    model: { modelId: MANUAL_MODEL_ID, risk, features, contrib, label: rows.map(() => null) },
    rulesPy: rows.map(() => []),
  };
}

/** Net fluid per hour reconstructed from a cumulative balance (exact for the pipeline's integer cumulative values). */
export function netFromCumulative(cum: readonly (number | null)[]): (number | null)[] {
  let prev = 0;
  return cum.map((v) => {
    if (v == null) return null;
    const d = v - prev;
    prev = v;
    return d;
  });
}

/**
 * "Start from a real case": a manual patient holding the first `hours` hours of a dataset patient, copied exactly
 * (vitals, per-agent doses, GCS, urine rates as derived by the pipeline, net fluid per hour reconstructed from the cumulative
 * balance, labs and CRT known by the end of the last copied hour). The user can then add hours.
 */
export function prefillFromDataset(p: PatientDetail, hours: number, id: string, now: string): ManualPatient {
  const n = Math.max(1, Math.min(Math.floor(hours), p.hours));
  const s = p.series;
  const net = netFromCumulative(s.fluidBalanceCum.slice(0, n));
  const dose = (a: Agent, h: number) => {
    const v = s.doses[a]?.[h];
    return v == null || v === 0 ? null : v;
  };
  const rows: ManualRow[] = Array.from({ length: n }, (_, h) => ({
    ...emptyRow(),
    map: s.map[h] ?? null,
    hr: s.hr[h] ?? null,
    spo2: s.spo2[h] ?? null,
    rr: s.rr[h] ?? null,
    temp: s.temp[h] ?? null,
    gcs: s.gcs[h] ?? null,
    ne: dose('norepinephrine', h),
    epi: dose('epinephrine', h),
    phe: dose('phenylephrine', h),
    dopa: dose('dopamine', h),
    vaso: dose('vasopressin', h),
    fluidMl: net[h],
    copiedUo: { uo: s.uo[h] ?? null, uo3: s.uo3[h] ?? null, uoCharts6: s.uoCharts6[h] ?? 0 },
  }));
  const labs = LAB_TYPES.flatMap((t) => (p.labs[t] ?? []).filter((o) => o.h < n).map((o) => ({ type: t, h: o.h, v: o.v })));
  const crt = p.crt.filter((o) => o.h < n).map((o) => ({ h: o.h, v: o.v }));
  return {
    version: 1,
    id,
    label: `${p.id} copy`,
    age: p.age,
    sex: p.sex,
    weightKg: p.weightKg,
    admissionDx: p.admissionDx,
    sepsis: p.sepsis,
    mapTarget: 65,
    rows,
    labs,
    crt,
    origin: { patientId: p.id, hours: n },
    createdAt: now,
    updatedAt: now,
  };
}

export function newManualId(): string {
  let r = '';
  try {
    const a = new Uint32Array(2);
    crypto.getRandomValues(a);
    r = a[0].toString(36) + a[1].toString(36);
  } catch {
    r = Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  return `U-${r.replace(/[^a-z0-9]/g, '').slice(0, 8)}`;
}
