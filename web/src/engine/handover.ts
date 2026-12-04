/**
 * Deterministic handover summary (Arabic / English) built ONLY from data up to the end of hour h.
 * Every number in the text is read from the patient series/labs/rules evaluation — nothing is invented.
 * Missing data is stated explicitly.
 */
import type { Obs } from '../contract';
import type { CrtObs, RulesEvaluation, RuleId } from './rules';
import { ageAtHour, lastKnown, lastObsInWindow, rangeNonNull } from './time';
import { agentName, agoText, fmtNee, fmtNum, fmtTrim, hoursText, joinList, type Lang } from './format';

export interface HandoverInput {
  id: string;
  age: number | null;
  sex: 'M' | 'F' | null;
  weightKg: number | null;
  admissionDx: string;
  vasoStartHour: number;
  h: number;
  map: readonly (number | null)[];
  nee: readonly (number | null)[];
  agents: readonly (readonly string[])[];
  uo: readonly (number | null)[];
  uoCharts6?: readonly (number | null)[];
  lactate: readonly Obs[];
  crt: readonly CrtObs[];
  rules: RulesEvaluation;
  risk: number | null;
  threshold: number;
  horizonHours: number;
}

const RULE_SHORT: Record<RuleId, { en: string; ar: string }> = {
  MAP_LOW: { en: 'MAP below target', ar: 'MAP أقل من الهدف' },
  NEE_RISING: { en: 'rising NEE', ar: 'ارتفاع NEE' },
  AGENT_ADDED: { en: 'agent added', ar: 'إضافة رافع وعائي' },
  UO_LOW: { en: 'low urine output', ar: 'انخفاض البول' },
  LACTATE_RISING: { en: 'rising lactate', ar: 'ارتفاع اللاكتات' },
  LACTATE_NOT_CLEARING: { en: 'lactate not clearing', ar: 'عدم انخفاض اللاكتات' },
  CRT_DELAYED: { en: 'delayed CRT', ar: 'تأخر CRT' },
  FLUID_ACCUM: { en: 'fluid accumulation', ar: 'تراكم السوائل' },
  DISCORDANT: { en: 'discordant pattern', ar: 'نمط متعارض' },
};
export const ruleShort = (id: RuleId, lang: Lang) => RULE_SHORT[id][lang];

interface AgentChange {
  agent: string;
  hour: number;
  kind: 'added' | 'stopped';
}

/** Agent starts/stops within (from, to]. */
export function agentChanges(agents: readonly (readonly string[])[], from: number, to: number): AgentChange[] {
  const out: AgentChange[] = [];
  for (let i = Math.max(1, from + 1); i <= Math.min(to, agents.length - 1); i++) {
    const prev = new Set(agents[i - 1] ?? []);
    const cur = new Set(agents[i] ?? []);
    for (const a of cur) if (!prev.has(a)) out.push({ agent: a, hour: i, kind: 'added' });
    for (const a of prev) if (!cur.has(a)) out.push({ agent: a, hour: i, kind: 'stopped' });
  }
  return out;
}

export function buildHandover(inp: HandoverInput, lang: Lang): string[] {
  const en = lang === 'en';
  const { h } = inp;
  const out: string[] = [];

  // 1. Context
  {
    const sex = inp.sex == null ? null : en ? inp.sex : inp.sex === 'M' ? 'ذكر' : 'أنثى';
    const bits = [
      inp.age != null ? (en ? `${inp.age} y` : `${inp.age} سنة`) : en ? 'age not recorded' : 'العمر غير مسجل',
      sex ?? (en ? 'sex not recorded' : 'الجنس غير مسجل'),
      inp.weightKg != null ? (en ? `${fmtTrim(inp.weightKg, 1)} kg` : `${fmtTrim(inp.weightKg, 1)} كغ`) : en ? 'weight not recorded' : 'الوزن غير مسجل',
    ];
    const vaso = !inp.nee.some((v) => v != null && v > 0)
      ? en
        ? 'no vasopressor documented'
        : 'لم يُوثَّق رافع وعائي'
      : h >= inp.vasoStartHour
        ? en
          ? `on vasopressors since hour ${inp.vasoStartHour} (${hoursText(h - inp.vasoStartHour + 1, 'en')})`
          : `على الرافعات الوعائية منذ الساعة ${inp.vasoStartHour} (${hoursText(h - inp.vasoStartHour + 1, 'ar')})`
        : en
          ? `vasopressors not yet started (first documented at hour ${inp.vasoStartHour})`
          : `لم تبدأ الرافعات الوعائية بعد (أول توثيق في الساعة ${inp.vasoStartHour})`;
    out.push(
      en
        ? `${inp.id} (${bits.join(', ')}; ${inp.admissionDx || 'admission diagnosis not recorded'}) — ICU hour ${h}, ${vaso}.`
        : `${inp.id} (${bits.join('، ')}؛ ${inp.admissionDx || 'تشخيص الدخول غير مسجل'}) — الساعة ${h} في العناية المركزة، ${vaso}.`,
    );
  }

  // 2. Vasopressor trend + MAP over the last 6 h
  {
    const from = Math.max(0, h - 6);
    const span = h - from;
    const neeNow = inp.nee[h] ?? null;
    const neeFrom = inp.nee[from] ?? null;
    const changes = agentChanges(inp.agents, from, h);
    const changeTxt = changes.length
      ? joinList(
          changes.map((c) =>
            en
              ? `${agentName(c.agent, 'en')} ${c.kind === 'added' ? 'added' : 'stopped'} at hour ${c.hour}`
              : `${c.kind === 'added' ? 'أُضيف' : 'أُوقف'} ${agentName(c.agent, 'ar')} في الساعة ${c.hour}`,
          ),
          lang,
        )
      : '';
    const windowTxt = span === 0 ? (en ? 'At this first hour' : 'في هذه الساعة الأولى') : en ? `Over the last ${hoursText(span, 'en')}` : `خلال آخر ${hoursText(span, 'ar')}`;
    let neeTxt: string;
    if (neeNow == null) {
      neeTxt = en ? 'NEE is not recorded for this hour' : 'الجرعة المكافئة للنورإبينفرين (NEE) غير مسجلة لهذه الساعة';
    } else if (span === 0 || neeFrom == null) {
      neeTxt = en
        ? `NEE is ${fmtNee(neeNow)} mcg/kg/min${span > 0 ? ` (value ${hoursText(span, 'en')} ago not recorded)` : ''}`
        : `الجرعة المكافئة للنورإبينفرين (NEE) ${fmtNee(neeNow)} ميكروغرام/كغ/دقيقة${span > 0 ? ` (القيمة قبل ${hoursText(span, 'ar')} غير مسجلة)` : ''}`;
    } else {
      const d = neeNow - neeFrom;
      if (d >= 0.01)
        neeTxt = en
          ? `NEE rose from ${fmtNee(neeFrom)} to ${fmtNee(neeNow)} mcg/kg/min`
          : `ارتفعت الجرعة المكافئة للنورإبينفرين (NEE) من ${fmtNee(neeFrom)} إلى ${fmtNee(neeNow)} ميكروغرام/كغ/دقيقة`;
      else if (d <= -0.01)
        neeTxt = en
          ? `NEE fell from ${fmtNee(neeFrom)} to ${fmtNee(neeNow)} mcg/kg/min`
          : `انخفضت الجرعة المكافئة للنورإبينفرين (NEE) من ${fmtNee(neeFrom)} إلى ${fmtNee(neeNow)} ميكروغرام/كغ/دقيقة`;
      else
        neeTxt = en
          ? `NEE was essentially unchanged (${fmtNee(neeFrom)} → ${fmtNee(neeNow)} mcg/kg/min)`
          : `بقيت الجرعة المكافئة للنورإبينفرين (NEE) شبه ثابتة (${fmtNee(neeFrom)} ← ${fmtNee(neeNow)} ميكروغرام/كغ/دقيقة)`;
    }
    if (changeTxt) neeTxt += ` (${changeTxt})`;
    const r = rangeNonNull(inp.map, from, h);
    const mapNow = inp.map[h] ?? null;
    let mapTxt: string;
    if (!r) mapTxt = en ? 'MAP was not recorded in this window' : 'لم يُسجَّل الضغط الشرياني المتوسط (MAP) في هذه الفترة';
    else {
      const rangeTxt = r.min === r.max ? (en ? `${fmtNum(r.min)} mmHg` : `${fmtNum(r.min)} ملم زئبق`) : en ? `${fmtNum(r.min)}–${fmtNum(r.max)} mmHg` : `بين ${fmtNum(r.min)} و${fmtNum(r.max)} ملم زئبق`;
      const nowTxt = mapNow != null ? (en ? `now ${fmtNum(mapNow)}` : `الحالي ${fmtNum(mapNow)}`) : en ? 'not recorded this hour' : 'غير مسجل في هذه الساعة';
      mapTxt = en ? `MAP ranged ${rangeTxt} (${nowTxt})` : `تراوح الضغط الشرياني المتوسط (MAP) ${rangeTxt} (${nowTxt})`;
    }
    out.push(en ? `${windowTxt} ${neeTxt}, while ${mapTxt}.` : `${windowTxt} ${neeTxt}، بينما ${mapTxt}.`);
  }

  // 3. Urine output (uo[h] = leak-free 6-h rolling rate known at the end of hour h)
  {
    const now = inp.uo[h] ?? null;
    const from = Math.max(0, h - 6);
    const before = h - from > 0 ? (inp.uo[from] ?? null) : null;
    const charts = inp.uoCharts6?.[h] ?? null;
    const chartsTxt =
      charts != null ? (en ? `; ${charts} urine chart${charts === 1 ? '' : 's'} in the last 6 h` : `؛ عدد تسجيلات البول خلال آخر 6 ساعات: ${charts}`) : '';
    if (now == null) {
      const lk = lastKnown(inp.uo, h);
      out.push(
        en
          ? `Urine output not charted in the last 6 h${lk ? ` (last rate ${fmtNum(lk.v, 2)} mL/kg/h at hour ${lk.at})` : ''}.`
          : `لم تُسجَّل كمية البول خلال آخر 6 ساعات${lk ? ` (آخر معدل ${fmtNum(lk.v, 2)} مل/كغ/ساعة في الساعة ${lk.at})` : ''}.`,
      );
    } else {
      let trend = '';
      if (before != null) {
        const d = now - before;
        trend =
          Math.abs(d) < 0.05
            ? en
              ? `, about the same as ${hoursText(h - from, 'en')} earlier (${fmtNum(before, 2)})`
              : `، وهو مماثل تقريبًا لما كان عليه قبل ${hoursText(h - from, 'ar')} (${fmtNum(before, 2)})`
            : en
              ? `, ${d < 0 ? 'down' : 'up'} from ${fmtNum(before, 2)} ${hoursText(h - from, 'en')} earlier`
              : `، ${d < 0 ? 'منخفضًا من' : 'مرتفعًا من'} ${fmtNum(before, 2)} قبل ${hoursText(h - from, 'ar')}`;
      }
      out.push(
        en
          ? `Urine output (6-h rolling rate) ${fmtNum(now, 2)} mL/kg/h${trend}${now < 0.5 ? ' — below 0.5' : ''}${chartsTxt}.`
          : `معدل كمية البول (متوسط متحرك لـ 6 ساعات) ${fmtNum(now, 2)} مل/كغ/ساعة${trend}${now < 0.5 ? ' — أقل من 0.5' : ''}${chartsTxt}.`,
      );
    }
  }

  // 4. Lactate + CRT (perfusion)
  {
    const parts: string[] = [];
    const recent = inp.rules.derived.lacLast;
    const anyLast = lastObsInWindow(inp.lactate, h, Infinity);
    if (recent) {
      let s = en
        ? `Lactate ${fmtNum(recent.v, 1)} mmol/L (${agoText(ageAtHour(recent.h, h), 'en')})`
        : `اللاكتات ${fmtNum(recent.v, 1)} ملمول/لتر (${agoText(ageAtHour(recent.h, h), 'ar')})`;
      const prev = inp.rules.derived.lacPrev;
      if (prev) {
        const dir = recent.v > prev.v ? (en ? 'up from' : 'مرتفعة من') : recent.v < prev.v ? (en ? 'down from' : 'منخفضة من') : en ? 'same as' : 'مماثلة لـ';
        s += en ? `, ${dir} ${fmtNum(prev.v, 1)} (${agoText(ageAtHour(prev.h, h), 'en')})` : `، ${dir} ${fmtNum(prev.v, 1)} (${agoText(ageAtHour(prev.h, h), 'ar')})`;
      } else s += en ? ', no earlier value 2–12 h before it to compare' : '، ولا توجد قيمة سابقة قبلها بـ 2–12 ساعة للمقارنة';
      parts.push(s);
    } else if (anyLast) {
      parts.push(
        en
          ? `No lactate in the last 8 h (last ${fmtNum(anyLast.v, 1)} mmol/L, ${agoText(ageAtHour(anyLast.h, h), 'en')})`
          : `لا توجد قيمة لاكتات خلال آخر 8 ساعات (آخر قيمة ${fmtNum(anyLast.v, 1)} ملمول/لتر، ${agoText(ageAtHour(anyLast.h, h), 'ar')})`,
      );
    } else parts.push(en ? 'No lactate measured so far in this stay' : 'لم تُقَس اللاكتات حتى الآن خلال هذه الإقامة');

    const c = inp.rules.derived.crtLast;
    if (c) {
      const val = c.v === '>2s' ? (en ? '> 2 s' : 'أكثر من ثانيتين') : c.v === '<2s' ? (en ? '< 2 s' : 'أقل من ثانيتين') : en ? 'normal' : 'طبيعي';
      const src = c.bedside
        ? en
          ? `bedside entry this session${c.seconds != null ? `, ${fmtNum(c.seconds, 1)} s` : ''}`
          : `قياس بجانب السرير في هذه الجلسة${c.seconds != null ? `، ${fmtNum(c.seconds, 1)} ث` : ''}`
        : en
          ? 'nursing'
          : 'ملاحظة تمريضية';
      parts.push(
        en
          ? `capillary refill ${val} (${src}, ${agoText(ageAtHour(c.h, h), 'en')})`
          : `زمن امتلاء الشعيرات (CRT) ${val} (${src}، ${agoText(ageAtHour(c.h, h), 'ar')})`,
      );
    } else parts.push(en ? 'no capillary refill documented in the last 8 h' : 'لم يُوثَّق زمن امتلاء الشعيرات (CRT) خلال آخر 8 ساعات');
    out.push(en ? `${parts.join('; ')}.` : `${parts.join('؛ ')}.`);
  }

  // 5. Model risk + rules priority
  {
    const thr = `${fmtTrim(inp.threshold * 100, 1)}%`;
    const riskTxt =
      inp.risk == null
        ? en
          ? 'Model risk not computed at this hour (not on vasopressors)'
          : 'لم يُحسب خطر النموذج في هذه الساعة (المريض ليس على رافعات وعائية)'
        : en
          ? `Model risk of vasopressor escalation within ${inp.horizonHours} h: ${Math.round(inp.risk * 100)}% (${inp.risk >= inp.threshold ? 'above' : 'below'} the ${thr} alert threshold)`
          : `خطر تصعيد الرافعات الوعائية خلال ${hoursText(inp.horizonHours, 'ar')} حسب النموذج: ${Math.round(inp.risk * 100)}% (${inp.risk >= inp.threshold ? 'أعلى من' : 'أقل من'} عتبة التنبيه ${thr})`;
    const p = inp.rules.priority;
    const fired = inp.rules.fired.map((id) => ruleShort(id, lang));
    const pName = en ? p : p === 'HIGH' ? 'عالية' : p === 'MODERATE' ? 'متوسطة' : 'منخفضة';
    let pTxt: string;
    if (p === 'LOW')
      pTxt = en
        ? `rules priority LOW — no rule-based reassessment trigger at this hour${fired.length ? ` (fired: ${joinList(fired, 'en')})` : ''}`
        : `أولوية القواعد منخفضة — لا يوجد محفز لإعادة التقييم في هذه الساعة${fired.length ? ` (القواعد المتحققة: ${joinList(fired, 'ar')})` : ''}`;
    else
      pTxt = en
        ? `rules priority ${pName} (${joinList(fired, 'en')}) — reassessment suggested`
        : `أولوية القواعد ${pName} (${joinList(fired, 'ar')}) — يُقترح إعادة التقييم`;
    const ne = (Object.values(inp.rules.results) as { status: string; id: RuleId }[]).filter((r) => r.status === 'not_evaluable' && r.id !== 'DISCORDANT').length;
    const neTxt = ne ? (en ? ` ${ne} rule${ne > 1 ? 's' : ''} not evaluable because of missing data.` : ` عدد القواعد غير القابلة للتقييم بسبب نقص البيانات: ${ne}.`) : '';
    out.push(en ? `${riskTxt}; ${pTxt}.${neTxt}` : `${riskTxt}؛ ${pTxt}.${neTxt}`);
  }
  return out;
}
