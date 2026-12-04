/** Cached manual-patient -> PatientDetail conversion (the store creates a new object on every change, so identity is the key). */
import type { ModelFile, PatientDetail } from '../contract';
import { manualToDetail } from './convert';
import type { ManualPatient } from './types';

const cache = new WeakMap<ManualPatient, { model: ModelFile; full?: PatientDetail; lite?: PatientDetail }>();

export function manualDetail(mp: ManualPatient, model: ModelFile, withContrib = true): PatientDetail {
  let e = cache.get(mp);
  if (!e || e.model !== model) {
    e = { model };
    cache.set(mp, e);
  }
  if (withContrib) return (e.full ??= manualToDetail(mp, model, { contrib: true }));
  return (e.lite ??= e.full ?? manualToDetail(mp, model, { contrib: false }));
}
