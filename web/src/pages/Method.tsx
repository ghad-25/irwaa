import { loadCohort, loadModel, useAsync } from '../data';
import { useLang } from '../i18n';
import { RULE_DEFS } from '../engine/rules';
import { Card, ErrorBox, Loading } from '../ui/components';
import { fmtNum } from '../engine/format';

const CITES = [
  {
    name: 'eICU-CRD Demo 2.0.1',
    url: 'https://physionet.org/content/eicu-crd-demo/2.0.1/',
    lines: [
      'Johnson, A., Pollard, T., Badawi, O., & Raffa, J. (2021). eICU Collaborative Research Database Demo (version 2.0.1). PhysioNet. RRID:SCR_007345. https://doi.org/10.13026/4mxk-na84',
      'Pollard, T. J., Johnson, A. E. W., Raffa, J. D., Celi, L. A., Mark, R. G., & Badawi, O. (2018). The eICU Collaborative Research Database, a freely available multi-center database for critical care research. Scientific Data, 5, 180178. https://doi.org/10.1038/sdata.2018.178',
    ],
  },
  {
    name: 'MIMIC-IV Clinical Database Demo 2.2',
    url: 'https://physionet.org/content/mimic-iv-demo/2.2/',
    lines: [
      'Johnson, A., Bulgarelli, L., Pollard, T., Horng, S., Celi, L. A., & Mark, R. (2023). MIMIC-IV Clinical Database Demo (version 2.2). PhysioNet. RRID:SCR_007345. https://doi.org/10.13026/dp1f-ex47',
      'Johnson, A. E. W., Bulgarelli, L., Shen, L., et al. (2023). MIMIC-IV, a freely accessible electronic health record dataset. Scientific Data, 10, 1. https://doi.org/10.1038/s41597-022-01899-x',
    ],
  },
];
const PHYSIONET = 'Pollard, T., Moody, B. E., Lehman, L., Gow, B., Fernandes, C., Xie, C., Johnson, A., Mark, R. G., & Heldt, T. (2026). PhysioNet as a global platform for biomedical research. Nature Health. https://doi.org/10.1038/s44360-026-00096-z';

export default function Method() {
  const { tr, lang } = useLang();
  const [cS, retry] = useAsync(loadCohort, []);
  const [mS] = useAsync(loadModel, []);
  if (cS.status === 'loading') return <Loading />;
  if (cS.status === 'error') return <ErrorBox error={cS.error} onRetry={retry} />;
  const meta = cS.data.meta;
  const model = mS.status === 'ok' ? mS.data : null;
  const foldN = model ? Object.keys(model.foldModels ?? {}).length : null;
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{tr('Methods & data provenance', 'المنهجية ومصدر البيانات')}</h1>
          <p>{tr('How every number on screen is produced, and what is and is not claimed.', 'كيف يُنتَج كل رقم على الشاشة، وما الذي ندّعيه وما لا ندّعيه.')}</p>
        </div>
      </div>

      <div className="notice err" role="note">
        <div>
          <strong>{tr('Research prototype — not a medical device.', 'نموذج بحثي أولي — ليس جهازًا طبيًا.')}</strong>{' '}
          {tr(
            'Not for clinical decision-making. Built on retrospective, de-identified open data; not clinically validated; no regulatory clearance. It does not recommend treatment.',
            'لا يُستخدم لاتخاذ قرارات سريرية. مبني على بيانات مفتوحة مُزالة الهوية بأثر رجعي؛ غير مُتحقق منه سريريًا؛ دون موافقة تنظيمية. لا يوصي بأي علاج.',
          )}
        </div>
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <Card title={tr('What we claim', 'ما ندّعيه')}>
          <div className="card-b prose">
            <ul>
              <li>{tr('Every patient, value and metric shown comes from real de-identified ICU records in two open PhysioNet demo databases. Nothing is simulated.', 'كل مريض وقيمة ومقياس معروض مصدره سجلات عناية مركزة حقيقية مُزالة الهوية من قاعدتي بيانات تجريبيتين مفتوحتين على PhysioNet. لا شيء محاكى.')}</li>
              <li>{tr('The rules engine is implemented twice (Python and TypeScript) and gives identical results on every patient-hour.', 'محرك القواعد مُنفَّذ مرتين (Python و TypeScript) ويعطي نتائج متطابقة في كل ساعة لكل مريض.')}</li>
              <li>{tr('The model runs in your browser and reproduces the pipeline’s scores; eICU patients are scored by a model that never saw their hospital.', 'يعمل النموذج داخل متصفحك ويعيد إنتاج نتائج خط المعالجة؛ ويُقيَّم مرضى eICU بنموذج لم يرَ مستشفاهم.')}</li>
              <li>{tr('Replays use only data available up to the selected hour.', 'تستخدم إعادة العرض البيانات المتاحة حتى الساعة المختارة فقط.')}</li>
            </ul>
          </div>
        </Card>
        <Card title={tr('What we do not claim', 'ما لا ندّعيه')}>
          <div className="card-b prose">
            <ul>
              <li>{tr('No claim of clinical accuracy, benefit or safety. The demo datasets are small; confidence intervals are wide.', 'لا ندّعي دقة سريرية أو فائدة أو أمانًا. مجموعات البيانات التجريبية صغيرة وفترات الثقة واسعة.')}</li>
              <li>{tr('The model predicts a clinician action (vasopressor escalation), which partly reflects practice, not only physiology.', 'يتنبأ النموذج بإجراء سريري (تصعيد الرافعات الوعائية)، وهو يعكس الممارسة جزئيًا وليس الفسيولوجيا فقط.')}</li>
              <li>{tr('Associations (e.g. pressure cost and mortality) are descriptive, not causal.', 'الارتباطات (مثل كلفة الضغط والوفيات) وصفية وليست سببية.')}</li>
              <li>{tr('No claim that this particular model is uniquely powerful — simple baselines (logistic regression, dose alone, rules) are reported side by side on the Model card & evidence page.', 'لا ندّعي أن هذا النموذج تحديدًا فائق القوة — تُعرض خطوط أساس بسيطة (الانحدار اللوجستي، الجرعة وحدها، القواعد) جنبًا إلى جنب في صفحة بطاقة النموذج والأدلة.')}</li>
              <li>{tr('Pressure cost (MAP ÷ NEE) is not presented as a new biomarker: in this cohort it is essentially a vasopressor-dose signal.', 'لا نقدّم كلفة الضغط (MAP ÷ NEE) كمؤشر حيوي جديد: فهي في هذه المجموعة إشارة لجرعة الرافعات الوعائية في جوهرها.')}</li>
              <li>{tr('US data only; performance in Saudi ICUs is unknown and would require local validation and recalibration.', 'البيانات أمريكية فقط؛ الأداء في وحدات العناية المركزة السعودية غير معروف ويتطلب تحققًا وإعادة معايرة محليين.')}</li>
            </ul>
          </div>
        </Card>
      </div>

      <Card title={tr('Data sources and licences', 'مصادر البيانات والتراخيص')}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{tr('Source', 'المصدر')}</th>
                <th>{tr('Stays in cohort', 'الإقامات في المجموعة')}</th>
                <th>{tr('Hospitals', 'المستشفيات')}</th>
                <th>{tr('Licence', 'الترخيص')}</th>
              </tr>
            </thead>
            <tbody>
              {meta.sources.map((s) => (
                <tr key={s.name}>
                  <td>
                    <a href={s.url} target="_blank" rel="noreferrer noopener">
                      {s.name}
                    </a>
                  </td>
                  <td className="n">{s.stays}</td>
                  <td className="n">{s.hospitals}</td>
                  <td>{s.license}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-b prose">
          {CITES.map((c) => (
            <div key={c.name}>
              <h3 style={{ marginTop: 8 }}>
                <a href={c.url} target="_blank" rel="noreferrer noopener" dir="ltr">
                  {c.url}
                </a>
              </h3>
              {c.lines.map((l) => (
                <p className="cite" key={l}>
                  {l}
                </p>
              ))}
            </div>
          ))}
          <p className="cite">{PHYSIONET}</p>
          <p className="small muted">
            {tr(
              'Both databases are distributed under the Open Data Commons Open Database License v1.0 (ODbL 1.0). Patient identifiers shown here (E-…, M-…) are the databases’ own de-identified stay ids; hospitals are pseudonymous.',
              'تُوزَّع القاعدتان بموجب رخصة Open Data Commons Open Database License v1.0 (ODbL 1.0). المعرّفات المعروضة هنا (E-… و M-…) هي معرّفات الإقامة المُزالة الهوية في القاعدتين نفسيهما؛ والمستشفيات بأسماء مستعارة.',
            )}{' '}
            <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer noopener">
              ODbL 1.0
            </a>
          </p>
        </div>
      </Card>

      <Card title={tr('Cohort', 'المجموعة')}>
        <div className="card-b prose">
          <p dir="ltr" lang="en" style={{ textAlign: lang === 'ar' ? 'left' : undefined }}>
            {meta.cohortDefinition}
          </p>
          <p>
            {tr('Patients', 'المرضى')}: <b className="num">{meta.nPatients}</b> · {tr('with sepsis / septic shock documented', 'مع توثيق إنتان / صدمة إنتانية')}: <b className="num">{meta.nSepsis}</b> · {tr('generated', 'تاريخ الإنشاء')}: <span className="num">{meta.generated}</span>
          </p>
          <h2>{tr('Time handling', 'التعامل مع الزمن')}</h2>
          <ul>
            <li>{tr('Time = hours since ICU admission; hourly bin h covers [h, h+1). Everything shown at hour h uses only data timestamped before h+1.', 'الزمن = الساعات منذ الدخول إلى العناية المركزة؛ الفئة الساعية h تغطي [h, h+1). كل ما يُعرض عند الساعة h يستخدم فقط بيانات مؤرخة قبل h+1.')}</li>
            <li>{tr('Missing values are shown as “Not recorded” and are never treated as normal or as zero.', 'تُعرض القيم الناقصة على أنها "غير مسجلة" ولا تُعامل أبدًا كقيم طبيعية أو كصفر.')}</li>
            <li>{tr('Labs are sparse actual measurements — never interpolated or smoothed.', 'التحاليل المخبرية قياسات فعلية متفرقة — لا تُستكمل ولا تُنعَّم أبدًا.')}</li>
            <li>{tr('Urine output is a leak-free 6-hour rolling rate (mL/kg/h) built only from charts recorded before the end of the hour.', 'كمية البول معدل متحرك لـ 6 ساعات (مل/كغ/ساعة) مبني فقط من التسجيلات قبل نهاية الساعة، دون تسرب معلومات مستقبلية.')}</li>
            <li>{tr('Capillary refill “Delayed” follows each source’s charting threshold (eICU: > 2 s; MIMIC-IV: > 3 s).', 'تصنيف زمن امتلاء الشعيرات "متأخر" يتبع حد التوثيق في كل مصدر (eICU: أكثر من ثانيتين؛ MIMIC-IV: أكثر من 3 ثوانٍ).')}</li>
          </ul>
          <h2>{tr('Norepinephrine-equivalent dose (NEE)', 'الجرعة المكافئة للنورإبينفرين (NEE)')}</h2>
          <div className="formula">NEE (mcg/kg/min) = norepinephrine + epinephrine + phenylephrine / 10 + dopamine / 100 + vasopressin (U/min) × 2.5</div>
          <p className="small muted" style={{ marginTop: 6 }}>
            {tr(
              'Where a dose was charted in mL/h without a concentration, the pipeline converted it with the dataset’s standard premix concentration; such patients are flagged “dose partly estimated”.',
              'عندما سُجّلت الجرعة بوحدة مل/ساعة دون تركيز، حوّلها خط المعالجة باستخدام التركيز القياسي الجاهز في قاعدة البيانات؛ ويُشار إلى هؤلاء المرضى بعبارة "الجرعة مقدرة جزئيًا".',
            )}
          </p>
          <h2>{tr('Pressure cost', 'كلفة الضغط')}</h2>
          <div className="formula">pressure cost = MAP / NEE (mmHg per mcg/kg/min), when NEE &gt; 0</div>
          <p className="small muted" style={{ marginTop: 6 }}>
            {tr('A falling value means more vasopressor is needed for the same pressure (vascular hyporesponsiveness). It is shown to make “pressure flat, drug up” visible at a glance; in this cohort it carries essentially the same information as the dose itself.', 'انخفاض القيمة يعني الحاجة إلى رافع وعائي أكثر للحفاظ على نفس الضغط (ضعف استجابة الأوعية). يُعرض لإبراز نمط "ضغط ثابت ودواء متزايد" بنظرة واحدة؛ وهو في هذه المجموعة يحمل في جوهره نفس معلومات الجرعة نفسها.')}
          </p>
        </div>
      </Card>

      <Card title={tr('Transparent rules engine (v1)', 'محرك القواعد الشفافة (الإصدار 1)')}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{tr('Rule', 'القاعدة')}</th>
                <th>{tr('Condition', 'الشرط')}</th>
                <th>{tr('Weight', 'الوزن')}</th>
              </tr>
            </thead>
            <tbody>
              {RULE_DEFS.map((d) => (
                <tr key={d.id}>
                  <td>
                    <b>{d[lang].name}</b>
                    <div className="mono small muted">{d.id}</div>
                  </td>
                  <td>{d[lang].condition}</td>
                  <td className="n">{d.weight || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-b prose">
          <ul>
            <li>
              <b>{tr('HIGH', 'عالية')}</b>: {tr('MAP below target with rising dose or a new agent; or the discordant pattern with ≥ 2 hypoperfusion signals.', 'MAP أقل من الهدف مع ارتفاع الجرعة أو إضافة رافع جديد؛ أو النمط المتعارض مع علامتين أو أكثر لنقص التروية.')}
            </li>
            <li>
              <b>{tr('MODERATE', 'متوسطة')}</b>: {tr('discordant pattern, MAP below target, or ≥ 2 hypoperfusion signals.', 'النمط المتعارض، أو MAP أقل من الهدف، أو علامتان أو أكثر لنقص التروية.')}
            </li>
            <li>
              <b>{tr('LOW', 'منخفضة')}</b>: {tr('otherwise (a status, not an alert).', 'غير ذلك (حالة وليست تنبيهًا).')}
            </li>
            <li>{tr('Default MAP target 65 mmHg, adjustable per patient (60 mmHg option for age ≥ 65). There is no upper MAP bound in any rule.', 'هدف MAP الافتراضي 65 ملم زئبق، قابل للتعديل لكل مريض (خيار 60 ملم زئبق للعمر ≥ 65). لا يوجد حد أعلى لـ MAP في أي قاعدة.')}</li>
            <li>{tr('A rule with missing inputs is shown as “Not evaluable” — never “Not met”.', 'القاعدة ذات المدخلات الناقصة تُعرض "غير قابلة للتقييم" — وليس "غير متحققة".')}</li>
          </ul>
        </div>
      </Card>

      <Card title={tr('AI model', 'نموذج الذكاء الاصطناعي')}>
        <div className="card-b prose">
          <ul>
            <li>
              {tr('Gradient-boosted trees (LightGBM, binary objective)', 'أشجار معززة بالتدرج (LightGBM، هدف ثنائي)')}
              {model && (
                <>
                  {' '}
                  — <span className="num">{model.trees.length}</span> {tr('trees', 'شجرة')}, <span className="num">{model.featureNames.length}</span> {tr('features computed hourly from data available at that hour', 'متغيرًا تُحسب كل ساعة من البيانات المتاحة حينها')}
                </>
              )}
              .
            </li>
            {model && (
              <li>
                <b>{tr('Target', 'الهدف')}:</b> <span dir="ltr" lang="en">{model.target}</span>
              </li>
            )}
            <li>
              {tr(
                `Validation: ${foldN ?? 'k'}-fold cross-validation grouped by hospital on eICU (each patient scored by the fold model that never saw their hospital), plus an external test on MIMIC-IV, never used for training or tuning.`,
                `التحقق: تحقق متقاطع من ${foldN ?? 'k'} طيّات مجمّعة حسب المستشفى على eICU (يُقيَّم كل مريض بنموذج الطيّة الذي لم يرَ مستشفاه)، إضافة إلى اختبار خارجي على MIMIC-IV لم يُستخدم في التدريب أو الضبط.`,
              )}
            </li>
            {model && (
              <li>
                {tr('Alert threshold', 'عتبة التنبيه')} <span className="num">{fmtNum(model.threshold.value * 100, 1)}%</span> — {model.threshold.label}.
              </li>
            )}
            <li>{tr('Inference runs entirely in your browser from the exported trees (no server). Explanations are per-hour SHAP contributions computed by the pipeline.', 'يعمل الاستدلال بالكامل داخل متصفحك من الأشجار المُصدَّرة (دون خادم). التفسيرات هي مساهمات SHAP لكل ساعة يحسبها خط المعالجة.')}</li>
          </ul>
        </div>
      </Card>

      <Card title={tr('Context', 'السياق')}>
        <div className="card-b prose">
          <p>
            {tr(
              'PerfusionGuard AI was built for the Health Innovation Hackathon in Riyadh by a multidisciplinary team. The goal: help tele-ICU clinicians spot patients whose blood pressure looks acceptable only because vasopressor support keeps rising while perfusion worsens — and prioritise them for bedside reassessment.',
              'طُوِّر PerfusionGuard AI لهاكاثون الابتكار الصحي في الرياض من قِبل فريق متعدد التخصصات. الهدف: مساعدة أطباء العناية المركزة عن بُعد على اكتشاف المرضى الذين يبدو ضغط دمهم مقبولًا فقط لأن دعم الرافعات الوعائية يزداد باستمرار بينما تتدهور التروية — وإعطاؤهم الأولوية لإعادة التقييم بجانب السرير.',
            )}
          </p>
        </div>
      </Card>
    </div>
  );
}
