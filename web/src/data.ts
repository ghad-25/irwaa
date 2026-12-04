/** Data loading: everything is fetched from the relative path ./data/... (static files next to index.html). */
import { useEffect, useState } from 'react';
import type { Cohort, Metrics, ModelFile, Obs, PatientDetail } from './contract';

/** data/ward.json — compact per-hour board data exported by the pipeline (priority from the reference rules, mapLower 65, dataset CRT only). */
export interface WardFile {
  patients: {
    id: string;
    map: (number | null)[];
    nee: (number | null)[];
    uo: (number | null)[];
    risk: (number | null)[];
    pr: ('HIGH' | 'MODERATE' | 'LOW')[];
    score: number[];
    lactate: Obs[];
  }[];
}

const BASE = './data/';

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(BASE + path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

const cache = new Map<string, Promise<unknown>>();
function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = f();
    cache.set(key, p);
    p.catch(() => cache.delete(key)); // allow retry
  }
  return p;
}

export const loadCohort = () => once('cohort', () => getJson<Cohort>('cohort.json'));
export const loadModel = () => once('model', () => getJson<ModelFile>('model.json'));
export const loadMetrics = () => once('metrics', () => getJson<Metrics>('metrics.json'));
const resolvedPatients = new Map<string, PatientDetail>();
export const loadPatient = (id: string) =>
  once(`p:${id}`, async () => {
    const p = await getJson<PatientDetail>(`patients/${encodeURIComponent(id)}.json`);
    resolvedPatients.set(id, p);
    return p;
  });
/** Already-loaded patient detail, if any (synchronous). */
export const peekPatient = (id: string) => resolvedPatients.get(id) ?? null;
export const loadWard = () => once('ward', () => getJson<WardFile>('ward.json'));
export const isFixture = () =>
  once('fixture', async () => {
    try {
      const r = await fetch(BASE + '.fixture', { cache: 'no-cache' });
      return r.ok && (await r.text()).includes('FIXTURE');
    } catch {
      return false;
    }
  });

export type Async<T> = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ok'; data: T };

export function useAsync<T>(f: () => Promise<T>, deps: unknown[]): [Async<T>, () => void] {
  const [state, setState] = useState<Async<T>>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    f().then(
      (data) => alive && setState({ status: 'ok', data }),
      (e: unknown) => alive && setState({ status: 'error', error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return [state, () => setNonce((n) => n + 1)];
}

/**
 * Load many patient files with bounded concurrency into a module-level store (survives remounts and
 * React StrictMode double effects). Subscribers re-render with a fresh snapshot as files arrive.
 */
const pstore = {
  map: new Map<string, PatientDetail>(),
  snapshot: new Map<string, PatientDetail>(),
  failed: [] as string[],
  started: new Set<string>(),
  listeners: new Set<() => void>(),
  timer: 0 as number | 0,
};
function notifyPatients() {
  if (pstore.timer) return;
  pstore.timer = window.setTimeout(() => {
    pstore.timer = 0;
    pstore.snapshot = new Map(pstore.map);
    pstore.listeners.forEach((l) => l());
  }, 120);
}
function startPatientLoads(ids: string[], concurrency: number) {
  const queue = ids.filter((id) => !pstore.started.has(id));
  queue.forEach((id) => pstore.started.add(id));
  if (!queue.length) return;
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift()!;
      try {
        pstore.map.set(id, await loadPatient(id));
      } catch {
        pstore.failed = [...pstore.failed, id];
        pstore.started.delete(id); // allow a later retry
      }
      notifyPatients();
    }
  };
  for (let i = 0; i < concurrency; i++) void worker();
}

export function usePatients(ids: string[] | null, concurrency = 8): { loaded: Map<string, PatientDetail>; done: number; failed: string[] } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    pstore.listeners.add(l);
    if (ids) startPatientLoads(ids, concurrency);
    return () => {
      pstore.listeners.delete(l);
    };
  }, [ids, concurrency]);
  const loaded = pstore.snapshot;
  const failed = ids ? pstore.failed.filter((id) => ids.includes(id)) : [];
  const done = ids ? ids.filter((id) => loaded.has(id)).length + failed.length : 0;
  return { loaded, done, failed };
}

/** Route slug for a patient id: lowercase ASCII with hyphens (E-1035 -> e-1035). */
export const slugOf = (id: string) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
