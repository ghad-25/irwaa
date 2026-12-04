/**
 * #new / #edit-<id>: enter a patient by hand (or start from the first hours of a real dataset case and continue it).
 * Data stays in this browser (localStorage). The patient is scored with the same engines as the dataset patients.
 */
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ModelFile, PatientDetail } from '../contract';
import { loadCohort, loadModel, loadPatient, slugOf, useAsync } from '../data';
import { useLang, crtLabel } from '../i18n';
import { evaluateRules } from '../engine/rules';
import { rulesInputFor } from '../session';
import { fmtNee, fmtNum } from '../engine/format';
import { Card, CopyButton, ErrorBox, Icon, Loading, NR, PriorityBadge } from '../ui/components';
import { manualToDetail, newManualId, prefillFromDataset } from '../manual/convert';
import { exportPatientJson, importPatientJson, manualStore, useManualPatients } from '../manual/store';
import { LAB_RANGES, MAX_HOURS, rangeIssue, ROW_RANGES, validateManual, type Issue, type RowField } from '../manual/validate';
import { LAB_TYPES, emptyRow, type LabType, type ManualPatient, type ManualRow } from '../manual/types';
import { ResearchFooter } from '../ui/ManualBits';
import { NumInput } from '../ui/NumInput';

const DEFAULT_CASE = 'M-39061571';

export const LAB_NAMES: Record<LabType, [string, string]> = {
  lactate: ['Lactate', 'اللاكتات'],
  creatinine: ['Creatinine', 'الكرياتينين'],
  platelets: ['Platelets', 'الصفائح'],
  bilirubin: ['Bilirubin', 'البيليروبين'],
  bicarbonate: ['Bicarbonate', 'البيكربونات'],
  wbc: ['WBC', 'كريات الدم البيضاء'],
  inr: ['INR', 'INR'],
  pao2: ['PaO2', 'PaO2'],
  fio2: ['FiO2', 'FiO2'],
};

const COLS: { f: RowField; en: string; ar: string; group: 'vitals' | 'doses' | 'io' }[] = [
  { f: 'map', en: 'MAP', ar: 'MAP', group: 'vitals' },
  { f: 'hr', en: 'HR', ar: 'النبض', group: 'vitals' },
  { f: 'spo2', en: 'SpO2', ar: 'SpO2', group: 'vitals' },
  { f: 'rr', en: 'RR', ar: 'التنفس', group: 'vitals' },
  { f: 'temp', en: 'Temp', ar: 'الحرارة', group: 'vitals' },
  { f: 'gcs', en: 'GCS', ar: 'GCS', group: 'vitals' },
  { f: 'ne', en: 'NE', ar: 'NE', group: 'doses' },
  { f: 'epi', en: 'Epi', ar: 'Epi', group: 'doses' },
  { f: 'phe', en: 'Phenyl', ar: 'Phenyl', group: 'doses' },
  { f: 'dopa', en: 'Dopa', ar: 'Dopa', group: 'doses' },
  { f: 'vaso', en: 'Vaso', ar: 'Vaso', group: 'doses' },
  { f: 'urineMl', en: 'Urine', ar: 'البول', group: 'io' },
  { f: 'fluidMl', en: 'Net fluid', ar: 'صافي السوائل', group: 'io' },
];

const blankPatient = (): ManualPatient => {
  const now = new Date().toISOString();
  return { version: 1, id: newManualId(), label: '', age: null, sex: null, weightKg: null, admissionDx: '', sepsis: false, mapTarget: 65, rows: [emptyRow()], labs: [], crt: [], createdAt: now, updatedAt: now };
};

export default function ManualEditor({ editSlug }: { editSlug?: string }) {
  const { tr } = useLang();
  const [mS, retryM] = useAsync(loadModel, []);
  const store = useManualPatients();
  const existing = editSlug ? store.patients.find((p) => slugOf(p.id) === editSlug) ?? null : null;
  if (mS.status === 'loading') return <Loading />;
  if (mS.status === 'error') return <ErrorBox error={mS.error} onRetry={retryM} />;
  if (editSlug && !existing)
    return (
      <div className="stack">
        <ErrorBox error={tr('This manually entered patient is not stored in this browser.', 'هذا المريض المُدخل يدويًا غير محفوظ في هذا المتصفح.')} />
        <a className="btn" href="#new">
          {tr('Add patient', 'إضافة مريض')}
        </a>
      </div>
    );
  return <Editor key={existing?.id ?? 'new'} initial={existing ?? blankPatient()} isNew={!existing} model={mS.data} persistent={store.persistent} />;
}

function Editor({ initial, isNew, model, persistent }: { initial: ManualPatient; isNew: boolean; model: ModelFile; persistent: boolean }) {
  const { tr, lang } = useLang();
  const [draft, setDraft] = useState<ManualPatient>(initial);
  const [dirty, setDirty] = useState(isNew);
  const [saved, setSaved] = useState<'idle' | 'saved'>('idle');
  const [showIssues, setShowIssues] = useState(false);
  const update = (f: (d: ManualPatient) => ManualPatient) => {
    setDraft((d) => f(d));
    setDirty(true);
    setSaved('idle');
  };
  const setRow = (h: number, patch: Partial<ManualRow>) =>
    update((d) => ({
      ...d,
      rows: d.rows.map((r, i) => {
        if (i !== h) return r;
        const next: ManualRow = { ...r, ...patch };
        // editing the urine volume of an hour copied from a dataset case replaces the copied urine rate with the derived one
        if ('urineMl' in patch && next.copiedUo) delete next.copiedUo;
        return next;
      }),
    }));

  const issues = useMemo(() => validateManual(draft), [draft]);
  const issueBy = useMemo(() => new Map(issues.map((i) => [i.key, i])), [issues]);
  const deferred = useDeferredValue(draft);
  const detail = useMemo(() => (deferred.rows.length ? manualToDetail(deferred, model, { contrib: false }) : null), [deferred, model]);

  const save = (open: boolean) => {
    if (issues.length) {
      setShowIssues(true);
      return;
    }
    manualStore.upsert(draft);
    setDirty(false);
    setSaved('saved');
    if (open) location.hash = `#patient-${slugOf(draft.id)}`;
    else if (isNew) location.hash = `#edit-${slugOf(draft.id)}`;
  };

  const addHour = () =>
    update((d) => {
      if (d.rows.length >= MAX_HOURS) return d;
      const last = d.rows[d.rows.length - 1];
      // convenience: doses are copied forward (infusions usually continue); everything else starts blank
      const next: ManualRow = { ...emptyRow(), ...(last ? { ne: last.ne, epi: last.epi, phe: last.phe, dopa: last.dopa, vaso: last.vaso } : {}) };
      return { ...d, rows: [...d.rows, next] };
    });
  const deleteLast = () => update((d) => ({ ...d, rows: d.rows.slice(0, -1) }));

  const ageSuggest = draft.age != null && draft.age >= 65 && draft.mapTarget === 65;
  const n = draft.rows.length;
  const last = detail && n ? n - 1 : null;
  const ev = detail && last != null ? evaluateRules(rulesInputFor(detail), last, { mapLower: draft.mapTarget }) : null;
  const risk = detail && last != null ? detail.model.risk[last] : null;
  const thr = model.threshold.value;

  return (
    <div className="stack manual-page">
      <div className="page-head">
        <div>
          <h1>
            {isNew ? tr('Add patient', 'إضافة مريض') : tr('Edit patient', 'تعديل بيانات المريض')} <span className="badge manual">{tr('Manual entry', 'إدخال يدوي')}</span>
          </h1>
          <p>
            {tr(
              'Enter hourly data since ICU admission. Rules, model risk and explanations are computed in your browser with the same code that reproduces the pipeline exactly; the model is the final model (trained on all eICU stays).',
              'أدخل البيانات كل ساعة منذ الدخول للعناية المركزة. تُحسب القواعد وخطر النموذج والتفسيرات داخل متصفحك بنفس الشيفرة التي تطابق خط المعالجة تمامًا؛ والنموذج المستخدم هو النموذج النهائي (المدرّب على جميع إقامات eICU).',
            )}
          </p>
        </div>
        {!isNew && (
          <a className="btn" href={`#patient-${slugOf(draft.id)}`}>
            <Icon name="patient" />
            {tr('Open patient view', 'فتح صفحة المريض')}
          </a>
        )}
      </div>

      <div className="notice warn" role="note">
        <div>
          <strong>{tr('Do not enter names or identifiers.', 'لا تُدخل أسماء أو أي بيانات تعريفية.')}</strong>{' '}
          {persistent
            ? tr('Data stays in this browser (local storage) and is never sent anywhere.', 'تبقى البيانات في هذا المتصفح (التخزين المحلي) ولا تُرسل إلى أي مكان.')
            : tr('Browser storage is unavailable here: entries last only until this page is closed. Use “Export patient JSON” to keep them.', 'التخزين في المتصفح غير متاح هنا: تبقى البيانات حتى إغلاق الصفحة فقط. استخدم "تصدير JSON" للاحتفاظ بها.')}
        </div>
      </div>

      {isNew && <StartFromCase draftId={draft.id} onLoad={(mp) => { setDraft(mp); setDirty(true); }} hasRows={draft.rows.some((r) => Object.values(r).some((v) => v != null && typeof v === 'number'))} />}

      <div className="grid2" style={{ alignItems: 'start' }}>
        <Demographics draft={draft} update={update} issueBy={issueBy} ageSuggest={ageSuggest} />
        <LivePanel detail={detail} ev={ev} risk={risk} thr={thr} last={last} />
      </div>

      <Card
        title={tr(`Hourly data — ${n} h`, `البيانات كل ساعة — ${n} ساعة`)}
        actions={
          <>
            <button className="btn" onClick={deleteLast} disabled={n === 0}>
              {tr('Delete last hour', 'حذف آخر ساعة')}
            </button>
            <button className="btn primary" onClick={addHour} disabled={n >= MAX_HOURS}>
              + {tr('Add next hour', 'إضافة الساعة التالية')}
            </button>
          </>
        }
      >
        <div className="card-b small muted" style={{ paddingBottom: 0 }}>
          {tr(
            'One row per hour since ICU admission (hour 0 = first hour). Blank = not recorded (never treated as normal). Doses in mcg/kg/min, vasopressin in U/min; a blank dose means the drug is not running. “Add next hour” copies the doses forward. Urine = volume charted for that hour (mL); after a blank hour the next volume is treated as covering the time since the previous chart, as in the dataset pipeline. Net fluid = intake − output for that hour (mL).',
            'صف لكل ساعة منذ الدخول للعناية (الساعة 0 = أول ساعة). الخانة الفارغة = غير مسجل (لا تُعامل كقيمة طبيعية). الجرعات بالميكروغرام/كغ/دقيقة والفازوبريسين بالوحدة/دقيقة؛ الجرعة الفارغة تعني أن الدواء متوقف. زر "إضافة الساعة التالية" ينسخ الجرعات. البول = الحجم المسجل لتلك الساعة (مل)؛ بعد ساعة فارغة يُعتبر الحجم التالي مغطيًا للفترة منذ التسجيل السابق كما في خط المعالجة. صافي السوائل = الداخل − الخارج لتلك الساعة (مل).',
          )}
        </div>
        <HourGrid draft={draft} detail={detail} setRow={setRow} issueBy={issueBy} />
        {n === 0 && <div className="card-b muted">{tr('No hours yet — use “Add next hour”.', 'لا توجد ساعات بعد — استخدم "إضافة الساعة التالية".')}</div>}
      </Card>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <LabsPanel draft={draft} update={update} issueBy={issueBy} />
        <CrtPanel draft={draft} update={update} issueBy={issueBy} />
      </div>

      <Card>
        <div className="card-b stack">
          {showIssues && issues.length > 0 && (
            <div className="notice err" role="alert">
              <div>
                <strong>{tr(`Please fix ${issues.length} value(s) before saving.`, `يرجى تصحيح ${issues.length} قيمة قبل الحفظ.`)}</strong>
                <ul className="small" style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>
                  {issues.slice(0, 8).map((i) => (
                    <li key={i.key}>
                      <span className="mono">{describeKey(i.key, lang)}</span>: {lang === 'en' ? i.en : i.ar}
                    </li>
                  ))}
                  {issues.length > 8 && <li>…</li>}
                </ul>
              </div>
            </div>
          )}
          <div className="row">
            <button className="btn primary" onClick={() => save(true)}>
              {tr('Save and open patient view', 'حفظ وفتح صفحة المريض')}
            </button>
            <button className="btn" onClick={() => save(false)}>
              {tr('Save', 'حفظ')}
            </button>
            <span className="small muted" aria-live="polite">
              {saved === 'saved' ? tr('Saved in this browser.', 'تم الحفظ في هذا المتصفح.') : dirty ? tr('Unsaved changes', 'تغييرات غير محفوظة') : ''}
            </span>
            <span className="spacer" />
            {!isNew && <DeleteButton id={draft.id} />}
          </div>
        </div>
      </Card>

      <ImportExport draft={draft} isNew={isNew} onImport={(mp) => { setDraft(mp); setDirty(true); }} />
      <ResearchFooter />
    </div>
  );
}

function describeKey(key: string, lang: 'en' | 'ar'): string {
  const en = lang === 'en';
  const m = /^row:(\d+):(\w+)$/.exec(key);
  if (m) {
    const c = COLS.find((x) => x.f === m[2]);
    return `${en ? 'h' : 'س'}${m[1]} ${c ? c[lang] : m[2]}`;
  }
  if (key.startsWith('lab:')) return `${en ? 'lab' : 'تحليل'} #${Number(key.slice(4)) + 1}`;
  if (key.startsWith('crt:')) return `CRT #${Number(key.slice(4)) + 1}`;
  const names: Record<string, [string, string]> = { age: ['Age', 'العمر'], weightKg: ['Weight', 'الوزن'], mapTarget: ['MAP target', 'هدف MAP'], label: ['Label', 'التسمية'], rows: ['Hours', 'الساعات'] };
  return names[key] ? names[key][en ? 0 : 1] : key;
}


function FieldMsg({ issue }: { issue?: Issue | null }) {
  const { lang } = useLang();
  if (!issue) return null;
  return <div className="field-err">{lang === 'en' ? issue.en : issue.ar}</div>;
}

function Labeled({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="form-row">
      <span className="form-l">{label}</span>
      <span className="form-c">
        {children}
        {hint}
      </span>
    </label>
  );
}

// ---------------- demographics ----------------

function Demographics({ draft, update, issueBy, ageSuggest }: { draft: ManualPatient; update: (f: (d: ManualPatient) => ManualPatient) => void; issueBy: Map<string, Issue>; ageSuggest: boolean }) {
  const { tr } = useLang();
  const set = <K extends keyof ManualPatient>(k: K, v: ManualPatient[K]) => update((d) => ({ ...d, [k]: v }));
  return (
    <Card title={tr('Patient', 'المريض')}>
      <div className="card-b form">
        <Labeled label={tr('Bed / label', 'السرير / التسمية')} hint={<div className="small muted">{tr('Free text such as “Bed 4”. Do not enter names or identifiers.', 'نص حر مثل "سرير 4". لا تُدخل أسماء أو بيانات تعريفية.')}</div>}>
          <input className="input" value={draft.label} maxLength={40} onChange={(e) => set('label', e.target.value)} placeholder={tr('e.g. Bed 4', 'مثال: سرير 4')} />
          <FieldMsg issue={issueBy.get('label')} />
        </Labeled>
        <Labeled label={tr('Age (years)', 'العمر (سنة)')}>
          <NumInput value={draft.age} onChange={(v) => set('age', v)} issue={issueBy.get('age')} label={tr('Age', 'العمر')} width={90} />
          <FieldMsg issue={issueBy.get('age')} />
        </Labeled>
        <Labeled label={tr('Sex', 'الجنس')}>
          <div className="seg" role="group" aria-label={tr('Sex', 'الجنس')}>
            {([['M', tr('Male', 'ذكر')], ['F', tr('Female', 'أنثى')], [null, tr('Not recorded', 'غير مسجل')]] as const).map(([v, l]) => (
              <button type="button" key={String(v)} aria-pressed={draft.sex === v} onClick={() => set('sex', v)}>
                {l}
              </button>
            ))}
          </div>
        </Labeled>
        <Labeled label={tr('Weight (kg) — required', 'الوزن (كغ) — مطلوب')} hint={<div className="small muted">{tr('Needed to convert urine volume to mL/kg/h.', 'لازم لتحويل حجم البول إلى مل/كغ/ساعة.')}</div>}>
          <NumInput value={draft.weightKg} onChange={(v) => set('weightKg', v)} issue={issueBy.get('weightKg')} label={tr('Weight', 'الوزن')} width={90} />
          <FieldMsg issue={issueBy.get('weightKg')} />
        </Labeled>
        <Labeled label={tr('Admission diagnosis', 'تشخيص الدخول')}>
          <input className="input" dir="auto" value={draft.admissionDx} maxLength={200} onChange={(e) => set('admissionDx', e.target.value)} placeholder={tr('e.g. Septic shock, pneumonia', 'مثال: صدمة إنتانية، التهاب رئوي')} />
        </Labeled>
        <Labeled label={tr('Sepsis / septic shock', 'إنتان / صدمة إنتانية')}>
          <span className="switch">
            <input type="checkbox" checked={draft.sepsis} onChange={(e) => set('sepsis', e.target.checked)} aria-label={tr('Sepsis / septic shock', 'إنتان / صدمة إنتانية')} />
            {draft.sepsis ? tr('Yes', 'نعم') : tr('No', 'لا')}
          </span>
        </Labeled>
        <Labeled
          label={tr('MAP target (mmHg)', 'هدف MAP (ملم زئبق)')}
          hint={
            ageSuggest ? (
              <div className="small" style={{ marginTop: 4 }}>
                {tr('Patient is ≥ 65 years: a 60 mmHg target can be selected (SSC 2026).', 'عمر المريض ≥ 65 سنة: يمكن اختيار هدف 60 ملم زئبق (SSC 2026).')}{' '}
                <button type="button" className="btn" onClick={() => set('mapTarget', 60)}>
                  {tr('Use 60', 'استخدم 60')}
                </button>
              </div>
            ) : undefined
          }
        >
          <NumInput value={draft.mapTarget} onChange={(v) => set('mapTarget', v as number)} issue={issueBy.get('mapTarget')} label={tr('MAP target', 'هدف MAP')} width={90} />
          <FieldMsg issue={issueBy.get('mapTarget')} />
        </Labeled>
      </div>
    </Card>
  );
}

// ---------------- live result ----------------

function LivePanel({ detail, ev, risk, thr, last }: { detail: PatientDetail | null; ev: ReturnType<typeof evaluateRules> | null; risk: number | null; thr: number; last: number | null }) {
  const { tr } = useLang();
  return (
    <Card title={tr('Live result at the latest hour', 'النتيجة الحية في آخر ساعة')}>
      <div className="card-b stack">
        {!detail || last == null || !ev ? (
          <NR text={tr('Add an hour to see the result', 'أضف ساعة لرؤية النتيجة')} />
        ) : (
          <>
            <div className="row">
              <span className="small muted">{tr('ICU hour', 'الساعة')}</span> <b className="num">{last}</b>
              <PriorityBadge p={ev.priority} large />
              {risk != null ? (
                <span className={`badge lg ${risk >= thr ? 'high' : 'neutral'}`}>
                  {tr('Model', 'النموذج')} <span className="num">{(risk * 100).toFixed(1)}%</span>
                </span>
              ) : (
                <span className="badge neutral">{tr('Model: not eligible (no vasopressor or hour 0)', 'النموذج: غير مؤهل (لا رافع وعائي أو الساعة 0)')}</span>
              )}
            </div>
            <div className="small">
              NEE <b className="num">{fmtNee(detail.series.nee[last]) ?? '—'}</b> mcg/kg/min · {tr('UO 6-h rate', 'معدل البول 6 س')}{' '}
              {detail.series.uo[last] != null ? <><b className="num">{fmtNum(detail.series.uo[last], 2)}</b> mL/kg/h</> : <NR />} · {tr('fluid balance', 'توازن السوائل')}{' '}
              {detail.series.fluidBalanceCum[last] != null ? <><b className="num">{fmtNum(detail.series.fluidBalanceCum[last])}</b> mL</> : <NR />}
            </div>
            <div className="small">
              {tr('Rules fired', 'القواعد المتحققة')}: {ev.fired.length ? <span className="mono">{ev.fired.join(', ')}</span> : tr('none', 'لا شيء')}
            </div>
            <div className="small muted">
              {tr(`Alert threshold ${(thr * 100).toFixed(1)}%. Full charts, explanations and the handover are on the patient view after saving.`, `عتبة التنبيه ${(thr * 100).toFixed(1)}%. الرسوم الكاملة والتفسيرات وملخص التسليم في صفحة المريض بعد الحفظ.`)}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

// ---------------- hourly grid ----------------

function HourGrid({ draft, detail, setRow, issueBy }: { draft: ManualPatient; detail: PatientDetail | null; setRow: (h: number, p: Partial<ManualRow>) => void; issueBy: Map<string, Issue> }) {
  const { tr, lang } = useLang();
  const endRef = useRef<HTMLTableRowElement>(null);
  const prevN = useRef(draft.rows.length);
  useEffect(() => {
    if (draft.rows.length > prevN.current) endRef.current?.scrollIntoView({ block: 'nearest' });
    prevN.current = draft.rows.length;
  }, [draft.rows.length]);
  if (!draft.rows.length) return null;
  const unit = (f: RowField) => ROW_RANGES[f].unit;
  return (
    <div className="tbl-wrap grid-ed" dir="ltr">
      <table className="tbl" dir="ltr">
        <thead>
          <tr>
            <th className="sticky-c">{tr('Hour', 'الساعة')}</th>
            {COLS.map((c) => (
              <th key={c.f} className={`g-${c.group}`}>
                {c[lang]}
                <div className="th-u">{unit(c.f)}</div>
              </th>
            ))}
            <th className="g-derived">
              NEE<div className="th-u">{tr('derived', 'محسوب')}</div>
            </th>
            <th className="g-derived">
              {tr('UO 6 h', 'البول 6 س')}
              <div className="th-u">mL/kg/h</div>
            </th>
            <th className="g-derived">
              {tr('Cum. fluid', 'السوائل التراكمية')}
              <div className="th-u">mL</div>
            </th>
          </tr>
        </thead>
        <tbody>
          {draft.rows.map((r, h) => (
            <tr key={h} ref={h === draft.rows.length - 1 ? endRef : undefined} className={r.copiedUo ? 'copied' : undefined}>
              <td className="sticky-c num">
                {h}
                {r.copiedUo && (
                  <span className="copied-tag" title={tr('Copied from the real case', 'منسوخ من الحالة الحقيقية')}>
                    {tr('case', 'حالة')}
                  </span>
                )}
              </td>
              {COLS.map((c) => (
                <td key={c.f}>
                  <NumInput
                    value={r[c.f]}
                    onChange={(v) => setRow(h, { [c.f]: v } as Partial<ManualRow>)}
                    issue={issueBy.get(`row:${h}:${c.f}`)}
                    label={`${tr('Hour', 'الساعة')} ${h} ${c[lang]}`}
                    placeholder={c.f === 'urineMl' && r.copiedUo ? tr('case', 'حالة') : undefined}
                  />
                </td>
              ))}
              <td className="n derived">{detail ? fmtNee(detail.series.nee[h]) : ''}</td>
              <td className="n derived">{detail && detail.series.uo[h] != null ? fmtNum(detail.series.uo[h], 2) : '—'}</td>
              <td className="n derived">{detail && detail.series.fluidBalanceCum[h] != null ? fmtNum(detail.series.fluidBalanceCum[h]) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- labs ----------------

function LabsPanel({ draft, update, issueBy }: { draft: ManualPatient; update: (f: (d: ManualPatient) => ManualPatient) => void; issueBy: Map<string, Issue> }) {
  const { tr, lang } = useLang();
  const [type, setType] = useState<LabType>('lactate');
  const [hour, setHour] = useState<number | null>(null);
  const [value, setValue] = useState<number | null>(null);
  const [err, setErr] = useState<Issue | null>(null);
  const n = draft.rows.length;
  const add = () => {
    const h = hour ?? (n ? n - 1 : 0);
    const vi = rangeIssue('new', value, LAB_RANGES[type], true);
    if (vi) return setErr(vi);
    if (!(h >= -24 && h < n)) return setErr({ key: 'new', en: `Hour must be between −24 and ${n} (before the end of the last hour entered)`, ar: `يجب أن تكون الساعة بين −24 و${n} (قبل نهاية آخر ساعة مُدخلة)` });
    setErr(null);
    update((d) => ({ ...d, labs: [...d.labs, { type, h, v: value as number }] }));
    setValue(null);
  };
  const sorted = draft.labs.map((l, i) => ({ l, i })).sort((a, b) => a.l.h - b.l.h || a.i - b.i);
  return (
    <Card title={tr('Labs', 'التحاليل')}>
      <div className="card-b stack">
        <div className="row add-row">
          <select className="input" value={type} onChange={(e) => setType(e.target.value as LabType)} aria-label={tr('Lab', 'التحليل')}>
            {LAB_TYPES.map((t) => (
              <option key={t} value={t}>
                {LAB_NAMES[t][lang === 'en' ? 0 : 1]} {LAB_RANGES[t].unit ? `(${LAB_RANGES[t].unit})` : ''}
              </option>
            ))}
          </select>
          <span className="field">
            {tr('hour', 'الساعة')}
            <NumInput value={hour} onChange={setHour} label={tr('Lab hour (result available)', 'ساعة التحليل (وقت توفر النتيجة)')} width={74} placeholder={n ? String(n - 1) : '0'} />
          </span>
          <span className="field">
            {tr('value', 'القيمة')}
            <NumInput value={value} onChange={setValue} label={tr('Lab value', 'قيمة التحليل')} width={84} />
          </span>
          <button className="btn" onClick={add}>
            + {tr('Add lab', 'إضافة تحليل')}
          </button>
        </div>
        {err && <div className="field-err">{lang === 'en' ? err.en : err.ar}</div>}
        <div className="small muted">
          {tr(
            'Hour = when the result became available, in hours since ICU admission (decimals allowed, e.g. 3.5; down to −24 for pre-admission results). FiO2 in %. PaO2/FiO2 is used when both are within 2 h.',
            'الساعة = وقت توفر النتيجة بالساعات منذ الدخول للعناية (يُسمح بالكسور مثل 3.5؛ حتى −24 للنتائج قبل الدخول). FiO2 بالنسبة المئوية. تُستخدم نسبة PaO2/FiO2 عندما يكون الفرق بينهما ساعتين أو أقل.',
          )}
        </div>
        {sorted.length > 0 && (
          <div className="obs-list">
          <table className="tbl">
            <tbody>
              {sorted.map(({ l, i }) => (
                <tr key={i}>
                  <td>{LAB_NAMES[l.type][lang === 'en' ? 0 : 1]}</td>
                  <td className="n">h {l.h}</td>
                  <td className="n">
                    {l.v} <span className="muted">{LAB_RANGES[l.type].unit}</span>
                  </td>
                  <td>
                    <FieldMsg issue={issueBy.get(`lab:${i}`)} />
                  </td>
                  <td style={{ textAlign: 'end' }}>
                    <button className="btn ghost" aria-label={tr('Remove lab', 'حذف التحليل')} onClick={() => update((d) => ({ ...d, labs: d.labs.filter((_, k) => k !== i) }))}>
                      <Icon name="close" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </Card>
  );
}

// ---------------- CRT ----------------

function CrtPanel({ draft, update, issueBy }: { draft: ManualPatient; update: (f: (d: ManualPatient) => ManualPatient) => void; issueBy: Map<string, Issue> }) {
  const { tr, lang } = useLang();
  const n = draft.rows.length;
  const [hour, setHour] = useState<number | null>(null);
  const [delayed, setDelayed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const add = () => {
    const h = hour ?? (n ? n - 1 : 0);
    if (!(h >= 0 && h < n)) return setErr(tr(`Hour must be between 0 and ${n}`, `يجب أن تكون الساعة بين 0 و${n}`));
    setErr(null);
    update((d) => ({ ...d, crt: [...d.crt, { h, v: delayed ? '>2s' : 'normal', method: 'clinical' }] }));
  };
  const sorted = draft.crt.map((c, i) => ({ c, i })).sort((a, b) => a.c.h - b.c.h || a.i - b.i);
  return (
    <Card title={tr('Capillary refill (CRT)', 'زمن امتلاء الشعيرات (CRT)')}>
      <div className="card-b stack">
        <div className="row add-row">
          <span className="field">
            {tr('hour', 'الساعة')}
            <NumInput value={hour} onChange={setHour} label={tr('CRT hour', 'ساعة قياس CRT')} width={74} placeholder={n ? String(n - 1) : '0'} />
          </span>
          <div className="seg" role="group" aria-label="CRT">
            <button type="button" aria-pressed={!delayed} onClick={() => setDelayed(false)}>
              {tr('Normal (≤ 2 s)', 'طبيعي (≤ 2 ث)')}
            </button>
            <button type="button" aria-pressed={delayed} onClick={() => setDelayed(true)}>
              {tr('Delayed (> 2 s)', 'متأخر (> 2 ث)')}
            </button>
          </div>
          <button className="btn" onClick={add}>
            + {tr('Add CRT', 'إضافة CRT')}
          </button>
        </div>
        {err && <div className="field-err">{err}</div>}
        <div className="small muted">{tr('CRT is a model input (delayed, hours since check) and a rule input (last check ≤ 8 h old). The CRT page can also save a timed measurement here.', 'CRT من مدخلات النموذج (متأخر، الساعات منذ الفحص) ومن مدخلات القواعد (آخر فحص خلال 8 ساعات). يمكن لصفحة قياس CRT أيضًا حفظ قياس هنا.')}</div>
        {sorted.length > 0 && (
          <div className="obs-list">
          <table className="tbl">
            <tbody>
              {sorted.map(({ c, i }) => (
                <tr key={i}>
                  <td className="n">h {c.h}</td>
                  <td>
                    <span className={`badge ${c.v === '>2s' ? 'high' : 'low'}`}>{crtLabel(c.v, lang)}</span>
                    {c.seconds != null && <span className="num small"> {fmtNum(c.seconds, 1)} s</span>}
                    {c.method === 'video' && <span className="small muted"> · {tr('video', 'فيديو')}</span>}
                  </td>
                  <td>
                    <FieldMsg issue={issueBy.get(`crt:${i}`)} />
                  </td>
                  <td style={{ textAlign: 'end' }}>
                    <button className="btn ghost" aria-label={tr('Remove CRT', 'حذف CRT')} onClick={() => update((d) => ({ ...d, crt: d.crt.filter((_, k) => k !== i) }))}>
                      <Icon name="close" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </Card>
  );
}

// ---------------- start from a real case ----------------

function StartFromCase({ draftId, onLoad, hasRows }: { draftId: string; onLoad: (mp: ManualPatient) => void; hasRows: boolean }) {
  const { tr } = useLang();
  const [cS] = useAsync(loadCohort, []);
  const [pid, setPid] = useState(DEFAULT_CASE);
  const [hours, setHours] = useState<number | null>(8);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const patients = cS.status === 'ok' ? cS.data.patients : [];
  const sel = patients.find((p) => p.id === pid);
  const go = async () => {
    if (!sel) return;
    setState('loading');
    try {
      const p = await loadPatient(sel.id);
      const n = Math.max(1, Math.min(p.hours, Math.floor(hours ?? 8)));
      onLoad(prefillFromDataset(p, n, draftId, new Date().toISOString()));
      setState('idle');
    } catch {
      setState('error');
    }
  };
  return (
    <Card title={tr('Start from a real case', 'البدء من حالة حقيقية')}>
      <div className="card-b stack">
        <div className="small muted">
          {tr(
            'Copies the first hours of a real de-identified patient exactly (vitals, doses, urine rates, fluid balance, labs and CRT known by then). You can then add the next hours yourself and watch the rules and the risk change.',
            'ينسخ الساعات الأولى من مريض حقيقي مُزال الهوية كما هي تمامًا (العلامات الحيوية، الجرعات، معدلات البول، توازن السوائل، والتحاليل وCRT المعروفة حتى ذلك الوقت). ثم يمكنك إضافة الساعات التالية بنفسك ومشاهدة تغير القواعد والخطر.',
          )}
        </div>
        <div className="row add-row">
          <select className="input" value={pid} onChange={(e) => setPid(e.target.value)} aria-label={tr('Dataset patient', 'مريض من البيانات')} style={{ maxWidth: 320 }}>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
                {p.id === DEFAULT_CASE ? ` (${tr('demo case', 'حالة العرض')})` : ''} · {p.admissionDx.slice(0, 32)}
              </option>
            ))}
          </select>
          <span className="field">
            {tr('first', 'أول')}
            <NumInput value={hours} onChange={setHours} label={tr('Hours to copy', 'عدد الساعات المنسوخة')} width={64} />
            {tr('hours', 'ساعات')}
            {sel && <span className="muted small">(≤ {sel.hours})</span>}
          </span>
          <button className="btn primary" onClick={go} disabled={!sel || state === 'loading' || hours == null || !(hours >= 1)}>
            {state === 'loading' ? tr('Loading…', 'جارٍ التحميل…') : tr('Prefill', 'تعبئة')}
          </button>
        </div>
        {hasRows && <div className="small muted">{tr('Prefilling replaces the current draft.', 'التعبئة تستبدل المسودة الحالية.')}</div>}
        {state === 'error' && <div className="field-err">{tr('Could not load that patient.', 'تعذر تحميل هذا المريض.')}</div>}
      </div>
    </Card>
  );
}

// ---------------- import / export / delete ----------------

function ImportExport({ draft, isNew, onImport }: { draft: ManualPatient; isNew: boolean; onImport: (mp: ManualPatient) => void }) {
  const { tr } = useLang();
  const [mode, setMode] = useState<'none' | 'export' | 'import'>('none');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const exported = useMemo(() => exportPatientJson(draft), [draft]);
  const doImport = (t: string) => {
    const r = importPatientJson(t);
    if (!r.ok) return setMsg({ ok: false, t: r.error === 'json' ? tr('Not valid JSON.', 'ليس JSON صالحًا.') : tr('Not a PerfusionGuard manual patient file.', 'ليس ملف مريض يدوي من PerfusionGuard.') });
    let p = r.patient;
    // never overwrite another stored patient silently: a colliding id becomes a copy
    if (manualStore.get(p.id) && p.id !== draft.id) p = { ...p, id: newManualId() };
    if (!isNew && p.id !== draft.id) p = { ...p, id: draft.id };
    onImport(p);
    setMsg({ ok: true, t: tr('Loaded into the editor — review and press Save.', 'تم التحميل في المحرر — راجع ثم اضغط حفظ.') });
  };
  return (
    <Card
      title={tr('Patient JSON', 'ملف JSON للمريض')}
      actions={
        <div className="seg" role="group">
          <button aria-pressed={mode === 'export'} onClick={() => setMode(mode === 'export' ? 'none' : 'export')}>
            {tr('Export patient JSON', 'تصدير JSON')}
          </button>
          <button aria-pressed={mode === 'import'} onClick={() => setMode(mode === 'import' ? 'none' : 'import')}>
            {tr('Import patient JSON', 'استيراد JSON')}
          </button>
        </div>
      }
    >
      {mode === 'export' && (
        <div className="card-b stack">
          <CopyButton text={exported} />
          <textarea className="input json-box" readOnly value={exported} aria-label={tr('Patient JSON', 'ملف JSON للمريض')} onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
      {mode === 'import' && (
        <div className="card-b stack">
          <textarea className="input json-box" value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('Paste exported JSON here', 'الصق ملف JSON المُصدَّر هنا')} aria-label={tr('JSON to import', 'JSON للاستيراد')} dir="ltr" />
          <div className="row">
            <button className="btn primary" onClick={() => doImport(text)} disabled={!text.trim()}>
              {tr('Load into editor', 'تحميل في المحرر')}
            </button>
            <label className="btn">
              {tr('Choose file…', 'اختر ملفًا…')}
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 2_000_000) return setMsg({ ok: false, t: tr('File too large.', 'الملف كبير جدًا.') });
                  void f.text().then((t) => {
                    setText(t);
                    doImport(t);
                  });
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      )}
      {msg && (
        <div className="card-b" style={{ paddingTop: 0 }}>
          <span className={msg.ok ? 'chip-ok' : 'field-err'}>{msg.t}</span>
        </div>
      )}
      {mode === 'none' && <div className="card-b small muted">{tr('Move a manually entered patient between browsers. The file contains only what you typed.', 'انقل مريضًا مُدخلًا يدويًا بين المتصفحات. يحتوي الملف فقط على ما أدخلته.')}</div>}
    </Card>
  );
}

export function DeleteButton({ id, after = '#ward' }: { id: string; after?: string }) {
  const { tr } = useLang();
  const [ask, setAsk] = useState(false);
  if (!ask)
    return (
      <button className="btn danger" onClick={() => setAsk(true)}>
        {tr('Delete patient', 'حذف المريض')}
      </button>
    );
  return (
    <span className="confirm" role="alertdialog" aria-label={tr('Confirm delete', 'تأكيد الحذف')}>
      <span className="small">{tr('Delete this patient from this browser? This cannot be undone.', 'حذف هذا المريض من هذا المتصفح؟ لا يمكن التراجع.')}</span>
      <button
        className="btn danger"
        onClick={() => {
          manualStore.remove(id);
          location.hash = after;
        }}
      >
        {tr('Delete', 'حذف')}
      </button>
      <button className="btn" onClick={() => setAsk(false)} autoFocus>
        {tr('Cancel', 'إلغاء')}
      </button>
    </span>
  );
}
