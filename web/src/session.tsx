/**
 * Session-only state (in memory, never persisted): per-patient MAP target and bedside CRT entries.
 */
import { createContext, useContext } from 'react';
import type { PatientDetail } from './contract';
import type { CrtObs, RulesInput } from './engine/rules';

export interface SessionState {
  mapLower: Record<string, number>;
  bedsideCrt: Record<string, CrtObs[]>;
  setMapLower: (id: string, v: number) => void;
  addBedsideCrt: (id: string, o: CrtObs) => void;
  removeBedsideCrt: (id: string, index: number) => void;
}
export const SessionContext = createContext<SessionState>({
  mapLower: {},
  bedsideCrt: {},
  setMapLower: () => {},
  addBedsideCrt: () => {},
  removeBedsideCrt: () => {},
});
export const useSession = () => useContext(SessionContext);

export const DEFAULT_MAP_LOWER = 65;

/** Rules input = dataset series + labs + nursing CRT + this session's bedside CRT entries. */
export function rulesInputFor(p: PatientDetail, bedside: CrtObs[] = []): RulesInput {
  return {
    map: p.series.map,
    nee: p.series.nee,
    agents: p.series.agents,
    uo: p.series.uo,
    fluidBalanceCum: p.series.fluidBalanceCum,
    lactate: p.labs.lactate,
    crt: [...p.crt, ...bedside],
  };
}

/** Shared, non-reactive UI hand-off: the ward's shift-clock offset, so a patient opened from the board starts at the same hour. */
export const shared = { wardOffset: 6 };
