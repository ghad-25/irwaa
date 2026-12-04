/**
 * TEMPORARY PLACEHOLDER for the CRT tool (used only while ./CrtTool.tsx does not exist).
 * Manual stopwatch: start when pressure is released, stop when colour returns.
 */
import { useEffect, useRef, useState } from 'react';
import type { CrtToolProps } from './index';

const THRESHOLD_S = 3; // ANDROMEDA-SHOCK cut-off: CRT > 3 s = abnormal

export default function CrtToolPlaceholder({ lang, onResult }: CrtToolProps) {
  const en = lang === 'en';
  const [start, setStart] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [result, setResult] = useState<number | null>(null);
  const raf = useRef<number>();
  useEffect(() => {
    if (start == null) return;
    const tick = () => {
      setNow(performance.now());
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current!);
  }, [start]);
  const elapsed = start != null ? (now - start) / 1000 : result ?? 0;
  const toggle = () => {
    if (start == null) {
      setResult(null);
      setStart(performance.now());
      setNow(performance.now());
    } else {
      const s = (performance.now() - start) / 1000;
      setStart(null);
      setResult(s);
      onResult?.({ seconds: Number(s.toFixed(2)), category: s > THRESHOLD_S ? 'delayed' : 'normal', confidence: 'low', method: 'manual' });
    }
  };
  return (
    <div className="stack">
      <div className="notice">
        {en
          ? 'Manual stopwatch (placeholder until the video CRT module is installed). Press firmly on the fingertip for 10 s, press Start as you release, press Stop when normal colour returns.'
          : 'ساعة توقيت يدوية (مؤقتة حتى تثبيت وحدة قياس CRT بالفيديو). اضغط بقوة على طرف الإصبع لمدة 10 ثوانٍ، ثم اضغط "ابدأ" لحظة رفع الضغط، و"أوقف" عند عودة اللون الطبيعي.'}
      </div>
      <div className="row" style={{ justifyContent: 'center', gap: 16 }}>
        <span className="num" style={{ fontSize: 40, fontWeight: 600 }} aria-live="off">
          {elapsed.toFixed(1)} s
        </span>
        <button className="btn primary" onClick={toggle} style={{ minWidth: 120 }}>
          {start == null ? (en ? 'Start' : 'ابدأ') : en ? 'Stop' : 'أوقف'}
        </button>
      </div>
      {result != null && (
        <div className="notice" role="status">
          {en
            ? `Result ${result.toFixed(1)} s — ${result > THRESHOLD_S ? 'delayed' : 'normal'} (cut-off > ${THRESHOLD_S} s; manual timing, low confidence).`
            : `النتيجة ${result.toFixed(1)} ث — ${result > THRESHOLD_S ? 'متأخر' : 'طبيعي'} (الحد > ${THRESHOLD_S} ث؛ توقيت يدوي، ثقة منخفضة).`}
        </div>
      )}
    </div>
  );
}
