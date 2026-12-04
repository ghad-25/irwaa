/**
 * Input validation for manual entry: plausible physiological ranges. Dose caps and lab ranges are the pipeline's own
 * plausibility limits (eicu_extract.py), so a manually entered value is never outside what the model saw as valid data.
 */
import { DOSE_CAPS } from '../engine/nee';
import type { LabType, ManualPatient, ManualRow } from './types';

export interface Range {
  min: number;
  max: number;
  int?: boolean;
  unit: string;
}

export type RowField = Exclude<keyof ManualRow, 'copiedUo'>;

export const ROW_RANGES: Record<RowField, Range> = {
  map: { min: 20, max: 200, unit: 'mmHg' },
  hr: { min: 20, max: 250, unit: 'bpm' },
  spo2: { min: 50, max: 100, unit: '%' },
  rr: { min: 3, max: 70, unit: '/min' },
  temp: { min: 30, max: 43, unit: '°C' },
  gcs: { min: 3, max: 15, int: true, unit: '' },
  ne: { min: 0, max: DOSE_CAPS.norepinephrine, unit: 'mcg/kg/min' },
  epi: { min: 0, max: DOSE_CAPS.epinephrine, unit: 'mcg/kg/min' },
  phe: { min: 0, max: DOSE_CAPS.phenylephrine, unit: 'mcg/kg/min' },
  dopa: { min: 0, max: DOSE_CAPS.dopamine, unit: 'mcg/kg/min' },
  vaso: { min: 0, max: DOSE_CAPS.vasopressin, unit: 'U/min' },
  urineMl: { min: 0, max: 3000, unit: 'mL' },
  fluidMl: { min: -10000, max: 10000, unit: 'mL' },
};

/** Pipeline lab plausibility ranges (eicu_extract.py LABS). */
export const LAB_RANGES: Record<LabType, Range> = {
  lactate: { min: 0.2, max: 30, unit: 'mmol/L' },
  creatinine: { min: 0.1, max: 20, unit: 'mg/dL' },
  platelets: { min: 1, max: 2000, unit: '×10⁹/L' },
  bilirubin: { min: 0.05, max: 60, unit: 'mg/dL' },
  bicarbonate: { min: 3, max: 60, unit: 'mmol/L' },
  wbc: { min: 0.05, max: 200, unit: '×10⁹/L' },
  inr: { min: 0.5, max: 15, unit: '' },
  pao2: { min: 20, max: 700, unit: 'mmHg' },
  fio2: { min: 21, max: 100, unit: '%' },
};

export const DEMO_RANGES = {
  age: { min: 18, max: 110, int: true, unit: 'y' } as Range,
  weightKg: { min: 30, max: 250, unit: 'kg' } as Range,
  mapTarget: { min: 50, max: 90, unit: 'mmHg' } as Range,
};

export const MAX_HOURS = 240;

export interface Issue {
  /** 'label' | 'age' | 'weightKg' | 'mapTarget' | 'rows' | `row:${h}:${field}` | `lab:${i}` | `crt:${i}` */
  key: string;
  en: string;
  ar: string;
}

const fmt = (v: number) => String(v);

export function rangeIssue(key: string, v: number | null, r: Range, required = false): Issue | null {
  if (v == null) return required ? { key, en: 'Required', ar: 'مطلوب' } : null;
  if (!Number.isFinite(v)) return { key, en: 'Not a number', ar: 'ليس رقمًا' };
  if (r.int && !Number.isInteger(v)) return { key, en: 'Whole number', ar: 'عدد صحيح' };
  if (v < r.min || v > r.max)
    return { key, en: `Allowed ${fmt(r.min)}–${fmt(r.max)}${r.unit ? ' ' + r.unit : ''}`, ar: `المسموح ${fmt(r.min)}–${fmt(r.max)}${r.unit ? ' ' + r.unit : ''}` };
  return null;
}

/** Parse a text cell: '' -> null; accepts ',' as decimal separator and Arabic-Indic digits. NaN when not a number. */
export function parseCell(s: string): number | null {
  const t = s
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.')
    .replace(/[−–]/g, '-');
  if (t === '') return null;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
  return Number(t);
}

export function validateManual(p: ManualPatient): Issue[] {
  const out: Issue[] = [];
  const push = (i: Issue | null) => i && out.push(i);
  if (p.label.length > 40) out.push({ key: 'label', en: 'At most 40 characters', ar: '40 حرفًا كحد أقصى' });
  push(rangeIssue('age', p.age, DEMO_RANGES.age));
  push(rangeIssue('weightKg', p.weightKg, DEMO_RANGES.weightKg, true));
  push(rangeIssue('mapTarget', p.mapTarget, DEMO_RANGES.mapTarget, true));
  if (p.rows.length === 0) out.push({ key: 'rows', en: 'Add at least one hour', ar: 'أضف ساعة واحدة على الأقل' });
  if (p.rows.length > MAX_HOURS) out.push({ key: 'rows', en: `At most ${MAX_HOURS} hours`, ar: `${MAX_HOURS} ساعة كحد أقصى` });
  p.rows.forEach((r, h) => {
    for (const f of Object.keys(ROW_RANGES) as RowField[]) push(rangeIssue(`row:${h}:${f}`, r[f], ROW_RANGES[f]));
  });
  const n = p.rows.length;
  p.labs.forEach((l, i) => {
    const vi = rangeIssue(`lab:${i}`, l.v, LAB_RANGES[l.type], true);
    if (vi) out.push(vi);
    else if (!(l.h >= -24 && l.h < n))
      out.push({ key: `lab:${i}`, en: `Time must be between −24 and ${n} h (before the end of the last hour entered)`, ar: `يجب أن يكون الوقت بين −24 و${n} ساعة (قبل نهاية آخر ساعة مُدخلة)` });
  });
  p.crt.forEach((c, i) => {
    if (!(c.h >= 0 && c.h < n)) out.push({ key: `crt:${i}`, en: `Time must be between 0 and ${n} h`, ar: `يجب أن يكون الوقت بين 0 و${n} ساعة` });
  });
  return out;
}
