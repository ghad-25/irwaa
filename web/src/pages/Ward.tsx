import { memo, useDeferredValue, useMemo, useState } from 'react';
import type { Obs, PatientSummary } from '../contract';
import { loadCohort, loadMetrics, loadModel, loadWard, peekPatient, slugOf, useAsync, type WardFile } from '../data';
import { useLang } from '../i18n';
import { DEFAULT_MAP_LOWER, rulesInputFor, shared, useSession } from '../session';
import { evaluateRules, PRIORITY_RANK, type Priority } from '../engine/rules';
import { ageAtHour, lastObsInWindow } from '../engine/time';
import { agoText, fmtNee, fmtNum } from '../engine/format';
import { Card, ErrorBox, Icon, Loading, NR, PriorityBadge, Spark } from '../ui/components';
import { PressureCostBanner } from '../ui/evidence';
import { useManualPatients } from '../manual/store';
import { manualDetail } from '../manual/useManual';
import { ManualBadge } from '../ui/ManualBits';

type WardP = WardFile['patients'][number];
interface Row {
  s: PatientSummary;
  w: WardP | null;
  h: number;
  ended: boolean;
  pr: Priority | null;
  score: number;
  risk: number | null;
  /** priority recomputed in the browser because this session changed the MAP target or added bedside CRT */
  adjusted: boolean;
  map: number | null;
  nee: number | null;
  uo: number | null;
  lactate: Obs[];
  /** manual entry: the patient's own MAP target (used for the MAP colouring) */
  mapLower?: number;
}

/** Board order: active first, then rules priority, then model risk, then rule score, then NEE. */
function byPriority(a: Row, b: Row) {
  if (a.ended !== b.ended) return a.ended ? 1 : -1;
  if (!a.pr || !b.pr) return a.pr ? -1 : b.pr ? 1 : 0;
  const d = PRIORITY_RANK[b.pr] - PRIORITY_RANK[a.pr];
  if (d) return d;
  const r = (b.risk ?? -1) - (a.risk ?? -1);
  if (r) return r;
  return b.score - a.score || (b.nee ?? 0) - (a.nee ?? 0);
}

const srcShort = (s: string) => (s.startsWith('eICU') ? 'eICU' : 'MIMIC');
/** Demo shortcuts (shown only if present in cohort.json). */
const DEMO_IDS = ['M-39061571', 'E-483209'];

export default function Ward() {
  const { tr, lang } = useLang();
  const session = useSession();
  const [cohortS, retry] = useAsync(loadCohort, []);
  const [modelS] = useAsync(loadModel, []);
  const [wardS, retryW] = useAsync(loadWard, []);
  const [metricsS] = useAsync(loadMetrics, []);
  const [offset, setOffsetState] = useState(shared.wardOffset);
  const setOffset = (v: number) => {
    shared.wardOffset = v;
    setOffsetState(v);
  };
  const [sepsisOnly, setSepsisOnly] = useState(false);
  const [source, setSource] = useState<'all' | 'eICU' | 'MIMIC'>('all');
  const [showEnded, setShowEnded] = useState(false);

  const cohort = cohortS.status === 'ok' ? cohortS.data : null;
  const model = modelS.status === 'ok' ? modelS.data : null;
  const thr = model?.threshold.value ?? null;
  const wardById = useMemo(() => (wardS.status === 'ok' ? new Map(wardS.data.patients.map((w) => [w.id, w])) : null), [wardS]);

  const maxOffset = useMemo(() => (cohort ? Math.max(1, ...cohort.patients.map((p) => p.hours - 1 - p.vasoStartHour)) : 24), [cohort]);

  const dOffset = useDeferredValue(offset);
  const rows: Row[] = useMemo(() => {
    if (!cohort) return [];
    return cohort.patients.map((s) => {
      const want = s.vasoStartHour + dOffset;
      const h = Math.max(0, Math.min(s.hours - 1, want));
      const ended = want > s.hours - 1;
      const w = wardById?.get(s.id) ?? null;
      const base: Row = {
        s, w, h, ended,
        pr: w?.pr[h] ?? null,
        score: w?.score[h] ?? 0,
        risk: w?.risk[h] ?? null,
        adjusted: false,
        map: w?.map[h] ?? null,
        nee: w?.nee[h] ?? null,
        uo: w?.uo[h] ?? null,
        lactate: w?.lactate ?? [],
      };
      // Session changes (MAP target / bedside CRT) are applied with the same TS engine, using the patient file already loaded on the patient view.
      const mapLower = session.mapLower[s.id];
      const bedside = session.bedsideCrt[s.id];
      if ((mapLower != null && mapLower !== DEFAULT_MAP_LOWER) || (bedside && bedside.length)) {
        const p = peekPatient(s.id);
        if (p) {
          const ev = evaluateRules(rulesInputFor(p, bedside), h, { mapLower: mapLower ?? DEFAULT_MAP_LOWER });
          return { ...base, pr: ev.priority, score: ev.score, adjusted: true };
        }
      }
      return base;
    });
  }, [cohort, wardById, dOffset, session.bedsideCrt, session.mapLower]);

  const visible = rows
    .filter((r) => (!sepsisOnly || r.s.sepsis) && (source === 'all' || srcShort(r.s.source) === source) && (showEnded || !r.ended))
    .sort(byPriority);

  // Manually entered patients: shown at their latest hour, scored live in the browser (final model, same rules).
  const manual = useManualPatients();
  const manualRows: Row[] = useMemo(() => {
    if (!model) return [];
    return manual.patients
      .filter((mp) => mp.rows.length > 0)
      .map((mp) => {
        const d = manualDetail(mp, model, false);
        const h = d.hours - 1;
        const ev = evaluateRules(rulesInputFor(d), h, { mapLower: mp.mapTarget });
        const w: WardP = { id: d.id, map: d.series.map, nee: d.series.nee, uo: d.series.uo, risk: d.model.risk, pr: [], score: [], lactate: d.labs.lactate };
        return {
          s: d, w, h, ended: false, pr: ev.priority, score: ev.score, risk: d.model.risk[h] ?? null, adjusted: false,
          map: d.series.map[h] ?? null, nee: d.series.nee[h] ?? null, uo: d.series.uo[h] ?? null, lactate: d.labs.lactate, mapLower: mp.mapTarget,
        };
      })
      .sort(byPriority);
  }, [manual.patients, model]);
  const active = visible.filter((r) => !r.ended && r.pr);
  const nHigh = active.filter((r) => r.pr === 'HIGH').length;
  const nMod = active.filter((r) => r.pr === 'MODERATE').length;
  const nAlert = thr == null ? null : active.filter((r) => r.risk != null && r.risk >= thr).length;
  const endedHidden = rows.filter((r) => r.ended && (!sepsisOnly || r.s.sepsis) && (source === 'all' || srcShort(r.s.source) === source)).length;

  if (cohortS.status === 'loading') return <Loading />;
  if (cohortS.status === 'error') return <ErrorBox error={cohortS.error} onRetry={retry} />;
  if (wardS.status === 'error') return <ErrorBox error={wardS.error} onRetry={retryW} />;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{tr('Tele-ICU board', 'لوحة متابعة العناية المركزة عن بُعد')}</h1>
          <p>
            {tr(
              'All vasopressor-dependent stays, ranked by need for reassessment at a shared shift clock. Each patient is shown at their own vasopressor start + the selected offset; nothing after that hour is used.',
              'جميع حالات الاعتماد على الرافعات الوعائية مرتبة حسب الحاجة لإعادة التقييم وفق ساعة مناوبة مشتركة. يُعرض كل مريض عند ساعة بدء الرافعات الوعائية لديه مضافًا إليها الإزاحة المختارة، ولا تُستخدم أي بيانات بعد تلك الساعة.',
            )}
          </p>
        </div>
        <a className="btn primary" href="#new">
          <Icon name="plus" />
          {tr('Add patient', 'إضافة مريض')}
        </a>
      </div>

      {manualRows.length > 0 && (
        <Card
          className="manual-board"
          title={
            <>
              {tr('Your patients', 'مرضاك')} <ManualBadge />
            </>
          }
          actions={
            <a className="btn" href="#new">
              + {tr('Add patient', 'إضافة مريض')}
            </a>
          }
        >
          <div className="board" role="list" aria-label={tr('Manually entered patients, ranked by priority', 'المرضى المُدخلون يدويًا مرتبون حسب الأولوية')}>
            {manualRows.map((r) => (
              <BedRow key={r.s.id} r={r} thr={thr} lang={lang} />
            ))}
          </div>
          <div className="card-b small muted">
            {tr(
              'Entered in this browser. Each is shown at its latest entered hour with the same rules and the final model, computed live. Not part of the dataset or its evaluation.',
              'مُدخلون في هذا المتصفح. يُعرض كل مريض عند آخر ساعة مُدخلة بنفس القواعد والنموذج النهائي، محسوبة مباشرة. ليسوا جزءًا من البيانات أو تقييمها.',
            )}
          </div>
        </Card>
      )}

      {metricsS.status === 'ok' && metricsS.data.evidence?.pressureCost && <PressureCostBanner pc={metricsS.data.evidence.pressureCost} />}

      {cohort && DEMO_IDS.some((id) => cohort.patients.some((p) => p.id === id)) && (
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="small muted">{tr('Demo cases', 'حالات للعرض')}:</span>
          {DEMO_IDS.filter((id) => cohort.patients.some((p) => p.id === id)).map((id) => {
            const p = cohort.patients.find((x) => x.id === id)!;
            return (
              <a key={id} className="btn" href={`#patient-${slugOf(id)}`}>
                <span className="badge teal">{tr('Demo case', 'حالة للعرض')}</span>
                <span className="num">{id}</span>
                <span className="small muted" dir="auto">
                  {srcShort(p.source)} · {p.admissionDx.length > 28 ? p.admissionDx.slice(0, 27) + '…' : p.admissionDx}
                </span>
              </a>
            );
          })}
        </div>
      )}

      <div className="kpis">
        <div className="card kpi blue">
          <div className="v">{active.length}</div>
          <div className="l">{tr('Patients on board', 'المرضى على اللوحة')}</div>
        </div>
        <div className="card kpi red">
          <div className="v">{nHigh}</div>
          <div className="l">{tr('HIGH priority (rules)', 'أولوية عالية (القواعد)')}</div>
        </div>
        <div className="card kpi amber">
          <div className="v">{nMod}</div>
          <div className="l">{tr('MODERATE priority (rules)', 'أولوية متوسطة (القواعد)')}</div>
        </div>
        <div className="card kpi teal">
          <div className="v">{nAlert ?? '—'}</div>
          <div className="l">
            {tr('Model alerts', 'تنبيهات النموذج')} {thr != null && <span className="num">(≥ {Math.round(thr * 1000) / 10}%)</span>}
          </div>
        </div>
      </div>

      <Card>
        <div className="controls">
          <div className="shift">
            <label htmlFor="shift" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
              {tr('Shift clock', 'ساعة المناوبة')}
            </label>
            <input
              id="shift"
              type="range"
              dir="ltr"
              min={0}
              max={maxOffset}
              step={1}
              value={offset}
              onChange={(e) => setOffset(Number(e.target.value))}
              aria-valuetext={tr(`${offset} hours since vasopressor start`, `${offset} ساعة منذ بدء الرافعات الوعائية`)}
            />
            <span className="shift-val">
              {lang === 'en' ? (
                <>
                  <span style={{ fontFamily: 'var(--font)', fontWeight: 500 }}>vasopressor start</span> +{offset} h
                </>
              ) : (
                <span style={{ fontFamily: 'var(--font)', fontWeight: 500 }}>
                  بعد بدء الرافعات بـ <span className="num">{offset}</span> س
                </span>
              )}
            </span>
          </div>
          <div className="seg" role="group" aria-label={tr('Population', 'الفئة')}>
            <button aria-pressed={!sepsisOnly} onClick={() => setSepsisOnly(false)}>
              {tr('All shock', 'كل حالات الصدمة')}
            </button>
            <button aria-pressed={sepsisOnly} onClick={() => setSepsisOnly(true)}>
              {tr('Sepsis only', 'الإنتان فقط')}
            </button>
          </div>
          <div className="seg" role="group" aria-label={tr('Source', 'المصدر')}>
            {(['all', 'eICU', 'MIMIC'] as const).map((k) => (
              <button key={k} aria-pressed={source === k} onClick={() => setSource(k)}>
                {k === 'all' ? tr('All sources', 'كل المصادر') : k}
              </button>
            ))}
          </div>
          <label className="switch">
            <input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.target.checked)} />
            {tr('Show ended records', 'إظهار السجلات المنتهية')} <span className="muted num">({endedHidden})</span>
          </label>
        </div>
        {wardS.status === 'loading' && (
          <div style={{ padding: '0 14px 10px' }}>
            <Loading label={tr('Loading board…', 'جارٍ تحميل اللوحة…')} progress={0.5} />
          </div>
        )}
        <div className="board" role="list" aria-label={tr('Patients ranked by priority', 'المرضى مرتبون حسب الأولوية')}>
          <div className="bed head" aria-hidden>
            <span className="c-prio">{tr('Priority', 'الأولوية')}</span>
            <span className="c-pt">{tr('Patient', 'المريض')}</span>
            <span className="c-map">MAP</span>
            <span className="c-nee">NEE</span>
            <span className="c-uo">{tr('UO 6 h', 'البول 6 س')}</span>
            <span className="c-lac">{tr('Lactate', 'اللاكتات')}</span>
            <span className="c-risk">{tr('Model risk', 'خطر النموذج')}</span>
            <span className="c-spark">MAP · NEE 12 h</span>
          </div>
          {visible.map((r) => (
            <BedRow key={r.s.id} r={r} thr={thr} lang={lang} />
          ))}
          {visible.length === 0 && <div className="card-b muted">{tr('No patients match these filters at this hour.', 'لا يوجد مرضى يطابقون هذه المرشحات في هذه الساعة.')}</div>}
        </div>
      </Card>
      <p className="small muted" style={{ marginTop: 8 }}>
        {tr(
          'Priority = transparent rules (see Methods; MAP target 65 unless changed this session — marked ✎). Model risk = probability of vasopressor escalation in the next 6 h as exported by the pipeline; the patient view recomputes it in your browser and verifies the match. Sorted by priority, then model risk. Neither recommends treatment. * = vasopressor dose partly estimated (charted in mL/h without concentration).',
          'الأولوية = قواعد شفافة (انظر المنهجية؛ هدف MAP هو 65 ما لم يُغيَّر في هذه الجلسة — مع العلامة ✎). خطر النموذج = احتمال تصعيد الرافعات الوعائية خلال الساعات الست القادمة كما صدّره خط المعالجة؛ وتعيد صفحة المريض حسابه داخل المتصفح وتتحقق من تطابقه. الترتيب حسب الأولوية ثم خطر النموذج. لا يقدم أي منهما توصية علاجية. * = جرعة الرافع الوعائي مقدرة جزئيًا (سُجلت بوحدة مل/ساعة دون تركيز).',
        )}
      </p>
    </div>
  );
}

const BedRow = memo(function BedRow({ r, thr, lang }: { r: Row; thr: number | null; lang: 'ar' | 'en' }) {
  const { tr } = useLang();
  const session = useSession();
  const { s, h, risk } = r;
  const sex = s.sex == null ? '—' : lang === 'en' ? s.sex : s.sex === 'M' ? 'ذ' : 'أ';
  const isManual = s.split === 'manual';
  const head = (
    <div className="c-pt">
      <div className="row" style={{ gap: 6 }}>
        <span className="pt-id" dir="auto">{isManual ? s.label || s.id : s.id}</span>
        {isManual && <ManualBadge />}
        <span className="small muted num">
          {s.age ?? '—'}
          {lang === 'en' ? 'y' : 'س'} · {sex}
        </span>
        {s.sepsis && <span className="badge info">{tr('Sepsis', 'إنتان')}</span>}
      </div>
      <div className="pt-sub" title={s.admissionDx}>
        <span dir="auto">{s.admissionDx || '—'}</span>
      </div>
      <div className="pt-sub">
        {isManual ? tr('Manual entry · latest hour', 'إدخال يدوي · آخر ساعة') : <>{srcShort(s.source)} · <span dir="auto">{s.hospital}</span></>} · {tr('ICU h', 'ساعة')} <span className="num">{h}</span>
        {r.ended && <> · {tr('record ended', 'انتهى السجل')}</>}
      </div>
    </div>
  );
  if (!r.w || !r.pr) {
    return (
      <a className="bed" role="listitem" href={`#patient-${slugOf(s.id)}`}>
        <span className="c-prio">
          <span className="spinner" aria-label={tr('loading', 'تحميل')} />
        </span>
        {head}
      </a>
    );
  }
  const { map, nee, uo } = r;
  const lac = lastObsInWindow(r.lactate, h, Infinity);
  const lacAge = lac ? ageAtHour(lac.h, h) : null;
  const mapLow = map != null && map < (r.mapLower ?? session.mapLower[s.id] ?? DEFAULT_MAP_LOWER);
  return (
    <a className={`bed${r.ended ? ' ended' : ''}`} role="listitem" href={`#patient-${slugOf(s.id)}`} aria-label={`${s.id}, ${r.pr}`}>
      <span className="c-prio">
        <PriorityBadge p={r.pr} />
        {r.adjusted && (
          <span className="small muted" title={tr('Recomputed with this session’s MAP target / bedside CRT', 'أُعيد حسابها بهدف MAP / قياس CRT لهذه الجلسة')}>
            {' '}
            ✎
          </span>
        )}
      </span>
      {head}
      <span className="c-map">
        <span className="ml">MAP</span>
        {map != null ? (
          <span className="val" style={mapLow ? { color: 'var(--red)' } : undefined}>
            {fmtNum(map)} <small>mmHg</small>
          </span>
        ) : (
          <NR />
        )}
      </span>
      <span className="c-nee">
        <span className="ml">NEE</span>
        {nee != null ? (
          <>
            <span className="val">{fmtNee(nee)}</span>
            {s.neeEstimated && <span title={tr('dose partly estimated', 'الجرعة مقدرة جزئيًا')}> *</span>}
            {nee === 0 && <div className="cell-sub">{tr('off', 'متوقف')}</div>}
          </>
        ) : (
          <NR />
        )}
      </span>
      <span className="c-uo">
        <span className="ml">{tr('UO 6 h', 'البول 6 س')}</span>
        {uo != null ? (
          <span className="val" style={uo < 0.5 ? { color: 'var(--amber)' } : undefined}>
            {fmtNum(uo, 2)}
            <div className="cell-sub">mL/kg/h</div>
          </span>
        ) : (
          <NR />
        )}
      </span>
      <span className="c-lac">
        <span className="ml">{tr('Lactate', 'اللاكتات')}</span>
        {lac ? (
          <>
            <span className="val" style={lacAge! > 8 ? { color: 'var(--text-3)' } : lac.v > 2 ? { color: 'var(--amber)' } : undefined}>
              {fmtNum(lac.v, 1)} <small>mmol/L</small>
            </span>
            <div className="cell-sub">
              {agoText(lacAge!, lang)}
              {lacAge! > 8 ? ` · ${tr('stale', 'قديمة')}` : ''}
            </div>
          </>
        ) : (
          <NR text={tr('None yet', 'لا توجد')} />
        )}
      </span>
      <span className="c-risk">
        <span className="ml">{tr('Model risk', 'خطر النموذج')}</span>
        {risk != null ? (
          <>
            <span className="val" style={thr != null && risk >= thr ? { color: 'var(--red)' } : undefined}>
              {Math.round(risk * 100)}%
            </span>
            <div className="risk-bar" aria-hidden>
              <i className={thr != null && risk >= thr ? 'alert' : ''} style={{ width: `${Math.min(100, risk * 100)}%` }} />
              {thr != null && <b style={{ insetInlineStart: `${thr * 100}%` }} />}
            </div>
          </>
        ) : (
          <NR text={tr('Not eligible', 'غير مؤهل')} />
        )}
      </span>
      <span className="c-spark">
        <Spark map={r.w.map} nee={r.w.nee} from={Math.max(0, h - 11)} to={h} />
      </span>
    </a>
  );
});
