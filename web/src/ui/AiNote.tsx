/**
 * Optional "Draft clinical note with AI" card. Hidden unless the claude.ai host provides sampling (see ai/claude.ts).
 * Output is rendered as React text only (never as HTML) and clearly labelled as an AI draft to verify.
 */
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../i18n';
import { asSampleError, revokeSample, useSample } from '../ai/claude';
import { buildNotePrompt, type NoteInput } from '../ai/note';
import { Card, CopyButton } from './components';

export function AiNoteCard({ input }: { input: Omit<NoteInput, 'lang'> }) {
  const { tr, lang } = useLang();
  const sample = useSample();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ h: number; truncated: boolean } | null>(null);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  if (!sample) return null;

  const run = async () => {
    if (busy) return;
    ctl.current?.abort();
    const ac = new AbortController();
    ctl.current = ac;
    setBusy(true);
    setMsg(null);
    setText('');
    setMeta(null);
    const h = input.h;
    try {
      const prompt = buildNotePrompt({ ...input, lang });
      const res = await sample(prompt, { modelTier: 'default', signal: ac.signal, onText: ({ text: t }) => setText(t) });
      setText(res.text);
      setMeta({ h, truncated: res.truncated });
    } catch (e) {
      const err = asSampleError(e);
      if (err.code === 'not_granted') {
        revokeSample();
        return;
      }
      if (err.code === 'aborted' || ac.signal.aborted) setMsg(tr('Stopped.', 'تم الإيقاف.'));
      else if (err.code === 'rate_limited') setMsg(tr('The AI service is busy (rate limited). Please try again later.', 'خدمة الذكاء الاصطناعي مشغولة حاليًا (تجاوز الحد). حاول لاحقًا.'));
      else setMsg(tr('The AI draft could not be generated.', 'تعذر إنشاء المسودة.'));
    } finally {
      if (ctl.current === ac) ctl.current = null;
      setBusy(false);
    }
  };

  return (
    <Card title={tr('AI clinical note (optional)', 'ملاحظة سريرية بالذكاء الاصطناعي (اختياري)')}>
      <div className="card-b stack">
        <div className="small muted">
          {tr(
            `Sends a compact factual summary of this patient up to ICU hour ${input.h} (values, rules, model risk, top drivers, handover; no names) to Claude and asks for a structured draft that uses only those data.`,
            `يرسل ملخصًا موجزًا بالحقائق عن هذا المريض حتى الساعة ${input.h} (القيم، القواعد، خطر النموذج، أهم العوامل، ملخص التسليم؛ بلا أسماء) إلى Claude ويطلب مسودة منظمة تعتمد على هذه البيانات فقط.`,
          )}
        </div>
        <div className="row">
          <button className="btn primary" onClick={run} disabled={busy}>
            {busy ? tr('Drafting…', 'جارٍ الإنشاء…') : tr('Draft clinical note with AI', 'مسودة ملاحظة سريرية بالذكاء الاصطناعي')}
          </button>
          {busy && (
            <button className="btn" onClick={() => ctl.current?.abort()}>
              {tr('Stop', 'إيقاف')}
            </button>
          )}
          {msg && <span className="small muted" role="status">{msg}</span>}
        </div>
        {(text || busy) && (
          <div className="ai-note" aria-live="polite">
            <div className="ai-label">
              <span className="badge moderate">{tr('AI draft — verify against the chart', 'مسودة من الذكاء الاصطناعي — راجعها')}</span>
              {meta && <span className="small muted">{tr(`as of ICU hour ${meta.h}`, `حتى الساعة ${meta.h}`)}</span>}
              {meta && meta.h !== input.h && <span className="small muted">· {tr('the replay hour has changed since', 'تغيرت ساعة العرض منذ ذلك')}</span>}
            </div>
            <div className="ai-text" dir="auto">
              {text}
            </div>
            {meta?.truncated && <div className="small muted">{tr('(cut short)', '(مقتطع)')}</div>}
            {text && !busy && <CopyButton text={`${tr('AI draft — verify against the chart', 'مسودة من الذكاء الاصطناعي — راجعها')}\n${text}`} />}
          </div>
        )}
      </div>
    </Card>
  );
}
