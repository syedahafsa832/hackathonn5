import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import client from '../api/client';
import { humanize } from '../utils/tickets';
import { LoadError, SkeletonRows } from './ui';

const REASON_LABELS = {
  gmail_category: 'Gmail category',
  blocked_sender_pattern: 'Blocked sender type',
  blocked_domain: 'Blocked domain',
  auto_reply_header: 'Automatic reply',
  promotional_content: 'Promotional',
  loop_risk: 'Reply loop prevented',
  self_reply: 'Your own email',
  ai_classification: 'Not a support request',
  low_confidence: 'Unsure, so held',
};

/** What the email filter did in the last 7 days. */
export default function FilteredEmailsWidget() {
  const query = useQuery({
    queryKey: ['filter-logs'],
    queryFn: async () => (await client.get('/api/v1/filter-logs', { params: { summary: true, days: 7 } })).data || {},
    staleTime: 60_000,
  });

  if (!query.data) {
    return (
      <div className="panel">
        {query.error ? <LoadError title="Filter summary didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={2} />}
      </div>
    );
  }

  const { total_blocked = 0, total_allowed = 0, total_quarantined = 0, by_reason = {}, prevented_loops = 0 } = query.data;
  if (total_blocked + total_allowed + total_quarantined === 0) {
    return <div className="panel panel-pad muted">No emails checked in the last 7 days.</div>;
  }
  const reasons = Object.entries(by_reason).sort(([, a], [, b]) => b - a);

  return (
    <div className="panel panel-pad">
      <dl className="dl" style={{ fontSize: 14, gap: '8px 14px' }}>
        <dt>Passed to Luna</dt><dd className="num">{total_allowed}</dd>
        <dt>Filtered out</dt><dd className="num">{total_blocked}</dd>
        <dt>{total_quarantined > 0 ? <Link to="/quarantine">Held for you to check</Link> : 'Held for you to check'}</dt><dd className="num">{total_quarantined}</dd>
        <dt>Reply loops prevented</dt><dd className="num">{prevented_loops}</dd>
      </dl>
      {reasons.length > 0 && (
        <p className="small muted" style={{ marginTop: 12 }}>
          Why: {reasons.map(([reason, count]) => `${REASON_LABELS[reason] || humanize(reason)} (${count})`).join(', ')}
        </p>
      )}
    </div>
  );
}
