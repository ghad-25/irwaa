import { useEffect, useMemo, useState } from 'react';
import type { ModelFile, PatientDetail, PatientSummary } from '../contract';
import { loadCohort, loadMetrics, loadModel, loadPatient, slugOf, useAsync } from '../data';
import { useLang, crtLabel, type Lang } from '../i18n';
import { DEFAULT_MAP_LOWER, rulesInputFor, shared, useSession } from '../session';
import { evaluateRules, RULE_DEFS, type CrtObs, type RuleInputValue, type RuleResult, type RulesEvaluation } from '../engine/rules';
import { riskSeries } from '../engine/gbdt';
import { buildHandover } from '../engine/handover';
import { ageAtHour, lastKnown, lastObsInWindow } from '../engine/time';
import { agentName, agentShort, agoText, fmtNee, fmtNum } from '../engine/format';
import { Card, CopyButton, Dialog, ErrorBox, Icon, Loading, NR, PriorityBadge } from '../ui/components';
import HeroChart, { type WindowMode } from '../ui/HeroChart';
import { CrtTool, type CrtResult } from '../crt';
import { manualStore, useManualPatients } from '../manual/store';
import { manualDetail } from '../manual/useManual';
import type { ManualPatient } from '../manual/types';
import { ManualBadge, ResearchFooter } from '../ui/ManualBits';
import { AiNoteCard } from '../ui/AiNote';

export default function PatientPage({ slug }: { slug: string }) {
  const store = useManualPatients();
  const manual = store.patients.find((p) => slugOf(p.id) === slug) ?? null;
  return manual ? <ManualPatientRoute mp={manual} /> : <DatasetPatientRoute slug={slug} />;
}

/** A patient entered by hand: converted in the browser to the dataset shape (features, final-model risk, TreeSHAP). */
function ManualPatientRoute({ mp }: { mp: ManualPatient }) {
  const { tr } = useLang();
  const [mS, retryM] = useAsync(loadModel, []);
  const model = mS.status === 'ok' ? mS.data : null;
  const p = useMemo(() => (model && mp.rows.length ? manualDetail(mp, model, true) : null), [mp, model]);
  if (mS.status === 'error') return <ErrorBox error={mS.error} onRetry={retryM} />;
  if (!model) return <Loading />;
  if (!p)
    return (
      <div className="stack">
        <ErrorBox error={tr('This patient has no hourly data yet.', 'لا توجد بيانات ساعية لهذا المريض بعد.')} />
        <a className="btn" href={`#edit-${slugOf(mp.id)}`}>
          {tr('Edit data', 'تعديل البيانات')}
        </a>
      </div>
    );
  return <PatientView key={mp.id} p={p} model={model} manual={mp} />;
}

function DatasetPatientRoute({ slug }: { slug: string }) {
  const { tr } = useLang();
  const [cohortS, retryC] = useAsync(loadCohort, []);
  const summary: PatientSummary | null = cohortS.status === 'ok' ? cohortS.data.patients.find((p) => slugOf(p.id) === slug) ?? null : null;
  const [pS, retryP] = useAsync(() => (summary ? loadPatient(summary.id) : Promise.reject(new Error('pending'))), [summary?.id]);
  const [mS, retryM] = useAsync(loadModel, []);

  if (cohortS.status === 'loading') return <Loading />;
  if (cohortS.status === 'error') return <ErrorBox error={cohortS.error} onRetry={retryC} />;
  if (!summary)
    return (
      <div className="stack">
        <ErrorBox error={tr(`No patient "${slug}" in this cohort.`, `لا يوجد مريض "${slug}" في هذه المجموعة.`)} />
        <a className="btn" href="#ward">
          <Icon name="back" />
          {tr('Back to board', 'العودة إلى اللوحة')}
        </a>
      </div>
    );
  if (pS.status === 'error') return <ErrorBox error={pS.error} onRetry={retryP} />;
  if (mS.status === 'error') return <ErrorBox error={mS.error} onRetry={retryM} />;
  if (pS.status === 'loading' || mS.status === 'loading') return <Loading label={tr(`Loading ${summary.id}…`, `جارٍ تحميل ${summary.id}…`)} />;
  return <PatientView key={pS.data.id} p={pS.data} model={mS.data} />;
}

function PatientView({ p, model, manual }: { p: PatientDetail; model: ModelFile; manual?: ManualPatient }) {
  const { tr, lang } = useLang();
  const session = useSession();
  const isManual = !!manual;
  const name = isManual ? p.label || p.id : p.id;
  // manual patients open at their latest hour; dataset patients at the ward's shift clock
  const [h, setH] = useState(() => (isManual ? p.hours - 1 : Math.max(0, Math.min(p.hours - 1, p.vasoStartHour + shared.wardOffset))));
  useEffect(() => {
    if (h > p.hours - 1) setH(Math.max(0, p.hours - 1));
  }, [h, p.hours]);
  const [playing, setPlaying] = useState(false);
  const [showFuture, setShowFuture] = useState(false);
  const [windowMode, setWindowMode] = useState<WindowMode>(() => (typeof window !== 'undefined' && window.innerWidth < 640 ? 24 : p.hours > 72 ? 48 : 'all'));
  const [crtOpen, setCrtOpen] = useState(false);
  const mapLower = manual ? manual.mapTarget : session.mapLower[p.id] ?? DEFAULT_MAP_LOWER;
  const setMapLower = (v: number) => (manual ? manualStore.setMapTarget(p.id, v) : session.setMapLower(p.id, v));
  const sessionBedside = session.bedsideCrt[p.id];
  const bedside = useMemo(() => (isManual ? [] : sessionBedside ?? []), [isManual, sessionBedside]);

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => {
      setH((x) => {
        if (x >= p.hours - 1) {
          setPlaying(false);
          return x;
        }
        return x + 1;
      });
    }, 700);
    return () => window.clearInterval(t);
  }, [playing, p.hours]);

  const browserRisk = useMemo(() => riskSeries(model, p.model.modelId, p.model.features, p.model.risk), [model, p]);
  const parity = useMemo(() => {
    let n = 0;
    let bad = 0;
    let max = 0;
    browserRisk.forEach((b, i) => {
      const r = p.model.risk[i];
      if (b == null || r == null) return;
      n++;
      const d = Math.abs(b - r);
      max = Math.max(max, d);
      if (!(d < 1e-3)) bad++;
    });
    return { n, bad, max };
  }, [browserRisk, p]);
  const input = useMemo(() => rulesInputFor(p, bedside), [p, bedside]);
  const ev = useMemo(() => evaluateRules(input, h, { mapLower }), [input, h, mapLower]);
  const risk = browserRisk[h];
  const thr = model.threshold.value;
  const handover = useMemo(
    () =>
      buildHandover(
        {
          id: name,
          age: p.age,
          sex: p.sex,
          weightKg: p.weightKg,
          admissionDx: p.admissionDx,
          vasoStartHour: p.vasoStartHour,
          h,
          map: p.series.map,
          nee: p.series.nee,
          agents: p.series.agents,
          uo: p.series.uo,
          uoCharts6: p.series.uoCharts6,
          lactate: p.labs.lactate,
          crt: input.crt,
          rules: ev,
          risk,
          threshold: thr,
          horizonHours: model.horizonHours,
        },
        lang,
      ),
    [p, h, input, ev, risk, thr, model.horizonHours, lang, name],
  );

  const onResult = (r: CrtResult) => {
    if (manual) {
      // manual patients: saved to the patient (this browser), so both the rules and the model use it
      manualStore.addCrt(p.id, { h: h + 0.5, v: r.category === 'delayed' ? '>2s' : '<2s', seconds: r.seconds, method: r.method });
      return;
    }
    const o: CrtObs = { h: h + 0.5, v: r.category === 'delayed' ? '>2s' : '<2s', bedside: true, seconds: r.seconds, confidence: r.confidence, method: r.method };
    session.addBedsideCrt(p.id, o);
  };

  return (
    <div className="stack">
      <div className="row">
        <a className="btn ghost" href="#ward">
          <span style={{ display: 'inline-flex', transform: lang === 'ar' ? 'scaleX(-1)' : undefined }}>
            <Icon name="back" />
          </span>
          {tr('Board', 'اللوحة')}
        </a>
        {isManual && (
          <>
            <span className="spacer" />
            <a className="btn" href={`#edit-${slugOf(p.id)}`}>
              {tr('Edit data / add hours', 'تعديل البيانات / إضافة ساعات')}
            </a>
          </>
        )}
      </div>
      <HeaderStrip p={p} h={h} ev={ev} risk={risk} thr={thr} showFuture={showFuture && !isManual} bedside={bedside} name={name} />

      <section className="card replay" aria-label={tr('Replay', 'إعادة العرض')}>
        <div className="row" style={{ gap: 4 }} dir="ltr">
          <button className="btn" onClick={() => setH(Math.min(p.hours - 1, p.vasoStartHour))} aria-label={tr('Jump to vasopressor start', 'الانتقال إلى بدء الرافعات الوعائية')} title={tr('Vasopressor start', 'بدء الرافعات الوعائية')}>
            <Icon name="start" />
          </button>
          <button className="btn" onClick={() => setH((x) => Math.max(0, x - 1))} aria-label={tr('Back 1 hour', 'رجوع ساعة')}>
            <Icon name="prev" />
          </button>
          <button className="btn primary" onClick={() => setPlaying((v) => !v)} aria-label={playing ? tr('Pause', 'إيقاف مؤقت') : tr('Play', 'تشغيل')} aria-pressed={playing}>
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button className="btn" onClick={() => setH((x) => Math.min(p.hours - 1, x + 1))} aria-label={tr('Forward 1 hour', 'تقدم ساعة')}>
            <Icon name="next" />
          </button>
        </div>
        <div className="slider">
          <label htmlFor="replay" className="sr-only">
            {tr('Current hour', 'الساعة الحالية')}
          </label>
          <input
            id="replay"
            type="range"
            dir="ltr"
            min={0}
            max={p.hours - 1}
            step={1}
            value={h}
            onChange={(e) => {
              setPlaying(false);
              setH(Number(e.target.value));
            }}
            aria-valuetext={tr(`ICU hour ${h}`, `الساعة ${h}`)}
          />
          <span className="hour">
            {tr('ICU h', 'الساعة')}{' '}
            <span dir="ltr" className="num">
              {h}
              <span className="muted small"> / {p.hours - 1}</span>
            </span>
          </span>
          <span className="small muted">
            {h >= p.vasoStartHour ? (
              <>
                {tr(`vasopressors +${h - p.vasoStartHour} h`, `على الرافعات منذ ${h - p.vasoStartHour} س`)}
              </>
            ) : (
              tr('before vasopressors', 'قبل الرافعات الوعائية')
            )}
          </span>
        </div>
      </section>

      <Card
        title={tr('Trajectory — one shared time axis', 'المسار الزمني — محور زمني موحد')}
        actions={
          <>
            <div className="seg" role="group" aria-label={tr('Time window', 'النافذة الزمنية')}>
              {([24, 48, 'all'] as WindowMode[]).map((m) => (
                <button key={String(m)} aria-pressed={windowMode === m} onClick={() => setWindowMode(m)}>
                  {m === 'all' ? tr('Full stay', 'كامل الإقامة') : tr(`${m} h`, `${m} س`)}
                </button>
              ))}
            </div>
            {!isManual && (
              <label className="switch">
                <input type="checkbox" checked={showFuture} onChange={(e) => setShowFuture(e.target.checked)} />
                {tr('What happened next', 'ماذا حدث بعد ذلك')}
              </label>
            )}
          </>
        }
      >
        {showFuture && !isManual && <OutcomePanel p={p} h={h} />}
        <HeroChart p={p} h={h} risk={browserRisk} threshold={thr} mapLower={mapLower} showFuture={showFuture && !isManual} bedside={bedside} windowMode={windowMode} onSeek={(i) => { setPlaying(false); setH(i); }} />
      </Card>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <RulesPanel p={p} ev={ev} h={h} mapLower={mapLower} setMapLower={setMapLower} onCrt={() => setCrtOpen(true)} bedside={bedside} />
        <div className="stack">
          <AiPanel p={p} model={model} h={h} risk={risk} parity={parity} manual={isManual} />
          <Card title={tr('Handover summary', 'ملخص التسليم')} actions={<CopyButton text={[tr(`PerfusionGuard AI — ${name} — ICU hour ${h} (research prototype, not a medical device)`, `PerfusionGuard AI — ${name} — الساعة ${h} (نموذج بحثي، ليس جهازًا طبيًا)`), ...handover].join('\n')} />}>
            <div className="card-b">
              <ol className="handover">
                {handover.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
              <p className="small muted" style={{ marginTop: 8 }}>
                {tr(
                  'Generated from deterministic templates using only data up to the end of the current hour. No free-text generation.',
                  'مُولَّد من قوالب ثابتة باستخدام البيانات حتى نهاية الساعة الحالية فقط. لا يوجد توليد نصي حر.',
                )}
              </p>
            </div>
          </Card>
          <AiNoteCard
            input={{ p, h, ev, risk, threshold: thr, horizonHours: model.horizonHours, featureLabels: model.featureLabels, crt: input.crt, mapLower, handover }}
          />
        </div>
      </div>

      {crtOpen && (
        <Dialog title={tr(`Bedside CRT — ${name}, ICU hour ${h}`, `قياس CRT بجانب السرير — ${name}، الساعة ${h}`)} onClose={() => setCrtOpen(false)}>
          <div className="notice" style={{ marginBottom: 12 }}>
            {isManual
              ? tr(
                  `A result is saved to this manually entered patient at ICU hour ${h} (in this browser only). Both the rules and the model use it.`,
                  `تُحفظ النتيجة لهذا المريض المُدخل يدويًا في الساعة ${h} (في هذا المتصفح فقط). تستخدمها القواعد والنموذج معًا.`,
                )
              : tr(
                  `A result is added as a session-only bedside observation at ICU hour ${h} (not saved, not sent anywhere). The rules engine can use it; the AI model does not.`,
                  `تُضاف النتيجة كملاحظة بجانب السرير لهذه الجلسة فقط في الساعة ${h} (لا تُحفظ ولا تُرسل). يمكن لمحرك القواعد استخدامها، أما نموذج الذكاء الاصطناعي فلا يستخدمها.`,
                )}
          </div>
          <CrtTool lang={lang} onResult={onResult} />
          {bedside.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <BedsideList id={p.id} bedside={bedside} lang={lang} />
            </div>
          )}
          {isManual && p.crt.length > 0 && (
            <div className="small" style={{ marginTop: 12 }}>
              {tr('Saved CRT for this patient', 'قياسات CRT المحفوظة لهذا المريض')}:{' '}
              {p.crt.map((o, i) => (
                <span key={i} className="badge neutral" style={{ marginInlineEnd: 4 }}>
                  h{fmtNum(o.h, 1)} · {crtLabel(o.v, lang)}
                </span>
              ))}
            </div>
          )}
        </Dialog>
      )}
      <ResearchFooter />
    </div>
  );
}

function OutcomePanel({ p, h }: { p: PatientDetail; h: number }) {
  const { tr } = useLang();
  const lab = p.model.label[h];
  return (
    <div className="notice warn" style={{ margin: '10px 14px 0' }}>
      <div>
        <strong>{tr('Revealed (retrospective):', 'مكشوف (بأثر رجعي):')}</strong>{' '}
        {tr('Escalation within the next 6 h observed at this hour:', 'هل حدث تصعيد خلال الساعات الست التالية لهذه الساعة:')}{' '}
        <b>{lab == null ? tr('not defined (off vasopressors or end of record)', 'غير محدد (خارج الرافعات أو نهاية السجل)') : lab === 1 ? tr('YES', 'نعم') : tr('no', 'لا')}</b>
        {' · '}
        {tr('ICU discharge status:', 'حالة الخروج من العناية:')} <b>{p.outcome == null ? tr('not recorded', 'غير مسجلة') : p.outcome === 'Expired' ? tr('died in ICU', 'توفي في العناية') : tr('alive', 'على قيد الحياة')}</b>
        <div className="small" style={{ marginTop: 2 }}>
          {tr('The rest of the series is drawn faded. This is for demonstration only; it was never available to the rules or the model at this hour.', 'باقي السلسلة مرسوم بلون باهت. هذا للعرض فقط؛ ولم يكن متاحًا للقواعد أو النموذج في هذه الساعة.')}
        </div>
      </div>
    </div>
  );
}

function HeaderStrip({ p, h, ev, risk, thr, showFuture, bedside, name }: { p: PatientDetail; h: number; ev: RulesEvaluation; risk: number | null; thr: number; showFuture: boolean; bedside: CrtObs[]; name: string }) {
  const { tr, lang } = useLang();
  const map = p.series.map[h];
  const hr = p.series.hr[h];
  const nee = p.series.nee[h];
  const ag = p.series.agents[h] ?? [];
  const uo = p.series.uo[h];
  const lac = lastObsInWindow(p.labs.lactate, h, Infinity);
  const crt = lastObsInWindow<CrtObs>([...p.crt, ...bedside], h, Infinity);
  const cost = ev.derived.mapPerNee;
  const lastMap = map == null ? lastKnown(p.series.map, h) : null;
  const sex = p.sex == null ? null : lang === 'en' ? (p.sex === 'M' ? 'Male' : 'Female') : p.sex === 'M' ? 'ذكر' : 'أنثى';
  return (
    <section className="card pt-header" aria-label={tr('Patient summary', 'ملخص المريض')}>
      <div className="pt-title">
        <h1 dir="auto">{name}</h1>
        {p.split === 'manual' && <ManualBadge large />}
        <PriorityBadge p={ev.priority} large />
        {risk != null && (
          <span className={`badge lg ${risk >= thr ? 'high' : 'neutral'}`}>
            {tr('Model', 'النموذج')} <span className="num">{Math.round(risk * 100)}%</span>
          </span>
        )}
        {p.sepsis && <span className="badge info">{tr('Sepsis / septic shock', 'إنتان / صدمة إنتانية')}</span>}
        {showFuture && p.outcome && <span className={`badge ${p.outcome === 'Expired' ? 'high' : 'neutral'}`}>{p.outcome === 'Expired' ? tr('Died in ICU (revealed)', 'توفي في العناية (مكشوف)') : tr('Alive at ICU discharge (revealed)', 'حي عند الخروج (مكشوف)')}</span>}
      </div>
      <div className="pt-meta">
        <span>
          {tr('Age', 'العمر')} <b className="num">{p.age ?? '—'}</b>
          {p.age === 90 && p.source.startsWith('eICU') ? <span className="muted small"> {tr('(≥ 90, capped)', '(≥ 90، محدود)')}</span> : null}
        </span>
        <span>
          {tr('Sex', 'الجنس')} <b>{sex ?? <NR />}</b>
        </span>
        <span>
          {tr('Weight', 'الوزن')} {p.weightKg != null ? <b className="num">{fmtNum(p.weightKg, 1)} kg</b> : <NR />}
        </span>
        <span>
          {tr('Admission dx', 'تشخيص الدخول')} <b dir="auto">{p.admissionDx || '—'}</b>
        </span>
        {p.split === 'manual' ? (
          <span>
            {tr('Source', 'المصدر')} <b>{tr('Manual entry (this browser)', 'إدخال يدوي (هذا المتصفح)')}</b> · <span className="mono small">{p.id}</span>
          </span>
        ) : (
          <span>
            {tr('Source', 'المصدر')} <b>{p.source}</b> · <span dir="auto">{p.hospital}</span>
          </span>
        )}
        <span>
          {tr('ICU hour', 'ساعات العناية')} <b className="num">{h}</b> ·{' '}
          {p.vasoStartHour < p.hours ? (
            <>
              {tr('vasopressors since h', 'الرافعات منذ الساعة')} <b className="num">{p.vasoStartHour}</b>
            </>
          ) : (
            tr('no vasopressor documented', 'لم يُوثَّق رافع وعائي')
          )}
        </span>
      </div>
      <div className="vitals">
        <Vital label="MAP" tone={ev.results.MAP_LOW.status === 'met' ? 'red' : ''} value={map != null ? <>{fmtNum(map)} <small>mmHg</small></> : null} sub={map == null && lastMap ? tr(`last ${fmtNum(lastMap.v)} at h${lastMap.at}`, `آخر قيمة ${fmtNum(lastMap.v)} في الساعة ${lastMap.at}`) : tr(`target ≥ ${ev.results.MAP_LOW.inputs[1].value}`, `الهدف ≥ ${ev.results.MAP_LOW.inputs[1].value}`)} />
        <Vital label={tr('Heart rate', 'نبض القلب')} value={hr != null ? <>{fmtNum(hr)} <small>bpm</small></> : null} />
        <Vital
          label={tr('NEE', 'الجرعة المكافئة (NEE)')}
          value={nee != null ? <>{fmtNee(nee)} <small>mcg/kg/min</small></> : null}
          sub={(ag.length ? ag.map((a) => agentName(a, lang)).join(' + ') : tr('no vasopressor', 'لا يوجد رافع')) + (p.neeEstimated ? tr(' · dose partly estimated', ' · الجرعة مقدرة جزئيًا') : '')}
        />
        <Vital label={tr('Urine (6-h rate)', 'البول (معدل 6 ساعات)')} tone={uo != null && uo < 0.5 ? 'amber' : ''} value={uo != null ? <>{fmtNum(uo, 2)} <small>mL/kg/h</small></> : null} sub={uo == null ? tr('not charted in last 6 h', 'غير مسجل خلال 6 ساعات') : undefined} />
        <Vital
          label={tr('Lactate', 'اللاكتات')}
          tone={lac && lac.v > 2 && ageAtHour(lac.h, h) <= 8 ? 'amber' : ''}
          value={lac ? <>{fmtNum(lac.v, 1)} <small>mmol/L</small></> : null}
          naText={tr('None yet', 'لا توجد')}
          sub={lac ? agoText(ageAtHour(lac.h, h), lang) + (ageAtHour(lac.h, h) > 8 ? tr(' · stale (> 8 h)', ' · قديمة (> 8 س)') : '') : tr('no measurement so far', 'لا قياس حتى الآن')}
        />
        <Vital
          label={tr('CRT', 'زمن امتلاء الشعيرات')}
          tone={crt && crt.v === '>2s' && ageAtHour(crt.h, h) <= 8 ? 'red' : ''}
          value={crt ? crtLabel(crt.v, lang) : null}
          naText={tr('None yet', 'لا يوجد')}
          sub={crt ? `${agoText(ageAtHour(crt.h, h), lang)} · ${crt.bedside ? tr('bedside entry, this session', 'قياس بجانب السرير، هذه الجلسة') : tr('nursing', 'تمريض')}` : tr('not documented', 'غير موثق')}
        />
        <Vital label={tr('Pressure cost MAP/NEE', 'كلفة الضغط MAP/NEE')} value={cost != null ? <>{fmtNum(cost, 0)}</> : null} naText={tr('Not evaluable', 'غير قابل للتقييم')} sub={tr('mmHg per mcg/kg/min', 'ملم زئبق لكل ميكروغرام/كغ/د')} />
      </div>
    </section>
  );
}

function Vital({ label, value, sub, tone, naText }: { label: string; value: React.ReactNode | null; sub?: string; tone?: string; naText?: string }) {
  return (
    <div className={`vital ${tone ?? ''}`}>
      <div className="l">{label}</div>
      <div className="v">{value ?? <NR text={naText} />}</div>
      {sub && <div className="s" title={sub}>{sub}</div>}
    </div>
  );
}

// ---------------- Rules panel ----------------

function fmtInput(iv: RuleInputValue, h: number, lang: Lang): string | null {
  const en = lang === 'en';
  const at = (t?: number) => (t == null ? '' : en ? ` (h${fmtNum(t, Number.isInteger(t) ? 0 : 1)})` : ` (س${fmtNum(t, Number.isInteger(t) ? 0 : 1)})`);
  const nr = en ? 'not recorded' : 'غير مسجل';
  switch (iv.key) {
    case 'map':
      return `MAP ${iv.value != null ? `${fmtNum(iv.value as number)} mmHg` : nr}${at(iv.t)}`;
    case 'mapLower':
      return en ? `target ≥ ${iv.value}` : `الهدف ≥ ${iv.value}`;
    case 'nee':
      return `NEE ${iv.value != null ? fmtNee(iv.value as number) : nr}${at(iv.t)}`;
    case 'nee6':
      return `${en ? '6 h earlier' : 'قبل 6 ساعات'} ${iv.value != null ? fmtNee(iv.value as number) : nr}${iv.t != null && iv.t >= 0 ? at(iv.t) : ''}`;
    case 'agents':
      return `${en ? 'agents now' : 'الرافعات الآن'}: ${(iv.value as string[]).length ? (iv.value as string[]).map(agentShort).join('+') : en ? 'none' : 'لا يوجد'}`;
    case 'agents6':
      return iv.value == null ? null : `${en ? '6 h earlier' : 'قبل 6 ساعات'}: ${(iv.value as string[]).length ? (iv.value as string[]).map(agentShort).join('+') : en ? 'none' : 'لا يوجد'}`;
    case 'uo':
      return `${en ? 'UO 6-h rate' : 'معدل البول 6 س'} ${iv.value != null ? `${fmtNum(iv.value as number, 2)} mL/kg/h` : nr}`;
    case 'lacLast':
      return iv.value == null ? null : `${en ? 'last lactate' : 'آخر لاكتات'} ${fmtNum(iv.value as number, 1)}${at(iv.t)}${iv.t != null ? ` · ${agoText(ageAtHour(iv.t, h), lang)}` : ''}`;
    case 'lacPrev':
      return iv.value == null ? null : `${en ? 'previous' : 'السابقة'} ${fmtNum(iv.value as number, 1)}${at(iv.t)}`;
    case 'crtLast':
      return iv.value == null ? null : `CRT ${crtLabel(iv.value as string, lang)}${at(iv.t)} · ${iv.bedside ? (en ? 'bedside entry, this session' : 'قياس بجانب السرير، هذه الجلسة') : en ? 'nursing' : 'تمريض'}`;
    case 'fluidBalanceCum':
      return `${en ? 'net fluid balance' : 'صافي توازن السوائل'} ${iv.value != null ? `${(iv.value as number) > 0 ? '+' : ''}${fmtNum(iv.value as number)} mL` : nr}`;
    case 'perfusionSignals':
      return `${en ? 'hypoperfusion signals' : 'علامات نقص التروية'}: ${iv.value}`;
  }
  return null;
}

const MISSING: Record<string, [string, string]> = {
  map: ['MAP not recorded this hour', 'MAP غير مسجل في هذه الساعة'],
  nee: ['NEE not recorded this hour', 'NEE غير مسجلة في هذه الساعة'],
  nee6: ['NEE 6 h earlier not recorded', 'NEE قبل 6 ساعات غير مسجلة'],
  nee6_before_admission: ['less than 6 h of data', 'أقل من 6 ساعات من البيانات'],
  agents6_before_admission: ['less than 6 h of data', 'أقل من 6 ساعات من البيانات'],
  uo: ['urine output not charted in the last 6 h', 'كمية البول غير مسجلة خلال آخر 6 ساعات'],
  lacLast: ['no lactate in the last 8 h', 'لا توجد قيمة لاكتات خلال آخر 8 ساعات'],
  lacPrev: ['no earlier lactate 2–12 h before the last one', 'لا توجد قيمة لاكتات سابقة قبل الأخيرة بـ 2–12 ساعة'],
  crtLast: ['no CRT documented in the last 8 h', 'لم يُوثَّق CRT خلال آخر 8 ساعات'],
  fluidBalanceCum: ['fluid balance not recorded', 'توازن السوائل غير مسجل'],
  vasopressor_trend: ['vasopressor trend not evaluable', 'اتجاه الرافعات الوعائية غير قابل للتقييم'],
  perfusion_signals: ['no hypoperfusion signal evaluable', 'لا توجد علامة نقص تروية قابلة للتقييم'],
};

function StatusPill({ r }: { r: RuleResult }) {
  const { tr } = useLang();
  const label = r.status === 'met' ? tr('Met', 'متحققة') : r.status === 'not_met' ? tr('Not met', 'غير متحققة') : tr('Not evaluable', 'غير قابلة للتقييم');
  return <span className={`st ${r.status}${r.weight >= 3 ? ' sev3' : ''}`}>{label}</span>;
}

function RulesPanel({ p, ev, h, mapLower, setMapLower, onCrt, bedside }: { p: PatientDetail; ev: RulesEvaluation; h: number; mapLower: number; setMapLower: (v: number) => void; onCrt: () => void; bedside: CrtObs[] }) {
  const { tr, lang } = useLang();
  const [custom, setCustom] = useState(String(mapLower));
  useEffect(() => setCustom(String(mapLower)), [mapLower]);
  const set = setMapLower;
  return (
    <Card title={tr('Transparent rules', 'القواعد الشفافة')} actions={<button className="btn" onClick={onCrt}>{tr('Bedside CRT', 'قياس CRT بجانب السرير')}</button>}>
      <div className="prio-box">
        <PriorityBadge p={ev.priority} large />
        <span className="score">
          {tr('score', 'المجموع')} {ev.score} · {tr('hypoperfusion signals', 'علامات نقص التروية')} {ev.perfusionSignals}
        </span>
        <span className="spacer" />
        <div className="row" style={{ gap: 6 }}>
          <span className="small muted">{tr('MAP target', 'هدف MAP')}</span>
          <div className="seg" role="group" aria-label={tr('MAP lower target', 'الحد الأدنى لهدف MAP')}>
            <button aria-pressed={mapLower === 65} onClick={() => set(65)}>
              65 {tr('(default)', '(افتراضي)')}
            </button>
            <button aria-pressed={mapLower === 60} onClick={() => set(60)} title={tr('Age ≥ 65, SSC 2026', 'العمر ≥ 65، SSC 2026')}>
              60 {tr('(age ≥ 65, SSC 2026)', '(العمر ≥ 65، SSC 2026)')}
            </button>
          </div>
          <input
            className="input num"
            type="number"
            min={50}
            max={90}
            step={1}
            value={custom}
            style={{ width: 70 }}
            aria-label={tr('Custom MAP target (mmHg)', 'هدف MAP مخصص (ملم زئبق)')}
            onChange={(e) => {
              setCustom(e.target.value);
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 50 && v <= 90) set(v);
            }}
          />
        </div>
      </div>
      {p.age != null && p.age >= 65 && mapLower === 65 && (
        <div className="small muted" style={{ padding: '6px 14px 0' }}>
          {tr('Patient is ≥ 65 years: a 60 mmHg target can be selected.', 'عمر المريض ≥ 65 سنة: يمكن اختيار هدف 60 ملم زئبق.')}
        </div>
      )}
      <div>
        {RULE_DEFS.map((d) => {
          const r = ev.results[d.id];
          const inputs = r.inputs.map((iv) => fmtInput(iv, h, lang)).filter(Boolean) as string[];
          return (
            <div key={d.id} className={`rule${d.id === 'DISCORDANT' ? ' composite' : ''}`}>
              <StatusPill r={r} />
              <div>
                <div className="rn">
                  {d[lang].name} <span className="rid">{d.id}</span>
                </div>
                <div className="rc">{d[lang].condition}</div>
                <div className="ri">
                  {inputs.map((s, i) => (
                    <span key={i}>{s}</span>
                  ))}
                </div>
                {r.status === 'not_evaluable' && (
                  <div className="ri">
                    <span className="na">
                      {tr('Missing', 'ناقص')}: {r.missing.map((m) => (MISSING[m] ? MISSING[m][lang === 'en' ? 0 : 1] : m)).join('; ')}
                    </span>
                  </div>
                )}
              </div>
              <span className="rw">{d.weight ? `+${d.weight}` : ''}</span>
            </div>
          );
        })}
      </div>
      {bedside.length > 0 && (
        <div className="card-b" style={{ borderTop: '1px solid var(--border)' }}>
          <BedsideList id={p.id} bedside={bedside} lang={lang} />
        </div>
      )}
      <div className="card-b small muted" style={{ borderTop: '1px solid var(--border)' }}>
        {tr(
          'Evaluated at the end of the current hour using only earlier data. "Not evaluable" means an input is missing — it is never counted as normal. Rules flag patterns for reassessment; they do not recommend treatment.',
          'تُقيَّم في نهاية الساعة الحالية باستخدام البيانات السابقة فقط. "غير قابلة للتقييم" تعني أن أحد المدخلات ناقص — ولا تُحتسب أبدًا كقيمة طبيعية. تشير القواعد إلى أنماط تستدعي إعادة التقييم ولا توصي بعلاج.',
        )}
      </div>
    </Card>
  );
}

function BedsideList({ id, bedside, lang }: { id: string; bedside: CrtObs[]; lang: Lang }) {
  const { tr } = useLang();
  const session = useSession();
  return (
    <div className="bedside-list">
      <div className="small" style={{ fontWeight: 600 }}>
        {tr('Bedside CRT entries (this session only)', 'قياسات CRT بجانب السرير (هذه الجلسة فقط)')}
      </div>
      {bedside.map((o, i) => (
        <div className="bedside-item" key={i}>
          <span className="badge teal">{tr('bedside entry, this session', 'قياس بجانب السرير، هذه الجلسة')}</span>
          <span>
            {tr('ICU h', 'الساعة')} <span className="num">{Math.floor(o.h)}</span> · <b>{crtLabel(o.v, lang)}</b>
            {o.seconds != null && <span className="num"> · {fmtNum(o.seconds, 1)} s</span>}
            {o.method && <> · {o.method === 'video' ? tr('video', 'فيديو') : tr('manual', 'يدوي')}</>}
            {o.confidence && <> · {o.confidence === 'high' ? tr('high confidence', 'ثقة عالية') : tr('low confidence', 'ثقة منخفضة')}</>}
          </span>
          <span className="spacer" />
          <button className="btn ghost" onClick={() => session.removeBedsideCrt(id, i)} aria-label={tr('Remove entry', 'حذف القياس')}>
            <Icon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------------- AI panel ----------------

function fmtFeature(x: number | null, unit?: string) {
  if (x == null || !Number.isFinite(x)) return null;
  const a = Math.abs(x);
  const v = Number.isInteger(x) ? String(x) : a >= 100 ? fmtNum(x, 0) : a >= 10 ? fmtNum(x, 1) : a >= 1 ? fmtNum(x, 2) : fmtNum(x, 3);
  return `${v}${unit ? ` ${unit}` : ''}`;
}

function AiPanel({ p, model, h, risk, parity, manual }: { p: PatientDetail; model: ModelFile; h: number; risk: number | null; parity: { n: number; bad: number; max: number }; manual?: boolean }) {
  const { tr, lang } = useLang();
  const thr = model.threshold.value;
  const [metricsS] = useAsync(loadMetrics, []);
  const perf = metricsS.status === 'ok' ? metricsS.data : null;
  const pipe = p.model.risk[h];
  const match = risk != null && pipe != null && Math.abs(risk - pipe) < 1e-3;
  const contrib = p.model.contrib[h] ?? null;
  const maxC = contrib ? Math.max(0.01, ...contrib.map((c) => Math.abs(c.c))) : 1;
  const mid = p.model.modelId;
  return (
    <Card title={tr('AI: risk of vasopressor escalation in the next 6 h', 'الذكاء الاصطناعي: خطر تصعيد الرافعات الوعائية خلال 6 ساعات')}>
      <div className="card-b">
        {risk == null ? (
          <div className="stack">
            <NR text={tr('Not eligible this hour (no vasopressor running)', 'غير مؤهل في هذه الساعة (لا يوجد رافع وعائي)')} />
          </div>
        ) : (
          <>
            <div className="risk-big">
              <span className={`v${risk >= thr ? ' alert' : ''}`}>{(risk * 100).toFixed(1)}%</span>
              <span className={`badge ${risk >= thr ? 'high' : 'neutral'}`}>{risk >= thr ? tr('Above alert threshold', 'أعلى من عتبة التنبيه') : tr('Below alert threshold', 'أقل من عتبة التنبيه')}</span>
            </div>
            <div className="gauge" aria-hidden>
              <i className={risk >= thr ? 'alert' : ''} style={{ width: `${Math.min(100, risk * 100)}%` }} />
              <b style={{ insetInlineStart: `${thr * 100}%` }} />
            </div>
            <div className="small muted">
              {tr('Alert threshold', 'عتبة التنبيه')} <span className="num">{(thr * 100).toFixed(1)}%</span> — {model.threshold.label}
            </div>
            {perf && perf.internal.auroc != null && (
              <div className="small muted perf-caption">
                {tr('How reliable is this number?', 'ما مدى موثوقية هذا الرقم؟')}{' '}
                <span className="num" dir="ltr">AUROC {fmtNum(perf.internal.auroc, 2)}</span> {tr('internal', 'داخلي')}
                {perf.external?.auroc != null && (
                  <>
                    {' · '}
                    <span className="num" dir="ltr">{fmtNum(perf.external.auroc, 2)}</span> {tr('external', 'خارجي')}
                  </>
                )}
                {' · '}
                {tr('not calibrated locally', 'غير مُعاير محليًا')} · <a href="#model">{tr('Model card', 'بطاقة النموذج')}</a>
              </div>
            )}
            {manual ? (
              <div className="row" style={{ marginTop: 8 }}>
                <span className="chip-ok">
                  <Icon name="check" />
                  {tr('Computed in your browser (features, risk and SHAP)', 'محسوب داخل متصفحك (الميزات والخطر وSHAP)')}
                </span>
              </div>
            ) : (
            <div className="row" style={{ marginTop: 8 }}>
              {match ? (
                <span className="chip-ok">
                  <Icon name="check" />
                  {tr('Computed in-browser ✓ matches pipeline', 'محسوب داخل المتصفح ✓ مطابق لخط المعالجة')}
                </span>
              ) : (
                <span className="chip-warn">
                  {tr('In-browser value differs from pipeline', 'القيمة المحسوبة في المتصفح تختلف عن خط المعالجة')} ({pipe != null ? (pipe * 100).toFixed(2) : '—'}%)
                </span>
              )}
              <span className="small muted">
                {tr(`${parity.n - parity.bad}/${parity.n} hours match for this patient`, `${parity.n - parity.bad}/${parity.n} ساعة متطابقة لهذا المريض`)}
              </span>
            </div>
            )}
          </>
        )}
        <div className="small muted" style={{ marginTop: 8 }}>
          {manual
            ? tr(
                'Scored by the final model (trained on all eICU stays; the same model used for the MIMIC external test). Explanations: exact TreeSHAP computed in the browser.',
                'قُيّم بالنموذج النهائي (المدرّب على جميع إقامات eICU؛ وهو نفس النموذج المستخدم في الاختبار الخارجي على MIMIC). التفسيرات: TreeSHAP دقيق محسوب داخل المتصفح.',
              )
            : mid === 'final'
            ? tr('Scored by the final model. This patient is in the external test set (never used for training or tuning).', 'قُيّم بالنموذج النهائي. هذا المريض ضمن مجموعة الاختبار الخارجية (لم يُستخدم في التدريب أو الضبط).')
            : tr(`Scored out-of-fold by model ${mid}, which never saw this patient's hospital.`, `قُيّم بنموذج ${mid} خارج الطيّة، والذي لم يرَ مستشفى هذا المريض أثناء التدريب.`)}
        </div>

        {contrib && contrib.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3>{tr('Top drivers at this hour', 'أهم العوامل المؤثرة في هذه الساعة')}</h3>
              <span className="small muted">SHAP, log-odds</span>
            </div>
            <div className="drivers">
              {contrib.map((c) => {
                const lab = model.featureLabels[c.f];
                const val = fmtFeature(c.x, lab?.unit);
                const w = (Math.abs(c.c) / maxC) * 48;
                return (
                  <div className="drv" key={c.f}>
                    <div className="dl">
                      <div title={c.f}>{lab ? lab[lang] : c.f}</div>
                      <div>{val ? <bdi dir="ltr">{val}</bdi> : <span className="na-text">{tr('not recorded', 'غير مسجل')}</span>}</div>
                    </div>
                    <div className="dbar" aria-label={`${c.c >= 0 ? '+' : ''}${c.c.toFixed(2)}`}>
                      <i className={c.c >= 0 ? 'up' : 'down'} style={{ width: `${w}%` }} />
                      <span style={c.c >= 0 ? { left: `calc(50% + ${w}% + 3px)` } : { right: `calc(50% + ${w}% + 3px)` }}>
                        {c.c >= 0 ? '+' : '−'}
                        {Math.abs(c.c).toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}
              <div className="drv">
                <div />
                <div className="daxis">
                  <span>← {tr('lowers risk', 'يخفض الخطر')}</span>
                  <span>{tr('raises risk', 'يرفع الخطر')} →</span>
                </div>
              </div>
            </div>
          </div>
        )}
        <div className="notice warn" style={{ marginTop: 14 }}>
          <div className="small">
            {tr(
              manual
                ? 'Trained on public US ICU data (eICU-CRD Demo), retrospective, not clinically validated; calibration does not transfer between sites. Predicts a clinician action (escalation), not a diagnosis. Does not recommend treatment. For manually entered data the score is only as good as the values typed in.'
                : 'Trained on public US ICU data (eICU-CRD Demo), retrospective, not clinically validated. Predicts a clinician action (escalation), not a diagnosis. Does not recommend treatment. Bedside CRT entries are not model inputs.',
              manual
                ? 'دُرّب على بيانات عناية مركزة أمريكية عامة (eICU-CRD Demo) بأثر رجعي، وغير مُتحقق منه سريريًا؛ والمعايرة لا تنتقل بين المواقع. يتنبأ بإجراء سريري (التصعيد) وليس بتشخيص. لا يوصي بعلاج. في البيانات المُدخلة يدويًا تعتمد النتيجة على صحة القيم المُدخلة.'
                : 'دُرّب على بيانات عناية مركزة أمريكية عامة (eICU-CRD Demo) بأثر رجعي، وغير مُتحقق منه سريريًا. يتنبأ بإجراء سريري (التصعيد) وليس بتشخيص. لا يوصي بعلاج. قياسات CRT بجانب السرير ليست من مدخلات النموذج.',
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
