# PerfusionGuard transparent rules engine — reference specification (v1)

Implemented twice and parity-tested: Python (`pipeline/rules.py`, reference) and TypeScript (`web/src/engine/rules.ts`).
Evaluated at the END of hourly bin `h`, using only data with time < h+1 (never the future).

Inputs per hour (from PatientDetail.series / labs / crt): `map`, `nee`, `agents`, `uo`, `fluidBalanceCum`,
`labs.lactate` (sparse Obs, fractional hours), `crt` (sparse CatObs).
Settings: `mapLower` (default 65 mmHg; per-patient override, e.g. 60 for age >= 65 per SSC 2026). There is NO upper MAP bound in any rule.

Helper definitions
- `nee6 = nee[h-6]` (if h-6 < 0 or null -> rule not evaluable).
- `lacLast` = last lactate with t < h+1 and t >= h+1-8 (within 8 h); `lacPrev` = the latest lactate with t <= lacLast.t - 2 and t >= lacLast.t - 12.
- `crtLast` = last CRT with t < h+1 and t >= h+1-8.

Rules (id — condition — severity weight)
1. `MAP_LOW` — map[h] != null && map[h] < mapLower — 3
2. `NEE_RISING` — nee[h] != null && nee6 != null && (nee[h] - nee6) >= 0.02 && (nee6 == 0 || nee[h] / nee6 >= 1.25) — 2
3. `AGENT_ADDED` — count(agents[h]) > count(agents[h-6]) (h >= 6) — 2
4. `UO_LOW` — uo[h] != null && uo[h] < 0.5 — 1   (uo[h] is already the leak-free 6-h rolling rate known at the end of hour h)
5. `LACTATE_RISING` — lacLast && lacPrev && lacLast.v > 2 && lacLast.v >= lacPrev.v * 1.10 — 2
6. `LACTATE_NOT_CLEARING` — lacLast && lacPrev && lacLast.v > 2 && lacLast.v > lacPrev.v * 0.90 && !LACTATE_RISING — 1
7. `CRT_DELAYED` — crtLast && crtLast.v == ">2s" — 2
8. `FLUID_ACCUM` — fluidBalanceCum[h] != null && fluidBalanceCum[h] > 5000 && UO_LOW — 1 (display only, never a recommendation)

Composite (the headline "discordant" pattern — fixes the old upper-bound bug):
- `perfusionSignals` = count of {UO_LOW, LACTATE_RISING, LACTATE_NOT_CLEARING, CRT_DELAYED}
- `DISCORDANT` — map[h] != null && map[h] >= mapLower && (NEE_RISING || AGENT_ADDED) && perfusionSignals >= 1

Priority (per hour)
- `HIGH`: (MAP_LOW && (NEE_RISING || AGENT_ADDED)) || (DISCORDANT && perfusionSignals >= 2)
- `MODERATE`: DISCORDANT || MAP_LOW || (perfusionSignals >= 2)
- `LOW`: otherwise (this is a status, not an alert)
- Ranking score inside a priority = sum of severity weights of fired rules (ties -> higher NEE first).

Rule-based alert used as the evaluation baseline = priority in {HIGH, MODERATE}.

Missing data: a rule whose inputs are null is "not evaluable" — shown explicitly, never "not met".

Derived display metric (not a rule): pressure cost `mapPerNee = map[h] / nee[h]` when nee[h] > 0 (mmHg per mcg/kg/min). A falling value
means more drug is needed for the same pressure (vascular hyporesponsiveness; see MAP/NEQ literature).

NEE definition (mcg/kg/min, norepinephrine base): NE + epinephrine + phenylephrine/10 + dopamine/100 + vasopressin(U/min)*2.5.
