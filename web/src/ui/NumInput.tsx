import { useEffect, useState } from 'react';
import { useLang } from '../i18n';
import { parseCell, type Issue } from '../manual/validate';

/** Numeric text input: keeps what the user typed, reports the parsed value (null = blank, NaN = not a number). */
export function NumInput({ value, onChange, issue, label, className, width, placeholder }: { value: number | null; onChange: (v: number | null) => void; issue?: Issue | null; label: string; className?: string; width?: number; placeholder?: string }) {
  const { lang } = useLang();
  const fmt = (v: number | null) => (v == null || Number.isNaN(v) ? '' : String(v));
  const [text, setText] = useState(fmt(value));
  useEffect(() => {
    const p = parseCell(text);
    const same = (p == null && value == null) || (p != null && value != null && (p === value || (Number.isNaN(p) && Number.isNaN(value))));
    if (!same) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const msg = issue ? (lang === 'en' ? issue.en : issue.ar) : undefined;
  return (
    <input
      className={`input num cell${issue ? ' invalid' : ''}${className ? ' ' + className : ''}`}
      inputMode="decimal"
      dir="ltr"
      aria-label={label}
      aria-invalid={issue ? true : undefined}
      title={msg ? `${label}: ${msg}` : label}
      value={text}
      placeholder={placeholder}
      style={width ? { width } : undefined}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseCell(e.target.value));
      }}
    />
  );
}

