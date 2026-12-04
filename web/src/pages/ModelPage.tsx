import type { EvalBlock, Metrics, ModelFile } from '../contract';
import { loadMetrics, loadModel, useAsync } from '../data';
import { useLang } from '../i18n';
import { fmtNum } from '../engine/format';
import { Card, ErrorBox, Loading } from '../ui/components';
import { DiscordantEvidence, PressureCostFull } from '../ui/evidence';

interface Series {
  name: string;
  color: string;
  dash?: string;
  pts: [number, number][];
  points?: boolean;
  sizes?: number[];
}

function XYPlot({ series, xLabel, yLabel, diag, hlines, aria }: { series: Series[]; xLabel: string; yLabel: string; diag?: boolean; hlines?: { y: number; color: string }[]; aria: string }) {
  const W = 320;
  const H = 280;
  const l = 40;
  const r = 10;
  const t = 10;
  const b = 36;
  const pw = W - l - r;
  const ph = H - t - b;
  const x = (v: number) => l + v * pw;
  const y = (v: number) => t + ph - v * ph;
  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const maxN = Math.max(1, ...series.flatMap((s) => s.sizes ?? []));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="plot" role="img" aria-label={aria} style={{ width: '100%', maxWidth: 420, direction: 'ltr' }}>
      {ticks.map((v) => (
        <g key={v}>
          <line className="gr" x1={x(0)} x2={x(1)} y1={y(v)} y2={y(v)} />
          <line className="gr" x1={x(v)} x2={x(v)} y1={y(0)} y2={y(1)} />
          <text x={l - 4} y={y(v) + 3} textAnchor="end">
            {v}
          </text>
          <text x={x(v)} y={t + ph + 13} textAnchor="middle">
            {v}
          </text>
        </g>
      ))}
      <rect x={x(0)} y={y(1)} width={pw} height={ph} fill="none" className="ax" />
      {diag && <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--border-strong)" strokeDasharray="4 3" />}
      {hlines?.map((hl, i) => <line key={i} x1={x(0)} x2={x(1)} y1={y(hl.y)} y2={y(hl.y)} stroke={hl.color} strokeDasharray="2 3" opacity={0.7} />)}
      {series.map((s) =>
        s.points ? (
          <g key={s.name}>
            {s.pts.map(([a, c], i) => (
              <circle key={i} cx={x(a)} cy={y(c)} r={3 + 6 * Math.sqrt((s.sizes?.[i] ?? 1) / maxN)} fill={s.color} opacity={0.55} stroke={s.color} />
            ))}
          </g>
        ) : (
          <path key={s.name} d={s.pts.map(([a, c], i) => `${i ? 'L' : 'M'}${x(a).toFixed(1)},${y(c).toFixed(1)}`).join('')} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash} />
        ),
      )}
      <text x={l + pw / 2} y={H - 4} textAnchor="middle" style={{ fontSize: 11, fill: 'var(--text-2)' }}>
        {xLabel}
      </text>
      <text transform={`translate(11,${t + ph / 2}) rotate(-90)`} textAnchor="middle" style={{ fontSize: 11, fill: 'var(--text-2)' }}>
        {yLabel}
      </text>
    </svg>
  );
}

function Legend({ series }: { series: Series[] }) {
  return (
    <div className="legend-row">
      {series.map((s) => (
        <span key={s.name}>
          <i style={{ background: s.dash ? `repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px)` : s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

export default function ModelPage() {
  const [mS, retry] = useAsync(loadMetrics, []);
  const [modelS] = useAsync(loadModel, []);
  if (mS.status === 'loading') return <Loading />;
  if (mS.status === 'error') return <ErrorBox error={mS.error} onRetry={retry} />;
  return <ModelBody m={mS.data} model={modelS.status === 'ok' ? modelS.data : null} />;
}

function ModelBody({ m, model }: { m: Metrics; model: ModelFile | null }) {
  const { tr, lang } = useLang();
  const NE = tr('not estimable (too few events)', 'غير قابل للتقدير (أحداث قليلة جدًا)');
  const ci = (v: number | null, c: [number, number] | null) =>
    v == null ? <span className="na">{NE}</span> : (
      <>
        <b>{fmtNum(v, 3)}</b>
        {c && <span className="muted"> ({fmtNum(c[0], 3)}–{fmtNum(c[1], 3)})</span>}
      </>
    );
  const blocks: { key: string; name: string; b: EvalBlock | null; color: string; dash?: string }[] = [
    { key: 'int', name: tr('Model · eICU (grouped CV)', 'النموذج · eICU (تحقق متقاطع حسب المستشفى)'), b: m.internal, color: 'var(--blue)' },
    { key: 'ext', name: tr('Model · MIMIC-IV (external)', 'النموذج · MIMIC-IV (خارجي)'), b: m.external, color: 'var(--teal)' },
    { key: 'rint', name: tr('Rules · eICU', 'القواعد · eICU'), b: m.rulesBaseline, color: 'var(--chart-uo-low)', dash: '6 4' },
    { key: 'rext', name: tr('Rules · MIMIC-IV', 'القواعد · MIMIC-IV'), b: m.rulesExternal ?? null, color: 'var(--text-3)', dash: '2 3' },
  ];
  const present = blocks.filter((x) => x.b);
  const roc: Series[] = present.filter((x) => x.b!.roc.length).map((x) => ({ name: x.name, color: x.color, dash: x.dash, pts: x.b!.roc.map((p) => [p.fpr, p.tpr]) }));
  const pr: Series[] = present.filter((x) => x.b!.pr.length).map((x) => ({ name: x.name, color: x.color, dash: x.dash, pts: x.b!.pr.map((p) => [p.recall, p.precision]) }));
  const cal: Series[] = present
    .filter((x) => x.b!.calibration.length && (x.key === 'int' || x.key === 'ext'))
    .map((x) => ({ name: x.name, color: x.color, points: true, pts: x.b!.calibration.map((c) => [c.pred, c.obs]), sizes: x.b!.calibration.map((c) => c.n) }));
  const calMax = Math.max(0.05, ...cal.flatMap((s) => s.pts.flat()));
  const calScale = Math.min(1, Math.ceil(calMax * 1.1 * 10) / 10);
  const calScaled = cal.map((s) => ({ ...s, pts: s.pts.map(([a, b]) => [a / calScale, b / calScale] as [number, number]) }));
  const fi = [...m.featureImportance].sort((a, b) => b.meanAbsShap - a.meanAbsShap).slice(0, 15);
  const fiMax = Math.max(1e-9, ...fi.map((f) => f.meanAbsShap));
  const notes = lang === 'en' ? m.notes : m.notesAr?.length ? m.notesAr : m.notes;
  const i = m.internal.atThreshold;
  const rb = m.rulesBaseline.atThreshold;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{tr('Model card & evidence', 'بطاقة النموذج والأدلة')}</h1>
          <p className="small muted">{tr('Transparency section: what the model is for, what it was trained and tested on, how well it performs, and where it should not be trusted.', 'قسم الشفافية: لأي غرض صُمّم النموذج، وعلى أي بيانات دُرّب واختُبر، وما مستوى أدائه، ومتى لا يُعتمد عليه.')}</p>
          <p>
            <b>{tr('Target', 'الهدف المتنبأ به')}:</b> <span dir="ltr" lang="en">{m.target}</span>
          </p>
        </div>
      </div>

      <Card title={tr('Intended use', 'الاستخدام المقصود')}>
        <div className="card-b">
          <dl className="model-card">
            <dt>{tr('Purpose', 'الغرض')}</dt>
            <dd>{tr(`Flags adult ICU patients on vasopressors who may need clinical re-assessment, by estimating the risk of vasopressor escalation within the next ${m.horizonHours} hours and explaining what drives it.`, `تنبيه الفريق إلى مرضى العناية المركزة البالغين على الرافعات الوعائية الذين قد يحتاجون إعادة تقييم، بتقدير خطر تصعيد الرافعات خلال الـ${m.horizonHours} ساعات القادمة وشرح أسبابه.`)}</dd>
            <dt>{tr('Users', 'المستخدمون')}</dt>
            <dd>{tr('ICU and tele-ICU clinicians, as a prompt for re-assessment alongside their own judgement.', 'أطباء وممرضو العناية المركزة والعناية عن بُعد، كتنبيه لإعادة التقييم إلى جانب حكمهم السريري.')}</dd>
            <dt>{tr('Not for', 'ليس مخصصًا لـ')}</dt>
            <dd>{tr('Treatment or dosing decisions, diagnosis, children, or patients not on vasopressors. It does not recommend any therapy.', 'قرارات العلاج أو الجرعات، أو التشخيص، أو الأطفال، أو المرضى غير الموضوعين على الرافعات. ولا يوصي بأي علاج.')}</dd>
            <dt>{tr('Training & testing data', 'بيانات التدريب والاختبار')}</dt>
            <dd>{tr(`eICU-CRD Demo: trained and cross-validated (grouped by hospital) on the ${m.internal.nPatients} patients from ${m.internal.nHospitals} US hospitals who had eligible hours (${m.internal.nHours.toLocaleString('en')} patient-hours on vasopressors). MIMIC-IV Demo: ${m.external?.nPatients ?? '—'} patients, external test only.`, `eICU-CRD Demo: دُرّب وتُحقق منه (تحقق متقاطع مجمّع حسب المستشفى) على ${m.internal.nPatients} مريضًا لديهم ساعات مؤهلة من ${m.internal.nHospitals} مستشفى أمريكيًا (${m.internal.nHours.toLocaleString('en')} ساعة-مريض على الرافعات). MIMIC-IV Demo: ${m.external?.nPatients ?? '—'} مريضًا للاختبار الخارجي فقط.`)}</dd>
            <dt>{tr('Status', 'الحالة')}</dt>
            <dd>{tr('Research prototype. Not validated or calibrated on Saudi data; not a medical device.', 'نموذج بحثي أولي. غير مُتحقق منه وغير مُعاير على بيانات سعودية، وليس جهازًا طبيًا.')}</dd>
          </dl>
        </div>
      </Card>

      <div className="notice warn" role="note">
        <div>
          <strong>{tr('Limitations — read first', 'القيود — يُرجى القراءة أولًا')}</strong>
          <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
            {notes.map((n, k) => (
              <li key={k} className="small">
                {n}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="kpis">
        <div className="card kpi blue">
          <div className="v">{m.internal.auroc != null ? fmtNum(m.internal.auroc, 3) : '—'}</div>
          <div className="l">
            {tr('Model AUROC, eICU (out-of-fold)', 'AUROC للنموذج، eICU (خارج الطيّة)')}
            {m.internal.aurocCI && <span className="num"> {fmtNum(m.internal.aurocCI[0], 3)}–{fmtNum(m.internal.aurocCI[1], 3)}</span>}
          </div>
        </div>
        <div className="card kpi amber">
          <div className="v">{m.rulesBaseline.auroc != null ? fmtNum(m.rulesBaseline.auroc, 3) : '—'}</div>
          <div className="l">{tr('Rules AUROC, eICU', 'AUROC للقواعد، eICU')}</div>
        </div>
        <div className="card kpi teal">
          <div className="v">{m.external?.auroc != null ? fmtNum(m.external.auroc, 3) : '—'}</div>
          <div className="l">
            {tr('Model AUROC, MIMIC-IV external', 'AUROC للنموذج، MIMIC-IV خارجي')}
            {m.external?.aurocCI && <span className="num"> {fmtNum(m.external.aurocCI[0], 3)}–{fmtNum(m.external.aurocCI[1], 3)}</span>}
          </div>
        </div>
        <div className="card kpi">
          <div className="v">{m.rulesExternal?.auroc != null ? fmtNum(m.rulesExternal.auroc, 3) : '—'}</div>
          <div className="l">{tr('Rules AUROC, MIMIC-IV external', 'AUROC للقواعد، MIMIC-IV خارجي')}</div>
        </div>
      </div>

      {i && rb && (
        <div className="notice">
          <div>
            <strong>{tr('Equal alert burden comparison (eICU):', 'مقارنة عند نفس عبء التنبيهات (eICU):')}</strong>{' '}
            {tr(
              `with the threshold set so the model alerts on the same share of hours as the rules, the model detects ${fmtNum(i.sensitivity * 100, 0)}% of escalations vs ${fmtNum(rb.sensitivity * 100, 0)}% for the rules, with ${fmtNum(i.alertsPerPatientDay, 2)} vs ${fmtNum(rb.alertsPerPatientDay, 2)} new alert onsets per 24 vasopressor-hours`,
              `عند ضبط العتبة بحيث يُطلق النموذج تنبيهات في نفس نسبة الساعات التي تُطلقها القواعد، يكتشف النموذج ${fmtNum(i.sensitivity * 100, 0)}% من حالات التصعيد مقابل ${fmtNum(rb.sensitivity * 100, 0)}% للقواعد، مع ${fmtNum(i.alertsPerPatientDay, 2)} مقابل ${fmtNum(rb.alertsPerPatientDay, 2)} بداية تنبيه جديدة لكل 24 ساعة على الرافعات`,
            )}
            {rb.alertsPerPatientDay > 0 && i.alertsPerPatientDay < rb.alertsPerPatientDay
              ? tr(
                  ` — ${fmtNum((1 - i.alertsPerPatientDay / rb.alertsPerPatientDay) * 100, 0)}% fewer alert onsets (less alarm flicker).`,
                  ` — أي بدايات تنبيه أقل بنسبة ${fmtNum((1 - i.alertsPerPatientDay / rb.alertsPerPatientDay) * 100, 0)}% (تذبذب أقل في الإنذارات).`,
                )
              : '.'}
          </div>
        </div>
      )}
      {m.external?.auroc != null && m.internal.auroc != null && m.external.auroc < m.internal.auroc && (
        <div className="notice warn">
          <div>
            <strong>{tr('External validation is weaker:', 'التحقق الخارجي أضعف:')}</strong>{' '}
            {tr(
              `AUROC ${fmtNum(m.internal.auroc, 3)} internally vs ${fmtNum(m.external.auroc, 3)} on MIMIC-IV, and calibration does not transfer — the model over-predicts risk at the external hospital (see the calibration plot). Local recalibration and validation would be required before any use.`,
              `قيمة AUROC ${fmtNum(m.internal.auroc, 3)} داخليًا مقابل ${fmtNum(m.external.auroc, 3)} في MIMIC-IV، والمعايرة لا تنتقل — إذ يبالغ النموذج في تقدير الخطر في المستشفى الخارجي (انظر مخطط المعايرة). تلزم إعادة معايرة وتحقق محليان قبل أي استخدام.`,
            )}
          </div>
        </div>
      )}

      <Card title={tr('Datasets and discrimination', 'مجموعات البيانات وقدرة التمييز')}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{tr('Evaluation', 'التقييم')}</th>
                <th>{tr('Patients', 'المرضى')}</th>
                <th>{tr('Hospitals', 'المستشفيات')}</th>
                <th>{tr('Hours', 'الساعات')}</th>
                <th>{tr('Positive hours', 'ساعات إيجابية')}</th>
                <th>{tr('Prevalence', 'معدل الانتشار')}</th>
                <th>AUROC (95% CI)</th>
                <th>AUPRC (95% CI)</th>
                <th>Brier</th>
              </tr>
            </thead>
            <tbody>
              {blocks.map((x) =>
                x.b ? (
                  <tr key={x.key}>
                    <td>{x.name}</td>
                    <td className="n">{x.b.nPatients}</td>
                    <td className="n">{x.b.nHospitals}</td>
                    <td className="n">{x.b.nHours}</td>
                    <td className="n">{x.b.nPositive}</td>
                    <td className="n">{fmtNum(x.b.prevalence * 100, 1)}%</td>
                    <td className="n">{ci(x.b.auroc, x.b.aurocCI)}</td>
                    <td className="n">{ci(x.b.auprc, x.b.auprcCI)}</td>
                    <td className="n">{x.b.brier != null ? fmtNum(x.b.brier, 3) : <span className="na">{NE}</span>}</td>
                  </tr>
                ) : (
                  <tr key={x.key}>
                    <td>{x.name}</td>
                    <td colSpan={8}>
                      <span className="na">{tr('not available', 'غير متاح')}</span>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {m.baselines?.length > 0 && <BaselinesCard m={m} />}

      <div className="grid3">
        <Card title={tr('ROC curve', 'منحنى ROC')}>
          <div className="card-b">
            <XYPlot series={roc} diag xLabel={tr('False positive rate', 'معدل الإيجابيات الكاذبة')} yLabel={tr('Sensitivity', 'الحساسية')} aria="ROC" />
            <Legend series={roc} />
          </div>
        </Card>
        <Card title={tr('Precision–recall', 'الدقة مقابل الاستدعاء')}>
          <div className="card-b">
            <XYPlot
              series={pr}
              hlines={present.filter((x) => x.key === 'int' || x.key === 'ext').map((x) => ({ y: x.b!.prevalence, color: x.color }))}
              xLabel={tr('Recall (sensitivity)', 'الاستدعاء (الحساسية)')}
              yLabel={tr('Precision (PPV)', 'الدقة (القيمة التنبؤية الإيجابية)')}
              aria="PR"
            />
            <Legend series={pr} />
            <div className="small muted">{tr('Dotted lines = prevalence (no-skill baseline).', 'الخطوط المنقطة = معدل الانتشار (خط الأساس بلا مهارة).')}</div>
          </div>
        </Card>
        <Card title={tr('Calibration', 'المعايرة')}>
          <div className="card-b">
            <XYPlot series={calScaled} diag xLabel={tr(`Predicted risk (0–${calScale})`, `الخطر المتوقع (0–${calScale})`)} yLabel={tr(`Observed rate (0–${calScale})`, `المعدل الفعلي (0–${calScale})`)} aria="Calibration" />
            <Legend series={cal} />
            <div className="small muted">
              {tr(`Axes scaled to 0–${calScale}; circle area ∝ number of hours in the bin.`, `المحاور مقاسة إلى 0–${calScale}؛ مساحة الدائرة تتناسب مع عدد الساعات في الفئة.`)}
            </div>
          </div>
        </Card>
      </div>

      <Card title={tr('Operating point', 'نقطة التشغيل')}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{tr('Evaluation', 'التقييم')}</th>
                <th>{tr('Threshold', 'العتبة')}</th>
                <th>{tr('Sensitivity', 'الحساسية')}</th>
                <th>{tr('Specificity', 'النوعية')}</th>
                <th>PPV</th>
                <th>NPV</th>
                <th title={m.alertsDefinition}>{tr('Alert onsets per 24 vasopressor-hours', 'بدايات التنبيه لكل 24 ساعة على الرافعات')}</th>
              </tr>
            </thead>
            <tbody>
              {blocks.map((x) => {
                const a = x.b?.atThreshold;
                return (
                  <tr key={x.key}>
                    <td>{x.name}</td>
                    {a ? (
                      <>
                        <td className="n">{a.threshold != null ? `${fmtNum(a.threshold * 100, 1)}%` : tr('rule fires (HIGH/MODERATE)', 'تفعيل القاعدة (عالية/متوسطة)')}</td>
                        <td className="n">{fmtNum(a.sensitivity, 3)}</td>
                        <td className="n">{fmtNum(a.specificity, 3)}</td>
                        <td className="n">{fmtNum(a.ppv, 3)}</td>
                        <td className="n">{fmtNum(a.npv, 3)}</td>
                        <td className="n">{fmtNum(a.alertsPerPatientDay, 2)}</td>
                      </>
                    ) : (
                      <td colSpan={6}>
                        <span className="na">{NE}</span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="card-b small muted">
          {model && (
            <div>
              {tr('Operating threshold', 'عتبة التشغيل')} {fmtNum(model.threshold.value * 100, 1)}% — {model.threshold.label}
            </div>
          )}
          {m.alertsDefinition && (
            <div>
              {tr('Alert onsets', 'بدايات التنبيه')}: <span dir="ltr" lang="en">{m.alertsDefinition}</span>
            </div>
          )}
        </div>
      </Card>

      <Card title={tr('Does the simple “discordant” rule predict escalation?', 'هل تتنبأ القاعدة "المتعارضة" البسيطة بالتصعيد؟')}>
        <div className="card-b">
          <DiscordantEvidence d={m.evidence.discordant} />
        </div>
      </Card>

      <Card title={tr('Pressure cost and ICU mortality', 'كلفة الضغط ووفيات العناية المركزة')}>
        <div className="card-b">
          <PressureCostFull pc={m.evidence.pressureCost} ma={m.evidence.mapAlone} />
        </div>
      </Card>

      <Card title={tr('Feature importance (mean |SHAP|, log-odds)', 'أهمية المتغيرات (متوسط |SHAP|، لوغاريتم الأرجحية)')}>
        <div className="card-b">
          {fi.map((f) => {
            const lab = model?.featureLabels[f.f];
            return (
              <div className="imp" key={f.f}>
                <span title={f.f}>{lab ? lab[lang] : f.f}</span>
                <span style={{ direction: 'ltr' }}>
                  <div className="bar" style={{ width: `${(f.meanAbsShap / fiMax) * 100}%` }} />
                </span>
                <span className="num" style={{ textAlign: 'end' }}>
                  {fmtNum(f.meanAbsShap, 3)}
                </span>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function aucCell(a: { auroc: number; aurocCI: [number, number] | null } | null | undefined) {
  if (!a || a.auroc == null) return <span className="na">—</span>;
  return (
    <>
      <b>{fmtNum(a.auroc, 3)}</b>
      {a.aurocCI && <span className="muted"> ({fmtNum(a.aurocCI[0], 3)}–{fmtNum(a.aurocCI[1], 3)})</span>}
    </>
  );
}

const overlaps = (a: [number, number] | null, b: [number, number] | null) => !!a && !!b && a[0] <= b[1] && b[0] <= a[1];

function BaselinesCard({ m }: { m: Metrics }) {
  const { tr, lang } = useLang();
  const gbm = m.baselines.find((b) => /lightgbm|perfusionguard/i.test(b.name)) ?? m.baselines[0];
  const lr = m.baselines.find((b) => /logistic/i.test(b.name));
  const lrSimilar = lr && gbm && (overlaps(lr.internal.aurocCI, gbm.internal.aurocCI) || Math.abs(lr.internal.auroc - gbm.internal.auroc) < 0.03);
  return (
    <Card title={tr('Model vs simple baselines (AUROC, 95% CI)', 'النموذج مقابل خطوط أساس بسيطة (AUROC، فترة ثقة 95%)')}>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>{tr('Method', 'الطريقة')}</th>
              <th>{tr('eICU internal (out-of-fold)', 'eICU داخلي (خارج الطيّة)')}</th>
              <th>{tr('MIMIC-IV external', 'MIMIC-IV خارجي')}</th>
            </tr>
          </thead>
          <tbody>
            {m.baselines.map((b) => (
              <tr key={b.name}>
                <td>{lang === 'en' ? b.name : b.nameAr || b.name}</td>
                <td className="n">
                  {aucCell(b.internal)} <span className="muted small">· {b.internal.nPatients} {tr('pts', 'مريض')}</span>
                </td>
                <td className="n">
                  {aucCell(b.external)} <span className="muted small">· {b.external.nPatients} {tr('pts', 'مريض')}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lr && gbm && (
        <div className="card-b">
          <div className="notice">
            <div>
              {lrSimilar
                ? tr(
                    `A logistic regression on the same features performs about as well (internal AUROC ${fmtNum(lr.internal.auroc, 3)} vs ${fmtNum(gbm.internal.auroc, 3)}; confidence intervals overlap). The value of the platform is the leak-free real-time pipeline, the explanations and the workflow — not a uniquely powerful model.`,
                    `يحقق انحدار لوجستي بنفس المتغيرات أداءً مماثلًا تقريبًا (AUROC داخلي ${fmtNum(lr.internal.auroc, 3)} مقابل ${fmtNum(gbm.internal.auroc, 3)}؛ فترات الثقة متداخلة). قيمة المنصة في خط المعالجة الآني الخالي من تسرب المعلومات المستقبلية، وفي التفسيرات وسير العمل — وليست في نموذج فائق القوة.`,
                  )
                : tr(
                    `Logistic regression on the same features: internal AUROC ${fmtNum(lr.internal.auroc, 3)} vs ${fmtNum(gbm.internal.auroc, 3)} for the gradient-boosted model.`,
                    `الانحدار اللوجستي بنفس المتغيرات: AUROC داخلي ${fmtNum(lr.internal.auroc, 3)} مقابل ${fmtNum(gbm.internal.auroc, 3)} للنموذج المعزز بالتدرج.`,
                  )}
            </div>
          </div>
        </div>
      )}
      {m.subgroups?.length > 0 && (
        <>
          <div className="card-h" style={{ borderTop: '1px solid var(--border)' }}>
            <h2>{tr('Subgroups: dose documentation (eICU, model AUROC)', 'المجموعات الفرعية: توثيق الجرعة (eICU، AUROC للنموذج)')}</h2>
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{tr('Subgroup', 'المجموعة الفرعية')}</th>
                  <th>{tr('Patients', 'المرضى')}</th>
                  <th>{tr('Hours', 'الساعات')}</th>
                  <th>AUROC (95% CI)</th>
                </tr>
              </thead>
              <tbody>
                {m.subgroups.map((g) => (
                  <tr key={g.name}>
                    <td>{lang === 'en' ? g.name : g.nameAr || g.name}</td>
                    <td className="n">{g.nPatients}</td>
                    <td className="n">{g.nHours}</td>
                    <td className="n">{aucCell(g)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}
