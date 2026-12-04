/** Evidence visualisations driven entirely by metrics.evidence (no hard-coded numbers). */
import type { Metrics, DiscBlock } from '../contract';
import { useLang } from '../i18n';
import { fmtNum } from '../engine/format';

type PC = Metrics['evidence']['pressureCost'];
type MA = Metrics['evidence']['mapAlone'];

export const fmtP = (p: number | null | undefined) => (p == null || !Number.isFinite(p) ? '—' : p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);
/** p-value, isolated left-to-right so it reads correctly inside Arabic text. */
function PV({ v }: { v: number | null | undefined }) {
  return (
    <bdi dir="ltr" className="num">
      {fmtP(v)}
    </bdi>
  );
}
const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

function tert(pc: PC, k: 'low' | 'mid' | 'high') {
  return pc.tertiles.find((t) => t.tertile === k) ?? null;
}

/** Headline, computed from the JSON (no hard-coded numbers). */
export function pressureCostHeadline(pc: PC, lang: 'ar' | 'en'): string {
  const maps = pc.tertiles.map((t) => t.medianMap);
  const similar = maps.length > 0 && Math.max(...maps) - Math.min(...maps) <= 6;
  if (lang === 'en')
    return `${similar ? 'Same blood pressure, very different outcome' : 'Different outcome'}: how much drug it takes to hold the pressure matters`;
  return `${similar ? 'ضغط الدم نفسه، ومآل مختلف تمامًا' : 'مآل مختلف'}: كمية الدواء اللازمة للحفاظ على الضغط هي ما يهم`;
}

/** Honest framing (audit wording): a dose signal — beyond MAP alone, but nothing further once peak dose AND MAP are adjusted for. */
export function PressureCostFraming({ pc }: { pc: PC }) {
  const { tr } = useLang();
  return (
    <>
      {tr('It is essentially a vasopressor-dose signal (“how much drug it takes to hold the pressure”): it adds information beyond MAP alone', 'هي في جوهرها إشارة لجرعة الرافعات الوعائية ("كمية الدواء اللازمة للحفاظ على الضغط"): تضيف معلومات تتجاوز MAP وحده')} (
      {tr('adjusted for MAP', 'بعد التعديل حسب MAP')} <PV v={pc.pAdjustedForMap} />),{' '}
      {tr('but after adjusting for both peak dose and MAP it adds nothing further', 'لكن بعد التعديل حسب ذروة الجرعة وMAP معًا لا تضيف شيئًا آخر')} (
      <PV v={pc.pAdjustedForDoseAndMap} />) — {tr('it is not a new marker independent of dose', 'فهي ليست مؤشرًا جديدًا مستقلًا عن الجرعة')} (Spearman {tr('with peak dose', 'مع ذروة الجرعة')}{' '}
      <bdi dir="ltr" className="num">{fmtNum(pc.spearmanWithPeakDose, 2)}</bdi>).
    </>
  );
}

/** Compact insight banner for the ward board. */
export function PressureCostBanner({ pc }: { pc: PC }) {
  const { tr, lang } = useLang();
  const order: ('low' | 'mid' | 'high')[] = ['low', 'mid', 'high'];
  return (
    <a className="card" href="#model" style={{ display: 'block', textDecoration: 'none', color: 'inherit', marginBottom: 12 }} aria-label={tr('Evidence: pressure cost', 'الدليل: كلفة الضغط')}>
      <div className="card-b" style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div className="small muted" style={{ fontWeight: 600, textTransform: lang === 'en' ? 'uppercase' : 'none', letterSpacing: lang === 'en' ? '0.04em' : 0 }}>
            {tr('Evidence from this cohort', 'دليل من هذه المجموعة')} · n = {pc.nPatients}
          </div>
          <div style={{ fontWeight: 600, fontSize: 15, margin: '2px 0 4px' }}>{pressureCostHeadline(pc, lang)}</div>
          <div className="small muted">
            {tr(
              'ICU mortality by tertile of the lowest MAP ÷ NEE in the first 24 h on vasopressors. Descriptive association, not causal; confounded by severity.',
              'وفيات العناية المركزة حسب أثلاث أدنى نسبة MAP ÷ NEE خلال أول 24 ساعة على الرافعات الوعائية. ارتباط وصفي وليس سببيًا؛ يتأثر بشدة المرض.',
            )}{' '}
            <PressureCostFraming pc={pc} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {order.map((k) => {
            const t = tert(pc, k);
            if (!t) return null;
            const tone = k === 'low' ? 'tone-red' : k === 'mid' ? 'tone-amber' : 'tone-green';
            return (
              <div key={k} className={tone} style={{ border: '1px solid', borderRadius: 6, padding: '6px 10px', minWidth: 104 }}>
                <div className="small" style={{ fontWeight: 600 }}>
                  {k === 'low' ? tr('Most drug per mmHg', 'أكثر دواء لكل ملم زئبق') : k === 'mid' ? tr('Middle', 'متوسطة') : tr('Least drug per mmHg', 'أقل دواء لكل ملم زئبق')}
                </div>
                <div className="num" style={{ fontSize: 20, fontWeight: 600 }}>{pct(t.mortality)}</div>
                <div className="small" style={{ color: 'var(--text-2)' }}>
                  {tr('died in ICU', 'وفيات العناية')} · MAP <span className="num">{fmtNum(t.medianMap, 1)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </a>
  );
}

/** Bars with Wilson CI whiskers; optional caption lines under each bar. */
function MortalityBars({
  bars,
  ariaLabel,
}: {
  bars: { label: string; mortality: number; ci: [number, number]; lines: string[]; tone: string }[];
  ariaLabel: string;
}) {
  const W = 360;
  const H = 238;
  const top = 26;
  const plotH = 130;
  const left = 36;
  const right = 8;
  const maxY = Math.max(0.1, ...bars.map((b) => b.ci[1])) * 1.1;
  const ymax = Math.ceil(maxY * 10) / 10;
  const y = (v: number) => top + plotH - (v / ymax) * plotH;
  const bw = (W - left - right) / bars.length;
  const ticks = Array.from({ length: Math.round(ymax / 0.1) + 1 }, (_, i) => i * 0.1).filter((_, i, a) => a.length <= 6 || i % 2 === 0);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="plot" role="img" aria-label={ariaLabel} style={{ width: '100%', maxWidth: 560, direction: 'ltr' }}>
      {ticks.map((t) => (
        <g key={t}>
          <line className="gr" x1={left} x2={W - right} y1={y(t)} y2={y(t)} />
          <text x={left - 4} y={y(t) + 3} textAnchor="end">
            {Math.round(t * 100)}%
          </text>
        </g>
      ))}
      {bars.map((b, i) => {
        const cx = left + bw * i + bw / 2;
        const w = Math.min(64, bw * 0.55);
        return (
          <g key={i}>
            <rect x={cx - w / 2} y={y(b.mortality)} width={w} height={top + plotH - y(b.mortality)} fill={b.tone} opacity={0.85} rx={2} />
            <line x1={cx} x2={cx} y1={y(b.ci[0])} y2={y(b.ci[1])} stroke="var(--text)" strokeWidth={1.4} />
            <line x1={cx - 6} x2={cx + 6} y1={y(b.ci[0])} y2={y(b.ci[0])} stroke="var(--text)" strokeWidth={1.4} />
            <line x1={cx - 6} x2={cx + 6} y1={y(b.ci[1])} y2={y(b.ci[1])} stroke="var(--text)" strokeWidth={1.4} />
            <text x={cx} y={y(b.ci[1]) - 6} textAnchor="middle" style={{ fontSize: 12, fontWeight: 600, fill: 'var(--text)', fontFamily: 'var(--mono)' }}>
              {pct(b.mortality)}
            </text>
            <text x={cx} y={top + plotH + 15} textAnchor="middle" style={{ fontSize: 11, fontWeight: 600, fill: 'var(--text)' }}>
              {b.label}
            </text>
            {b.lines.map((l, k) => (
              <text key={k} x={cx} y={top + plotH + 30 + k * 13} textAnchor="middle" style={{ fontSize: 10 }}>
                {l}
              </text>
            ))}
          </g>
        );
      })}
      <line className="ax" x1={left} x2={W - right} y1={top + plotH} y2={top + plotH} />
    </svg>
  );
}

export function PressureCostFull({ pc, ma }: { pc: PC; ma: MA }) {
  const { tr, lang } = useLang();
  const tones = { low: 'var(--red)', mid: 'var(--chart-uo-low)', high: 'var(--green)' } as const;
  const order: ('low' | 'mid' | 'high')[] = ['low', 'mid', 'high'];
  const pcBars = order
    .map((k) => tert(pc, k))
    .filter((t): t is NonNullable<typeof t> => !!t)
    .map((t) => ({
      label:
        t.tertile === 'low'
          ? tr('Low MAP/NEE', 'نسبة منخفضة')
          : t.tertile === 'mid'
            ? tr('Middle', 'متوسطة')
            : tr('High MAP/NEE', 'نسبة مرتفعة'),
      mortality: t.mortality,
      ci: t.ci,
      tone: tones[t.tertile],
      lines: [
        `MAP ${fmtNum(t.medianMap, 1)}`,
        `MAP/NEE ${fmtNum(t.ratioRange[0], 0)}–${fmtNum(t.ratioRange[1], 0)}`,
        `${t.deaths}/${t.n}`,
      ],
    }));
  const maBars = order
    .map((k) => ma.tertiles.find((t) => t.tertile === k))
    .filter((t): t is NonNullable<typeof t> => !!t)
    .map((t) => ({
      label: t.tertile === 'low' ? tr('Low MAP', 'MAP منخفض') : t.tertile === 'mid' ? tr('Middle', 'متوسط') : tr('High MAP', 'MAP مرتفع'),
      mortality: t.mortality,
      ci: t.ci,
      tone: 'var(--chart-map)',
      lines: [`${t.deaths}/${t.n}`],
    }));
  return (
    <div className="stack">
      <div>
        <h3 style={{ fontSize: 16 }}>{pressureCostHeadline(pc, lang)}</h3>
      </div>
      <div className="grid2">
        <figure style={{ margin: 0 }}>
          <figcaption className="small" style={{ fontWeight: 600, marginBottom: 4 }}>
            {tr('ICU mortality by pressure cost (lowest MAP ÷ NEE, first 24 h on vasopressors). Under each bar: median MAP (mmHg), MAP/NEE range, deaths.', 'وفيات العناية المركزة حسب كلفة الضغط (أدنى MAP ÷ NEE في أول 24 ساعة). أسفل كل عمود: وسيط MAP (ملم زئبق)، ونطاق MAP/NEE، وعدد الوفيات.')}
          </figcaption>
          <MortalityBars bars={pcBars} ariaLabel={tr('Mortality by MAP/NEE tertile', 'الوفيات حسب أثلاث MAP/NEE')} />
          <div className="small muted">
            {tr('Trend', 'الاتجاه')} <PV v={pc.pTrend} /> · {tr('adjusted for MAP', 'بعد التعديل حسب MAP')} <PV v={pc.pAdjustedForMap} /> · {tr('adjusted for peak dose + MAP', 'بعد التعديل حسب ذروة الجرعة + MAP')} <PV v={pc.pAdjustedForDoseAndMap} /> · Spearman {tr('with peak dose', 'مع ذروة الجرعة')} <span className="num">{fmtNum(pc.spearmanWithPeakDose, 2)}</span> · {tr('AUC for ICU death', 'AUC للوفاة')} <span className="num">{fmtNum(pc.aucDeath, 3)}</span>
          </div>
        </figure>
        <figure style={{ margin: 0 }}>
          <figcaption className="small" style={{ fontWeight: 600, marginBottom: 4 }}>
            {tr('For comparison: the same patients split by MAP alone. Under each bar: deaths.', 'للمقارنة: نفس المرضى مقسمين حسب MAP فقط. أسفل كل عمود: عدد الوفيات.')}
          </figcaption>
          <MortalityBars bars={maBars} ariaLabel={tr('Mortality by MAP tertile', 'الوفيات حسب أثلاث MAP')} />
          <div className="small muted">
            {tr('Trend', 'الاتجاه')} <PV v={ma.pTrend} /> · {tr('adjusted for pressure cost', 'بعد التعديل حسب كلفة الضغط')} <PV v={ma.pAdjustedForPressureCost} /> · {tr('AUC for ICU death', 'AUC للوفاة')} <span className="num">{fmtNum(ma.aucDeath, 3)}</span>
          </div>
          <p className="small muted" dir="ltr" lang="en" style={{ marginTop: 4 }}>
            {ma.definition}
          </p>
        </figure>
      </div>
      <div className="notice warn">
        <div>
          <strong>{tr('How to read this:', 'كيف تُقرأ هذه النتيجة:')}</strong> <PressureCostFraming pc={pc} />{' '}
          {tr(
            'Descriptive association in small open demo datasets, not causal; confounded by illness severity. Error bars are 95% Wilson confidence intervals.',
            'ارتباط وصفي في مجموعات بيانات تجريبية صغيرة ومفتوحة، وليس علاقة سببية؛ ويتأثر بشدة المرض. أشرطة الخطأ هي فترات ثقة 95% (Wilson).',
          )}
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }} dir="ltr" lang="en">
        {pc.definition}
      </p>
    </div>
  );
}

const sig = (b: DiscBlock) => b.rrCI[0] > 1;

export function DiscordantEvidence({ d }: { d: Metrics['evidence']['discordant'] }) {
  const { tr } = useLang();
  const rows: [string, DiscBlock][] = [
    [tr('eICU (internal)', 'eICU (داخلي)'), d.eICU],
    [tr('MIMIC-IV (external)', 'MIMIC-IV (خارجي)'), d.MIMIC],
  ];
  let verdict: string;
  if (sig(d.eICU) && !sig(d.MIMIC))
    verdict = tr(
      'The discordant pattern is associated with escalation in eICU, but this was not confirmed in the external MIMIC set. The simple rule alone is a weak signal — this is why we added the model.',
      'النمط المتعارض مرتبط بتصعيد الرافعات الوعائية في بيانات eICU، لكن ذلك لم يتأكد في مجموعة MIMIC الخارجية. القاعدة البسيطة وحدها إشارة ضعيفة — ولهذا أضفنا النموذج.',
    );
  else if (sig(d.eICU) && sig(d.MIMIC))
    verdict = tr('The discordant pattern is associated with escalation in both datasets.', 'النمط المتعارض مرتبط بالتصعيد في مجموعتي البيانات.');
  else
    verdict = tr(
      'Not statistically significant in either dataset (confidence intervals include 1): the simple rule alone is weak — which is why the model and the explanations matter.',
      'غير دالة إحصائيًا في أي من المجموعتين (فترات الثقة تشمل 1): القاعدة البسيطة وحدها ضعيفة — ولهذا يهم النموذج والتفسيرات.',
    );
  return (
    <div className="stack">
      <p className="small muted" dir="ltr" lang="en" style={{ margin: 0 }}>
        {d.definition}
      </p>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>{tr('Dataset', 'مجموعة البيانات')}</th>
              <th>{tr('Hours MAP ≥ 65', 'ساعات MAP ≥ 65')}</th>
              <th>{tr('Discordant hours', 'ساعات النمط المتعارض')}</th>
              <th>{tr('Escalation if discordant', 'التصعيد مع النمط')}</th>
              <th>{tr('Escalation otherwise', 'التصعيد بدونه')}</th>
              <th>{tr('Relative risk (95% CI)', 'الخطر النسبي (فترة ثقة 95%)')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, b]) => (
              <tr key={name}>
                <td>{name}</td>
                <td className="n">{b.hoursMapOk}</td>
                <td className="n">{b.discordantHours}</td>
                <td className="n">{pct(b.escRateDiscordant)}</td>
                <td className="n">{pct(b.escRateNot)}</td>
                <td className="n">
                  <b>{fmtNum(b.relativeRisk, 2)}</b> ({fmtNum(b.rrCI[0], 2)}–{fmtNum(b.rrCI[1], 2)}) {sig(b) ? '' : <span className="badge neutral">{tr('n.s.', 'غير دال')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="notice">
        <div>{verdict}</div>
      </div>
    </div>
  );
}
