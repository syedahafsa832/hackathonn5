import { Link } from 'react-router-dom';
import { Check, Circle } from 'lucide-react';
import { Button, Empty, LoadError, Page, Section, SkeletonRows, Status } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { useTrainingReadiness } from '../hooks/useApi';
import { plural } from '../utils/format';
import { readinessStatus } from '../utils/readiness';

const POLICY_SOURCE = { shopify: 'Imported from Shopify', manual: 'Added by you' };

export default function Training() {
  const { brand, loading } = useBrand();
  const query = useTrainingReadiness(brand?.id);
  return (
    <Page title="Training" description="What Luna knows, how well she's doing, and what she could take on next.">
      {query.data ? <Progress {...query.data} />
        : (
          <div className="panel">
            {query.error ? <LoadError title="Luna's progress didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} />
              : !brand && !loading ? <Empty luna title="Luna is ready when your store is" action={<Button variant="primary" to="/onboarding">Finish setup</Button>}>She learns from real conversations, so this page fills in once your store is connected.</Empty>
                : <SkeletonRows rows={6} />}
          </div>
        )}
    </Page>
  );
}

function Progress({ train, verify, automate }) {
  const { knowledge, policies, examples, reply_style: style } = train;
  const waiting = verify.conversations_needing_review;
  const pct = (v) => (v == null ? null : `${v}%`);
  const metrics = [
    ['Conversations', verify.total_ai_conversations, `${verify.conversations_reviewed} reviewed by you`],
    ['Approved', pct(verify.approval_rate), 'including ones you edited'],
    ['Edited first', pct(verify.edit_rate), 'of the replies you reviewed'],
    verify.csat ? ['Customer rating', `${verify.csat.average} / 5`, 'from your survey'] : ['Rejected', pct(verify.rejection_rate), 'of the replies you reviewed'],
  ];
  return (
    <>
      <Section title="How she's doing" action={<Button variant={waiting ? 'primary' : 'secondary'} to="/review">{waiting ? `Review ${plural(waiting, 'reply', 'replies')}` : 'Review replies'}</Button>}>
        <div className="metrics">{metrics.map(([label, value, note]) => <div key={label} className="metric"><div className="metric-label">{label}</div><div className="metric-value num">{value ?? <span className="muted">None yet</span>}</div><div className="metric-note">{note}</div></div>)}</div>
      </Section>
      <Section title="What she knows" description="Fill any gaps here first. It's the quickest way to better answers.">
        <div className="panel list">
          <Item done={knowledge.has_any} title="Knowledge base" to="/settings?tab=kb">{knowledge.sources_count ? `${knowledge.completed_count} of ${plural(knowledge.sources_count, 'document')} ready` : 'Nothing added yet'}</Item>
          <Item done={policies.has_any} title="Store policies" to="/settings?tab=kb">{policies.has_any ? POLICY_SOURCE[policies.source] || 'Added' : 'Add your return, refund, cancellation and shipping policies'}</Item>
          <Item done={examples.count > 0} title="Example replies" to="/settings?tab=reply-style">{examples.count ? `${examples.count} added` : 'Optional. Show her how you would answer'}</Item>
          <Item done={style.learned} title="Your writing style" to="/settings?tab=reply-style">{style.learned ? 'Learned from your approved replies' : `${style.approved_reply_count} of ${style.min_replies_required} approved replies needed`}</Item>
        </div>
      </Section>
      <Section title="What she can handle alone" description="You decide when. Nothing becomes automatic by itself." action={<Button to="/automation">Automation</Button>}>
        <div className="panel table-scroll">
          <table className="table">
            <thead><tr><th>Request</th><th>Handled</th><th>Completed</th><th>Rejected by you</th><th>Failed</th><th>Who decides</th></tr></thead>
            <tbody>
              {[['Cancellations', automate.cancellation], ['Refunds', automate.refund], ['Exchanges', automate.exchange], ['Address changes', automate.address_change]].filter(([, r]) => r).map(([label, r]) => {
                const s = readinessStatus(r);
                return <tr key={label}><td><strong>{label}</strong></td><td className="num">{r.total_requests}</td><td className="num">{r.successful}</td><td className="num">{r.escalated}</td><td className="num">{r.failed_executions}</td><td><Status tone={s.tone}>{s.label}</Status></td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

function Item({ done, title, to, children }) {
  return (
    <Link to={to} className="list-row">
      {done ? <Check size={17} color="var(--good-mark)" aria-label="Done" style={{ flexShrink: 0 }} /> : <Circle size={17} className="muted" aria-label="Not done" style={{ flexShrink: 0 }} />}
      <span className="grow"><span className="list-title" style={{ display: 'block' }}>{title}</span><span className="list-sub">{children}</span></span>
      <span className="small" style={{ color: 'var(--accent)' }}>{done ? 'Manage' : 'Add'}</span>
    </Link>
  );
}
