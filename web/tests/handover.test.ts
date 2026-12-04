import { describe, expect, it } from 'vitest';
import { buildHandover, agentChanges } from '../src/engine/handover';
import { evaluateRules, type RulesInput } from '../src/engine/rules';

const n = 32;
const inp: RulesInput = {
  map: Array.from({ length: n }, (_, i) => (i >= 25 ? 68 + (i % 5) : 72)),
  nee: Array.from({ length: n }, (_, i) => (i <= 25 ? 0.08 : i < 31 ? 0.12 : 0.21)),
  agents: Array.from({ length: n }, (_, i) => (i >= 31 ? ['norepinephrine', 'vasopressin'] : ['norepinephrine'])),
  uo: Array.from({ length: n }, (_, i) => (i >= 26 ? 0.3 : 0.8)),
  fluidBalanceCum: Array(n).fill(2000),
  lactate: [{ h: 23.5, v: 2.6 }, { h: 29.4, v: 3.4 }],
  crt: [],
};
const mk = (h: number, lang: 'en' | 'ar', risk: number | null = 0.47) =>
  buildHandover(
    { id: 'T-1', age: 67, sex: 'M', weightKg: 80, admissionDx: 'Sepsis, pulmonary', vasoStartHour: 12, h, ...inp, rules: evaluateRules(inp, h), risk, threshold: 0.3, horizonHours: 6 },
    lang,
  );

describe('handover templates', () => {
  it('builds 3–6 sentences from the data only (EN)', () => {
    const s = mk(31, 'en');
    expect(s.length).toBeGreaterThanOrEqual(3);
    expect(s.length).toBeLessThanOrEqual(6);
    const txt = s.join(' ');
    expect(txt).toContain('NEE rose from 0.08 to 0.21 mcg/kg/min');
    expect(txt).toContain('vasopressin added at hour 31');
    expect(txt).toContain('Lactate 3.4 mmol/L (3 h ago), up from 2.6 (9 h ago)');
    expect(txt).toContain('47% (above the 30% alert threshold)');
    expect(txt).toContain('no capillary refill documented in the last 8 h');
    expect(txt).toContain('Urine output (6-h rolling rate) 0.30 mL/kg/h, down from 0.80 6 h earlier — below 0.5');
  });
  it('states missing lactate explicitly', () => {
    const s = mk(40 - 1, 'en').join(' ');
    expect(s).toMatch(/No lactate in the last 8 h \(last 3\.4 mmol\/L/);
  });
  it('never uses future data', () => {
    const s = mk(20, 'en').join(' ');
    expect(s).toContain('No lactate measured so far');
    expect(s).not.toContain('3.4');
  });
  it('Arabic output uses Western digits and Arabic wording', () => {
    const s = mk(31, 'ar').join(' ');
    expect(s).toContain('الجرعة المكافئة للنورإبينفرين');
    expect(s).toContain('0.21');
    expect(s).not.toMatch(/[٠-٩]/);
  });
  it('agentChanges detects additions and stops', () => {
    expect(agentChanges([['a'], ['a', 'b'], ['b']], 0, 2)).toEqual([
      { agent: 'b', hour: 1, kind: 'added' },
      { agent: 'a', hour: 2, kind: 'stopped' },
    ]);
  });
});
