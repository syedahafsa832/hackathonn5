import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useAiMode, useKnowledgeSources } from '../hooks/useApi';
import { isEmailConnected, isLiveMode, isShopifyConnected } from '../utils/brand';
import { Button, Notice } from './ui';

const DISMISSED_KEY = 'resolv_checklist_dismissed';
const CELEBRATED_KEY = 'resolv_onboarding_celebrated';
const flag = (key) => localStorage.getItem(key) === 'true';

/** What is left before Luna can answer customers. Hidden once dismissed. */
export default function SetupChecklist({ brand }) {
  const [dismissed, setDismissed] = useState(() => flag(DISMISSED_KEY));
  const knowledge = useKnowledgeSources(brand.id);
  const mode = useAiMode(brand.id);

  const steps = [
    { title: 'Connect Shopify', why: 'So Luna can look up orders and products.', done: isShopifyConnected(brand), to: '/onboarding', cta: 'Connect' },
    { title: 'Teach Luna your policies', why: 'Import products, collections and policies.', done: (knowledge.data || []).some((s) => s.status === 'completed'), to: '/onboarding', cta: 'Import' },
    { title: 'Connect your support email', why: 'So Luna can receive and answer customer emails.', done: isEmailConnected(brand), to: '/onboarding', cta: 'Connect' },
    { title: 'Choose a reply style', why: 'Pick how Luna sounds to your customers.', done: flag('resolv_reply_style_done'), to: '/settings?tab=reply-style', cta: 'Choose' },
    { title: 'Try Luna on a practice request', why: 'See a full request handled in a sample store.', done: flag('resolv_test_reply_done') || flag('resolv_test_reply_skipped'), to: '/sandbox', cta: 'Try it' },
    // Finishing setup does not itself put Luna live; this reflects the real mode.
    { title: 'Turn Luna on', why: 'She drafts and answers. You approve actions like refunds.', done: isLiveMode(mode.data), to: '/onboarding', cta: 'Go live' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const current = steps.findIndex((s) => !s.done);
  const [alreadyCelebrated] = useState(() => flag(CELEBRATED_KEY));

  useEffect(() => { if (allDone) localStorage.setItem(CELEBRATED_KEY, 'true'); }, [allDone]);

  const dismiss = () => { localStorage.setItem(DISMISSED_KEY, 'true'); setDismissed(true); };

  // Wait for both lookups so finished steps don't flash up as "to do".
  if (dismissed || knowledge.isPending || mode.isPending) return null;
  if (allDone) {
    if (alreadyCelebrated) return null;
    return <div className="section"><Notice tone="success" title="Luna is live" onDismiss={dismiss}>Setup is complete and Luna is handling incoming conversations now.</Notice></div>;
  }

  return (
    <section className="section panel" aria-label="Setup progress">
      <div className="panel-pad">
        <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
          <div>
            <h2 style={{ fontSize: 16 }}>Get Luna live</h2>
            <p className="small muted">{doneCount} of {steps.length} steps done. Here's what's left.</p>
          </div>
          <button type="button" className="icon-btn" onClick={dismiss} aria-label="Hide setup checklist"><X size={16} /></button>
        </div>
      </div>
      <ol className="list" style={{ borderTop: '1px solid var(--line)' }}>
        {steps.map((step, i) => ({ ...step, i })).filter((step) => !step.done).map(({ i, ...step }, n) => (
          <li key={step.title} className={i === current ? 'is-current' : ''}>
            <span className="guide-mark" style={{ position: 'static', flexShrink: 0 }}>{doneCount + n + 1}</span>
            <span className="grow"><span className="list-title">{step.title}</span><span className="list-sub" style={{ display: 'block' }}>{step.why}</span></span>
            <Button size="sm" variant={i === current ? 'primary' : 'secondary'} to={step.to}>{step.cta}</Button>
          </li>
        ))}
      </ol>
    </section>
  );
}
