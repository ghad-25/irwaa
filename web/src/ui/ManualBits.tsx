import { useLang } from '../i18n';

/** Footer for the manual-entry and AI features. */
export function ResearchFooter() {
  const { tr } = useLang();
  return (
    <footer className="research-footer" role="contentinfo">
      {tr(
        'PerfusionGuard AI is a research prototype. It is not a medical device and must not be used for clinical decisions. It never recommends treatment.',
        'PerfusionGuard AI نموذج بحثي أولي. ليس جهازًا طبيًا ولا يجوز استخدامه لاتخاذ قرارات سريرية. ولا يوصي بأي علاج.',
      )}
    </footer>
  );
}

export function ManualBadge({ large }: { large?: boolean }) {
  const { tr } = useLang();
  return <span className={`badge manual${large ? ' lg' : ''}`}>{tr('Manual entry', 'إدخال يدوي')}</span>;
}
