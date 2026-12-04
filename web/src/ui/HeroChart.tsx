/**
 * Hero chart: stacked panels on ONE shared time axis (hours since ICU admission).
 * "Pressure flat, drug up, urine down." Hand-built SVG, sized with ResizeObserver.
 * Only data up to the end of the current hour is drawn unless "what happened next" is on
 * (then the future is drawn faded). Axis domains are computed from the visible data only.
 * Time always runs left→right (chart is dir="ltr" in both languages).
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { PatientDetail } from '../contract';
import type { CrtObs } from '../engine/rules';
import { agentChanges } from '../engine/handover';
import { agentShort, fmtNee, fmtNum } from '../engine/format';
import { lastObsInWindow } from '../engine/time';
import { useLang, crtLabel } from '../i18n';
import { useWidth } from './components';

export type WindowMode = 'all' | 48 | 24;

interface Props {
  p: PatientDetail;
  h: number;
  risk: (number | null)[];
  threshold: number;
  mapLower: number;
  showFuture: boolean;
  bedside: CrtObs[];
  windowMode: WindowMode;
  onSeek: (h: number) => void;
}

const L = 50; // left margin (y labels)
const R = 14;
const TITLE = 20;
const GAP = 10;
const AXIS = 28;

function niceMax(v: number, min: number) {
  const m = Math.max(v, min);
  const mag = Math.pow(10, Math.floor(Math.log10(m)));
  for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * mag >= m) return s * mag;
  return 10 * mag;
}

export default function HeroChart({ p, h, risk, threshold, mapLower, showFuture, bedside, windowMode, onSeek }: Props) {
  const { tr, lang } = useLang();
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ i: number; px: number; py: number } | null>(null);
  const W = Math.max(300, width);
  const plotW = W - L - R;
  const n = p.hours;
  const lim = showFuture ? n - 1 : h; // last hour index drawn
  const compact = W < 520;

  // ---- time window
  let x0 = 0;
  let x1 = n;
  if (windowMode !== 'all') {
    const N = windowMode;
    x1 = Math.min(n, h + 1 + 6);
    x0 = Math.max(0, x1 - N - 6);
    if (x1 - x0 < N + 6) x1 = Math.min(n, x0 + N + 6);
  }
  const span = Math.max(1, x1 - x0);
  const x = (t: number) => L + ((t - x0) / span) * plotW;
  const inWin = (i: number) => i + 1 > x0 && i < x1;
  const visIdx = useMemo(() => {
    const out: number[] = [];
    for (let i = Math.max(0, Math.floor(x0)); i <= Math.min(lim, Math.ceil(x1) - 1); i++) out.push(i);
    return out;
  }, [x0, x1, lim]);

  const crtAll: CrtObs[] = useMemo(() => [...p.crt, ...bedside].sort((a, b) => a.h - b.h), [p.crt, bedside]);
  const mapPerNee = useMemo(
    () => p.series.map.map((m, i) => (m != null && p.series.nee[i] != null && (p.series.nee[i] as number) > 0 ? m / (p.series.nee[i] as number) : null)),
    [p],
  );
  const uoCharts6 = p.series.uoCharts6;

  // ---- panel layout
  const hMap = compact ? 104 : 120;
  const hNee = compact ? 78 : 92;
  const hUo = compact ? 62 : 72;
  const hLac = compact ? 70 : 82;
  const hCrt = 20;
  const hCost = compact ? 56 : 64;
  const hRisk = compact ? 66 : 78;
  const panels = [
    { key: 'map', ph: hMap },
    { key: 'nee', ph: hNee },
    { key: 'uo', ph: hUo },
    { key: 'lac', ph: hLac + hCrt + 6 },
    { key: 'cost', ph: hCost },
    { key: 'risk', ph: hRisk },
  ];
  const tops: Record<string, number> = {};
  let yy = 16; // room for the cursor label
  for (const pn of panels) {
    tops[pn.key] = yy + TITLE;
    yy += TITLE + pn.ph + GAP;
  }
  const H = yy + AXIS - GAP;
  const plotTop = tops.map;
  const plotBottom = H - AXIS;

  // ---- helpers
  const fut = (i: number) => i > h;
  /** polyline through hourly bin centres, broken at nulls, split past/future */
  function lineSegs(vals: readonly (number | null)[], y: (v: number) => number, cls: string, stroke: string, dash?: string): ReactNode[] {
    const out: ReactNode[] = [];
    for (const part of ['past', 'future'] as const) {
      let d = '';
      let pen = false;
      const from = part === 'past' ? visIdx[0] ?? 0 : h;
      const to = part === 'past' ? Math.min(h, lim) : lim;
      if (part === 'future' && !showFuture) continue;
      for (let i = from; i <= to; i++) {
        if (!inWin(i)) continue;
        const v = vals[i];
        if (v == null || !Number.isFinite(v)) {
          pen = false;
          continue;
        }
        d += `${pen ? 'L' : 'M'}${x(i + 0.5).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      }
      if (d) out.push(<path key={cls + part} d={d} fill="none" stroke={stroke} strokeWidth={1.8} strokeDasharray={dash} opacity={part === 'future' ? 0.4 : 1} strokeLinejoin="round" />);
    }
    return out;
  }
  function dots(vals: readonly (number | null)[], y: (v: number) => number, fill: string, r = 1.8) {
    return visIdx
      .filter((i) => vals[i] != null && Number.isFinite(vals[i] as number))
      .map((i) => <circle key={i} cx={x(i + 0.5)} cy={y(vals[i] as number)} r={r} fill={fill} opacity={fut(i) ? 0.4 : 1} />);
  }
  const yAxis = (top: number, ph: number, ticks: number[], y: (v: number) => number, fmt: (v: number) => string) =>
    ticks.map((t) => {
      const yy2 = top + y(t);
      if (yy2 < top - 0.5 || yy2 > top + ph + 0.5) return null;
      return (
        <g key={t}>
          <line x1={L} x2={W - R} y1={yy2} y2={yy2} stroke="var(--chart-grid)" />
          <text className="tick" x={L - 5} y={yy2 + 3} textAnchor="end">
            {fmt(t)}
          </text>
        </g>
      );
    });
  // long unit/explanation text only when there is room; compact layouts keep the short unit
  // Arabic titles are laid out right-to-left from the right edge of the plot (the time axis itself stays left→right).
  const rtl = lang === 'ar';
  const title = (key: string, main: string, unit: string, short: string) => {
    const u = compact ? short : unit;
    return (
      <text x={rtl ? W - R : L} y={tops[key] - 6} direction={rtl ? 'rtl' : 'ltr'} textAnchor="start" style={{ unicodeBidi: 'plaintext' } as React.CSSProperties}>
        <tspan className="ptitle">{main}</tspan>
        {u && <tspan className="punit">{`  ·  ${u}`}</tspan>}
      </text>
    );
  };

  // ---- (a) MAP — fixed 40–110
  const mapY = (v: number) => hMap - ((Math.min(110, Math.max(40, v)) - 40) / 70) * hMap;
  // ---- (b) NEE
  let neeMax = 0;
  for (const i of visIdx) if (p.series.nee[i] != null) neeMax = Math.max(neeMax, p.series.nee[i]!);
  const neeTop = niceMax(neeMax * 1.1, 0.1);
  const neeY = (v: number) => hNee - (v / neeTop) * hNee;
  const neeTicks = [0, neeTop / 2, neeTop];
  // ---- (c) UO rolling rate
  let uoMax = 0;
  for (const i of visIdx) if (p.series.uo[i] != null) uoMax = Math.max(uoMax, p.series.uo[i]!);
  const uoTop = Math.min(5, niceMax(uoMax * 1.1, 1.5));
  const uoY = (v: number) => hUo - (Math.min(v, uoTop) / uoTop) * hUo;
  // ---- (d) lactate
  const lacVis = p.labs.lactate.filter((o) => o.h < lim + 1 && o.h >= x0 && o.h < x1).sort((a, b) => a.h - b.h);
  const lacTop = niceMax(Math.max(...lacVis.map((o) => o.v), 0) * 1.2, 4);
  const lacY = (v: number) => hLac - (v / lacTop) * hLac;
  const crtVis = crtAll.filter((o) => o.h < lim + 1 && o.h >= x0 && o.h < x1);
  // ---- (e) pressure cost, log scale
  const costVals = visIdx.map((i) => mapPerNee[i]).filter((v): v is number => v != null && v > 0);
  const cLo = costVals.length ? Math.pow(10, Math.floor(Math.log10(Math.min(...costVals)))) : 10;
  const cHi = costVals.length ? Math.pow(10, Math.ceil(Math.log10(Math.max(...costVals) * 1.0001))) : 10000;
  const cHi2 = cHi === cLo ? cHi * 10 : cHi;
  const costY = (v: number) => hCost - ((Math.log10(v) - Math.log10(cLo)) / (Math.log10(cHi2) - Math.log10(cLo))) * hCost;
  const costTicks: number[] = [];
  for (let d = cLo; d <= cHi2; d *= 10) costTicks.push(d);
  // ---- (f) risk
  let rMax = threshold;
  for (const i of visIdx) if (risk[i] != null) rMax = Math.max(rMax, risk[i]!);
  const riskTop = Math.min(1, niceMax(rMax * 1.15, 0.3));
  const riskY = (v: number) => hRisk - (v / riskTop) * hRisk;

  // ---- x ticks
  const steps = [1, 2, 3, 6, 12, 24, 48];
  const step = steps.find((s) => span / s <= plotW / 46) ?? 48;
  const xticks: number[] = [];
  for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) xticks.push(t);

  const changes = agentChanges(p.series.agents, Math.max(0, Math.floor(x0) - 1), Math.min(lim, x1 - 1)).filter((c) => c.hour >= x0);
  const cursorX = x(h + 1);

  // ---- hover
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const py = e.clientY - rect.top;
    const t = x0 + ((px - L) / plotW) * span;
    const i = Math.floor(t);
    if (px < L || px > W - R || i < 0 || i > lim || i >= n) return setHover(null);
    setHover({ i, px, py });
  };
  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.floor(x0 + ((px - L) / plotW) * span);
    if (px >= L && px <= W - R && i >= 0 && i < n) onSeek(i);
  };

  const futureRect = cursorX < W - R && (
    <rect x={cursorX} y={plotTop - 4} width={W - R - cursorX} height={plotBottom - plotTop + 4} fill="var(--chart-future)" pointerEvents="none" />
  );

  return (
    <div className="chart-wrap" ref={wrapRef} dir="ltr">
      {width > 0 && (
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={tr('Time-aligned chart of MAP, vasopressor dose, urine output, lactate and CRT, pressure cost and model risk', 'مخطط زمني موحد للضغط المتوسط وجرعة الرافعات الوعائية وكمية البول واللاكتات وCRT وكلفة الضغط وخطر النموذج')}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={onClick}
        >
          <defs>
            <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="transparent" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--hatch)" strokeWidth="2.5" />
            </pattern>
          </defs>
          {futureRect}

          {/* (a) MAP */}
          {title('map', compact ? 'MAP' : tr('MAP', 'الضغط الشرياني المتوسط (MAP)'), tr(`mmHg · fixed 40–110 · band = target ≥ ${mapLower}, no upper limit`, `ملم زئبق · محور ثابت 40–110 · المنطقة المظللة = الهدف ≥ ${mapLower} دون حد أعلى`), tr('mmHg', 'ملم زئبق'))}
          <g transform={`translate(0,${tops.map})`}>
            <rect x={L} y={mapY(110)} width={plotW} height={mapY(mapLower) - mapY(110)} fill="var(--chart-band)" />
            {yAxis(0, hMap, [40, 50, 60, 70, 80, 90, 100, 110], mapY, (v) => String(v))}
            <line x1={L} x2={W - R} y1={mapY(mapLower)} y2={mapY(mapLower)} stroke="var(--green)" strokeDasharray="5 3" strokeWidth={1.3} />
            <text x={W - R - 2} y={mapY(mapLower) - 3} textAnchor="end" style={{ fontSize: 10, fill: 'var(--green)' }}>
              {tr(`target ≥ ${mapLower}`, `الهدف ≥ ${mapLower}`)}
            </text>
            {lineSegs(p.series.map, mapY, 'map', 'var(--chart-map)')}
            {dots(p.series.map, mapY, 'var(--chart-map)')}
            {visIdx
              .filter((i) => p.series.map[i] != null && (p.series.map[i]! > 110 || p.series.map[i]! < 40))
              .map((i) => (
                <path key={i} d={`M${x(i + 0.5) - 4},${p.series.map[i]! > 110 ? 6 : hMap - 6} l4,${p.series.map[i]! > 110 ? -6 : 6} l4,${p.series.map[i]! > 110 ? 6 : -6}z`} fill="var(--chart-map)" />
              ))}
          </g>

          {/* (b) NEE step line + agent changes */}
          {title('nee', compact ? 'NEE' : tr('Vasopressor dose (NEE)', 'الجرعة المكافئة للنورإبينفرين (NEE)'), tr('mcg/kg/min · step line', 'ميكروغرام/كغ/دقيقة · خط متدرج'), 'mcg/kg/min')}
          <g transform={`translate(0,${tops.nee})`}>
            {yAxis(0, hNee, neeTicks, neeY, (v) => (v === 0 ? '0' : v < 0.1 ? v.toFixed(3) : v.toFixed(2)))}
            {(['past', 'future'] as const).map((part) => {
              if (part === 'future' && !showFuture) return null;
              let d = '';
              let prev: number | null = null;
              const from = part === 'past' ? Math.max(0, Math.floor(x0)) : h + 1;
              const to = part === 'past' ? Math.min(h, lim) : lim;
              for (let i = from; i <= to; i++) {
                if (!inWin(i)) continue;
                const v = p.series.nee[i];
                if (v == null) {
                  prev = null;
                  continue;
                }
                d += prev == null ? `M${x(i)},${neeY(v)}` : `L${x(i)},${neeY(v)}`;
                d += `H${x(i + 1)}`;
                prev = v;
              }
              return d ? <path key={part} d={d} fill="none" stroke="var(--chart-nee)" strokeWidth={2} opacity={part === 'future' ? 0.4 : 1} /> : null;
            })}
            {changes.map((c, k) => (
              <g key={k} opacity={fut(c.hour) ? 0.45 : 1}>
                <line x1={x(c.hour)} x2={x(c.hour)} y1={0} y2={hNee} stroke={c.kind === 'added' ? 'var(--red)' : 'var(--text-3)'} strokeDasharray="2 2" />
                <text x={x(c.hour) + 3} y={10 + (k % 3) * 11} style={{ fontSize: 10, fontWeight: 600, fill: c.kind === 'added' ? 'var(--red)' : 'var(--text-3)' }}>
                  {c.kind === 'added' ? '+' : '−'}
                  {agentShort(c.agent)}
                </text>
              </g>
            ))}
            {visIdx.every((i) => p.series.nee[i] == null) && (
              <text x={L + 8} y={hNee / 2} className="na-text" style={{ fill: 'var(--na)' }}>
                {tr('Not recorded', 'غير مسجل')}
              </text>
            )}
          </g>

          {/* (c) Urine output, 6-h rolling rate */}
          {title('uo', compact ? tr('Urine, 6-h rate', 'البول، معدل 6 س') : tr('Urine output, 6-h rolling rate', 'كمية البول، معدل متحرك لـ 6 ساعات'), tr('mL/kg/h · hatched = not recorded', 'مل/كغ/ساعة · المظلل بخطوط = غير مسجل'), 'mL/kg/h')}
          <g transform={`translate(0,${tops.uo})`}>
            {yAxis(0, hUo, [0, 0.5, 1, uoTop].filter((v, i, a) => a.indexOf(v) === i && v <= uoTop), uoY, (v) => String(v))}
            {visIdx.map((i) => {
              const v = p.series.uo[i];
              const xa = x(Math.max(i, x0));
              const wb = Math.max(0.5, x(Math.min(i + 1, x1)) - xa);
              if (v == null) return <rect key={i} x={xa} y={0} width={wb} height={hUo} fill="url(#hatch)" opacity={fut(i) ? 0.5 : 1} />;
              return <rect key={i} x={xa} y={uoY(v)} width={wb} height={hUo - uoY(v)} fill={v < 0.5 ? 'var(--chart-uo-low)' : 'var(--chart-uo)'} opacity={fut(i) ? 0.3 : 0.7} />;
            })}
            <line x1={L} x2={W - R} y1={uoY(0.5)} y2={uoY(0.5)} stroke="var(--amber)" strokeDasharray="5 3" strokeWidth={1.3} />
            <text x={W - R - 2} y={uoY(0.5) - 3} textAnchor="end" style={{ fontSize: 10, fill: 'var(--amber)' }}>
              0.5
            </text>
          </g>

          {/* (d) Lactate (sparse, straight dashed lines) + CRT lane */}
          {title('lac', compact ? tr('Lactate · CRT', 'اللاكتات · CRT') : tr('Lactate · CRT', 'اللاكتات · زمن امتلاء الشعيرات (CRT)'), tr('mmol/L · actual measurements only, no smoothing', 'ملمول/لتر · القياسات الفعلية فقط دون تنعيم'), 'mmol/L')}
          <g transform={`translate(0,${tops.lac})`}>
            {yAxis(0, hLac, [0, 2, lacTop / 2, lacTop].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b), lacY, (v) => fmtNum(v, v % 1 ? 1 : 0) ?? '')}
            <line x1={L} x2={W - R} y1={lacY(2)} y2={lacY(2)} stroke="var(--amber)" strokeDasharray="5 3" strokeWidth={1.1} />
            {lacVis.length > 1 &&
              lacVis.slice(1).map((o, k) => {
                const a = lacVis[k];
                return <line key={k} x1={x(a.h)} y1={lacY(a.v)} x2={x(o.h)} y2={lacY(o.v)} stroke="var(--chart-lac)" strokeWidth={1.5} strokeDasharray="5 4" opacity={o.h >= h + 1 ? 0.4 : 1} />;
              })}
            {(() => {
              // value labels: alternate above/below when neighbouring points are too close to label both above
              let lastAboveX = -Infinity;
              return lacVis.map((o, k) => {
                const px = x(o.h);
                const above = px - lastAboveX > 24;
                if (above) lastAboveX = px;
                return (
                  <g key={k} opacity={o.h >= h + 1 ? 0.45 : 1}>
                    <circle cx={px} cy={lacY(o.v)} r={4} fill="var(--surface)" stroke="var(--chart-lac)" strokeWidth={2} />
                    <text className="vlabel" x={px} y={above ? lacY(o.v) - 7 : lacY(o.v) + 15} textAnchor="middle">
                      {fmtNum(o.v, 1)}
                    </text>
                  </g>
                );
              });
            })()}
            {lacVis.length === 0 && (
              <text x={L + 8} y={hLac / 2} style={{ fill: 'var(--na)', fontStyle: 'italic' }}>
                {tr('No lactate measured in this window', 'لا توجد قياسات لاكتات في هذه الفترة')}
              </text>
            )}
            <g transform={`translate(0,${hLac + 6})`}>
              <rect x={L} y={0} width={plotW} height={hCrt} fill="var(--surface-2)" stroke="var(--border)" />
              <text x={L - 5} y={hCrt / 2 + 3} textAnchor="end" className="tick">
                CRT
              </text>
              {crtVis.map((o, k) => {
                const cx = x(o.h);
                const delayed = o.v === '>2s';
                const fill = delayed ? 'var(--red)' : 'var(--green)';
                return (
                  <g key={k} opacity={o.h >= h + 1 ? 0.45 : 1}>
                    {o.bedside ? (
                      <path d={`M${cx},${hCrt / 2 - 7} l7,7 l-7,7 l-7,-7z`} fill={fill} stroke="var(--teal)" strokeWidth={2} />
                    ) : (
                      <circle cx={cx} cy={hCrt / 2} r={5} fill={fill} stroke="var(--surface)" strokeWidth={1} />
                    )}
                  </g>
                );
              })}
              {crtVis.length === 0 && (
                <text x={L + 8} y={hCrt / 2 + 4} style={{ fill: 'var(--na)', fontStyle: 'italic', fontSize: 10 }}>
                  {tr('No CRT documented in this window', 'لم يُوثَّق CRT في هذه الفترة')}
                </text>
              )}
            </g>
          </g>

          {/* (e) pressure cost */}
          {title('cost', compact ? 'MAP ÷ NEE' : tr('Pressure cost: MAP ÷ NEE', 'كلفة الضغط: MAP ÷ NEE'), tr('mmHg per mcg/kg/min · log scale · falling = more drug for the same pressure', 'ملم زئبق لكل ميكروغرام/كغ/دقيقة · مقياس لوغاريتمي · الانخفاض = دواء أكثر لنفس الضغط'), tr('log scale', 'لوغاريتمي'))}
          <g transform={`translate(0,${tops.cost})`}>
            {yAxis(0, hCost, costTicks, costY, (v) => (v >= 1000 ? `${v / 1000}k` : String(v)))}
            {lineSegs(mapPerNee, costY, 'cost', 'var(--chart-cost)')}
            {dots(mapPerNee, costY, 'var(--chart-cost)', 1.6)}
            {costVals.length === 0 && (
              <text x={L + 8} y={hCost / 2 + 4} style={{ fill: 'var(--na)', fontStyle: 'italic' }}>
                {tr('Not evaluable (no vasopressor running or MAP missing)', 'غير قابل للتقييم (لا يوجد رافع وعائي أو MAP غير مسجل)')}
              </text>
            )}
          </g>

          {/* (f) model risk */}
          {title('risk', compact ? tr('Model risk (6 h)', 'خطر النموذج (6 س)') : tr('Model risk: escalation within 6 h', 'خطر النموذج: التصعيد خلال 6 ساعات'), tr('computed in-browser · dashed = alert threshold', 'محسوب داخل المتصفح · الخط المتقطع = عتبة التنبيه'), '')}
          <g transform={`translate(0,${tops.risk})`}>
            {cursorX < W - R && <rect x={cursorX} y={0} width={Math.max(0, Math.min(x(h + 7), W - R) - cursorX)} height={hRisk} fill="var(--blue-bg)" opacity={0.8} />}
            {yAxis(0, hRisk, [0, riskTop / 2, riskTop], riskY, (v) => `${Math.round(v * 100)}%`)}
            <line x1={L} x2={W - R} y1={riskY(threshold)} y2={riskY(threshold)} stroke="var(--red)" strokeDasharray="5 3" strokeWidth={1.3} />
            <text x={L + 4} y={riskY(threshold) - 3} style={{ fontSize: 10, fill: 'var(--red)' }}>
              {tr('threshold', 'العتبة')} {fmtNum(threshold * 100, 1)}%
            </text>
            {lineSegs(risk, riskY, 'risk', 'var(--chart-risk)')}
            {dots(risk, riskY, 'var(--chart-risk)', 1.6)}
            {showFuture &&
              visIdx
                .filter((i) => p.model.label[i] != null)
                .map((i) => (
                  <rect key={i} x={x(i) + 0.5} y={hRisk - 5} width={Math.max(1, x(i + 1) - x(i) - 1)} height={5} fill={p.model.label[i] === 1 ? 'var(--red)' : 'var(--border-strong)'} />
                ))}
          </g>

          {/* x axis */}
          <g transform={`translate(0,${plotBottom})`}>
            <line x1={L} x2={W - R} y1={0} y2={0} stroke="var(--border-strong)" />
            {xticks.map((t) => (
              <g key={t}>
                <line x1={x(t)} x2={x(t)} y1={0} y2={4} stroke="var(--border-strong)" />
                <text className="tick" x={x(t)} y={15} textAnchor="middle">
                  {t}
                </text>
              </g>
            ))}
            <text x={W - R} y={26} textAnchor="end" className="punit">
              {tr('hours since ICU admission', 'ساعات منذ الدخول إلى العناية المركزة')}
            </text>
          </g>

          {/* vasopressor start marker */}
          {p.vasoStartHour >= x0 && p.vasoStartHour <= x1 && p.vasoStartHour <= lim && (
            <line x1={x(p.vasoStartHour)} x2={x(p.vasoStartHour)} y1={plotTop} y2={plotBottom} stroke="var(--teal)" strokeDasharray="1 3" strokeWidth={1.5} pointerEvents="none" />
          )}
          {/* current-hour cursor */}
          <line x1={cursorX} x2={cursorX} y1={13} y2={plotBottom} stroke="var(--text)" strokeWidth={1.5} pointerEvents="none" />
          <text x={Math.min(Math.max(cursorX, L + 30), W - R - 30)} y={10} textAnchor="middle" style={{ fontSize: 10, fontWeight: 600, fill: 'var(--text)' }}>
            {tr(`now · h${h}`, `الآن · س${h}`)}
          </text>
          {!showFuture && W - R - cursorX > 90 && (
            <text x={(cursorX + W - R) / 2} y={tops.map + hMap / 2} textAnchor="middle" style={{ fontSize: 11, fill: 'var(--text-3)', fontStyle: 'italic' }}>
              {tr('future not shown', 'المستقبل غير معروض')}
            </text>
          )}
          {hover && <line x1={x(hover.i + 0.5)} x2={x(hover.i + 0.5)} y1={plotTop} y2={plotBottom} stroke="var(--text-3)" strokeDasharray="2 2" pointerEvents="none" />}
        </svg>
      )}
      {hover && (
        <Tooltip
          i={hover.i}
          left={hover.px}
          top={hover.py}
          W={W}
          p={p}
          crt={crtAll}
          risk={risk[hover.i]}
          cost={mapPerNee[hover.i]}
          uoCharts={uoCharts6?.[hover.i] ?? null}
          lang={lang}
        />
      )}
      <div className="legend" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <span>
          <i style={{ background: 'var(--chart-band)', height: 10, border: '1px solid var(--green-border)' }} />
          {tr('MAP target band', 'نطاق هدف MAP')}
        </span>
        <span>
          <i style={{ background: 'var(--chart-uo-low)', height: 10 }} />
          {tr('urine < 0.5 mL/kg/h', 'البول أقل من 0.5')}
        </span>
        <span>
          <i className="hatch" />
          {tr('not recorded', 'غير مسجل')}
        </span>
        <span>
          <svg width="12" height="12" aria-hidden style={{ verticalAlign: 'middle', marginInlineEnd: 4 }}>
            <circle cx="6" cy="6" r="5" fill="var(--red)" />
          </svg>
          {tr('CRT delayed (nursing)', 'CRT متأخر (تمريض)')}
        </span>
        <span>
          <svg width="14" height="14" aria-hidden style={{ verticalAlign: 'middle', marginInlineEnd: 4 }}>
            <path d="M7,1 l6,6 l-6,6 l-6,-6z" fill="var(--green)" stroke="var(--teal)" strokeWidth="2" />
          </svg>
          {tr('bedside entry (this session)', 'قياس بجانب السرير (هذه الجلسة)')}
        </span>
        <span>
          <i style={{ background: 'var(--blue-bg)', height: 10, border: '1px solid var(--border)' }} />
          {tr('6-h prediction horizon', 'أفق التنبؤ 6 ساعات')}
        </span>
        {showFuture && (
          <span>
            <i style={{ background: 'var(--red)', height: 5 }} />
            {tr('observed escalation within 6 h', 'تصعيد فعلي خلال 6 ساعات')}
          </span>
        )}
        <span className="muted">{tr('Tap/click the chart to move the replay cursor.', 'انقر على المخطط لتحريك مؤشر الإعادة.')}</span>
      </div>
    </div>
  );
}

function Tooltip({
  i, left, top, W, p, crt, risk, cost, uoCharts, lang,
}: {
  i: number; left: number; top: number; W: number; p: PatientDetail; crt: CrtObs[]; risk: number | null; cost: number | null; uoCharts: number | null; lang: 'ar' | 'en';
}) {
  const en = lang === 'en';
  const nr = en ? 'not recorded' : 'غير مسجل';
  const lac = lastObsInWindow(p.labs.lactate, i, 8);
  const c = lastObsInWindow(crt, i, 8);
  const ag = p.series.agents[i] ?? [];
  const rows: [string, string][] = [
    ['MAP', p.series.map[i] != null ? `${fmtNum(p.series.map[i])} mmHg` : nr],
    ['NEE', p.series.nee[i] != null ? `${fmtNee(p.series.nee[i])}${ag.length ? ` (${ag.map(agentShort).join('+')})` : ''}` : nr],
    [en ? 'UO 6-h rate' : 'البول (6 س)', p.series.uo[i] != null ? `${fmtNum(p.series.uo[i], 2)}${uoCharts != null ? ` · ${uoCharts} ${en ? 'charts' : 'تسجيل'}` : ''}` : nr],
    [en ? 'Lactate ≤8 h' : 'لاكتات ≤8 س', lac ? `${fmtNum(lac.v, 1)} @${fmtNum(lac.h, 1)}h` : en ? 'none' : 'لا يوجد'],
    ['CRT ≤8 h', c ? `${crtLabel(c.v, lang)}${(c as CrtObs).bedside ? (en ? ' (bedside)' : ' (بجانب السرير)') : ''}` : en ? 'none' : 'لا يوجد'],
    ['MAP/NEE', cost != null ? fmtNum(cost, 0)! : '—'],
    [en ? 'Model risk' : 'خطر النموذج', risk != null ? `${(risk * 100).toFixed(1)}%` : en ? 'not eligible' : 'غير مؤهل'],
  ];
  const flip = left > W - 190;
  return (
    <div className="tooltip" style={{ left: flip ? undefined : left + 12, right: flip ? W - left + 12 : undefined, top: Math.max(0, top - 40) }} dir={en ? 'ltr' : 'rtl'}>
      <div className="tt-h">
        {en ? 'ICU hour' : 'الساعة'} {i}
      </div>
      {rows.map(([k, v]) => (
        <div className="tt-r" key={k}>
          <span>{k}</span>
          <span>{v}</span>
        </div>
      ))}
    </div>
  );
}
