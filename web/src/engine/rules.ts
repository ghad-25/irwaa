/**
 * PerfusionGuard transparent rules engine — TypeScript implementation of contract/RULES.md (v1).
 * Evaluated at the END of hourly bin h using only data with time < h+1.
 * There is NO upper MAP bound in any rule.
 * A rule whose inputs are missing is "not_evaluable" — never "not_met".
 */
import type { CatObs, Obs } from '../contract';
import { latestBetween, lastObsInWindow } from './time';

export type RuleId =
  | 'MAP_LOW'
  | 'NEE_RISING'
  | 'AGENT_ADDED'
  | 'UO_LOW'
  | 'LACTATE_RISING'
  | 'LACTATE_NOT_CLEARING'
  | 'CRT_DELAYED'
  | 'FLUID_ACCUM'
  | 'DISCORDANT';

export type RuleStatus = 'met' | 'not_met' | 'not_evaluable';
export type Priority = 'HIGH' | 'MODERATE' | 'LOW';

/** Bedside / session CRT observations carry extra provenance; nursing ones are plain CatObs. */
export interface CrtObs extends CatObs {
  bedside?: boolean;
  seconds?: number;
  confidence?: 'high' | 'low';
  method?: 'video' | 'manual';
}

export interface RulesInput {
  map: readonly (number | null)[];
  nee: readonly (number | null)[];
  agents: readonly (readonly string[])[];
  uo: readonly (number | null)[];
  fluidBalanceCum: readonly (number | null)[];
  lactate: readonly Obs[];
  crt: readonly CrtObs[];
}

export interface RuleSettings {
  mapLower: number;
}
export const DEFAULT_SETTINGS: RuleSettings = { mapLower: 65 };

/** One input value shown next to a rule (with its time so the clinician can judge freshness). */
export interface RuleInputValue {
  key:
    | 'map'
    | 'mapLower'
    | 'nee'
    | 'nee6'
    | 'agents'
    | 'agents6'
    | 'uo'
    | 'lacLast'
    | 'lacPrev'
    | 'crtLast'
    | 'fluidBalanceCum'
    | 'perfusionSignals';
  value: number | string | string[] | null;
  /** time (hours since ICU admit) the value refers to; for hourly series = bin index */
  t?: number;
  bedside?: boolean;
}

export interface RuleResult {
  id: RuleId;
  status: RuleStatus;
  weight: number;
  inputs: RuleInputValue[];
  /** human-readable keys of the missing inputs when not evaluable */
  missing: string[];
}

export interface RulesEvaluation {
  hour: number;
  results: Record<RuleId, RuleResult>;
  fired: RuleId[]; // in canonical order, includes DISCORDANT when met
  perfusionSignals: number;
  priority: Priority;
  score: number; // sum of severity weights of fired rules
  derived: {
    nee6: number | null;
    uo: number | null;
    lacLast: Obs | null;
    lacPrev: Obs | null;
    crtLast: CrtObs | null;
    mapPerNee: number | null;
  };
}

export interface RuleDef {
  id: RuleId;
  weight: number;
  en: { name: string; condition: string };
  ar: { name: string; condition: string };
}

/** Canonical rule definitions (also rendered on the Methods page). */
export const RULE_DEFS: RuleDef[] = [
  {
    id: 'MAP_LOW',
    weight: 3,
    en: { name: 'MAP below target', condition: 'MAP this hour < lower MAP target (default 65 mmHg). No upper bound.' },
    ar: { name: 'الضغط الشرياني المتوسط أقل من الهدف', condition: 'قيمة MAP في هذه الساعة أقل من الحد الأدنى المستهدف (الافتراضي 65 ملم زئبق). لا يوجد حد أعلى.' },
  },
  {
    id: 'NEE_RISING',
    weight: 2,
    en: { name: 'Vasopressor dose rising', condition: 'NEE now − NEE 6 h ago ≥ 0.02 mcg/kg/min AND (NEE 6 h ago = 0 OR ratio ≥ 1.25).' },
    ar: { name: 'ارتفاع جرعة الرافع الوعائي', condition: 'الفرق بين NEE الآن وقبل 6 ساعات ≥ 0.02 ميكروغرام/كغ/دقيقة، و(NEE قبل 6 ساعات = 0 أو النسبة ≥ 1.25).' },
  },
  {
    id: 'AGENT_ADDED',
    weight: 2,
    en: { name: 'Vasopressor agent added', condition: 'Number of vasopressor agents now > number 6 h ago.' },
    ar: { name: 'إضافة رافع وعائي جديد', condition: 'عدد الرافعات الوعائية الآن أكبر من عددها قبل 6 ساعات.' },
  },
  {
    id: 'UO_LOW',
    weight: 1,
    en: { name: 'Low urine output', condition: 'Urine output, 6-h rolling rate known at this hour, < 0.5 mL/kg/h.' },
    ar: { name: 'انخفاض كمية البول', condition: 'معدل كمية البول المتحرك لآخر 6 ساعات (المعروف في هذه الساعة) أقل من 0.5 مل/كغ/ساعة.' },
  },
  {
    id: 'LACTATE_RISING',
    weight: 2,
    en: { name: 'Lactate rising', condition: 'Last lactate (≤ 8 h old) > 2 mmol/L and ≥ 110% of the previous value taken 2–12 h earlier.' },
    ar: { name: 'ارتفاع اللاكتات', condition: 'آخر قيمة لاكتات (خلال 8 ساعات) أعلى من 2 ملمول/لتر وتساوي 110% أو أكثر من القيمة السابقة المقاسة قبلها بـ 2–12 ساعة.' },
  },
  {
    id: 'LACTATE_NOT_CLEARING',
    weight: 1,
    en: { name: 'Lactate not clearing', condition: 'Last lactate > 2 mmol/L and > 90% of the previous value (cleared < 10%), not already rising.' },
    ar: { name: 'عدم انخفاض اللاكتات', condition: 'آخر قيمة لاكتات أعلى من 2 ملمول/لتر وأكبر من 90% من القيمة السابقة (انخفاض أقل من 10%)، دون أن تكون مرتفعة أصلاً.' },
  },
  {
    id: 'CRT_DELAYED',
    weight: 2,
    en: { name: 'Delayed capillary refill', condition: 'Last capillary refill observation (≤ 8 h old) is > 2 s.' },
    ar: { name: 'تأخر زمن امتلاء الشعيرات (CRT)', condition: 'آخر ملاحظة لزمن امتلاء الشعيرات (خلال 8 ساعات) أكثر من ثانيتين.' },
  },
  {
    id: 'FLUID_ACCUM',
    weight: 1,
    en: { name: 'Fluid accumulation with low urine output', condition: 'Cumulative net fluid balance > 5000 mL AND low urine output. Display only — never a recommendation.' },
    ar: { name: 'تراكم السوائل مع انخفاض البول', condition: 'صافي توازن السوائل التراكمي أكبر من 5000 مل مع انخفاض كمية البول. للعرض فقط — ليس توصية علاجية.' },
  },
  {
    id: 'DISCORDANT',
    weight: 0,
    en: {
      name: 'Discordant pattern (composite)',
      condition: 'MAP at or above target AND (vasopressor dose rising OR agent added) AND ≥ 1 hypoperfusion signal (urine, lactate, CRT).',
    },
    ar: {
      name: 'نمط متعارض (مركّب)',
      condition: 'الضغط الشرياني المتوسط عند الهدف أو أعلى، مع (ارتفاع جرعة الرافع الوعائي أو إضافة رافع جديد)، ووجود علامة واحدة على الأقل لنقص التروية (البول، اللاكتات، CRT).',
    },
  },
];

export const RULE_WEIGHTS: Record<RuleId, number> = Object.fromEntries(RULE_DEFS.map((r) => [r.id, r.weight])) as Record<RuleId, number>;
export const RULE_ORDER: RuleId[] = RULE_DEFS.map((r) => r.id);
const PERFUSION: RuleId[] = ['UO_LOW', 'LACTATE_RISING', 'LACTATE_NOT_CLEARING', 'CRT_DELAYED'];

const at = <T>(arr: readonly T[], i: number): T | null => (i >= 0 && i < arr.length ? (arr[i] ?? null) : null);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Evaluate all rules at the end of hour h. */
export function evaluateRules(input: RulesInput, h: number, settings: RuleSettings = DEFAULT_SETTINGS): RulesEvaluation {
  const { mapLower } = settings;
  const res = {} as Record<RuleId, RuleResult>;
  const mk = (id: RuleId, status: RuleStatus, inputs: RuleInputValue[], missing: string[] = []): RuleResult => ({
    id,
    status,
    weight: RULE_WEIGHTS[id],
    inputs,
    missing: status === 'not_evaluable' ? missing : [],
  });

  // ---- inputs
  const map = at(input.map, h);
  const nee = at(input.nee, h);
  const nee6 = h - 6 >= 0 ? at(input.nee, h - 6) : null;
  const agentsNow = at(input.agents, h) ?? [];
  const agents6 = h >= 6 ? at(input.agents, h - 6) : null;
  const uoNow = at(input.uo, h);
  const lacLast = lastObsInWindow(input.lactate, h, 8);
  const lacPrev = lacLast ? latestBetween(input.lactate, lacLast.h - 12, lacLast.h - 2) : null;
  const crtLast = lastObsInWindow(input.crt, h, 8);
  const fb = at(input.fluidBalanceCum, h);

  // 1. MAP_LOW
  {
    const inputs: RuleInputValue[] = [
      { key: 'map', value: isNum(map) ? map : null, t: h },
      { key: 'mapLower', value: mapLower },
    ];
    res.MAP_LOW = isNum(map) ? mk('MAP_LOW', map < mapLower ? 'met' : 'not_met', inputs) : mk('MAP_LOW', 'not_evaluable', inputs, ['map']);
  }

  // 2. NEE_RISING
  {
    const inputs: RuleInputValue[] = [
      { key: 'nee', value: isNum(nee) ? nee : null, t: h },
      { key: 'nee6', value: isNum(nee6) ? nee6 : null, t: h - 6 },
    ];
    const missing: string[] = [];
    if (!isNum(nee)) missing.push('nee');
    if (!isNum(nee6)) missing.push(h - 6 < 0 ? 'nee6_before_admission' : 'nee6');
    if (missing.length) res.NEE_RISING = mk('NEE_RISING', 'not_evaluable', inputs, missing);
    else {
      const a = nee as number;
      const b = nee6 as number;
      const met = a - b >= 0.02 && (b === 0 || a / b >= 1.25);
      res.NEE_RISING = mk('NEE_RISING', met ? 'met' : 'not_met', inputs);
    }
  }

  // 3. AGENT_ADDED
  {
    const inputs: RuleInputValue[] = [
      { key: 'agents', value: [...agentsNow], t: h },
      { key: 'agents6', value: agents6 ? [...agents6] : null, t: h - 6 },
    ];
    if (h < 6 || !agents6) res.AGENT_ADDED = mk('AGENT_ADDED', 'not_evaluable', inputs, ['agents6_before_admission']);
    else res.AGENT_ADDED = mk('AGENT_ADDED', agentsNow.length > agents6.length ? 'met' : 'not_met', inputs);
  }

  // 4. UO_LOW — uo[h] is already the leak-free 6-h rolling urine rate known at the end of hour h
  {
    const inputs: RuleInputValue[] = [{ key: 'uo', value: isNum(uoNow) ? uoNow : null, t: h }];
    res.UO_LOW = isNum(uoNow) ? mk('UO_LOW', uoNow < 0.5 ? 'met' : 'not_met', inputs) : mk('UO_LOW', 'not_evaluable', inputs, ['uo']);
  }

  // 5/6. LACTATE_RISING / LACTATE_NOT_CLEARING
  {
    const inputs: RuleInputValue[] = [
      { key: 'lacLast', value: lacLast ? lacLast.v : null, t: lacLast?.h },
      { key: 'lacPrev', value: lacPrev ? lacPrev.v : null, t: lacPrev?.h },
    ];
    if (!lacLast) {
      res.LACTATE_RISING = mk('LACTATE_RISING', 'not_evaluable', inputs, ['lacLast']);
      res.LACTATE_NOT_CLEARING = mk('LACTATE_NOT_CLEARING', 'not_evaluable', inputs, ['lacLast']);
    } else if (!(lacLast.v > 2)) {
      // last lactate is not elevated: both rules are evaluably not met regardless of the trend
      res.LACTATE_RISING = mk('LACTATE_RISING', 'not_met', inputs);
      res.LACTATE_NOT_CLEARING = mk('LACTATE_NOT_CLEARING', 'not_met', inputs);
    } else if (!lacPrev) {
      res.LACTATE_RISING = mk('LACTATE_RISING', 'not_evaluable', inputs, ['lacPrev']);
      res.LACTATE_NOT_CLEARING = mk('LACTATE_NOT_CLEARING', 'not_evaluable', inputs, ['lacPrev']);
    } else {
      const rising = lacLast.v >= lacPrev.v * 1.1;
      const notClearing = lacLast.v > lacPrev.v * 0.9 && !rising;
      res.LACTATE_RISING = mk('LACTATE_RISING', rising ? 'met' : 'not_met', inputs);
      res.LACTATE_NOT_CLEARING = mk('LACTATE_NOT_CLEARING', notClearing ? 'met' : 'not_met', inputs);
    }
  }

  // 7. CRT_DELAYED
  {
    const inputs: RuleInputValue[] = [{ key: 'crtLast', value: crtLast ? crtLast.v : null, t: crtLast?.h, bedside: crtLast?.bedside }];
    res.CRT_DELAYED = crtLast ? mk('CRT_DELAYED', crtLast.v === '>2s' ? 'met' : 'not_met', inputs) : mk('CRT_DELAYED', 'not_evaluable', inputs, ['crtLast']);
  }

  // 8. FLUID_ACCUM
  {
    const inputs: RuleInputValue[] = [
      { key: 'fluidBalanceCum', value: isNum(fb) ? fb : null, t: h },
      { key: 'uo', value: isNum(uoNow) ? uoNow : null, t: h },
    ];
    if (!isNum(fb)) res.FLUID_ACCUM = mk('FLUID_ACCUM', 'not_evaluable', inputs, ['fluidBalanceCum']);
    else if (!(fb > 5000)) res.FLUID_ACCUM = mk('FLUID_ACCUM', 'not_met', inputs);
    else if (res.UO_LOW.status === 'not_evaluable') res.FLUID_ACCUM = mk('FLUID_ACCUM', 'not_evaluable', inputs, ['uo']);
    else res.FLUID_ACCUM = mk('FLUID_ACCUM', res.UO_LOW.status === 'met' ? 'met' : 'not_met', inputs);
  }

  // Composite
  const met = (id: RuleId) => res[id].status === 'met';
  const perfusionSignals = PERFUSION.filter(met).length;
  const vasoUp = met('NEE_RISING') || met('AGENT_ADDED');
  {
    const inputs: RuleInputValue[] = [
      { key: 'map', value: isNum(map) ? map : null, t: h },
      { key: 'mapLower', value: mapLower },
      { key: 'perfusionSignals', value: perfusionSignals },
    ];
    const discordant = isNum(map) && map >= mapLower && vasoUp && perfusionSignals >= 1;
    let status: RuleStatus;
    const missing: string[] = [];
    if (discordant) status = 'met';
    else if (!isNum(map)) {
      status = 'not_evaluable';
      missing.push('map');
    } else if (map < mapLower) status = 'not_met';
    else if (!vasoUp && res.NEE_RISING.status === 'not_evaluable' && res.AGENT_ADDED.status === 'not_evaluable') {
      status = 'not_evaluable';
      missing.push('vasopressor_trend');
    } else if (vasoUp && perfusionSignals === 0 && PERFUSION.every((id) => res[id].status === 'not_evaluable')) {
      status = 'not_evaluable';
      missing.push('perfusion_signals');
    } else status = 'not_met';
    res.DISCORDANT = mk('DISCORDANT', status, inputs, missing);
  }

  const fired = RULE_ORDER.filter(met);
  const priority = priorityFromFired(fired, perfusionSignals);
  const score = fired.reduce((s, id) => s + RULE_WEIGHTS[id], 0);

  return {
    hour: h,
    results: res,
    fired,
    perfusionSignals,
    priority,
    score,
    derived: {
      nee6: isNum(nee6) ? nee6 : null,
      uo: isNum(uoNow) ? uoNow : null,
      lacLast,
      lacPrev,
      crtLast,
      mapPerNee: isNum(map) && isNum(nee) && nee > 0 ? map / nee : null,
    },
  };
}

/** Priority from the set of fired ids (DISCORDANT must be in the set if it fired). */
export function priorityFromFired(fired: readonly string[], perfusionSignals?: number): Priority {
  const s = new Set(fired);
  const p = perfusionSignals ?? PERFUSION.filter((id) => s.has(id)).length;
  const vasoUp = s.has('NEE_RISING') || s.has('AGENT_ADDED');
  if ((s.has('MAP_LOW') && vasoUp) || (s.has('DISCORDANT') && p >= 2)) return 'HIGH';
  if (s.has('DISCORDANT') || s.has('MAP_LOW') || p >= 2) return 'MODERATE';
  return 'LOW';
}

export const PRIORITY_RANK: Record<Priority, number> = { HIGH: 2, MODERATE: 1, LOW: 0 };
