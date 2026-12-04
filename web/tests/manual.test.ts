/**
 * Manual patients -> PatientDetail (src/manual/convert.ts).
 *  - "Start from a real case" copies a dataset patient exactly; the browser-recomputed series, features, rules and (for
 *    MIMIC patients, scored by the same final model) risk + SHAP must equal what the pipeline exported, for every hour.
 *  - Storage that throws, JSON export/import, validation.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Cohort, ModelFile, PatientDetail } from '../src/contract';
import { evaluateRules } from '../src/engine/rules';
import { rulesInputFor } from '../src/session';
import { fluidCumFromHourly, manualToDetail, netFromCumulative, prefillFromDataset } from '../src/manual/convert';
import { exportPatientJson, importPatientJson, manualStore, STORAGE_KEY } from '../src/manual/store';
import { parseCell, validateManual } from '../src/manual/validate';
import { emptyRow, type ManualPatient } from '../src/manual/types';

const DATA = join(__dirname, '..', 'public', 'data');
const real = existsSync(join(DATA, 'cohort.json')) && !existsSync(join(DATA, '.fixture'));
const load = <T>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;
const NOW = '2026-01-01T00:00:00.000Z';

describe.skipIf(!real)('start from a real case: browser recomputation == pipeline (real data)', () => {
  const cohort = real ? load<Cohort>('cohort.json') : ({ patients: [] } as unknown as Cohort);
  const model = real ? load<ModelFile>('model.json') : (null as unknown as ModelFile);

  it(`full-length copies of all ${cohort.patients.length} patients: series, features, rules (and risk for the final-model patients) identical`, () => {
    const bad: string[] = [];
    let hours = 0;
    let riskHours = 0;
    let riskExact = 0;
    let maxRiskD = 0;
    for (const s of cohort.patients) {
      const p = load<PatientDetail>(`patients/${s.id}.json`);
      const mp = prefillFromDataset(p, p.hours, 'U-test', NOW);
      const d = manualToDetail(mp, model, { contrib: false });
      for (const k of ['map', 'hr', 'spo2', 'rr', 'temp', 'gcs', 'nee', 'uo', 'uo3', 'uoCharts6', 'fluidBalanceCum'] as const)
        if (JSON.stringify(d.series[k]) !== JSON.stringify(p.series[k])) bad.push(`${p.id}: series.${k} differs`);
      if (JSON.stringify(d.series.agents) !== JSON.stringify(p.series.agents)) bad.push(`${p.id}: agents differ`);
      for (const k of Object.keys(p.labs) as (keyof PatientDetail['labs'])[]) if (JSON.stringify(d.labs[k]) !== JSON.stringify(p.labs[k])) bad.push(`${p.id}: labs.${k} differ`);
      if (JSON.stringify(d.crt) !== JSON.stringify(p.crt)) bad.push(`${p.id}: crt differs`);
      if (d.vasoStartHour !== p.vasoStartHour) bad.push(`${p.id}: vasoStartHour`);
      const inD = rulesInputFor(d);
      for (let h = 0; h < p.hours; h++) {
        hours++;
        if (JSON.stringify(d.model.features[h]) !== JSON.stringify(p.model.features[h])) bad.push(`${p.id} h${h}: features differ`);
        const e = evaluateRules(inD, h, { mapLower: 65 });
        if ([...e.fired, `P:${e.priority}`].join(',') !== p.rulesPy[h].join(',')) bad.push(`${p.id} h${h}: rules differ`);
        if ((d.model.risk[h] == null) !== (p.model.risk[h] == null)) bad.push(`${p.id} h${h}: eligibility differs`);
        if (p.model.modelId === 'final' && p.model.risk[h] != null) {
          riskHours++;
          const diff = Math.abs((d.model.risk[h] as number) - (p.model.risk[h] as number));
          maxRiskD = Math.max(maxRiskD, diff);
          if (diff === 0) riskExact++;
          if (diff > 1e-4 + 1e-9) bad.push(`${p.id} h${h}: risk ${d.model.risk[h]} vs ${p.model.risk[h]}`);
        }
      }
    }
    console.log(`[parity] manual copy: ${hours} patient-hours (series/features/rules identical: ${bad.length === 0}); final-model risk identical on ${riskExact}/${riskHours} hours, max |diff| ${maxRiskD.toExponential(2)}`);
    if (bad.length) console.error(bad.slice(0, 30).join('\n'));
    expect(bad).toEqual([]);
  });

  it('default demo case M-39061571, first 8 h: features, risk and SHAP top-6 == stored; then hours can be added', () => {
    const p = load<PatientDetail>('patients/M-39061571.json');
    const mp = prefillFromDataset(p, 8, 'U-demo', NOW);
    expect(mp.rows).toHaveLength(8);
    expect(mp.labs.every((l) => l.h < 8) && mp.crt.every((c) => c.h < 8)).toBe(true);
    const d = manualToDetail(mp, model);
    expect(d.hours).toBe(8);
    for (let h = 0; h < 8; h++) {
      expect(d.model.features[h]).toEqual(p.model.features[h]);
      expect(d.model.risk[h]).toBe(p.model.risk[h]);
      const a = d.model.contrib[h];
      const b = p.model.contrib[h];
      expect(a == null).toBe(b == null);
      if (a && b) {
        expect(a.map((c) => c.f)).toEqual(b.map((c) => c.f));
        a.forEach((c, k) => expect(Math.abs(c.c - b[k].c)).toBeLessThanOrEqual(1e-4 + 1e-9));
      }
    }
    // continue the case by hand: hour 8 with a higher dose and urine charted from hour 8 on
    const next = { ...mp, rows: [...mp.rows, { ...mp.rows[7], copiedUo: undefined, ne: 0.5, urineMl: 20 }, { ...mp.rows[7], copiedUo: undefined, ne: 0.6, urineMl: 15 }] };
    const d2 = manualToDetail(next, model);
    expect(d2.hours).toBe(10);
    expect(d2.series.nee[9]).toBeGreaterThan(0.5);
    expect(d2.series.uo3[9]).not.toBeNull(); // 2 charted hours cover >= half of the 3-h window
    expect(d2.model.risk[9]).not.toBeNull();
    expect(d2.model.contrib[9]).toHaveLength(6);
  });
});

describe('manual conversion helpers', () => {
  it('fluid: cumulative from hourly and back is exact', () => {
    const cum = fluidCumFromHourly([null, null, 500, -200.4, null, 1000.5]);
    expect(cum).toEqual([null, null, 500, 300, 300, 1300]);
    expect(fluidCumFromHourly(netFromCumulative([null, 1145, 5721, 5721, 6531]))).toEqual([null, 1145, 5721, 5721, 6531]);
  });

  it('JSON export -> import round trip gives the same patient; garbage is rejected', () => {
    const mp: ManualPatient = {
      version: 1, id: 'U-abc123', label: 'Bed 4', age: 70, sex: 'F', weightKg: 64, admissionDx: 'Septic shock', sepsis: true, mapTarget: 60,
      rows: [{ ...emptyRow(), map: 62, ne: 0.2, urineMl: 30 }, { ...emptyRow(), map: 66, ne: 0.25, vaso: 0.03, fluidMl: 400 }],
      labs: [{ type: 'lactate', h: 0.5, v: 3.1 }], crt: [{ h: 1.2, v: '>2s', method: 'clinical' }], createdAt: NOW, updatedAt: NOW,
    };
    const r = importPatientJson(exportPatientJson(mp));
    expect(r.ok && r.patient).toEqual(mp);
    expect(importPatientJson('{nope').ok).toBe(false);
    expect(importPatientJson('{"id":"x"}').ok).toBe(false);
  });

  it('validation flags implausible values and missing weight; parseCell accepts Arabic digits and comma decimals', () => {
    const mp: ManualPatient = {
      version: 1, id: 'U-v', label: '', age: 12, sex: null, weightKg: null, admissionDx: '', sepsis: false, mapTarget: 65,
      rows: [{ ...emptyRow(), map: 400, ne: 3, gcs: 7.5 }], labs: [{ type: 'lactate', h: 5, v: 2 }], crt: [{ h: -1, v: 'normal' }], createdAt: NOW, updatedAt: NOW,
    };
    const keys = validateManual(mp).map((i) => i.key).sort();
    expect(keys).toEqual(['age', 'crt:0', 'lab:0', 'row:0:gcs', 'row:0:map', 'row:0:ne', 'weightKg'].sort());
    expect(parseCell('٧٢')).toBe(72);
    expect(parseCell('0,15')).toBe(0.15);
    expect(parseCell('')).toBeNull();
    expect(Number.isNaN(parseCell('abc') as number)).toBe(true);
  });
});

describe('manual store survives broken storage', () => {
  const g = globalThis as unknown as { localStorage?: unknown };
  const saved = g.localStorage;
  afterEach(() => {
    g.localStorage = saved;
    manualStore._reset();
  });
  const mp = (id: string): ManualPatient => ({ version: 1, id, label: '', age: null, sex: null, weightKg: 70, admissionDx: '', sepsis: false, mapTarget: 65, rows: [emptyRow()], labs: [], crt: [], createdAt: NOW, updatedAt: NOW });

  it('throwing storage: works in memory and reports persistent=false', () => {
    g.localStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    manualStore._reset();
    expect(manualStore.getState().patients).toEqual([]);
    manualStore.upsert(mp('U-a1'));
    expect(manualStore.get('U-a1')?.id).toBe('U-a1');
    expect(manualStore.getState().persistent).toBe(false);
    manualStore.remove('U-a1');
    expect(manualStore.getState().patients).toEqual([]);
  });

  it('working storage: persists under the namespaced key and reloads; corrupt content is ignored', () => {
    const mem = new Map<string, string>();
    g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    manualStore._reset();
    manualStore.upsert(mp('U-b2'));
    expect(JSON.parse(mem.get(STORAGE_KEY)!)[0].id).toBe('U-b2');
    manualStore._reset();
    expect(manualStore.getState().patients.map((p) => p.id)).toEqual(['U-b2']);
    mem.set(STORAGE_KEY, '{corrupt');
    manualStore._reset();
    expect(manualStore.getState().patients).toEqual([]);
  });
});
