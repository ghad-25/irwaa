/**
 * Time helpers. Unit: hours since ICU admission. Hourly bin h = [h, h+1).
 * "Data available at the end of hour h" = everything with time < h + 1.
 * Pure functions, no DOM.
 */
import type { Obs, CatObs } from '../contract';

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Observations strictly before the end of bin h (t < h+1), sorted by time (stable). */
export function obsUpTo<T extends { h: number }>(obs: readonly T[], h: number): T[] {
  return sortByTime(obs).filter((o) => o.h < h + 1);
}

/** Stable sort by time (does not mutate). */
export function sortByTime<T extends { h: number }>(obs: readonly T[]): T[] {
  return obs
    .map((o, i) => ({ o, i }))
    .sort((a, b) => a.o.h - b.o.h || a.i - b.i)
    .map((x) => x.o);
}

/**
 * Last observation with t < h+1 and t >= h+1-windowH (latest time wins; equal times -> later in array).
 * windowH = Infinity -> any age.
 */
export function lastObsInWindow<T extends { h: number }>(obs: readonly T[], h: number, windowH: number): T | null {
  let best: T | null = null;
  for (const o of sortByTime(obs)) {
    if (o.h < h + 1 && o.h >= h + 1 - windowH) best = o;
  }
  return best;
}

/** Latest observation with lo <= t <= hi. */
export function latestBetween<T extends { h: number }>(obs: readonly T[], lo: number, hi: number): T | null {
  let best: T | null = null;
  for (const o of sortByTime(obs)) if (o.h >= lo && o.h <= hi) best = o;
  return best;
}

/** Age of an observation, in hours, measured at the END of bin h. */
export const ageAtHour = (t: number, h: number) => h + 1 - t;

/** Mean of non-null values in arr[from..to] (inclusive, indices clamped to the array). */
export function meanNonNull(arr: readonly (number | null)[], from: number, to: number): { mean: number | null; n: number } {
  let s = 0;
  let n = 0;
  for (let i = Math.max(0, from); i <= Math.min(arr.length - 1, to); i++) {
    const v = arr[i];
    if (v != null && Number.isFinite(v)) {
      s += v;
      n++;
    }
  }
  return { mean: n ? s / n : null, n };
}

/** Most recent non-null value at or before index h (for "last known" display). */
export function lastKnown(arr: readonly (number | null)[], h: number): { v: number; at: number } | null {
  for (let i = Math.min(h, arr.length - 1); i >= 0; i--) {
    const v = arr[i];
    if (v != null && Number.isFinite(v)) return { v, at: i };
  }
  return null;
}

/** Min/max of non-null values in arr[from..to]. */
export function rangeNonNull(arr: readonly (number | null)[], from: number, to: number): { min: number; max: number; n: number } | null {
  let min = Infinity;
  let max = -Infinity;
  let n = 0;
  for (let i = Math.max(0, from); i <= Math.min(arr.length - 1, to); i++) {
    const v = arr[i];
    if (v != null && Number.isFinite(v)) {
      min = Math.min(min, v);
      max = Math.max(max, v);
      n++;
    }
  }
  return n ? { min, max, n } : null;
}

export type { Obs, CatObs };
