/** Pure number/label formatting (Western digits in both languages). */
export type Lang = 'ar' | 'en';

export function fmtNum(v: number | null | undefined, digits = 0): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  const r = Number(v.toFixed(digits));
  return (Object.is(r, -0) ? 0 : r).toFixed(digits);
}

/** Up to `digits` decimals, trailing zeros removed (80.0 -> "80", 12.90 -> "12.9"). */
export function fmtTrim(v: number | null | undefined, digits = 1): string | null {
  const s = fmtNum(v, digits);
  return s == null ? null : s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** NEE (mcg/kg/min): 0 -> "0", < 0.01 -> 3 dp, else 2 dp. */
export function fmtNee(v: number | null | undefined): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (v === 0) return '0';
  return Math.abs(v) < 0.01 ? v.toFixed(3) : v.toFixed(2);
}

export const fmtPct = (p: number | null | undefined, digits = 0) => (p == null || !Number.isFinite(p) ? null : `${(p * 100).toFixed(digits)}%`);

/** "3 h", in Arabic with correct dual/plural forms. */
export function hoursText(n: number, lang: Lang): string {
  const k = Math.round(n);
  if (lang === 'en') return `${k} h`;
  if (k === 1) return 'ساعة واحدة';
  if (k === 2) return 'ساعتان';
  if (k >= 3 && k <= 10) return `${k} ساعات`;
  return `${k} ساعة`;
}

/** Relative age of an observation: "2 h ago" / "قبل ساعتين". */
export function agoText(ageH: number, lang: Lang): string {
  if (ageH < 1) return lang === 'en' ? '<1 h ago' : 'قبل أقل من ساعة';
  const k = Math.round(ageH);
  if (lang === 'en') return `${k} h ago`;
  if (k === 1) return 'قبل ساعة';
  if (k === 2) return 'قبل ساعتين';
  if (k >= 3 && k <= 10) return `قبل ${k} ساعات`;
  return `قبل ${k} ساعة`;
}

const AGENT_NAMES: Record<string, { en: string; ar: string; short: string }> = {
  norepinephrine: { en: 'norepinephrine', ar: 'النورإبينفرين', short: 'NE' },
  noradrenaline: { en: 'norepinephrine', ar: 'النورإبينفرين', short: 'NE' },
  epinephrine: { en: 'epinephrine', ar: 'الإبينفرين', short: 'EPI' },
  adrenaline: { en: 'epinephrine', ar: 'الإبينفرين', short: 'EPI' },
  vasopressin: { en: 'vasopressin', ar: 'الفازوبريسين', short: 'VASO' },
  phenylephrine: { en: 'phenylephrine', ar: 'الفينيليفرين', short: 'PHE' },
  dopamine: { en: 'dopamine', ar: 'الدوبامين', short: 'DOPA' },
  dobutamine: { en: 'dobutamine', ar: 'الدوبوتامين', short: 'DOBU' },
  angiotensin: { en: 'angiotensin II', ar: 'الأنجيوتنسين II', short: 'ANG2' },
};

export function agentName(a: string, lang: Lang): string {
  const k = a.toLowerCase().trim();
  return AGENT_NAMES[k]?.[lang] ?? a;
}
export function agentShort(a: string): string {
  const k = a.toLowerCase().trim();
  return AGENT_NAMES[k]?.short ?? a.slice(0, 4).toUpperCase();
}

/** Join a list naturally: "a, b and c" / "أ، ب و ج". */
export function joinList(items: string[], lang: Lang): string {
  if (items.length <= 1) return items.join('');
  const last = items[items.length - 1];
  const head = items.slice(0, -1).join(lang === 'en' ? ', ' : '، ');
  return lang === 'en' ? `${head} and ${last}` : `${head} و${last}`;
}
