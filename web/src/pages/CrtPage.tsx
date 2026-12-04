import { useState } from 'react';
import { useLang } from '../i18n';
import { CrtTool, crtIsPlaceholder, type CrtResult } from '../crt';
import { Card } from '../ui/components';
import { fmtNum } from '../engine/format';
import { manualStore, useManualPatients } from '../manual/store';
import { slugOf } from '../data';
import { NumInput } from '../ui/NumInput';
import { ResearchFooter } from '../ui/ManualBits';

export default function CrtPage() {
  const { tr, lang } = useLang();
  const [results, setResults] = useState<CrtResult[]>([]);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{tr('Capillary refill time (CRT) measurement', 'قياس زمن امتلاء الشعيرات (CRT)')}</h1>
          <p>
            {tr(
              'A standardised bedside CRT measurement. To use a result in a patient’s rules, open the patient and choose “Bedside CRT”, or save it here to one of your manually entered patients. Otherwise results on this page are not linked to any patient and are not stored.',
              'قياس موحد لزمن امتلاء الشعيرات بجانب السرير. لاستخدام النتيجة في قواعد مريض معيّن، افتح ملف المريض واختر "قياس CRT بجانب السرير"، أو احفظها هنا لأحد المرضى المُدخلين يدويًا. وإلا فنتائج هذه الصفحة غير مرتبطة بأي مريض ولا تُحفظ.',
            )}
          </p>
        </div>
      </div>
      {crtIsPlaceholder && (
        <div className="notice warn">
          {tr('The video-based CRT module is not installed in this build; a manual stopwatch is shown instead.', 'وحدة قياس CRT بالفيديو غير مثبتة في هذا الإصدار؛ تُعرض ساعة توقيت يدوية بدلًا منها.')}
        </div>
      )}
      <Card>
        <div className="card-b">
          <CrtTool lang={lang} onResult={(r) => setResults((x) => [r, ...x].slice(0, 10))} />
        </div>
      </Card>
      {results.length > 0 && (
        <Card title={tr('Results this session (not stored)', 'نتائج هذه الجلسة (غير محفوظة)')}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{tr('Seconds', 'الثواني')}</th>
                  <th>{tr('Category', 'التصنيف')}</th>
                  <th>{tr('Confidence', 'الثقة')}</th>
                  <th>{tr('Method', 'الطريقة')}</th>
                  <th>{tr('Save to patient', 'حفظ للمريض')}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={i}>
                    <td className="n">{results.length - i}</td>
                    <td className="n">{fmtNum(r.seconds, 1)}</td>
                    <td>
                      <span className={`badge ${r.category === 'delayed' ? 'high' : 'low'}`}>{r.category === 'delayed' ? tr('Delayed', 'متأخر') : tr('Normal', 'طبيعي')}</span>
                    </td>
                    <td>{r.confidence === 'high' ? tr('high', 'عالية') : tr('low', 'منخفضة')}</td>
                    <td>{r.method === 'video' ? tr('video', 'فيديو') : tr('manual', 'يدوي')}</td>
                    <td>
                      <SaveToPatient r={r} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <ResearchFooter />
    </div>
  );
}

/** Save one CRT result as an observation of a manually entered patient (rules AND model input). */
function SaveToPatient({ r }: { r: CrtResult }) {
  const { tr } = useLang();
  const { patients } = useManualPatients();
  const usable = patients.filter((p) => p.rows.length > 0);
  const [open, setOpen] = useState(false);
  const [pid, setPid] = useState<string>('');
  const [hour, setHour] = useState<number | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!usable.length) return <span className="small muted">{tr('no manual patients', 'لا يوجد مرضى يدويون')}</span>;
  if (done)
    return (
      <span className="chip-ok">
        {tr('Saved', 'تم الحفظ')} · <a href={`#patient-${slugOf(done)}`}>{tr('open', 'فتح')}</a>
      </span>
    );
  if (!open)
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        {tr('Save to patient', 'حفظ للمريض')}
      </button>
    );
  const sel = usable.find((p) => p.id === pid) ?? usable[0];
  const last = sel.rows.length - 1;
  const save = () => {
    const h = hour ?? last;
    if (!(h >= 0 && h < sel.rows.length)) return setErr(tr(`Hour must be between 0 and ${sel.rows.length}`, `يجب أن تكون الساعة بين 0 و${sel.rows.length}`));
    manualStore.addCrt(sel.id, { h, v: r.category === 'delayed' ? '>2s' : '<2s', seconds: r.seconds, method: r.method });
    setDone(sel.id);
  };
  return (
    <div className="row" style={{ gap: 6 }}>
      <select className="input" value={sel.id} onChange={(e) => setPid(e.target.value)} aria-label={tr('Patient', 'المريض')}>
        {usable.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label || p.id}
          </option>
        ))}
      </select>
      <span className="field">
        {tr('hour', 'الساعة')}
        <NumInput value={hour} onChange={setHour} label={tr('ICU hour of the measurement', 'ساعة القياس')} width={70} placeholder={String(last)} />
      </span>
      <button className="btn primary" onClick={save}>
        {tr('Save', 'حفظ')}
      </button>
      {err && <span className="field-err">{err}</span>}
    </div>
  );
}
