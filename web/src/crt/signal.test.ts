import { describe, expect, it } from 'vitest';
import {
  analyzeCrt,
  categorize,
  estimateFps,
  fitExponentialRecovery,
  movingMedian,
  redChromaticity,
  resampleUniform,
  syntheticCrtSamples,
} from './signal';

const TOL = 0.25;

describe('helpers', () => {
  it('red chromaticity is invariant to global brightness (auto-exposure)', () => {
    const a = redChromaticity({ r: 180, g: 100, b: 90 });
    const b = redChromaticity({ r: 90, g: 50, b: 45 });
    expect(a).toBeCloseTo(b, 10);
  });

  it('categorizes with the 3.0 s ANDROMEDA-SHOCK threshold', () => {
    expect(categorize(1.2)).toBe('normal');
    expect(categorize(3.0)).toBe('normal');
    expect(categorize(3.01)).toBe('delayed');
  });

  it('moving median removes a single-sample spike', () => {
    const x = [1, 1, 1, 9, 1, 1, 1];
    expect(movingMedian(x, 3)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it('estimates fps and resamples irregular timestamps to a uniform grid', () => {
    const t = [0, 0.033, 0.07, 0.1, 0.133, 0.166, 0.2];
    expect(Math.round(estimateFps(t))).toBe(30);
    const r = resampleUniform([0, 1, 2], [0, 10, 20], 4);
    expect(r.times.length).toBe(9);
    expect(r.values[2]).toBeCloseTo(5, 10);
  });

  it('fits the asymptote of an exponential recovery', () => {
    const t = Array.from({ length: 90 }, (_, i) => i / 30);
    const v = t.map((x) => 0.5 - 0.1 * Math.exp(-x / 1.2));
    const fit = fitExponentialRecovery(t, v, 0)!;
    expect(fit.A).toBeCloseTo(0.5, 2);
    expect(fit.tau).toBeGreaterThan(1.0);
    expect(fit.tau).toBeLessThan(1.4);
  });
});

describe('clean exponential recovery at 30 fps', () => {
  for (const crt of [1.5, 2.8, 4.5]) {
    it(`recovers known CRT ${crt} s within ±${TOL} s (with pre-press baseline)`, () => {
      const { samples, releaseTime } = syntheticCrtSamples({ crt, fps: 30, afterSeconds: Math.max(5, crt + 2.5) });
      const a = analyzeCrt(samples);
      expect(a.seconds).not.toBeNull();
      expect(Math.abs(a.seconds! - crt)).toBeLessThanOrEqual(TOL);
      expect(Math.abs(a.releaseTime! - releaseTime)).toBeLessThanOrEqual(0.15);
      expect(a.referenceSource).toBe('baseline');
      expect(a.confidence).toBe('high');
      expect(a.issues).toEqual([]);
      expect(a.category).toBe(crt <= 3 ? 'normal' : 'delayed');
    });
  }
});

describe('pre-press baseline present vs absent', () => {
  for (const crt of [1.5, 2.8, 4.5]) {
    it(`CRT ${crt} s without baseline uses the post-recovery plateau`, () => {
      const { samples } = syntheticCrtSamples({ crt, baselineSeconds: 0, holdSeconds: 2, afterSeconds: crt * 2 + 1.5 });
      const a = analyzeCrt(samples);
      expect(a.referenceSource).toBe('plateau');
      expect(Math.abs(a.seconds! - crt)).toBeLessThanOrEqual(TOL);
      expect(a.confidence).toBe('high');
    });
  }

  it('baseline and no-baseline give the same answer on the same recovery', () => {
    const withB = analyzeCrt(syntheticCrtSamples({ crt: 2.2, baselineSeconds: 1.5, afterSeconds: 7 }).samples);
    const noB = analyzeCrt(syntheticCrtSamples({ crt: 2.2, baselineSeconds: 0, afterSeconds: 7 }).samples);
    expect(Math.abs(withB.seconds! - noB.seconds!)).toBeLessThan(0.15);
  });

  it('without baseline and a short tail it extrapolates the plateau and flags low confidence', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 4.5, baselineSeconds: 0, afterSeconds: 5 }).samples);
    expect(a.referenceSource).toBe('fit');
    expect(a.issues.map((q) => q.code)).toContain('no_plateau');
    expect(a.confidence).toBe('low');
    expect(Math.abs(a.seconds! - 4.5)).toBeLessThanOrEqual(0.5);
    expect(a.category).toBe('delayed');
  });
});

describe('noise', () => {
  for (const crt of [1.5, 2.8, 4.5]) {
    it(`CRT ${crt} s with mild sensor noise stays within ±${TOL} s`, () => {
      for (const seed of [1, 2, 3]) {
        const { samples } = syntheticCrtSamples({ crt, noiseSd: 0.5, seed, afterSeconds: Math.max(5, crt + 2.5) });
        const a = analyzeCrt(samples);
        expect(Math.abs(a.seconds! - crt)).toBeLessThanOrEqual(TOL);
        expect(a.confidence).toBe('high');
      }
    });

    it(`CRT ${crt} s with heavier noise: unbiased, >=85% within ±${TOL} s, uncertainty honest`, () => {
      const errs: number[] = [];
      for (let seed = 1; seed <= 20; seed++) {
        const { samples } = syntheticCrtSamples({ crt, noiseSd: 1.0, seed, afterSeconds: Math.max(5, crt + 2.5) });
        const a = analyzeCrt(samples);
        const err = a.seconds! - crt;
        errs.push(err);
        // Every reported value lies within 3x its own stated 1-SD uncertainty.
        expect(Math.abs(err)).toBeLessThanOrEqual(3 * a.uncertainty! + 0.05);
      }
      const mean = errs.reduce((x, y) => x + y, 0) / errs.length;
      expect(Math.abs(mean)).toBeLessThanOrEqual(0.1);
      expect(errs.filter((e) => Math.abs(e) <= TOL).length / errs.length).toBeGreaterThanOrEqual(0.85);
    });
  }

  it('very noisy recordings are flagged as low confidence', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 4.5, noiseSd: 4, seed: 7, afterSeconds: 7 }).samples);
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('noisy');
  });

  it('works at 15 fps', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 2.0, fps: 15, noiseSd: 1 }).samples);
    expect(Math.abs(a.seconds! - 2.0)).toBeLessThanOrEqual(TOL);
  });

  it('handles irregular (jittered) frame timestamps', () => {
    const { samples } = syntheticCrtSamples({ crt: 2.5, noiseSd: 1 });
    const rng = (k: number) => ((Math.sin(k * 12.9898) * 43758.5453) % 1) * 0.008;
    const jittered = samples.map((s, k) => ({ ...s, t: s.t + rng(k) }));
    const a = analyzeCrt(jittered);
    expect(Math.abs(a.seconds! - 2.5)).toBeLessThanOrEqual(TOL);
  });
});

describe('quality checks -> low confidence', () => {
  it('shallow blanching', () => {
    const a = analyzeCrt(
      syntheticCrtSamples({ crt: 2, perfused: [190, 110, 100], blanched: [192, 113, 102], noiseSd: 1 }).samples,
    );
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('shallow_blanching');
  });

  it('no recovery (colour does not come back)', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 2, recoveryExtent: 0.4, afterSeconds: 6 }).samples);
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('no_recovery');
  });

  it('no recovery at all (stays blanched after release)', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 2, recoveryExtent: 0, afterSeconds: 6 }).samples);
    expect(a.confidence).toBe('low');
    expect(a.seconds).toBeNull();
    expect(a.issues.map((q) => q.code)).toContain('no_recovery');
  });

  it('motion spikes: flagged, but the median filter keeps the estimate close', () => {
    const { samples } = syntheticCrtSamples({ crt: 2.8, noiseSd: 1, spikes: [3.0, 3.9, 6.5, 7.7] });
    const a = analyzeCrt(samples);
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('motion');
    expect(Math.abs(a.seconds! - 2.8)).toBeLessThanOrEqual(0.3);
  });

  it('video too short', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 1.0, baselineSeconds: 0, holdSeconds: 1, afterSeconds: 1.5 }).samples);
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('too_short');
  });

  it('frame rate below 10 fps', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 2.0, fps: 8 }).samples);
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('low_fps');
  });

  it('saturated ROI', () => {
    const { samples } = syntheticCrtSamples({ crt: 2.0 });
    const a = analyzeCrt(samples.map((s) => ({ ...s, clipFrac: 0.5 })));
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('saturated');
  });

  it('too dark ROI', () => {
    const { samples } = syntheticCrtSamples({ crt: 2.0 });
    const dark = samples.map((s) => ({ ...s, r: s.r / 12, g: s.g / 12, b: s.b / 12, luma: (s.luma ?? 0) / 12 }));
    const a = analyzeCrt(dark);
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('too_dark');
  });

  it('almost no frames returns no value', () => {
    const a = analyzeCrt(syntheticCrtSamples({ crt: 2.0 }).samples.slice(0, 5));
    expect(a.seconds).toBeNull();
    expect(a.confidence).toBe('low');
  });
});

describe('degenerate input', () => {
  it('a static scene (no press at all) is reported as shallow blanching, not a number', () => {
    const samples = Array.from({ length: 300 }, (_, k) => ({ t: k / 30, r: 40, g: 38, b: 36, luma: 38, clipFrac: 0 }));
    const a = analyzeCrt(samples);
    expect(a.seconds).toBeNull();
    expect(a.confidence).toBe('low');
    expect(a.issues.map((q) => q.code)).toContain('shallow_blanching');
    expect(Number.isFinite(a.depth)).toBe(true);
  });
});
