/**
 * Norepinephrine-equivalent dose (NEE), exactly as the extraction pipeline computes it (eicu_extract.py / miiv_extract.py):
 *   per-agent doses rounded to 4 dp; NEE = round(NE + epinephrine + phenylephrine/10 + dopamine/100 + vasopressin(U/min) × 2.5, 4)
 *   (summed left to right in that order); agents = agents with dose > 0, in this canonical order.
 * Doses: mcg/kg/min, vasopressin U/min.
 */
import { pyRound } from './pyround';

export const AGENTS = ['norepinephrine', 'epinephrine', 'phenylephrine', 'dopamine', 'vasopressin'] as const;
export type Agent = (typeof AGENTS)[number];
export type Doses = Record<Agent, number>;

/** Pipeline plausibility caps (rows above these are treated as unit errors by the pipeline). */
export const DOSE_CAPS: Doses = { norepinephrine: 1.5, epinephrine: 1.0, phenylephrine: 10, dopamine: 25, vasopressin: 0.1 };

/** Round each dose to 4 dp; missing (null/blank) = 0 = not running. */
export function normDoses(d: Partial<Record<Agent, number | null>>): Doses {
  const out = {} as Doses;
  for (const a of AGENTS) {
    const v = d[a];
    out[a] = v == null || !Number.isFinite(v) ? 0.0 : pyRound(v, 4);
  }
  return out;
}

export function neeFromDoses(d: Doses): number {
  return pyRound(d.norepinephrine + d.epinephrine + d.phenylephrine / 10 + d.dopamine / 100 + d.vasopressin * 2.5, 4);
}

export function agentsFromDoses(d: Doses): Agent[] {
  return AGENTS.filter((a) => d[a] > 0);
}
