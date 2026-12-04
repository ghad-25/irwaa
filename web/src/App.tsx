import { useCallback, useEffect, useMemo, useState } from 'react';
import { LangContext, loadLang, saveLang, type Lang } from './i18n';
import { SessionContext, type SessionState } from './session';
import type { CrtObs } from './engine/rules';
import { Icon } from './ui/components';
import { isFixture, loadCohort, slugOf, useAsync } from './data';
import Ward from './pages/Ward';
import PatientPage from './pages/Patient';
import ModelPage from './pages/ModelPage';
import CrtPage from './pages/CrtPage';
import Method from './pages/Method';
import ManualEditor from './pages/ManualEditor';
import { useManualPatients } from './manual/store';

type Route = { name: 'ward' } | { name: 'patient'; slug: string } | { name: 'model' } | { name: 'crt' } | { name: 'method' } | { name: 'new' } | { name: 'edit'; slug: string };

function parseHash(h: string): Route {
  const s = h.replace(/^#/, '');
  if (s.startsWith('patient-') && s.length > 8) return { name: 'patient', slug: s.slice(8) };
  if (s.startsWith('edit-') && s.length > 5) return { name: 'edit', slug: s.slice(5) };
  if (s === 'model' || s === 'crt' || s === 'method' || s === 'new') return { name: s };
  return { name: 'ward' };
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export default function App() {
  const [lang, setLangState] = useState<Lang>(loadLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    saveLang(l);
  }, []);
  useEffect(() => {
    const el = document.documentElement;
    el.lang = lang;
    el.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);
  const tr = useCallback((en: string, ar: string) => (lang === 'en' ? en : ar), [lang]);
  const langCtx = useMemo(() => ({ lang, setLang, tr }), [lang, setLang, tr]);

  // session-only state
  const [mapLower, setMapLowerState] = useState<Record<string, number>>({});
  const [bedsideCrt, setBedside] = useState<Record<string, CrtObs[]>>({});
  const session: SessionState = useMemo(
    () => ({
      mapLower,
      bedsideCrt,
      setMapLower: (id, v) => setMapLowerState((m) => ({ ...m, [id]: v })),
      addBedsideCrt: (id, o) => setBedside((b) => ({ ...b, [id]: [...(b[id] ?? []), o] })),
      removeBedsideCrt: (id, i) => setBedside((b) => ({ ...b, [id]: (b[id] ?? []).filter((_, k) => k !== i) })),
    }),
    [mapLower, bedsideCrt],
  );

  const route = useRoute();
  const [lastPatient, setLastPatient] = useState<string | null>(null);
  useEffect(() => {
    if (route.name === 'patient') setLastPatient(route.slug);
  }, [route]);
  const [fixture] = useAsync(isFixture, []);
  const [cohortState] = useAsync(loadCohort, []);
  const manual = useManualPatients();
  const lastManual = lastPatient ? manual.patients.find((p) => slugOf(p.id) === lastPatient) : undefined;
  const lastPatientId = lastManual
    ? lastManual.label || lastManual.id
    : lastPatient && cohortState.status === 'ok'
      ? cohortState.data.patients.find((p) => slugOf(p.id) === lastPatient)?.id ?? null
      : null;

  type NavItem = { key: Route['name']; href: string; icon: string; label: string };
  const clinicalNav: NavItem[] = [
    { key: 'ward', href: '#ward', icon: 'ward', label: tr('Tele-ICU board', 'لوحة متابعة العناية المركزة') },
    ...(lastPatient ? [{ key: 'patient' as const, href: `#patient-${lastPatient}`, icon: 'patient', label: lastPatientId ?? tr('Patient', 'المريض') }] : []),
    { key: 'new', href: '#new', icon: 'plus', label: tr('Add patient', 'إضافة مريض') },
    { key: 'crt', href: '#crt', icon: 'crt', label: tr('CRT measurement', 'قياس زمن امتلاء الشعيرات') },
  ];
  const evidenceNav: NavItem[] = [
    { key: 'model', href: '#model', icon: 'model', label: tr('Model card & evidence', 'بطاقة النموذج والأدلة') },
    { key: 'method', href: '#method', icon: 'method', label: tr('Methods & data', 'المنهجية والبيانات') },
  ];
  const navGroups: { id: string; title: string; items: NavItem[] }[] = [
    { id: 'clinical', title: tr('Clinical work', 'العمل السريري'), items: clinicalNav },
    { id: 'evidence', title: tr('Transparency & evidence', 'الشفافية والأدلة'), items: evidenceNav },
  ];

  return (
    <LangContext.Provider value={langCtx}>
      <SessionContext.Provider value={session}>
        <div className="app">
          <header className="topbar">
            <a className="brand" href="#ward" aria-label={tr('Irwaa', 'إرواء')}>
              <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden>
                <rect width="32" height="32" rx="7" fill="rgba(255,255,255,0.08)" />
                <path d="M4 17h6l3-7 5 13 3-6h7" fill="none" stroke="#3cc0c2" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>
                {tr('Irwaa', 'إرواء')}
                <small>{tr('Vasopressor-dependent shock · Tele-ICU', 'الصدمة المعتمدة على الرافعات الوعائية · العناية المركزة عن بُعد')}</small>
              </span>
            </a>
            <div className="disclosure">
              <span className="pill">
                {tr(
                  'Real de-identified ICU data · Research prototype · Not a medical device',
                  'بيانات عناية مركزة حقيقية مُزالة الهوية · نموذج بحثي أولي · ليس جهازًا طبيًا',
                )}
              </span>
            </div>
            <a className="btn add-btn" href="#new" aria-current={route.name === 'new' ? 'page' : undefined}>
              <Icon name="plus" />
              <span>{tr('Add patient', 'إضافة مريض')}</span>
            </a>
            <div className="lang-toggle" role="group" aria-label={tr('Language', 'اللغة')}>
              <button aria-pressed={lang === 'ar'} onClick={() => setLang('ar')} lang="ar">
                عربي
              </button>
              <button aria-pressed={lang === 'en'} onClick={() => setLang('en')} lang="en">
                EN
              </button>
            </div>
          </header>
          <div className="shell">
            <aside className="sidenav">
              <nav aria-label={tr('Main', 'التنقل الرئيسي')}>
                {navGroups.map((g, gi) => (
                  <div key={g.id} className={`nav-group nav-group-${g.id}`} role="group" aria-labelledby={`nav-h-${g.id}`}>
                    {gi > 0 && <div className="nav-sep" />}
                    <div className="nav-h" id={`nav-h-${g.id}`}>
                      {g.title}
                    </div>
                    {g.items.map((n) => (
                      <a key={n.key} className="navlink" href={n.href} aria-current={route.name === n.key ? 'page' : undefined}>
                        <Icon name={n.icon} />
                        <span>{n.label}</span>
                      </a>
                    ))}
                  </div>
                ))}
                <div className="nav-sep" />
                <div className="nav-foot">
                  {tr('Data: eICU-CRD Demo 2.0.1 & MIMIC-IV Demo 2.2 (PhysioNet, ODbL 1.0).', 'البيانات: eICU-CRD Demo 2.0.1 و MIMIC-IV Demo 2.2 (PhysioNet، رخصة ODbL 1.0).')}
                </div>
              </nav>
            </aside>
            <main className="main" id="main">
              {fixture.status === 'ok' && fixture.data && (
                <div className="notice err" role="alert" style={{ marginBottom: 12 }}>
                  <strong>{tr('SYNTHETIC DEVELOPMENT FIXTURE — not real patients. Run `npm run sync-data` before building.', 'بيانات تجريبية مصطنعة للتطوير — ليست مرضى حقيقيين.')}</strong>
                </div>
              )}
              {route.name === 'ward' && <Ward />}
              {route.name === 'patient' && <PatientPage slug={route.slug} />}
              {route.name === 'model' && <ModelPage />}
              {route.name === 'crt' && <CrtPage />}
              {route.name === 'method' && <Method />}
              {route.name === 'new' && <ManualEditor />}
              {route.name === 'edit' && <ManualEditor editSlug={route.slug} />}
            </main>
          </div>
        </div>
      </SessionContext.Provider>
    </LangContext.Provider>
  );
}
