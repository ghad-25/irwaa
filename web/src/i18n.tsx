import { createContext, useContext } from 'react';
import type { Lang } from './engine/format';

export type { Lang };
export interface LangCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** pick the string for the current language */
  tr: (en: string, ar: string) => string;
}
export const LangContext = createContext<LangCtx>({ lang: 'ar', setLang: () => {}, tr: (_e, a) => a });
export const useLang = () => useContext(LangContext);

export function loadLang(): Lang {
  try {
    const v = localStorage.getItem('pg.lang');
    if (v === 'en' || v === 'ar') return v;
  } catch {
    /* storage unavailable in sandbox */
  }
  return 'ar';
}
export function saveLang(l: Lang) {
  try {
    localStorage.setItem('pg.lang', l);
  } catch {
    /* ignore */
  }
}

export const prioLabel = (p: 'HIGH' | 'MODERATE' | 'LOW', lang: Lang) =>
  lang === 'en' ? p : p === 'HIGH' ? 'عالية' : p === 'MODERATE' ? 'متوسطة' : 'منخفضة';

export const crtLabel = (v: string, lang: Lang) =>
  v === '>2s' ? (lang === 'en' ? 'Delayed' : 'متأخر') : lang === 'en' ? 'Normal' : 'طبيعي';
