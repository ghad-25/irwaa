/**
 * PerfusionGuard AI - Capillary refill time (CRT) tool.
 *
 * Two modes:
 *  - Video: the clinician records (or picks) a short fingertip video, the
 *    frames are decoded in the browser and analysed with ./signal.
 *  - Manual: a large stopwatch tapped at release and at colour return.
 *
 * No camera API (sandboxed iframe): <input type="file" capture> opens the
 * native camera on phones. No network requests; the video never leaves the page.
 *
 * Research prototype. Not a medical device.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  ChangeEvent,
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import { analyzeCrt, categorize, CRT_THRESHOLD_SECONDS } from './signal';
import type { CrtAnalysis, FrameSample } from './signal';
import { issueText, strings } from './i18n';
import type { CrtStrings, Lang } from './i18n';

export type CrtResult = {
  seconds: number;
  category: 'normal' | 'delayed';
  confidence: 'high' | 'low';
  method: 'video' | 'manual';
};

export interface CrtToolProps {
  lang: Lang;
  onResult?: (r: CrtResult) => void;
}

/* ------------------------------------------------------------------ */
/* Video decoding helpers (browser only)                               */
/* ------------------------------------------------------------------ */

interface Roi {
  /** Centre and side length in video pixels. */
  cx: number;
  cy: number;
  side: number;
}

type FrameCallback = (now: number, meta: { mediaTime: number }) => void;
type RvfcVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: FrameCallback) => number };

const SAMPLE_PX = 64;

function waitEvent(el: HTMLMediaElement, name: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      el.removeEventListener(name, onEv);
      clearTimeout(timer);
      resolve(ok);
    };
    const onEv = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    el.addEventListener(name, onEv);
  });
}

async function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  const p = waitEvent(v, 'seeked', 3000);
  v.currentTime = t;
  await p;
}

/** Some recorders (MediaRecorder webm) report duration = Infinity until the end is seeked. */
async function ensureDuration(v: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration;
  const p = waitEvent(v, 'durationchange', 3000);
  v.currentTime = 1e7;
  await p;
  await seekTo(v, 0);
  return Number.isFinite(v.duration) ? v.duration : 0;
}

function makeSampler(v: HTMLVideoElement, roi: Roi) {
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_PX;
  canvas.height = SAMPLE_PX;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d context');
  const sx = Math.max(0, roi.cx - roi.side / 2);
  const sy = Math.max(0, roi.cy - roi.side / 2);
  const sw = Math.min(roi.side, v.videoWidth - sx);
  const sh = Math.min(roi.side, v.videoHeight - sy);
  return (t: number): FrameSample => {
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, SAMPLE_PX, SAMPLE_PX);
    const d = ctx.getImageData(0, 0, SAMPLE_PX, SAMPLE_PX).data;
    let r = 0, g = 0, b = 0, clip = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i]; g += d[i + 1]; b += d[i + 2];
      if (d[i] >= 250 || d[i + 1] >= 250 || d[i + 2] >= 250) clip++;
    }
    r /= n; g /= n; b /= n;
    return { t, r, g, b, luma: 0.299 * r + 0.587 * g + 0.114 * b, clipFrac: clip / n };
  };
}

/** Real-time playback with requestVideoFrameCallback: one sample per presented frame. */
function decodeWithRvfc(
  v: RvfcVideo,
  sample: (t: number) => FrameSample,
  duration: number,
  onProgress: (p: number) => void,
  cancelled: () => boolean,
): Promise<FrameSample[]> {
  return new Promise((resolve) => {
    const out: FrameSample[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      v.pause();
      v.removeEventListener('ended', finish);
      clearTimeout(timer);
      resolve(out);
    };
    const cb: FrameCallback = (_now, meta) => {
      if (done) return;
      if (cancelled()) return finish();
      try {
        out.push(sample(meta.mediaTime));
      } catch {
        return finish();
      }
      onProgress(duration > 0 ? meta.mediaTime / duration : 0);
      v.requestVideoFrameCallback!(cb);
    };
    const timer = setTimeout(finish, duration * 1000 * 3 + 5000);
    v.addEventListener('ended', finish);
    v.requestVideoFrameCallback!(cb);
    v.playbackRate = 1;
    v.play().catch(finish);
  });
}

/** Fallback: seek frame by frame on a fixed grid. Slower, works everywhere. */
async function decodeBySeeking(
  v: HTMLVideoElement,
  sample: (t: number) => FrameSample,
  duration: number,
  fps: number,
  onProgress: (p: number) => void,
  cancelled: () => boolean,
): Promise<FrameSample[]> {
  const out: FrameSample[] = [];
  const steps = Math.floor(duration * fps);
  for (let k = 0; k <= steps; k++) {
    if (cancelled()) break;
    const t = Math.min(duration - 0.001, k / fps);
    await seekTo(v, t);
    const s = sample(t);
    const prev = out[out.length - 1];
    // Identical consecutive frames mean the grid is finer than the video: drop repeats.
    if (!prev || prev.r !== s.r || prev.g !== s.g || prev.b !== s.b) out.push(s);
    onProgress(k / Math.max(1, steps));
  }
  return out;
}

async function decodeRoi(
  v: HTMLVideoElement,
  roi: Roi,
  onProgress: (p: number) => void,
  cancelled: () => boolean,
): Promise<FrameSample[]> {
  const duration = await ensureDuration(v);
  const sample = makeSampler(v, roi);
  const rv = v as RvfcVideo;
  let frames: FrameSample[] = [];
  if (typeof rv.requestVideoFrameCallback === 'function') {
    await seekTo(v, 0);
    frames = await decodeWithRvfc(rv, sample, duration, onProgress, cancelled);
    const span = frames.length > 1 ? frames[frames.length - 1].t - frames[0].t : 0;
    // Throttled playback (background tab, slow device) gives too few frames: fall back.
    if (!cancelled() && (span < duration * 0.8 || frames.length / Math.max(span, 1e-3) < 12)) frames = [];
  }
  if (!frames.length && !cancelled()) {
    frames = await decodeBySeeking(v, sample, duration, 20, onProgress, cancelled);
  }
  return frames;
}

/* ------------------------------------------------------------------ */
/* Styles (scoped by the .pgcrt class; host can override --pg-* vars)  */
/* ------------------------------------------------------------------ */

const CSS = `
.pgcrt{
  --c-accent: var(--pg-accent, #0f766e);
  --c-accent-ink: var(--pg-accent-ink, #ffffff);
  --c-accent-soft: var(--pg-accent-soft, #e6f4f2);
  --c-surface: var(--pg-surface, #ffffff);
  --c-surface-2: var(--pg-surface-2, #f3f5f7);
  --c-text: var(--pg-text, #1b2530);
  --c-muted: var(--pg-text-muted, #56636f);
  --c-border: var(--pg-border, #d6dce1);
  --c-good: var(--pg-good, #1a7f4b);
  --c-warn: var(--pg-warning, #b45309);
  --c-warn-soft: var(--pg-warning-soft, #fdf3e7);
  --c-focus: var(--pg-focus, #0b5fff);
  --c-plot-raw: var(--pg-plot-muted, #b8c1c9);
  color-scheme: light dark;
  box-sizing: border-box; color: var(--c-text); background: var(--c-surface);
  border: 1px solid var(--c-border); border-radius: 14px; padding: 16px;
  font: inherit; line-height: 1.5; max-width: 720px; min-width: 0;
}
@media (prefers-color-scheme: dark){
  .pgcrt{
    --c-accent: var(--pg-accent, #2dd4bf);
    --c-accent-ink: var(--pg-accent-ink, #042f2c);
    --c-accent-soft: var(--pg-accent-soft, #123a37);
    --c-surface: var(--pg-surface, #121a21);
    --c-surface-2: var(--pg-surface-2, #1b252e);
    --c-text: var(--pg-text, #e6edf3);
    --c-muted: var(--pg-text-muted, #9fb0bd);
    --c-border: var(--pg-border, #2c3a46);
    --c-good: var(--pg-good, #4ade80);
    --c-warn: var(--pg-warning, #fbbf24);
    --c-warn-soft: var(--pg-warning-soft, #3a2a10);
    --c-focus: var(--pg-focus, #7cb4ff);
    --c-plot-raw: var(--pg-plot-muted, #4b5a66);
  }
}
.pgcrt *{ box-sizing: border-box; }
.pgcrt h2{ font-size: 1.15rem; margin: 0 0 4px; }
.pgcrt h3{ font-size: 1rem; margin: 16px 0 8px; }
.pgcrt p{ margin: 0 0 8px; }
.pgcrt .muted{ color: var(--c-muted); font-size: .9rem; }
.pgcrt .disclaimer{ color: var(--c-muted); font-size: .85rem; margin-bottom: 12px; }
.pgcrt .seg{ display: flex; gap: 4px; padding: 4px; background: var(--c-surface-2); border-radius: 12px; margin-bottom: 12px; }
.pgcrt .seg button{ flex: 1; }
.pgcrt button, .pgcrt .filebtn{
  min-height: 44px; min-width: 44px; padding: 10px 16px; border-radius: 10px; border: 1px solid var(--c-border);
  background: var(--c-surface); color: var(--c-text); font: inherit; font-weight: 600; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; text-align: center;
}
.pgcrt button[aria-pressed="true"]{ background: var(--c-accent); color: var(--c-accent-ink); border-color: var(--c-accent); }
.pgcrt button.primary, .pgcrt .filebtn{ background: var(--c-accent); color: var(--c-accent-ink); border-color: var(--c-accent); }
.pgcrt button:disabled{ opacity: .5; cursor: not-allowed; }
.pgcrt button:focus-visible, .pgcrt .filebtn:focus-within, .pgcrt input:focus-visible, .pgcrt .roi:focus-visible{
  outline: 3px solid var(--c-focus); outline-offset: 2px;
}
.pgcrt .filebtn{ position: relative; overflow: hidden; width: 100%; }
.pgcrt .filebtn input{ position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; }
.pgcrt ol{ margin: 0 0 12px; padding-inline-start: 22px; }
.pgcrt li{ margin-bottom: 4px; }
.pgcrt .stage{ position: relative; margin: 8px auto; touch-action: none; user-select: none; background: #000; border-radius: 10px; overflow: hidden; max-width: 100%; }
.pgcrt .stage video{ display: block; width: 100%; height: 100%; }
.pgcrt .roi{ position: absolute; border: 3px solid var(--c-accent); border-radius: 6px; box-shadow: 0 0 0 9999px rgba(0,0,0,.35); cursor: move; }
.pgcrt .row{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
.pgcrt .row > *{ flex: 1 1 140px; }
.pgcrt label.field{ display: flex; flex-direction: column; gap: 2px; font-size: .9rem; color: var(--c-muted); }
.pgcrt input[type=range]{ width: 100%; min-height: 44px; accent-color: var(--c-accent); }
.pgcrt .progress{ height: 10px; background: var(--c-surface-2); border-radius: 6px; overflow: hidden; margin: 8px 0; }
.pgcrt .progress > div{ height: 100%; background: var(--c-accent); transition: width .15s linear; }
.pgcrt .result{ border: 1px solid var(--c-border); border-radius: 12px; padding: 14px; background: var(--c-surface-2); margin-top: 12px; }
.pgcrt .big{ font-size: 2.4rem; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
.pgcrt .badges{ display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
.pgcrt .badge{ display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: .85rem; font-weight: 600; border: 1px solid currentColor; }
.pgcrt .badge.good{ color: var(--c-good); }
.pgcrt .badge.warn{ color: var(--c-warn); }
.pgcrt .badge.neutral{ color: var(--c-muted); }
.pgcrt .issues{ background: var(--c-warn-soft); border-radius: 10px; padding: 8px 12px; margin: 8px 0; font-size: .9rem; }
.pgcrt .issues ul{ margin: 4px 0 0; padding-inline-start: 18px; }
.pgcrt .actions{ display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.pgcrt .actions button{ flex: 1 1 160px; }
.pgcrt .stopwatch{ font-size: 3.4rem; font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; margin: 12px 0; }
.pgcrt .bigbtn{ width: 100%; min-height: 88px; font-size: 1.25rem; border-radius: 14px; }
.pgcrt .plot{ width: 100%; height: auto; display: block; margin-top: 8px; touch-action: pan-y; }
.pgcrt .plot text{ fill: var(--c-muted); font-size: 11px; font-family: inherit; }
.pgcrt .legend{ display: flex; flex-wrap: wrap; gap: 12px; font-size: .8rem; color: var(--c-muted); }
.pgcrt .legend span::before{ content: ""; display: inline-block; width: 14px; height: 3px; border-radius: 2px; vertical-align: middle; margin-inline-end: 6px; background: var(--sw); }
.pgcrt .sr{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.pgcrt .error{ color: var(--c-warn); font-weight: 600; }
`;

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function Icon({ kind }: { kind: 'check' | 'alert' }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {kind === 'check' ? (
        <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M8 2.5v7M8 12.6v.4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      )}
    </svg>
  );
}

function ResultCard(props: {
  s: CrtStrings;
  lang: Lang;
  seconds: number | null;
  approx?: boolean;
  uncertainty?: number | null;
  confidence: 'high' | 'low';
  method: 'video' | 'manual';
  issues?: string[];
  detail?: string;
  children?: ReactNode;
}) {
  const { s, seconds } = props;
  const cat = seconds === null ? null : categorize(seconds);
  return (
    <section className="result" aria-live="polite">
      {seconds === null ? (
        <p className="error">{s.notMeasurable}</p>
      ) : (
        <>
          <div className="muted">{s.crt}</div>
          <div className="big">
            {props.approx ? '≈ ' : ''}
            {seconds.toFixed(1)} {s.seconds}
            {props.uncertainty != null && Number.isFinite(props.uncertainty) && props.uncertainty >= 0.05 ? (
              <span className="muted" style={{ fontSize: '1rem', fontWeight: 500 }}>
                {' '}
                (± {props.uncertainty.toFixed(1)} {s.seconds})
              </span>
            ) : null}
          </div>
          <div className="badges">
            <span className={`badge ${cat === 'normal' ? 'good' : 'warn'}`}>
              <Icon kind={cat === 'normal' ? 'check' : 'alert'} />
              {cat === 'normal' ? `${s.normal} (≤ ${CRT_THRESHOLD_SECONDS.toFixed(1)} ${s.seconds})` : `${s.delayed} (> ${CRT_THRESHOLD_SECONDS.toFixed(1)} ${s.seconds})`}
            </span>
            <span className={`badge ${props.confidence === 'high' ? 'neutral' : 'warn'}`}>
              <Icon kind={props.confidence === 'high' ? 'check' : 'alert'} />
              {props.confidence === 'high' ? s.highConfidence : s.lowConfidence}
            </span>
            <span className="badge neutral">{props.method === 'video' ? s.methodVideo : s.methodManual}</span>
          </div>
          <p className="muted">{s.thresholdNote}</p>
        </>
      )}
      {props.issues && props.issues.length > 0 ? (
        <div className="issues" role="note">
          <strong>{s.why}:</strong>
          <ul>
            {props.issues.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          {seconds === null ? <p style={{ margin: '6px 0 0' }}>{s.tryManual}</p> : null}
        </div>
      ) : null}
      {props.detail ? <p className="muted">{props.detail}</p> : null}
      {props.children}
    </section>
  );
}

/** Unicode first-strong isolate: keeps Arabic labels with digits in order inside the LTR plot. */
const iso = (t: string) => `\u2068${t}\u2069`;

/** Inline SVG plot of the blanching signal with release / recovery markers. */
function SignalPlot({ a, s }: { a: CrtAnalysis; s: CrtStrings }) {
  // The viewBox follows the rendered width so labels stay legible on phones.
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w > 0) setW(Math.max(280, Math.min(900, w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? 210 : 230;
  const m = { l: 14, r: 14, t: 18, b: 30 };
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const n = a.times.length;
  if (n < 2) return null;
  const t0 = a.times[0];
  const t1 = a.times[n - 1];
  const vals = a.raw.filter(Number.isFinite);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  // Keep the plot readable when a few spikes stretch the range.
  const sl = Math.min(...a.smooth);
  const sh = Math.max(...a.smooth);
  const span = Math.max(1e-4, sh - sl);
  lo = Math.max(lo, sl - span * 0.35);
  hi = Math.min(hi, sh + span * 0.35);
  const pad = (hi - lo) * 0.08 || 0.001;
  lo -= pad;
  hi += pad;
  const x = (t: number) => m.l + ((t - t0) / Math.max(1e-6, t1 - t0)) * (W - m.l - m.r);
  const y = (v: number) => m.t + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - m.t - m.b);
  const path = (arr: number[]) =>
    arr.map((v, i) => `${i ? 'L' : 'M'}${x(a.times[i]).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks: number[] = [];
  const step = t1 - t0 > 20 ? 5 : t1 - t0 > 8 ? 2 : 1;
  for (let t = Math.ceil(t0); t <= t1 + 1e-9; t += step) ticks.push(t);
  const rel = a.releaseTime;
  const rec = a.recoveryTime;

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const t = t0 + ((px - m.l) / (W - m.l - m.r)) * (t1 - t0);
    const i = Math.round((t - t0) * a.fps);
    setHover(i >= 0 && i < n ? i : null);
  };

  const hx = hover !== null ? x(a.times[hover]) : 0;
  const tipW = 118;
  const tipX = hover !== null ? Math.min(W - m.r - tipW, Math.max(m.l, hx + 8)) : 0;

  return (
    <figure style={{ margin: '12px 0 0' }} ref={boxRef}>
      <figcaption style={{ fontWeight: 600 }}>{s.plotTitle}</figcaption>
      <div className="legend" aria-hidden="true">
        <span style={{ '--sw': 'var(--c-plot-raw)' } as CSSProperties}>{s.plotRaw}</span>
        <span style={{ '--sw': 'var(--c-accent)' } as CSSProperties}>{s.plotSmooth}</span>
      </div>
      <svg
        className="plot"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={titleId}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        direction="ltr"
      >
        <title id={titleId}>
          {rel !== null && rec !== null && a.seconds !== null
            ? s.plotSummary(rel.toFixed(2), rec.toFixed(2), a.seconds.toFixed(2))
            : s.plotTitle}
        </title>
        {/* recovery interval band */}
        {rel !== null && rec !== null ? (
          <rect x={x(rel)} y={m.t} width={Math.max(1, x(rec) - x(rel))} height={H - m.t - m.b} fill="var(--c-accent)" opacity="0.08" />
        ) : null}
        {/* axis + ticks */}
        <line x1={m.l} x2={W - m.r} y1={H - m.b} y2={H - m.b} stroke="var(--c-border)" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={H - m.b} y2={H - m.b + 4} stroke="var(--c-border)" />
            <text x={x(t)} y={H - m.b + 16} textAnchor="middle">{t}</text>
          </g>
        ))}
        <text x={W - m.r} y={H - 2} textAnchor="end">{iso(s.timeAxis)}</text>
        <text x={m.l + 2} y={m.t - 5}>{iso(`↑ ${s.redder}`)}</text>
        <text x={m.l + 2} y={H - m.b - 5}>{iso(`↓ ${s.paler}`)}</text>
        {/* reference & threshold levels */}
        {a.referenceLevel !== null ? (
          <g>
            <line x1={m.l} x2={W - m.r} y1={y(a.referenceLevel)} y2={y(a.referenceLevel)} stroke="var(--c-muted)" strokeDasharray="2 4" />
            <text x={m.l + 2} y={y(a.referenceLevel) + 13}>{iso(s.reference)}</text>
          </g>
        ) : null}
        {a.thresholdLevel !== null ? (
          <line x1={m.l} x2={W - m.r} y1={y(a.thresholdLevel)} y2={y(a.thresholdLevel)} stroke="var(--c-accent)" strokeDasharray="6 4" opacity="0.6" />
        ) : null}
        {/* signals */}
        <path d={path(a.raw)} fill="none" stroke="var(--c-plot-raw)" strokeWidth="1.25" />
        <path d={path(a.smooth)} fill="none" stroke="var(--c-accent)" strokeWidth="2" strokeLinejoin="round" />
        {/* markers */}
        {rel !== null ? (
          <g>
            <line x1={x(rel)} x2={x(rel)} y1={m.t} y2={H - m.b} stroke="var(--c-text)" strokeWidth="1.5" />
            <text
              x={x(rel) < 80 ? x(rel) + 4 : x(rel) - 4}
              y={m.t + 10}
              textAnchor={x(rel) < 80 ? 'start' : 'end'}
              style={{ fill: 'var(--c-text)' }}
            >
              {iso(s.release)}
            </text>
          </g>
        ) : null}
        {rec !== null && a.thresholdLevel !== null ? (
          <g>
            <line x1={x(rec)} x2={x(rec)} y1={m.t} y2={H - m.b} stroke="var(--c-text)" strokeWidth="1.5" strokeDasharray="4 3" />
            <circle cx={x(rec)} cy={y(a.thresholdLevel)} r="5" fill="var(--c-accent)" stroke="var(--c-surface)" strokeWidth="2" />
            <text
              x={x(rec) > W - 100 ? x(rec) - 4 : x(rec) + 4}
              y={x(rec) > W - 100 && rel !== null && x(rec) - x(rel) < 180 ? m.t + 24 : m.t + 10}
              textAnchor={x(rec) > W - 100 ? 'end' : 'start'}
              style={{ fill: 'var(--c-text)' }}
            >
              {iso(s.recovery)}
            </text>
          </g>
        ) : null}
        {rel !== null && rec !== null && a.seconds !== null ? (
          <text x={(x(rel) + x(rec)) / 2} y={H - m.b - 8} textAnchor="middle" style={{ fill: 'var(--c-text)', fontWeight: 700, fontSize: 13 }}>
            {iso(`${a.seconds.toFixed(1)} ${s.seconds}`)}
          </text>
        ) : null}
        {/* hover crosshair */}
        {hover !== null ? (
          <g pointerEvents="none">
            <line x1={hx} x2={hx} y1={m.t} y2={H - m.b} stroke="var(--c-muted)" strokeWidth="1" />
            <circle cx={hx} cy={y(a.smooth[hover])} r="4" fill="var(--c-accent)" stroke="var(--c-surface)" strokeWidth="2" />
            <rect x={tipX} y={m.t + 16} width={tipW} height={34} rx="6" fill="var(--c-surface)" stroke="var(--c-border)" />
            <text x={tipX + 8} y={m.t + 30} style={{ fill: 'var(--c-text)' }}>
              {iso(`t = ${a.times[hover].toFixed(2)} ${s.seconds}`)}
            </text>
            <text x={tipX + 8} y={m.t + 44}>r = {a.smooth[hover].toFixed(4)}</text>
          </g>
        ) : null}
        {/* transparent hit area for hover */}
        <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} fill="transparent" />
      </svg>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Video mode                                                          */
/* ------------------------------------------------------------------ */

type VideoPhase = 'idle' | 'loading' | 'roi' | 'analyzing' | 'result' | 'error';

function VideoMode({ s, lang, onUse }: { s: CrtStrings; lang: Lang; onUse: (r: CrtResult) => void }) {
  const [phase, setPhase] = useState<VideoPhase>('idle');
  const [url, setUrl] = useState<string | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number; duration: number }>({ w: 0, h: 0, duration: 0 });
  const [roi, setRoi] = useState<Roi>({ cx: 0, cy: 0, side: 0 });
  const [sizeFrac, setSizeFrac] = useState(0.3);
  const [previewT, setPreviewT] = useState(0);
  const [progress, setProgress] = useState(0);
  const [analysis, setAnalysis] = useState<CrtAnalysis | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const [sent, setSent] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const cancelRef = useRef(false);
  const inputId = useId();

  useEffect(() => () => {
    cancelRef.current = true;
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const reset = useCallback(() => {
    cancelRef.current = true;
    videoRef.current?.pause();
    if (url) URL.revokeObjectURL(url);
    setUrl(null);
    setAnalysis(null);
    setProgress(0);
    setSent(false);
    setPhase('idle');
  }, [url]);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (url) URL.revokeObjectURL(url);
    cancelRef.current = false;
    setAnalysis(null);
    setSent(false);
    setProgress(0);
    setPhase('loading');
    setUrl(URL.createObjectURL(file));
  };

  // Once the <video> has the new src, read its size/duration and show a preview frame.
  useEffect(() => {
    const v = videoRef.current;
    if (!url || !v || phase !== 'loading') return;
    let alive = true;
    (async () => {
      const ok = v.readyState >= 1 || (await waitEvent(v, 'loadedmetadata', 8000));
      if (!alive) return;
      if (!ok || !v.videoWidth) {
        setPhase('error');
        return;
      }
      const duration = await ensureDuration(v);
      if (!alive) return;
      const w = v.videoWidth;
      const h = v.videoHeight;
      const side = Math.round(Math.min(w, h) * 0.3);
      setDims({ w, h, duration });
      setRoi({ cx: w / 2, cy: h / 2, side });
      setSizeFrac(0.3);
      const t = Math.min(duration * 0.3, Math.max(0, duration - 0.1));
      setPreviewT(t);
      await seekTo(v, t);
      if (alive) setPhase('roi');
    })().catch(() => alive && setPhase('error'));
    return () => {
      alive = false;
    };
  }, [url, phase]);

  const clampRoi = useCallback(
    (r: Roi): Roi => {
      const half = r.side / 2;
      return {
        side: r.side,
        cx: Math.min(dims.w - half, Math.max(half, r.cx)),
        cy: Math.min(dims.h - half, Math.max(half, r.cy)),
      };
    },
    [dims],
  );

  const toVideoXY = (e: ReactPointerEvent) => {
    const box = stageRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - box.left) / box.width) * dims.w, y: ((e.clientY - box.top) / box.height) * dims.h };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (phase !== 'roi') return;
    const p = toVideoXY(e);
    const inside = Math.abs(p.x - roi.cx) <= roi.side / 2 && Math.abs(p.y - roi.cy) <= roi.side / 2;
    dragRef.current = inside ? { dx: p.x - roi.cx, dy: p.y - roi.cy } : { dx: 0, dy: 0 };
    if (!inside) setRoi(clampRoi({ ...roi, cx: p.x, cy: p.y }));
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const p = toVideoXY(e);
    setRoi((r) => clampRoi({ ...r, cx: p.x - dragRef.current!.dx, cy: p.y - dragRef.current!.dy }));
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };
  const onRoiKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = (e.shiftKey ? 0.1 : 0.02) * Math.min(dims.w, dims.h);
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const mv = d[e.key];
    if (!mv) return;
    e.preventDefault();
    setRoi((r) => clampRoi({ ...r, cx: r.cx + mv[0], cy: r.cy + mv[1] }));
  };

  const onSize = (frac: number) => {
    setSizeFrac(frac);
    setRoi((r) => clampRoi({ ...r, side: Math.round(Math.min(dims.w, dims.h) * frac) }));
  };

  const onPreviewTime = (t: number) => {
    setPreviewT(t);
    const v = videoRef.current;
    if (v) v.currentTime = t;
  };

  const analyze = async () => {
    const v = videoRef.current;
    if (!v) return;
    cancelRef.current = false;
    setPhase('analyzing');
    setProgress(0);
    try {
      const frames = await decodeRoi(v, roi, (p) => setProgress(Math.min(1, Math.max(0, p))), () => cancelRef.current);
      if (cancelRef.current) return;
      setFrameCount(frames.length);
      const a = analyzeCrt(frames);
      setAnalysis(a);
      setPhase('result');
      await seekTo(v, a.releaseTime ?? previewT).catch(() => undefined);
    } catch {
      if (!cancelRef.current) setPhase('error');
    }
  };

  const cancel = () => {
    cancelRef.current = true;
    videoRef.current?.pause();
    setPhase('roi');
  };

  const use = () => {
    if (!analysis || analysis.seconds === null) return;
    const seconds = Math.round(analysis.seconds * 100) / 100;
    onUse({ seconds, category: categorize(seconds), confidence: analysis.confidence, method: 'video' });
    setSent(true);
  };

  const showStage = url && (phase === 'loading' || phase === 'roi' || phase === 'analyzing' || phase === 'result');
  const stageStyle: CSSProperties =
    dims.w && dims.h
      ? { aspectRatio: `${dims.w} / ${dims.h}`, width: `min(100%, calc(52vh * ${dims.w} / ${dims.h}))` }
      : { minHeight: 120 };
  const roiStyle: CSSProperties = dims.w
    ? {
        left: `${((roi.cx - roi.side / 2) / dims.w) * 100}%`,
        top: `${((roi.cy - roi.side / 2) / dims.h) * 100}%`,
        width: `${(roi.side / dims.w) * 100}%`,
        height: `${(roi.side / dims.h) * 100}%`,
      }
    : { display: 'none' };

  const issueList = analysis ? analysis.issues.map((q) => issueText(lang, q)) : [];

  return (
    <div>
      {(phase === 'idle' || phase === 'error') && (
        <>
          <h3>{s.howTo}</h3>
          <ol>
            {s.steps.map((st) => (
              <li key={st}>{st}</li>
            ))}
          </ol>
        </>
      )}

      {phase !== 'analyzing' && (
        <div className="row">
          <label className="filebtn" htmlFor={inputId}>
            {s.pickVideo}
            <input id={inputId} type="file" accept="video/*" capture="environment" onChange={onFile} />
          </label>
        </div>
      )}
      {phase === 'idle' && <p className="muted">{s.pickHint}</p>}
      {phase === 'error' && (
        <p className="error" role="alert">
          {s.videoError}
        </p>
      )}
      {phase === 'loading' && <p className="muted" aria-live="polite">{s.loadingVideo}</p>}

      {url && (
        <div
          ref={stageRef}
          className="stage"
          style={{ ...stageStyle, display: showStage ? undefined : 'none' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <video ref={videoRef} src={url} muted playsInline preload="auto" aria-hidden="true" />
          {phase !== 'loading' && (
            <div
              className="roi"
              style={roiStyle}
              tabIndex={phase === 'roi' ? 0 : -1}
              role="group"
              aria-label={`${s.roiLabel}. ${s.roiHelp}`}
              onKeyDown={onRoiKey}
            />
          )}
        </div>
      )}

      {phase === 'roi' && (
        <>
          <p className="muted">{s.roiHelp}</p>
          <div className="row">
            <label className="field">
              {s.roiSize}: {Math.round(sizeFrac * 100)}%
              <input type="range" min={0.15} max={0.6} step={0.01} value={sizeFrac} onChange={(e) => onSize(Number(e.target.value))} />
            </label>
            <label className="field">
              {s.previewTime}: {previewT.toFixed(1)} {s.seconds}
              <input
                type="range"
                min={0}
                max={Math.max(0.1, dims.duration - 0.05)}
                step={0.1}
                value={previewT}
                onChange={(e) => onPreviewTime(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={analyze}>
              {s.analyze}
            </button>
          </div>
        </>
      )}

      {phase === 'analyzing' && (
        <div aria-live="polite">
          <p>
            {s.decoding}… {Math.round(progress * 100)}%
          </p>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label={s.decoding}>
            <div style={{ width: `${progress * 100}%` }} />
          </div>
          <button type="button" onClick={cancel}>
            {s.cancel}
          </button>
        </div>
      )}

      {phase === 'result' && analysis && (
        <ResultCard
          s={s}
          lang={lang}
          seconds={analysis.seconds}
          approx={analysis.extrapolated}
          uncertainty={analysis.uncertainty}
          confidence={analysis.confidence}
          method="video"
          issues={issueList}
          detail={[
            analysis.referenceSource && analysis.seconds !== null ? s.refFrom[analysis.referenceSource] : '',
            s.frames(frameCount, analysis.fps.toFixed(0)),
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <SignalPlot a={analysis} s={s} />
          <div className="actions">
            <button type="button" className="primary" onClick={use} disabled={analysis.seconds === null}>
              {s.useResult}
            </button>
            <button type="button" onClick={reset}>
              {s.retake}
            </button>
          </div>
          {sent && (
            <p className="muted" role="status">
              {s.resultSent}
            </p>
          )}
        </ResultCard>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Manual mode                                                         */
/* ------------------------------------------------------------------ */

function ManualMode({ s, lang, onUse }: { s: CrtStrings; lang: Lang; onUse: (r: CrtResult) => void }) {
  const [startAt, setStartAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [final, setFinal] = useState<number | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (startAt === null) return;
    let raf = 0;
    const tick = () => {
      setElapsed((performance.now() - startAt) / 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [startAt]);

  const toggle = () => {
    if (startAt === null) {
      setFinal(null);
      setSent(false);
      setElapsed(0);
      setStartAt(performance.now());
    } else {
      const secs = (performance.now() - startAt) / 1000;
      setStartAt(null);
      setElapsed(secs);
      setFinal(secs);
    }
  };

  const retake = () => {
    setStartAt(null);
    setFinal(null);
    setElapsed(0);
    setSent(false);
  };

  const use = () => {
    if (final === null) return;
    const seconds = Math.round(final * 100) / 100;
    onUse({ seconds, category: categorize(seconds), confidence: 'high', method: 'manual' });
    setSent(true);
  };

  const running = startAt !== null;
  return (
    <div>
      <p>{s.manualHelp}</p>
      <div className="stopwatch" aria-live="off">
        {elapsed.toFixed(1)} <span style={{ fontSize: '1.4rem' }}>{s.seconds}</span>
      </div>
      {final === null && (
        <button type="button" className="primary bigbtn" onClick={toggle} aria-pressed={running}>
          {running ? s.stop : s.start}
        </button>
      )}
      {running && <p className="muted" role="status">{s.running}</p>}
      {final !== null && (
        <ResultCard s={s} lang={lang} seconds={final} confidence="high" method="manual">
          <div className="actions">
            <button type="button" className="primary" onClick={use}>
              {s.useResult}
            </button>
            <button type="button" onClick={retake}>
              {s.retake}
            </button>
          </div>
          {sent && (
            <p className="muted" role="status">
              {s.resultSent}
            </p>
          )}
        </ResultCard>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Root                                                                */
/* ------------------------------------------------------------------ */

export function CrtTool({ lang, onResult }: CrtToolProps) {
  const s = useMemo(() => strings(lang), [lang]);
  const [mode, setMode] = useState<'video' | 'manual'>('video');
  const onUse = useCallback((r: CrtResult) => onResult?.(r), [onResult]);
  const L = lang === 'en' ? 'en' : 'ar';
  return (
    <div className="pgcrt" dir={L === 'ar' ? 'rtl' : 'ltr'} lang={L}>
      <style>{CSS}</style>
      <h2>{s.title}</h2>
      <p className="disclaimer">{s.disclaimer}</p>
      <div className="seg" role="group" aria-label={s.modeLabel}>
        <button type="button" aria-pressed={mode === 'video'} onClick={() => setMode('video')}>
          {s.modeVideo}
        </button>
        <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>
          {s.modeManual}
        </button>
      </div>
      {mode === 'video' ? <VideoMode s={s} lang={L} onUse={onUse} /> : <ManualMode s={s} lang={L} onUse={onUse} />}
    </div>
  );
}

export default CrtTool;
