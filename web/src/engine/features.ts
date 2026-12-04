/**
 * Model feature engineering — exact TypeScript port of pipeline/build.py `features(st, h)`.
 * Uses only data recorded before the end of hour h (series[0..h], observations with t < h + 1).
 * The model is always scored on features rounded to 4 dp (as the pipeline exports them): use `featuresRounded`.
 * Parity with the pipeline is tested for every hour of every real patient (tests/features.test.ts).
 */
import type { CatObs, Obs } from '../contract';
import { pyRound } from './pyround';

export const FEATURES = [
  'map', 'map_min6', 'map_mean6', 'map_slope6', 'hr', 'hr_delta6', 'spo2', 'rr', 'temp',
  'nee', 'nee_delta3', 'nee_delta6', 'nee_ratio6', 'n_agents', 'vasopressin_on', 'hours_on_vaso',
  'map_per_nee', 'map_per_nee_ratio6', 'uo_mean3', 'uo_mean6', 'uo_charted6',
  'lactate_last', 'lactate_age', 'lactate_delta', 'creat_last', 'creat_delta24', 'platelets_last', 'bili_last',
  'bicarb_last', 'wbc_last', 'inr_last', 'pf_ratio', 'crt_delayed', 'crt_age', 'gcs', 'fluid_cum', 'age', 'hour',
] as const;
export type FeatureName = (typeof FEATURES)[number];

type Num = number | null;
export interface FeatureInput {
  series: {
    map: readonly Num[];
    hr: readonly Num[];
    spo2: readonly Num[];
    rr: readonly Num[];
    temp: readonly Num[];
    nee: readonly Num[];
    agents: readonly (readonly string[])[];
    uo: readonly Num[];
    uo3: readonly Num[];
    uoCharts6: readonly Num[];
    fluidBalanceCum: readonly Num[];
    gcs: readonly Num[];
  };
  labs: {
    lactate: readonly Obs[]; creatinine: readonly Obs[]; platelets: readonly Obs[]; inr: readonly Obs[]; bilirubin: readonly Obs[];
    bicarbonate: readonly Obs[]; wbc: readonly Obs[]; pao2: readonly Obs[]; fio2: readonly Obs[];
  };
  crt: readonly CatObs[];
  age: number | null;
}

const val = (arr: readonly Num[], i: number): Num => (i >= 0 && i < arr.length ? (arr[i] ?? null) : null);
const isNum = (v: Num | undefined): v is number => typeof v === 'number' && !Number.isNaN(v);

/** build.py last_obs: LAST element in array order with t < h+1 (and t >= h+1-window). Array order, not re-sorted, as in Python. */
export function lastObs<T extends { h: number }>(obs: readonly T[], h: number, window?: number): T | null {
  let best: T | null = null;
  for (const o of obs) if (o.h < h + 1 && (window === undefined || o.h >= h + 1 - window)) best = o;
  return best;
}

/** np.polyfit(x, y, 1)[0] over the non-null points, x = index within the window; null with < 3 points. */
export function slope(vals: readonly Num[]): Num {
  const xs: number[] = [];
  const ys: number[] = [];
  vals.forEach((v, i) => {
    if (isNum(v)) {
      xs.push(i);
      ys.push(v);
    }
  });
  const n = xs.length;
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
  }
  return sxy / sxx;
}

function meanNN(vals: readonly Num[]): Num {
  let s = 0;
  let n = 0;
  for (const v of vals)
    if (isNum(v)) {
      s += v;
      n++;
    }
  return n >= 1 ? s / n : null;
}

/** Raw (unrounded) feature vector at hour h, in FEATURES order. Missing = null (never 0). */
export function featuresAt(st: FeatureInput, h: number): Num[] {
  const s = st.series;
  const L = st.labs;
  const mp = s.map;
  const nee = s.nee;
  const f: Record<FeatureName, Num> = {} as Record<FeatureName, Num>;
  const mph = val(mp, h);
  f.map = mph;
  const w6 = mp.slice(Math.max(0, h - 5), h + 1);
  const nn = w6.filter(isNum);
  f.map_min6 = nn.length ? Math.min(...nn) : null;
  f.map_mean6 = meanNN(w6);
  f.map_slope6 = slope(w6);
  const hrh = val(s.hr, h);
  f.hr = hrh;
  const hr6 = h >= 6 ? val(s.hr, h - 6) : null;
  f.hr_delta6 = isNum(hrh) && isNum(hr6) ? hrh - hr6 : null;
  f.spo2 = val(s.spo2, h);
  f.rr = val(s.rr, h);
  f.temp = val(s.temp, h);
  const nh = val(nee, h);
  f.nee = nh;
  const n3 = h >= 3 ? val(nee, h - 3) : null;
  const n6 = h >= 6 ? val(nee, h - 6) : null;
  f.nee_delta3 = h >= 3 && isNum(nh) && isNum(n3) ? nh - n3 : null;
  f.nee_delta6 = h >= 6 && isNum(nh) && isNum(n6) ? nh - n6 : null;
  if (h >= 6 && isNum(nh) && isNum(n6)) f.nee_ratio6 = n6 > 0 ? Math.min(nh / n6, 10) : nh > 0 ? 10.0 : null;
  else f.nee_ratio6 = null;
  const ag = s.agents[h] ?? [];
  f.n_agents = ag.length;
  f.vasopressin_on = ag.includes('vasopressin') ? 1 : 0;
  let on = 0;
  for (let i = 0; i <= h && i < nee.length; i++) if (isNum(nee[i]) && (nee[i] as number) > 0) on++;
  f.hours_on_vaso = on;
  f.map_per_nee = isNum(mph) && isNum(nh) && nh > 0 ? mph / nh : null;
  const mp6 = h >= 6 ? val(mp, h - 6) : null;
  if (h >= 6 && isNum(mph) && isNum(mp6) && isNum(nh) && isNum(n6) && nh > 0 && n6 > 0) f.map_per_nee_ratio6 = mph / nh / (mp6 / n6);
  else f.map_per_nee_ratio6 = null;
  f.uo_mean3 = val(s.uo3, h);
  f.uo_mean6 = val(s.uo, h);
  f.uo_charted6 = val(s.uoCharts6, h);

  const lac = lastObs(L.lactate, h);
  f.lactate_last = lac ? lac.v : null;
  f.lactate_age = lac ? h + 1 - lac.h : null;
  if (lac) {
    const prev = L.lactate.filter((o) => o.h < lac.h);
    f.lactate_delta = prev.length ? lac.v - prev[prev.length - 1].v : null;
  } else f.lactate_delta = null;
  const cr = lastObs(L.creatinine, h);
  f.creat_last = cr ? cr.v : null;
  const cr24 = cr ? lastObs(L.creatinine, h - 24) : null;
  f.creat_delta24 = cr && cr24 ? cr.v - cr24.v : null;
  const lastV = (o: readonly Obs[]) => {
    const x = lastObs(o, h);
    return x ? x.v : null;
  };
  f.platelets_last = lastV(L.platelets);
  f.bili_last = lastV(L.bilirubin);
  f.bicarb_last = lastV(L.bicarbonate);
  f.wbc_last = lastV(L.wbc);
  f.inr_last = lastV(L.inr);
  const pa = lastObs(L.pao2, h, 24);
  const fi = lastObs(L.fio2, h, 24);
  f.pf_ratio = pa && fi && Math.abs(pa.h - fi.h) <= 2 ? pa.v / (fi.v / 100.0) : null;
  const c = lastObs(st.crt, h);
  f.crt_delayed = c ? (c.v === '>2s' ? 1 : 0) : null;
  f.crt_age = c ? h + 1 - c.h : null;
  f.gcs = val(s.gcs, h);
  f.fluid_cum = val(s.fluidBalanceCum, h);
  f.age = st.age;
  f.hour = h;
  // Python maps NaN to None; non-finite values (impossible with valid inputs) are treated the same way here.
  return FEATURES.map((k) => {
    const v = f[k];
    return v == null || !Number.isFinite(v) ? null : v;
  });
}

/** Feature vector exactly as exported by the pipeline and fed to the model: each value rounded to 4 dp (Python round). */
export function featuresRounded(st: FeatureInput, h: number): Num[] {
  return featuresAt(st, h).map((v) => (v == null ? null : pyRound(v, 4)));
}

/** Pipeline eligibility for scoring: vasopressor running (NEE > 0) and not the first hour (h >= 1). */
export const isEligible = (nee: readonly Num[], h: number) => h >= 1 && isNum(val(nee, h)) && (nee[h] as number) > 0;
