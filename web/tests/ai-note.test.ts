/** AI note input: only data up to the current hour, compact, no invented values; host wrapper degrades to null. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModelFile, PatientDetail } from '../src/contract';
import { evaluateRules } from '../src/engine/rules';
import { rulesInputFor } from '../src/session';
import { buildNoteContext, buildNotePrompt } from '../src/ai/note';
import { asSampleError, getSample } from '../src/ai/claude';

const DATA = join(__dirname, '..', 'public', 'data');
const real = existsSync(join(DATA, 'cohort.json')) && !existsSync(join(DATA, '.fixture'));
const load = <T>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;

describe('claude.use wrapper', () => {
  it('resolves null without a host and never throws', async () => {
    expect(await getSample()).toBeNull();
  });
  it('normalises host errors', () => {
    expect(asSampleError({ code: 'rate_limited', message: 'slow down' })).toEqual({ code: 'rate_limited', message: 'slow down' });
    expect(asSampleError(new Error('x')).code).toBe('error');
  });
});

describe.skipIf(!real)('AI note context (real patient)', () => {
  const model = real ? load<ModelFile>('model.json') : (null as unknown as ModelFile);
  it('contains only data known at the end of hour h, the rules, the risk and the top-5 drivers', () => {
    const p = load<PatientDetail>('patients/M-39061571.json');
    const h = 20;
    const input = rulesInputFor(p);
    const ev = evaluateRules(input, h, { mapLower: 65 });
    const x = { p, h, ev, risk: p.model.risk[h], threshold: model.threshold.value, horizonHours: 6, featureLabels: model.featureLabels, crt: input.crt, mapLower: 65, handover: ['line 1'], lang: 'en' as const };
    const ctx = buildNoteContext(x);
    expect(ctx.currentIcuHour).toBe(h);
    expect(ctx.last12Hours.map((r) => r.hour)).toEqual(Array.from({ length: 12 }, (_, i) => h - 11 + i));
    for (const obs of Object.values(ctx.labsKnownByNow)) for (const o of obs) expect(o.hour).toBeLessThan(h + 1);
    for (const o of ctx.capillaryRefill) expect(o.hour).toBeLessThan(h + 1);
    expect(ctx.researchModel.topContributors.length).toBeLessThanOrEqual(5);
    expect(ctx.transparentRules.priority).toBe(ev.priority);
    expect(ctx.deterministicHandover).toEqual(['line 1']);
    const prompt = buildNotePrompt(x);
    expect(prompt).toContain('Use ONLY the data provided');
    expect(prompt).toContain('Missing data');
    expect(prompt).not.toMatch(/outcome|Expired|label/i); // no retrospective outcome is ever sent
    const ar = buildNotePrompt({ ...x, lang: 'ar' });
    expect(ar).toContain('البيانات الناقصة');
  });
});
