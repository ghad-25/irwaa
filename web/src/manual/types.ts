/**
 * Manually entered patients (typed in by the user, stored only in this browser).
 * They are converted in memory to the same shape as a dataset patient (contract PatientDetail) by convert.ts,
 * so the patient view, rules, model, SHAP and handover work on them unchanged.
 */
import type { CatObs } from '../contract';

export const LAB_TYPES = ['lactate', 'creatinine', 'platelets', 'bilirubin', 'bicarbonate', 'wbc', 'inr', 'pao2', 'fio2'] as const;
export type LabType = (typeof LAB_TYPES)[number];

/** One row per hour since ICU admission (row index = hour bin h = [h, h+1)). Blank = null = not recorded. */
export interface ManualRow {
  map: number | null; // mmHg
  hr: number | null; // bpm
  spo2: number | null; // %
  rr: number | null; // /min
  temp: number | null; // °C
  gcs: number | null; // 3–15
  ne: number | null; // norepinephrine mcg/kg/min (blank = not running)
  epi: number | null; // epinephrine mcg/kg/min
  phe: number | null; // phenylephrine mcg/kg/min
  dopa: number | null; // dopamine mcg/kg/min
  vaso: number | null; // vasopressin U/min
  urineMl: number | null; // urine volume charted for this hour (mL)
  fluidMl: number | null; // net fluid balance this hour (mL, intake − output); cumulative balance is derived
  /** Only on hours copied from a dataset patient ("start from a real case"): that patient's leak-free urine rates, used as-is
   *  (the raw urine charts are not part of the exported dataset, so they cannot be re-derived). */
  copiedUo?: { uo: number | null; uo3: number | null; uoCharts6: number };
}

export interface ManualLab {
  type: LabType;
  h: number; // hours since ICU admission (decimal allowed; negative = before admission, down to −24 h)
  v: number;
}

export interface ManualCrt extends CatObs {
  seconds?: number;
  method?: 'video' | 'manual' | 'clinical';
}

export interface ManualPatient {
  version: 1;
  id: string; // "U-xxxxxx"
  label: string; // bed / free-text label (no names or identifiers)
  age: number | null;
  sex: 'M' | 'F' | null;
  weightKg: number | null;
  admissionDx: string;
  sepsis: boolean;
  mapTarget: number; // lower MAP target for the rules (default 65)
  rows: ManualRow[];
  labs: ManualLab[];
  crt: ManualCrt[];
  /** "Start from a real case": the dataset patient and number of hours copied */
  origin?: { patientId: string; hours: number };
  createdAt: string;
  updatedAt: string;
}

export const emptyRow = (): ManualRow => ({
  map: null, hr: null, spo2: null, rr: null, temp: null, gcs: null,
  ne: null, epi: null, phe: null, dopa: null, vaso: null, urineMl: null, fluidMl: null,
});

export const isManualId = (id: string) => /^U-[a-z0-9]+$/i.test(id);
