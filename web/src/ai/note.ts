/**
 * Builds the compact, factual input for the optional AI clinical-note draft. Pure functions (tested):
 * only data up to the end of the current replay hour h is included; nothing is estimated or filled in.
 */
import type { ModelFile, PatientDetail } from '../contract';
import type { CrtObs, RulesEvaluation } from '../engine/rules';
import { RULE_DEFS } from '../engine/rules';
import type { Lang } from '../engine/format';
import { LAB_TYPES } from '../manual/types';

export interface NoteInput {
  p: PatientDetail;
  h: number;
  ev: RulesEvaluation;
  risk: number | null;
  threshold: number;
  horizonHours: number;
  featureLabels: ModelFile['featureLabels'];
  crt: readonly CrtObs[];
  mapLower: number;
  handover: readonly string[];
  lang: Lang;
}

const r = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));

export function buildNoteContext(x: NoteInput) {
  const { p, h, ev, lang } = x;
  const L = lang === 'en' ? 'en' : 'ar';
  const from = Math.max(0, h - 11);
  const last12h = [];
  for (let i = from; i <= h; i++)
    last12h.push({
      hour: i,
      map: p.series.map[i] ?? null,
      hr: p.series.hr[i] ?? null,
      nee: r(p.series.nee[i], 3),
      agents: p.series.agents[i] ?? [],
      urineRate6h_mLkgh: p.series.uo[i] ?? null,
      fluidBalanceCum_mL: p.series.fluidBalanceCum[i] ?? null,
    });
  const known = <T extends { h: number }>(o: readonly T[]) => o.filter((v) => v.h < h + 1);
  const labs: Record<string, { hour: number; value: number }[]> = {};
  for (const t of LAB_TYPES) {
    const k = known(p.labs[t] ?? []).slice(-3);
    if (k.length) labs[t] = k.map((o) => ({ hour: o.h, value: o.v }));
  }
  const crt = known(x.crt)
    .slice()
    .sort((a, b) => a.h - b.h)
    .slice(-3)
    .map((o) => ({ hour: o.h, result: o.v === '>2s' ? 'delayed (>2 s)' : 'normal', ...(o.seconds != null ? { seconds: r(o.seconds, 1) } : {}) }));
  const name = (id: string) => RULE_DEFS.find((d) => d.id === id)?.[L].name ?? id;
  const contrib = (p.model.contrib[h] ?? []).slice(0, 5).map((c) => {
    const lab = x.featureLabels[c.f];
    return { feature: lab ? lab[L] : c.f, value: c.x, unit: lab?.unit || null, shapLogOdds: r(c.c, 3), effect: c.c >= 0 ? 'raises risk' : 'lowers risk' };
  });
  const missing: string[] = [];
  if (p.series.map[h] == null) missing.push('MAP this hour');
  if (p.series.uo[h] == null) missing.push('urine output rate (fewer than 3 h charted in the last 6 h)');
  if (!known(p.labs.lactate).some((o) => o.h >= h + 1 - 8)) missing.push('lactate in the last 8 h');
  if (!known(x.crt).some((o) => o.h >= h + 1 - 8)) missing.push('capillary refill in the last 8 h');
  if (p.series.fluidBalanceCum[h] == null) missing.push('fluid balance');
  for (const d of RULE_DEFS) if (ev.results[d.id].status === 'not_evaluable') missing.push(`rule not evaluable: ${d.en.name}`);
  const manual = p.split === 'manual';
  return {
    patient: {
      ref: manual ? p.label || p.id : p.id,
      dataSource: manual ? 'entered manually by the user' : `${p.source} (de-identified research data)`,
      age: p.age,
      sex: p.sex,
      weightKg: p.weightKg,
      admissionDiagnosis: p.admissionDx || null,
      sepsis: p.sepsis,
    },
    currentIcuHour: h,
    hoursOnVasopressors: h >= p.vasoStartHour ? h - p.vasoStartHour : null,
    mapTarget_mmHg: x.mapLower,
    last12Hours: last12h,
    labsKnownByNow: labs,
    capillaryRefill: crt,
    transparentRules: {
      priority: ev.priority,
      fired: ev.fired.map(name),
      hypoperfusionSignals: ev.perfusionSignals,
    },
    researchModel: {
      riskOfVasopressorEscalationNext6h: x.risk == null ? null : `${(x.risk * 100).toFixed(1)}%`,
      alertThreshold: `${(x.threshold * 100).toFixed(1)}%`,
      aboveThreshold: x.risk == null ? null : x.risk >= x.threshold,
      note: x.risk == null ? 'not scored this hour (no vasopressor running)' : 'retrospective research model, not clinically validated; predicts a clinician action, not a diagnosis',
      topContributors: contrib,
    },
    deterministicHandover: [...x.handover],
    missingData: missing,
  };
}

const INSTR = {
  en: (h: number) =>
    [
      `You are drafting a short ICU progress note for a clinician from the JSON data below (one patient, state at the end of ICU hour ${h}, from a research prototype).`,
      'Rules:',
      '- Use ONLY the data provided. Do not invent, estimate or infer any value, time, diagnosis or trend that is not in the data. If something is missing, say "not recorded".',
      '- Do not recommend or order any treatment, drug, fluid or dose. Phrase re-assessment points as considerations for the treating clinician.',
      '- The model risk comes from a retrospective research model (not clinically validated); present it as such, never as a diagnosis.',
      '- Write in English, plain text, at most about 220 words, short "- " bullet points under exactly these headings:',
      'Situation',
      'Hemodynamics and perfusion',
      'Why flagged',
      'Suggested re-assessment points (considerations for the clinician)',
      'Missing data',
    ].join('\n'),
  ar: (h: number) =>
    [
      `أنت تكتب مسودة ملاحظة سريرية قصيرة لطبيب العناية المركزة من بيانات JSON أدناه (مريض واحد، حالته في نهاية الساعة ${h} من دخول العناية، من نموذج بحثي أولي).`,
      'القواعد:',
      '- استخدم البيانات المقدمة فقط. لا تخترع ولا تقدّر ولا تستنتج أي قيمة أو وقت أو تشخيص أو اتجاه غير موجود في البيانات. إذا كان شيء ناقصًا فاكتب "غير مسجل".',
      '- لا توصِ بأي علاج أو دواء أو سوائل أو جرعة ولا تعطِ أوامر. صِغ نقاط إعادة التقييم كاعتبارات للطبيب المعالج.',
      '- خطر النموذج صادر عن نموذج بحثي بأثر رجعي غير مُتحقق منه سريريًا؛ اعرضه بهذه الصفة وليس كتشخيص.',
      '- اكتب بالعربية، نصًا عاديًا، بحد أقصى نحو 220 كلمة، بنقاط قصيرة تبدأ بـ "- " تحت هذه العناوين بالضبط:',
      'الوضع الحالي',
      'الدورة الدموية والتروية',
      'سبب التنبيه',
      'نقاط مقترحة لإعادة التقييم (اعتبارات للطبيب)',
      'البيانات الناقصة',
      'اترك أسماء الأدوية والمختصرات الطبية (MAP، NEE، CRT) كما هي.',
    ].join('\n'),
};

/** One self-contained prompt (the sampler is memoryless): instructions + data + format. */
export function buildNotePrompt(x: NoteInput): string {
  const ctx = buildNoteContext(x);
  return `${INSTR[x.lang](x.h)}\n\nDATA (JSON):\n${JSON.stringify(ctx)}`;
}
