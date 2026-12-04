import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLang, prioLabel } from '../i18n';
import type { Priority } from '../engine/rules';

/** "Not recorded" — neutral hatched style, never looks like a normal value. */
export function NR({ text }: { text?: string }) {
  const { tr } = useLang();
  return <span className="na">{text ?? tr('Not recorded', 'غير مسجل')}</span>;
}

export function PriorityBadge({ p, large }: { p: Priority; large?: boolean }) {
  const { lang } = useLang();
  return (
    <span className={`badge ${p.toLowerCase()}${large ? ' lg' : ''}`}>
      <span className="dot" aria-hidden />
      {prioLabel(p, lang)}
    </span>
  );
}

export function Loading({ label, progress }: { label?: string; progress?: number }) {
  const { tr } = useLang();
  return (
    <div className="stack" role="status" aria-live="polite">
      <div className={`loading${progress != null ? ' compact' : ''}`}>
        <span className="spinner" aria-hidden />
        {label ?? tr('Loading…', 'جارٍ التحميل…')}
      </div>
      {progress != null && (
        <div className="progress" aria-hidden>
          <div style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  const { tr } = useLang();
  return (
    <div className="notice err" role="alert">
      <div>
        <strong>{tr('Could not load data.', 'تعذر تحميل البيانات.')}</strong> <span className="mono small">{error}</span>
        {onRetry && (
          <div style={{ marginTop: 8 }}>
            <button className="btn" onClick={onRetry}>
              {tr('Retry', 'إعادة المحاولة')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`card ${className ?? ''}`} id={id} aria-label={typeof title === 'string' ? title : undefined}>
      {(title || actions) && (
        <div className="card-h">
          {title && <h2>{title}</h2>}
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** In-page modal dialog (no window dialogs). Escape and backdrop close; focus moves into the dialog. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { tr } = useLang();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          last.focus();
          e.preventDefault();
        } else if (!e.shiftKey && document.activeElement === last) {
          first.focus();
          e.preventDefault();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="dlg-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="dlg-h">
          <h2>{title}</h2>
          <button className="btn ghost" onClick={onClose} aria-label={tr('Close', 'إغلاق')}>
            <Icon name="close" />
          </button>
        </div>
        <div className="dlg-b">{children}</div>
      </div>
    </div>
  );
}

export function CopyButton({ text }: { text: string }) {
  const { tr } = useLang();
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('ok');
    } catch {
      setState('fail');
    }
    window.setTimeout(() => setState('idle'), 2500);
  };
  return (
    <span className="row">
      <button className="btn" onClick={onClick}>
        <Icon name="copy" />
        {state === 'ok' ? tr('Copied', 'تم النسخ') : tr('Copy', 'نسخ')}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === 'ok' ? tr('Copied to clipboard', 'تم النسخ إلى الحافظة') : ''}
      </span>
      {state === 'fail' && <span className="small muted">{tr('Clipboard blocked here — select the text and copy manually.', 'الحافظة غير متاحة هنا — حدد النص وانسخه يدويًا.')}</span>}
    </span>
  );
}

/** Width of an element, kept current with ResizeObserver. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setW(Math.floor(e.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Tiny MAP (40–110 fixed) + NEE (0..max) sparkline for the ward board. */
export function Spark({ map, nee, from, to }: { map: readonly (number | null)[]; nee: readonly (number | null)[]; from: number; to: number }) {
  const W = 100;
  const H = 30;
  const n = Math.max(1, to - from);
  const x = (i: number) => ((i - from) / n) * W;
  const ym = (v: number) => H - 2 - ((Math.min(110, Math.max(40, v)) - 40) / 70) * (H - 4);
  let maxN = 0.1;
  for (let i = from; i <= to; i++) if (nee[i] != null) maxN = Math.max(maxN, nee[i]!);
  const yn = (v: number) => H - 2 - (v / maxN) * (H - 4);
  const path = (arr: readonly (number | null)[], y: (v: number) => number) => {
    let d = '';
    let pen = false;
    for (let i = from; i <= to; i++) {
      const v = arr[i];
      if (v == null) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden style={{ direction: 'ltr', overflow: 'visible' }}>
      <line x1={0} x2={W} y1={ym(65)} y2={ym(65)} stroke="var(--chart-grid)" strokeWidth={1} />
      <path d={path(map, ym)} fill="none" stroke="var(--chart-map)" strokeWidth={1.5} />
      <path d={path(nee, yn)} fill="none" stroke="var(--chart-nee)" strokeWidth={1.5} strokeDasharray="3 1.5" />
    </svg>
  );
}

const ICONS: Record<string, string> = {
  ward: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z',
  patient: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0',
  model: 'M4 19V5m0 14h16M8 15l3-4 3 2 5-6',
  crt: 'M9 3v6l-3 9a2 2 0 0 0 2 3h8a2 2 0 0 0 2-3l-3-9V3M8 3h8',
  method: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  start: 'M7 5v14M17 6l-6 6 6 6',
  check: 'M5 12l5 5 9-10',
  info: 'M12 8h.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  back: 'M10 6l-6 6 6 6M4 12h16',
  plus: 'M12 5v14M5 12h14',
  spark: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
};
export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  const filled = name === 'play' || name === 'pause';
  return (
    <svg viewBox="0 0 24 24" aria-hidden fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" width={18} height={18}>
      <path d={ICONS[name] ?? ''} />
    </svg>
  );
}
