/**
 * PerfusionGuard AI - capillary refill time (CRT) signal processing.
 *
 * Pure, dependency-free functions. No DOM access here, so everything can be
 * unit-tested on synthetic curves (see signal.test.ts).
 *
 * Research prototype only. Not a medical device and not clinically validated.
 *
 * Conventions
 * - Input: one sample per decoded video frame, with the mean R, G, B (0..255)
 *   of the region of interest (ROI) and optional exposure statistics.
 * - Blanching signal: red chromaticity r = R / (R + G + B). Perfused skin is
 *   redder (higher r); blanched skin is paler (lower r). See README for why.
 * - Release  = end of the maximal-blanching plateau (start of sustained return).
 * - Recovery = first time the signal is back >= 90% of the way from the
 *   blanched level to the reference skin-colour level.
 * - CRT      = recovery - release (seconds).
 */

export interface FrameSample {
  /** Presentation time of the frame in seconds. */
  t: number;
  /** Mean red / green / blue of the ROI, 0..255. */
  r: number;
  g: number;
  b: number;
  /** Optional mean luma of the ROI, 0..255. */
  luma?: number;
  /** Optional fraction (0..1) of ROI pixels with any channel >= 250 (clipped). */
  clipFrac?: number;
}

export type QualityCode =
  | 'too_short'
  | 'low_fps'
  | 'shallow_blanching'
  | 'saturated'
  | 'too_dark'
  | 'motion'
  | 'no_plateau'
  | 'no_recovery'
  | 'no_release'
  | 'reference_mismatch'
  | 'noisy';

export interface QualityIssue {
  code: QualityCode;
  /** Optional number that the UI can show (meaning depends on the code). */
  value?: number;
}

export type ReferenceSource = 'baseline' | 'plateau' | 'fit';

export interface CrtAnalysis {
  /** CRT in seconds, or null when it could not be measured at all. */
  seconds: number | null;
  /** True when `seconds` is only a lower bound / extrapolation (recovery not seen). */
  extrapolated: boolean;
  category: 'normal' | 'delayed' | null;
  confidence: 'high' | 'low';
  issues: QualityIssue[];
  /** Effective (resampled) frame rate in frames per second. */
  fps: number;
  /** Uniformly resampled time axis (s), raw and smoothed blanching signal. */
  times: number[];
  raw: number[];
  smooth: number[];
  releaseTime: number | null;
  recoveryTime: number | null;
  plateauStartTime: number | null;
  blanchedLevel: number | null;
  referenceLevel: number | null;
  thresholdLevel: number | null;
  referenceSource: ReferenceSource | null;
  /** Blanching depth (reference - blanched) in chromaticity units. */
  depth: number;
  /** Robust noise estimate of the raw signal (chromaticity units). */
  noise: number;
  /**
   * Approximate 1-SD uncertainty of `seconds` from frame-to-frame noise only
   * (reference/blanched level error and local fit error divided by the slope
   * at the 90% crossing). Ignores slow drift and motion, so it is a lower bound.
   */
  uncertainty: number | null;
}

export interface AnalyzeOptions {
  /** Fraction of the way back to reference that counts as "recovered". Default 0.9. */
  recoveryFraction?: number;
  /** CRT category threshold in seconds (ANDROMEDA-SHOCK: > 3 s abnormal). Default 3.0. */
  thresholdSeconds?: number;
  /** Minimum blanching depth in red-chromaticity units. Default 0.012. */
  minDepth?: number;
  /** Minimum blanching depth as a multiple of the noise SD. Default 6. */
  minDepthSnr?: number;
  /** Minimum frame rate (fps). Default 10. */
  minFps?: number;
  /** Minimum total video duration in seconds. Default 4. */
  minDuration?: number;
  /** Flag 'noisy' when the estimated 1-SD uncertainty exceeds this (s). Default 0.25. */
  maxUncertainty?: number;
}

export const CRT_THRESHOLD_SECONDS = 3.0;

const DEFAULTS: Required<AnalyzeOptions> = {
  recoveryFraction: 0.9,
  thresholdSeconds: CRT_THRESHOLD_SECONDS,
  minDepth: 0.012,
  minDepthSnr: 6,
  minFps: 10,
  minDuration: 4,
  maxUncertainty: 0.25,
};

/* ------------------------------------------------------------------ */
/* Small numeric helpers                                               */
/* ------------------------------------------------------------------ */

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Red chromaticity r = R / (R + G + B). Returns NaN for an all-black frame. */
export function redChromaticity(s: Pick<FrameSample, 'r' | 'g' | 'b'>): number {
  const sum = s.r + s.g + s.b;
  return sum > 0 ? s.r / sum : NaN;
}

/** Category by the ANDROMEDA-SHOCK threshold: normal if <= threshold seconds. */
export function categorize(seconds: number, thresholdSeconds = CRT_THRESHOLD_SECONDS): 'normal' | 'delayed' {
  return seconds <= thresholdSeconds ? 'normal' : 'delayed';
}

function oddWindow(seconds: number, fps: number, min = 3): number {
  let w = Math.max(min, Math.round(seconds * fps));
  if (w % 2 === 0) w += 1;
  return w;
}

/** Centred moving median; the window shrinks symmetrically at the edges. */
export function movingMedian(x: readonly number[], window: number): number[] {
  const half = Math.max(0, Math.floor(window / 2));
  const out = new Array<number>(x.length);
  for (let i = 0; i < x.length; i++) {
    const h = Math.min(half, i, x.length - 1 - i);
    out[i] = median(x.slice(i - h, i + h + 1));
  }
  return out;
}

/** Centred moving mean; the window shrinks symmetrically at the edges. */
export function movingMean(x: readonly number[], window: number): number[] {
  const half = Math.max(0, Math.floor(window / 2));
  const out = new Array<number>(x.length);
  for (let i = 0; i < x.length; i++) {
    const h = Math.min(half, i, x.length - 1 - i);
    let s = 0;
    for (let j = i - h; j <= i + h; j++) s += x[j];
    out[i] = s / (2 * h + 1);
  }
  return out;
}

/** Median-then-mean smoothing: the median removes spikes, the mean removes jitter. */
export function smoothSignal(x: readonly number[], fps: number): number[] {
  return movingMean(movingMedian(x, oddWindow(0.2, fps)), oddWindow(0.13, fps));
}

/** Frame rate from the median inter-frame interval. */
export function estimateFps(times: readonly number[]): number {
  if (times.length < 2) return 0;
  const dts: number[] = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 0) dts.push(d);
  }
  const m = median(dts);
  return m > 0 ? 1 / m : 0;
}

/**
 * Resample (t, value) pairs onto a uniform grid by linear interpolation.
 * Video decoders can drop or repeat frames, so the analysis works on a clean grid.
 */
export function resampleUniform(
  times: readonly number[],
  values: readonly number[],
  fps: number,
): { times: number[]; values: number[] } {
  const n = times.length;
  if (n === 0 || fps <= 0) return { times: [], values: [] };
  const t0 = times[0];
  const t1 = times[n - 1];
  const count = Math.max(1, Math.floor((t1 - t0) * fps + 1e-9) + 1);
  const outT: number[] = [];
  const outV: number[] = [];
  let k = 0;
  for (let i = 0; i < count; i++) {
    const t = t0 + i / fps;
    while (k < n - 2 && times[k + 1] < t) k++;
    const ta = times[k];
    const tb = times[Math.min(k + 1, n - 1)];
    const va = values[k];
    const vb = values[Math.min(k + 1, n - 1)];
    const f = tb > ta ? Math.min(1, Math.max(0, (t - ta) / (tb - ta))) : 0;
    outT.push(t);
    outV.push(va + (vb - va) * f);
  }
  return { times: outT, values: outV };
}

/** Robust SD of the high-frequency part of a signal (MAD of residual vs. a 5-point median). */
export function robustNoise(x: readonly number[]): number {
  if (x.length < 5) return 0;
  const m = movingMedian(x, 5);
  const resid = x.map((v, i) => v - m[i]);
  const med = median(resid);
  return 1.4826 * median(resid.map((v) => Math.abs(v - med)));
}

/**
 * Least-squares fit of s(t) = A - C * exp(-(t - t0) / tau) for t >= t0.
 * Grid search over tau (log-spaced 0.05..12 s); A and C are linear given tau.
 * Used to estimate the asymptotic (fully recovered) level when the video
 * stops before the colour has fully returned.
 */
export function fitExponentialRecovery(
  times: readonly number[],
  values: readonly number[],
  t0: number,
): { A: number; C: number; tau: number; rmse: number } | null {
  const ts: number[] = [];
  const vs: number[] = [];
  for (let i = 0; i < times.length; i++) {
    if (times[i] >= t0) {
      ts.push(times[i] - t0);
      vs.push(values[i]);
    }
  }
  if (ts.length < 6) return null;
  let best: { A: number; C: number; tau: number; rmse: number } | null = null;
  const steps = 80;
  for (let k = 0; k < steps; k++) {
    const tau = 0.05 * Math.pow(12 / 0.05, k / (steps - 1));
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    const n = ts.length;
    const xs = ts.map((t) => Math.exp(-t / tau));
    for (let i = 0; i < n; i++) {
      sx += xs[i]; sy += vs[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * vs[i];
    }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-12) continue;
    const slope = (n * sxy - sx * sy) / den; // = -C
    const icpt = (sy - slope * sx) / n; // = A
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const e = vs[i] - (icpt + slope * xs[i]);
      sse += e * e;
    }
    const rmse = Math.sqrt(sse / n);
    if (!best || rmse < best.rmse) best = { A: icpt, C: -slope, tau, rmse };
  }
  if (!best || best.C <= 0) return null;
  return best;
}

/** Time at which the segment (i-1, i) crosses `level`, by linear interpolation. */
function crossTime(times: readonly number[], x: readonly number[], i: number, level: number): number {
  if (i <= 0) return times[0];
  const a = x[i - 1];
  const b = x[i];
  const f = b !== a ? (level - a) / (b - a) : 0;
  return times[i - 1] + Math.min(1, Math.max(0, f)) * (times[i] - times[i - 1]);
}

/**
 * Fit a line to (t, x) for t in [ta, tb] and return where it crosses `level`,
 * clamped to the window. Null if the window is too small or the line is not rising.
 */
export function localLinearCrossing(
  times: readonly number[],
  x: readonly number[],
  ta: number,
  tb: number,
  level: number,
): number | null {
  let n = 0, st = 0, sx = 0, stt = 0, stx = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t < ta || t > tb) continue;
    n++; st += t; sx += x[i]; stt += t * t; stx += t * x[i];
  }
  if (n < 4) return null;
  const den = n * stt - st * st;
  if (Math.abs(den) < 1e-12) return null;
  const slope = (n * stx - st * sx) / den;
  if (slope <= 0) return null;
  const icpt = (sx - slope * st) / n;
  return Math.min(tb, Math.max(ta, (level - icpt) / slope));
}

/**
 * Fit a quadratic to (t, x) for t in [ta, tb] (centred for conditioning) and
 * return its rising crossing of `level` closest to the window centre, clamped
 * to the window. Falls back to a straight line when the quadratic has no root.
 */
export function localQuadraticCrossing(
  times: readonly number[],
  x: readonly number[],
  ta: number,
  tb: number,
  level: number,
): number | null {
  const tc = (ta + tb) / 2;
  // Normal equations for y = c0 + c1 u + c2 u^2, u = t - tc.
  const S = [0, 0, 0, 0, 0];
  const Y = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < times.length; i++) {
    if (times[i] < ta || times[i] > tb) continue;
    const u = times[i] - tc;
    let p = 1;
    for (let k = 0; k < 5; k++) { S[k] += p; p *= u; }
    Y[0] += x[i]; Y[1] += x[i] * u; Y[2] += x[i] * u * u;
    n++;
  }
  if (n < 6) return localLinearCrossing(times, x, ta, tb, level);
  const M = [
    [S[0], S[1], S[2]],
    [S[1], S[2], S[3]],
    [S[2], S[3], S[4]],
  ];
  const det3 = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const D = det3(M);
  if (Math.abs(D) < 1e-18) return localLinearCrossing(times, x, ta, tb, level);
  const col = (k: number) => M.map((row, r) => row.map((v, c) => (c === k ? Y[r] : v)));
  const c0 = det3(col(0)) / D - level;
  const c1 = det3(col(1)) / D;
  const c2 = det3(col(2)) / D;
  const roots: number[] = [];
  if (Math.abs(c2) < 1e-12) {
    if (c1 > 0) roots.push(-c0 / c1);
  } else {
    const disc = c1 * c1 - 4 * c2 * c0;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      for (const u of [(-c1 + sq) / (2 * c2), (-c1 - sq) / (2 * c2)]) {
        if (c1 + 2 * c2 * u > 0) roots.push(u); // rising crossing only
      }
    }
  }
  if (!roots.length) return localLinearCrossing(times, x, ta, tb, level);
  roots.sort((a, b) => Math.abs(a) - Math.abs(b));
  return Math.min(tb, Math.max(ta, tc + roots[0]));
}

/** Least-squares slope of x over t within [ta, tb] (0 if fewer than 3 points). */
export function regressionSlope(times: readonly number[], x: readonly number[], ta: number, tb: number): number {
  let n = 0, st = 0, sx = 0, stt = 0, stx = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t < ta || t > tb) continue;
    n++; st += t; sx += x[i]; stt += t * t; stx += t * x[i];
  }
  const den = n * stt - st * st;
  return n >= 3 && Math.abs(den) > 1e-12 ? (n * stx - st * sx) / den : 0;
}

function emptyAnalysis(issues: QualityIssue[], fps: number, times: number[] = [], raw: number[] = [], smooth: number[] = []): CrtAnalysis {
  return {
    seconds: null, extrapolated: false, category: null, confidence: 'low', issues, fps,
    times, raw, smooth, releaseTime: null, recoveryTime: null, plateauStartTime: null,
    blanchedLevel: null, referenceLevel: null, thresholdLevel: null, referenceSource: null,
    depth: 0, noise: 0, uncertainty: null,
  };
}

/* ------------------------------------------------------------------ */
/* Main analysis                                                       */
/* ------------------------------------------------------------------ */

export function analyzeCrt(samplesIn: readonly FrameSample[], options: AnalyzeOptions = {}): CrtAnalysis {
  const o = { ...DEFAULTS, ...options };
  const issues: QualityIssue[] = [];
  const add = (code: QualityCode, value?: number) => {
    if (!issues.some((q) => q.code === code)) issues.push(value === undefined ? { code } : { code, value });
  };

  // 1. Clean input: finite, sorted, de-duplicated timestamps.
  const samples = samplesIn
    .filter((s) => Number.isFinite(s.t) && Number.isFinite(redChromaticity(s)))
    .slice()
    .sort((a, b) => a.t - b.t)
    .filter((s, i, arr) => i === 0 || s.t > arr[i - 1].t);

  const srcFps = estimateFps(samples.map((s) => s.t));
  if (samples.length < 10) {
    return emptyAnalysis([{ code: 'too_short', value: samples.length ? samples[samples.length - 1].t - samples[0].t : 0 }], srcFps);
  }
  const duration = samples[samples.length - 1].t - samples[0].t;
  if (duration < o.minDuration) add('too_short', duration);
  if (srcFps < o.minFps) add('low_fps', srcFps);

  // 2. Uniform grid + signal.
  const fps = Math.min(60, Math.max(5, Math.round(srcFps)));
  const srcT = samples.map((s) => s.t);
  const { times, values: raw } = resampleUniform(srcT, samples.map(redChromaticity), fps);
  const n = times.length;
  const smooth = smoothSignal(raw, fps);
  const noise = robustNoise(raw);
  const idxAt = (t: number) => Math.min(n - 1, Math.max(0, Math.round((t - times[0]) * fps)));
  const sec = (s: number) => Math.max(1, Math.round(s * fps));

  // Exposure checks (on the source frames).
  const withClip = samples.filter((s) => s.clipFrac !== undefined);
  if (withClip.length && withClip.filter((s) => (s.clipFrac as number) > 0.1).length / withClip.length > 0.1) {
    add('saturated', withClip.filter((s) => (s.clipFrac as number) > 0.1).length / withClip.length);
  }
  const withLuma = samples.filter((s) => s.luma !== undefined);
  if (withLuma.length && withLuma.filter((s) => (s.luma as number) < 25).length / withLuma.length > 0.1) {
    add('too_dark', median(withLuma.map((s) => s.luma as number)));
  }

  // 3. Maximal blanching: global minimum of the smoothed signal and its plateau.
  let m = 0;
  for (let i = 1; i < n; i++) if (smooth[i] < smooth[m]) m = i;
  const minVal = smooth[m];
  const headPrelim = median(smooth.slice(0, sec(0.5)));
  const tailPrelim = median(smooth.slice(n - sec(1.0)));
  const hiPrelim = Math.max(headPrelim, tailPrelim);
  const plateauThr = minVal + 0.25 * (hiPrelim - minVal);
  let pStart = m;
  while (pStart > 0 && smooth[pStart - 1] <= plateauThr) pStart--;
  let pEnd = m;
  while (pEnd < n - 1 && smooth[pEnd + 1] <= plateauThr) pEnd++;

  // Blanched level: median over the last second of the plateau (closest to release).
  const bFrom = Math.max(pStart, pEnd - sec(1.0) + 1);
  let blanched = median(smooth.slice(bFrom, pEnd + 1));

  // 4. Pre-press baseline (present if the video starts before the press).
  let baseline: number | null = null;
  const headEnd = idxAt(times[pStart] - 0.3);
  if (times[pStart] - times[0] >= 0.5 && headEnd >= sec(0.3)) {
    const lvl = median(smooth.slice(0, headEnd));
    if (lvl - blanched >= Math.max(o.minDepth, o.minDepthSnr * noise)) baseline = lvl;
  }

  // 5. Post-recovery plateau: last ~1 s, checked against an exponential fit.
  const tailStart = Math.min(n - 1, Math.max(pEnd + 1, n - sec(1.0)));
  const tailLevel = median(smooth.slice(tailStart));
  const fit = pEnd < n - 6 ? fitExponentialRecovery(times, smooth, times[pEnd]) : null;
  const fitOk = !!fit && fit.tau < 10 && fit.A > blanched;
  const tailRemaining = fitOk ? (fit!.A - tailLevel) / Math.max(1e-9, fit!.A - blanched) : Infinity;
  const tailIsPlateau = n - pEnd > sec(1.5) && tailRemaining <= 0.02;

  // 6. Reference skin-colour level.
  let reference: number;
  let refSource: ReferenceSource;
  let refFrames = Math.max(1, n - tailStart);
  if (baseline !== null) {
    reference = baseline;
    refSource = 'baseline';
    refFrames = headEnd;
    if (tailIsPlateau && Math.abs(tailLevel - baseline) > 0.3 * (baseline - blanched)) {
      add('reference_mismatch', (tailLevel - baseline) / (baseline - blanched));
    }
  } else if (tailIsPlateau) {
    reference = tailLevel;
    refSource = 'plateau';
  } else if (fitOk && tailRemaining < 0.5) {
    reference = fit!.A;
    refSource = 'fit';
    refFrames = Math.max(1, Math.round((n - pEnd) / 9)); // extrapolation: weaker
    if (tailRemaining > 0.05) add('no_plateau', tailRemaining);
  } else {
    reference = tailLevel;
    refSource = 'plateau';
    add('no_plateau');
  }

  let depth = reference - blanched;
  const base: CrtAnalysis = {
    ...emptyAnalysis(issues, fps, times, raw, smooth),
    plateauStartTime: times[pStart],
    blanchedLevel: blanched,
    referenceLevel: reference,
    referenceSource: refSource,
    depth,
    noise,
  };
  if (!(depth >= o.minDepth) || depth < o.minDepthSnr * noise) {
    add('shallow_blanching', Number.isFinite(depth) ? depth : undefined);
    if (!(depth > 0)) {
      base.issues = issues.filter((q) => q.code !== 'no_plateau');
      return base;
    }
  }

  // 7. Release: sustained departure from the plateau, refined by back-extrapolating
  //    the early rise (10% -> 30%) to the blanched level.
  const hold = sec(0.3);
  const locateRelease = (bl: number, dp: number): { i10: number; release: number } | null => {
    const L10 = bl + 0.1 * dp;
    const L30 = bl + 0.3 * dp;
    let i10 = -1;
    for (let i = Math.max(1, m); i < n; i++) {
      if (smooth[i] >= L10 && smooth[i - 1] < L10) {
        let sustained = true;
        for (let j = i; j < Math.min(n, i + hold); j++) if (smooth[j] < L10) { sustained = false; break; }
        if (sustained) { i10 = i; break; }
      }
    }
    if (i10 < 0) return null;
    const t10 = crossTime(times, smooth, i10, L10);
    let i30 = i10;
    while (i30 < n && smooth[i30] < L30) i30++;
    let rel = t10;
    if (i30 < n) rel = t10 - 0.5 * (crossTime(times, smooth, i30, L30) - t10);
    return { i10, release: Math.min(t10, Math.max(t10 - 1.0, rel)) };
  };
  let found = locateRelease(blanched, depth);
  if (!found) {
    add(baseline !== null ? 'no_recovery' : 'no_release');
    return base;
  }
  // Second pass: with slow refill the "plateau" (<= 25% recovered) includes part of
  // the rise, which biases the blanched level upward. Re-estimate it from the
  // second before the release and locate the release again.
  {
    const a = Math.max(pStart, idxAt(found.release - 1.0));
    const b = idxAt(found.release - 0.1);
    if (b - a >= sec(0.3)) {
      const bl2 = median(smooth.slice(a, b + 1));
      const dp2 = reference - bl2;
      const again = dp2 > 0 ? locateRelease(bl2, dp2) : null;
      if (again) {
        blanched = bl2;
        depth = dp2;
        found = again;
        base.blanchedLevel = blanched;
        base.depth = depth;
      }
    }
  }
  const { i10 } = found;
  const release = found.release;
  const Lrec = blanched + o.recoveryFraction * depth;
  base.thresholdLevel = Lrec;
  base.releaseTime = release;

  // 8. Motion: large frame-to-frame jumps of the raw signal during hold/recovery
  //    (the press itself and +/-0.2 s around the release are excluded).
  const jumpThr = Math.max(8 * noise, 0.25 * depth);
  let jumps = 0;
  for (let i = Math.max(1, pStart + sec(0.2)); i < n; i++) {
    if (Math.abs(times[i] - release) < 0.2) continue;
    if (Math.abs(raw[i] - raw[i - 1]) > jumpThr) jumps++;
  }
  if (jumps >= 2) add('motion', jumps);

  // 9. Recovery: first crossing of the 90% level after the release.
  let iRec = -1;
  for (let i = i10; i < n; i++) if (smooth[i] >= Lrec) { iRec = i; break; }
  let seconds: number | null = null;
  if (iRec >= 0) {
    // The 90% crossing is where the curve is flattest, so noise moves it most.
    // Refine it with a local linear fit (window grows with the recovery time).
    const despiked = movingMedian(raw, oddWindow(0.2, fps));
    let tRec = crossTime(times, smooth, iRec, Lrec);
    for (let iter = 0; iter < 3; iter++) {
      const hw = Math.min(2.0, Math.max(0.1, 0.6 * (tRec - release)));
      const refined = localQuadraticCrossing(times, despiked, tRec - hw, tRec + hw, Lrec);
      if (refined === null) break;
      tRec = Math.max(release, refined);
    }
    base.recoveryTime = tRec;
    seconds = tRec - release;
    // Uncertainty from white noise: level errors / slope at the crossing.
    // The constant (2.4) was calibrated on synthetic curves (see README).
    const hwS = Math.max(0.3, 0.3 * seconds);
    const slope = regressionSlope(times, smooth, tRec - hwS, tRec + hwS);
    const sRef = noise / Math.sqrt(refFrames);
    const sBl = noise / Math.sqrt(Math.max(1, sec(0.9)));
    const hwF = Math.min(2.0, Math.max(0.1, 0.6 * seconds));
    const sFit = noise / Math.sqrt(Math.max(1, 2 * hwF * fps));
    const sLevel = 2.4 * Math.sqrt((o.recoveryFraction * sRef) ** 2 + ((1 - o.recoveryFraction) * sBl) ** 2 + sFit ** 2);
    base.uncertainty = slope > 0 ? sLevel / slope : Infinity;
    if (base.uncertainty > o.maxUncertainty) add('noisy', Number.isFinite(base.uncertainty) ? base.uncertainty : undefined);
  } else {
    add('no_recovery');
    base.extrapolated = true;
    if (fitOk && fit!.A > Lrec) {
      const tRec = times[pEnd] + fit!.tau * Math.log(fit!.C / (fit!.A - Lrec));
      seconds = Math.max(tRec, times[n - 1]) - release;
    } else {
      seconds = times[n - 1] - release; // lower bound
    }
  }
  if (times[n - 1] - release < 2) add('too_short', times[n - 1] - release);

  base.seconds = seconds;
  base.category = seconds !== null ? categorize(seconds, o.thresholdSeconds) : null;
  base.confidence = issues.length === 0 && seconds !== null ? 'high' : 'low';
  return base;
}

/* ------------------------------------------------------------------ */
/* Synthetic data (used by tests and handy for demos)                  */
/* ------------------------------------------------------------------ */

export interface SyntheticOptions {
  fps?: number;
  /** Seconds of unpressed skin before the press (0 = no baseline in the video). */
  baselineSeconds?: number;
  /** Seconds of press transition (baseline -> blanched). */
  pressSeconds?: number;
  /** Seconds the blanching plateau is visible before release. */
  holdSeconds?: number;
  /** Seconds filmed after release. */
  afterSeconds?: number;
  /** True CRT in seconds (time to 90% recovery of an exponential). */
  crt?: number;
  /** Perfused and blanched RGB colours. */
  perfused?: [number, number, number];
  blanched?: [number, number, number];
  /** Gaussian noise SD added to each channel (0..255 units). */
  noiseSd?: number;
  /** Fraction of the way the skin colour actually recovers (1 = full). */
  recoveryExtent?: number;
  /** Times (s) at which a one-frame motion spike is injected. */
  spikes?: number[];
  seed?: number;
}

/** Deterministic PRNG (mulberry32) + Box-Muller for reproducible tests. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  const uni = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u = Math.max(1e-12, uni());
    const v = uni();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

/**
 * Synthetic fingertip blanching video, as per-frame ROI means.
 * Recovery is exponential in red chromaticity: fraction(t) = 1 - exp(-t / tau),
 * tau = crt / ln(10), so the 90% point is reached exactly `crt` seconds after
 * release. Brightness also changes (blanched skin is brighter), which r ignores.
 * Returns the samples and the true release time.
 */
export function syntheticCrtSamples(opts: SyntheticOptions = {}): { samples: FrameSample[]; releaseTime: number } {
  const fps = opts.fps ?? 30;
  const baselineS = opts.baselineSeconds ?? 1.5;
  const pressS = baselineS > 0 ? opts.pressSeconds ?? 0.3 : 0;
  const holdS = opts.holdSeconds ?? 3;
  const afterS = opts.afterSeconds ?? 6;
  const crt = opts.crt ?? 2;
  const P = opts.perfused ?? [190, 110, 100];
  const B = opts.blanched ?? [205, 160, 140];
  const sd = opts.noiseSd ?? 0;
  const extent = opts.recoveryExtent ?? 1;
  const rng = makeRng(opts.seed ?? 1);
  const tau = crt / Math.LN10;
  const release = baselineS + pressS + holdS;
  const total = release + afterS;
  const sumP = P[0] + P[1] + P[2];
  const sumB = B[0] + B[1] + B[2];
  const Bn = B.map((v) => (v * sumP) / sumB);
  const kB = sumB / sumP;
  const samples: FrameSample[] = [];
  const nFrames = Math.floor(total * fps) + 1;
  const spikeFrames = new Set((opts.spikes ?? []).map((t) => Math.round(t * fps)));
  for (let k = 0; k < nFrames; k++) {
    const t = k / fps;
    let perf: number; // 1 = perfused colour, 0 = blanched colour
    if (t < baselineS) perf = 1;
    else if (t < baselineS + pressS) perf = 1 - (t - baselineS) / pressS;
    else if (t < release) perf = 0;
    else perf = extent * (1 - Math.exp(-(t - release) / tau));
    // Mix chromaticity linearly between the two colours (both scaled to the same
    // channel sum), then apply a brightness factor: blanched skin is brighter.
    // Brightness does not change r = R/(R+G+B), so the 90% point is exact.
    const bright = kB + (1 - kB) * perf;
    const c = [0, 1, 2].map((ch) => bright * (Bn[ch] + (P[ch] - Bn[ch]) * perf) + sd * rng());
    if (spikeFrames.has(k)) {
      // Motion: finger slips, ROI briefly sees a darker, greener edge.
      c[0] *= 0.6; c[1] *= 1.1; c[2] *= 1.05;
    }
    const [r, g, b] = c.map((v) => Math.min(255, Math.max(0, v)));
    samples.push({ t, r, g, b, luma: 0.299 * r + 0.587 * g + 0.114 * b, clipFrac: 0 });
  }
  return { samples, releaseTime: release };
}
