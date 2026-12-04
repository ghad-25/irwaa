/**
 * Persistence of manually entered patients: localStorage key 'pg.manualPatients.v1' (this browser only, never sent anywhere).
 * Every storage access is wrapped in try/catch: if storage is unavailable (sandboxed iframe, private mode, quota),
 * the app keeps working with an in-memory list for this page session and reports `persistent: false`.
 */
import { useSyncExternalStore } from 'react';
import { LAB_TYPES, emptyRow, type ManualCrt, type ManualLab, type ManualPatient, type ManualRow } from './types';

export const STORAGE_KEY = 'pg.manualPatients.v1';

interface State {
  patients: ManualPatient[];
  persistent: boolean;
  lastError: string | null;
}

let state: State = { patients: [], persistent: true, lastError: null };
let loaded = false;
const listeners = new Set<() => void>();

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const st = getStorage();
    if (!st) throw new Error('storage unavailable');
    const raw = st.getItem(STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as unknown;
      const ok = Array.isArray(arr) ? arr.map((x) => parsePatient(x)).filter((x): x is ManualPatient => x != null) : [];
      state = { ...state, patients: ok };
    }
  } catch (e) {
    state = { ...state, persistent: false, lastError: e instanceof Error ? e.message : String(e) };
  }
}

function persist() {
  try {
    const st = getStorage();
    if (!st) throw new Error('storage unavailable');
    st.setItem(STORAGE_KEY, JSON.stringify(state.patients));
    if (!state.persistent || state.lastError) state = { ...state, persistent: true, lastError: null };
  } catch (e) {
    state = { ...state, persistent: false, lastError: e instanceof Error ? e.message : String(e) };
  }
}

function emit() {
  listeners.forEach((l) => l());
}

function setPatients(patients: ManualPatient[]) {
  state = { ...state, patients };
  persist();
  emit();
}

export const manualStore = {
  getState(): State {
    load();
    return state;
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get(id: string): ManualPatient | null {
    load();
    return state.patients.find((p) => p.id === id) ?? null;
  },
  upsert(p: ManualPatient) {
    load();
    const now = new Date().toISOString();
    const q = { ...p, updatedAt: now };
    const i = state.patients.findIndex((x) => x.id === p.id);
    setPatients(i >= 0 ? state.patients.map((x, k) => (k === i ? q : x)) : [...state.patients, q]);
  },
  remove(id: string) {
    load();
    setPatients(state.patients.filter((p) => p.id !== id));
  },
  addCrt(id: string, o: ManualCrt) {
    const p = manualStore.get(id);
    if (p) manualStore.upsert({ ...p, crt: [...p.crt, o] });
  },
  setMapTarget(id: string, v: number) {
    const p = manualStore.get(id);
    if (p && p.mapTarget !== v) manualStore.upsert({ ...p, mapTarget: v });
  },
  /** test helper */
  _reset() {
    loaded = false;
    state = { patients: [], persistent: true, lastError: null };
  },
};

export function useManualPatients(): State {
  return useSyncExternalStore(manualStore.subscribe, manualStore.getState, manualStore.getState);
}

// ---------------- JSON import / export ----------------

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** Strict-ish structural parse of one manual patient (from storage or an imported file). Returns null when unusable. */
export function parsePatient(x: unknown): ManualPatient | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== 'string' || !/^U-[a-z0-9]{1,16}$/i.test(o.id) || !Array.isArray(o.rows)) return null;
  const rowKeys = Object.keys(emptyRow()) as (keyof ManualRow)[];
  const rows: ManualRow[] = o.rows.slice(0, 500).map((r) => {
    const rr = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const row = emptyRow();
    for (const k of rowKeys) (row as unknown as Record<string, number | null>)[k] = num(rr[k]);
    const cu = rr.copiedUo as Record<string, unknown> | undefined;
    if (cu && typeof cu === 'object') row.copiedUo = { uo: num(cu.uo), uo3: num(cu.uo3), uoCharts6: num(cu.uoCharts6) ?? 0 };
    return row;
  });
  const labs: ManualLab[] = (Array.isArray(o.labs) ? o.labs : [])
    .map((l) => l as Record<string, unknown>)
    .filter((l) => l && (LAB_TYPES as readonly string[]).includes(l.type as string) && num(l.h) != null && num(l.v) != null)
    .map((l) => ({ type: l.type as ManualLab['type'], h: l.h as number, v: l.v as number }));
  const crt: ManualCrt[] = (Array.isArray(o.crt) ? o.crt : [])
    .map((c) => c as Record<string, unknown>)
    .filter((c) => c && num(c.h) != null && (c.v === 'normal' || c.v === '<2s' || c.v === '>2s'))
    .map((c) => {
      const out: ManualCrt = { h: c.h as number, v: c.v as ManualCrt['v'] };
      if (num(c.seconds) != null) out.seconds = c.seconds as number;
      if (c.method === 'video' || c.method === 'manual' || c.method === 'clinical') out.method = c.method;
      return out;
    });
  const origin = o.origin && typeof o.origin === 'object' ? (o.origin as Record<string, unknown>) : null;
  return {
    version: 1,
    id: o.id,
    label: str(o.label, 60),
    age: num(o.age),
    sex: o.sex === 'M' || o.sex === 'F' ? o.sex : null,
    weightKg: num(o.weightKg),
    admissionDx: str(o.admissionDx, 200),
    sepsis: o.sepsis === true,
    mapTarget: num(o.mapTarget) ?? 65,
    rows,
    labs,
    crt,
    ...(origin && typeof origin.patientId === 'string' && num(origin.hours) != null ? { origin: { patientId: origin.patientId.slice(0, 40), hours: origin.hours as number } } : {}),
    createdAt: str(o.createdAt, 40) || new Date().toISOString(),
    updatedAt: str(o.updatedAt, 40) || new Date().toISOString(),
  };
}

export const EXPORT_FORMAT = 'perfusionguard.manualPatient.v1';

export function exportPatientJson(p: ManualPatient): string {
  return JSON.stringify({ format: EXPORT_FORMAT, patient: p }, null, 1);
}

/** Accepts the export envelope or a bare patient object. */
export function importPatientJson(text: string): { ok: true; patient: ManualPatient } | { ok: false; error: 'json' | 'format' } {
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return { ok: false, error: 'json' };
  }
  const o = x as Record<string, unknown> | null;
  const cand = o && typeof o === 'object' && o.format === EXPORT_FORMAT ? o.patient : o;
  const p = parsePatient(cand);
  return p ? { ok: true, patient: p } : { ok: false, error: 'format' };
}
