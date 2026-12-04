import { describe, expect, it } from 'vitest';
import { evaluateRules, priorityFromFired, type RulesInput } from '../src/engine/rules';

/** Build an input of n hours with defaults that fire nothing. */
function base(n = 12, over: Partial<RulesInput> = {}): RulesInput {
  return {
    map: Array(n).fill(70),
    nee: Array(n).fill(0.1),
    agents: Array.from({ length: n }, () => ['norepinephrine']),
    uo: Array(n).fill(1),
    fluidBalanceCum: Array(n).fill(1000),
    lactate: [],
    crt: [],
    ...over,
  };
}

describe('rules engine (RULES.md v1)', () => {
  it('quiet patient -> LOW, nothing fired, lactate/CRT not evaluable (not "not met")', () => {
    const e = evaluateRules(base(), 10);
    expect(e.fired).toEqual([]);
    expect(e.priority).toBe('LOW');
    expect(e.results.LACTATE_RISING.status).toBe('not_evaluable');
    expect(e.results.CRT_DELAYED.status).toBe('not_evaluable');
    expect(e.results.MAP_LOW.status).toBe('not_met');
  });

  it('NO upper MAP bound: very high MAP never fires MAP_LOW and still counts as "at/above target" for DISCORDANT', () => {
    const inp = base(12, { map: Array(12).fill(130), uo: Array(12).fill(0.2) });
    inp.nee = [...Array(6).fill(0.1), ...Array(6).fill(0.2)];
    const e = evaluateRules(inp, 11);
    expect(e.results.MAP_LOW.status).toBe('not_met');
    expect(e.fired).toContain('NEE_RISING');
    expect(e.fired).toContain('UO_LOW');
    expect(e.fired).toContain('DISCORDANT');
    expect(e.priority).toBe('MODERATE');
  });

  it('MAP_LOW with rising NEE -> HIGH', () => {
    const inp = base(12, { map: Array(12).fill(60) });
    inp.nee = [...Array(6).fill(0.1), ...Array(6).fill(0.13)];
    const e = evaluateRules(inp, 11);
    expect(e.fired).toEqual(['MAP_LOW', 'NEE_RISING']);
    expect(e.priority).toBe('HIGH');
    expect(e.score).toBe(5);
  });

  it('per-patient MAP target: 62 mmHg is LOW at 65 but not at 60', () => {
    const inp = base(8, { map: Array(8).fill(62) });
    expect(evaluateRules(inp, 7, { mapLower: 65 }).fired).toContain('MAP_LOW');
    expect(evaluateRules(inp, 7, { mapLower: 60 }).fired).not.toContain('MAP_LOW');
  });

  it('missing MAP -> MAP_LOW and DISCORDANT not evaluable, never "not met"', () => {
    const inp = base(8, { map: Array(8).fill(null) });
    const e = evaluateRules(inp, 7);
    expect(e.results.MAP_LOW.status).toBe('not_evaluable');
    expect(e.results.MAP_LOW.missing).toEqual(['map']);
    expect(e.results.DISCORDANT.status).toBe('not_evaluable');
  });

  it('NEE_RISING: threshold edges, NEE 6 h ago = 0, missing and h < 6', () => {
    const mk = (a: number | null, b: number | null) => {
      const nee = Array(7).fill(0.1);
      nee[0] = b;
      nee[6] = a;
      return evaluateRules(base(7, { nee }), 6).results.NEE_RISING.status;
    };
    expect(mk(0.125, 0.1)).toBe('met'); // +0.025, ratio 1.25
    expect(mk(0.119, 0.1)).toBe('not_met'); // ratio < 1.25
    expect(mk(0.5, 0.49)).toBe('not_met'); // abs < 0.02
    expect(mk(0.02, 0)).toBe('met'); // from 0
    expect(mk(0.019, 0)).toBe('not_met');
    expect(mk(null, 0.1)).toBe('not_evaluable');
    expect(mk(0.3, null)).toBe('not_evaluable');
    expect(evaluateRules(base(7), 5).results.NEE_RISING.status).toBe('not_evaluable');
  });

  it('AGENT_ADDED compares counts with 6 h earlier', () => {
    const agents = Array.from({ length: 8 }, (_, i) => (i >= 7 ? ['norepinephrine', 'vasopressin'] : ['norepinephrine']));
    expect(evaluateRules(base(8, { agents }), 7).fired).toContain('AGENT_ADDED');
    expect(evaluateRules(base(8, { agents }), 4).results.AGENT_ADDED.status).toBe('not_evaluable');
  });

  it('UO_LOW uses the 6-h rolling rate at h directly; null -> not evaluable', () => {
    const uo = [1, 1, 1, 0.6, 0.49, null];
    expect(evaluateRules(base(6, { uo }), 3).results.UO_LOW.status).toBe('not_met');
    expect(evaluateRules(base(6, { uo }), 4).results.UO_LOW.status).toBe('met');
    expect(evaluateRules(base(6, { uo: [...uo.slice(0, 4), 0.5, null] }), 4).results.UO_LOW.status).toBe('not_met');
    const e = evaluateRules(base(6, { uo }), 5);
    expect(e.results.UO_LOW.status).toBe('not_evaluable');
    expect(e.results.UO_LOW.missing).toEqual(['uo']);
  });

  it('lactate rising / not clearing / no previous / stale / future never used', () => {
    const at = (lactate: { h: number; v: number }[], h = 20) => evaluateRules(base(30, { lactate }), h);
    let e = at([{ h: 10, v: 2.5 }, { h: 18, v: 3.0 }]);
    expect(e.fired).toContain('LACTATE_RISING');
    expect(e.results.LACTATE_NOT_CLEARING.status).toBe('not_met');
    e = at([{ h: 10, v: 3.0 }, { h: 18, v: 2.9 }]);
    expect(e.fired).toEqual(['LACTATE_NOT_CLEARING']);
    e = at([{ h: 17, v: 3.0 }, { h: 18, v: 2.0 + 1 }]); // previous only 1 h earlier -> not usable
    expect(e.results.LACTATE_RISING.status).toBe('not_evaluable');
    expect(e.results.LACTATE_RISING.missing).toEqual(['lacPrev']);
    e = at([{ h: 2, v: 5 }, { h: 10, v: 6 }]); // > 8 h old at h=20
    expect(e.results.LACTATE_RISING.status).toBe('not_evaluable');
    e = at([{ h: 10, v: 1.0 }, { h: 18, v: 1.8 }]); // normal lactate: evaluably not met
    expect(e.results.LACTATE_RISING.status).toBe('not_met');
    e = at([{ h: 15, v: 2.5 }, { h: 21.0, v: 9 }]); // t >= h+1 is the future
    expect(e.derived.lacLast?.v).toBe(2.5);
    e = at([{ h: 15, v: 2.5 }, { h: 20.99, v: 9 }]); // inside current bin
    expect(e.derived.lacLast?.v).toBe(9);
  });

  it('CRT_DELAYED uses the last CRT within 8 h', () => {
    expect(evaluateRules(base(20, { crt: [{ h: 15, v: '>2s' }] }), 19).fired).toContain('CRT_DELAYED');
    expect(evaluateRules(base(20, { crt: [{ h: 15, v: '>2s' }, { h: 18, v: '<2s' }] }), 19).fired).not.toContain('CRT_DELAYED');
    expect(evaluateRules(base(30, { crt: [{ h: 15, v: '>2s' }] }), 25).results.CRT_DELAYED.status).toBe('not_evaluable');
  });

  it('FLUID_ACCUM needs balance > 5000 AND UO_LOW', () => {
    const e = evaluateRules(base(8, { uo: Array(8).fill(0.3), fluidBalanceCum: Array(8).fill(6000) }), 7);
    expect(e.fired).toEqual(['UO_LOW', 'FLUID_ACCUM']);
    expect(evaluateRules(base(8, { fluidBalanceCum: Array(8).fill(null) }), 7).results.FLUID_ACCUM.status).toBe('not_evaluable');
  });

  it('DISCORDANT with >= 2 perfusion signals -> HIGH', () => {
    const inp = base(12, { uo: Array(12).fill(0.2), crt: [{ h: 10, v: '>2s' }] });
    inp.nee = [...Array(6).fill(0.1), ...Array(6).fill(0.2)];
    const e = evaluateRules(inp, 11);
    expect(e.fired).toEqual(['NEE_RISING', 'UO_LOW', 'CRT_DELAYED', 'DISCORDANT']);
    expect(e.priority).toBe('HIGH');
  });

  it('two perfusion signals without vasopressor change -> MODERATE', () => {
    const e = evaluateRules(base(12, { uo: Array(12).fill(0.2), crt: [{ h: 10, v: '>2s' }] }), 11);
    expect(e.priority).toBe('MODERATE');
    expect(e.fired).not.toContain('DISCORDANT');
  });

  it('priorityFromFired agrees with the composite definition', () => {
    expect(priorityFromFired(['MAP_LOW', 'AGENT_ADDED'])).toBe('HIGH');
    expect(priorityFromFired(['MAP_LOW'])).toBe('MODERATE');
    expect(priorityFromFired(['UO_LOW', 'CRT_DELAYED'])).toBe('MODERATE');
    expect(priorityFromFired(['NEE_RISING', 'UO_LOW', 'DISCORDANT'])).toBe('MODERATE');
    expect(priorityFromFired(['UO_LOW'])).toBe('LOW');
  });
});
