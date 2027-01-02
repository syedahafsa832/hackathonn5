import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Star, ThumbsDown, ThumbsUp } from 'lucide-react';
import { Button, Empty, LoadError, Notice, Page, Section, Segmented, SkeletonRows } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { useBrandAnalytics, useBrandFeedback } from '../hooks/useApi';
import { formatDateTime, plural } from '../utils/format';

const CHANNELS = { chat: 'Chat', email: 'Email' };
const isHappy = (f) => (f.rating_stars ? f.rating_stars >= 4 : f.rating === 'positive');

export default function CustomerVoice() {
  const { brand } = useBrand();
  const feedback = useBrandFeedback(brand?.id);
  const analytics = useBrandAnalytics(brand?.id);
  return (
    <Page title="Feedback" actions={<Button to="/results">See Luna's results</Button>}>
      <Ratings query={feedback} />
      {analytics.data?.autopilot_readiness && (
        <div className="section">
          <Notice tone="info" title="Luna has earned a look at automatic cancellations" action={<Button size="sm" to="/automation">Review the evidence</Button>}>
            You approved {analytics.data.autopilot_readiness.approval_rate}% of the {plural(analytics.data.autopilot_readiness.eligible_cancellations, 'eligible cancellation')} she prepared. Automation stays off until you turn it on.
          </Notice>
        </div>
      )}
      <Comments query={feedback} />
    </Page>
  );
}

function Stars({ count, size = 14 }) {
  return (
    <span className="row" style={{ gap: 2, flexWrap: 'nowrap' }} role="img" aria-label={`${count} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} fill={n <= count ? 'var(--gold)' : 'none'} color={n <= count ? 'var(--gold)' : 'var(--line-strong)'} />)}
    </span>
  );
}

function Ratings({ query }) {
  const summary = query.data?.summary;
  return (
    <Section title="Ratings">
      <div className="panel">
        {!query.data ? (query.error ? <LoadError title="Ratings didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={2} />)
          : !summary ? <Empty luna title="No ratings yet">When a customer rates a conversation, their stars and comments appear here.</Empty>
            : (
              <div className="panel-pad ratings">
                <div>
                  <div className="ratings-average num">{summary.average}</div>
                  <Stars count={Math.round(summary.average)} size={18} />
                  <p className="small muted" style={{ marginTop: 6 }}>{plural(summary.total, 'response')}</p>
                </div>
                <div className="stack-sm">
                  {[5, 4, 3, 2, 1].map((n) => {
                    const count = summary.breakdown?.[n] ?? 0;
                    return <div key={n} className="bar-row small" style={{ gridTemplateColumns: '52px 1fr 32px' }}><span>{plural(n, 'star')}</span><span className="meter is-rating"><i style={{ width: `${summary.total ? (count / summary.total) * 100 : 0}%` }} /></span><span className="num muted" style={{ textAlign: 'right' }}>{count}</span></div>;
                  })}
                </div>
              </div>
            )}
      </div>
    </Section>
  );
}

function Comments({ query }) {
  const [filter, setFilter] = useState('all');
  const all = query.data?.feedback || [];
  if (!all.length) return null;
  const rows = all.filter((f) => filter === 'all' || isHappy(f) === (filter === 'happy'));
  return (
    <Section title="Comments" action={<Segmented label="Filter comments" value={filter} onChange={setFilter} items={[{ id: 'all', label: 'All' }, { id: 'happy', label: 'Happy' }, { id: 'unhappy', label: 'Unhappy' }]} />}>
      <div className="panel list">
        {rows.length === 0 && <div className="muted">No {filter} comments.</div>}
        {rows.map((f) => (
          <div key={f.id} className="is-wrap">
            <div className="grow">
              <div className="row small muted" style={{ marginBottom: 3 }}>
                {f.rating_stars ? <Stars count={f.rating_stars} /> : isHappy(f) ? <ThumbsUp size={14} color="var(--good-mark)" aria-label="Helpful" /> : <ThumbsDown size={14} color="var(--bad-mark)" aria-label="Not helpful" />}
                {[CHANNELS[f.channel], formatDateTime(f.created_at)].filter(Boolean).join('  ·  ')}
              </div>
              {f.feedback_text ? <p>“{f.feedback_text}”</p> : <p className="muted">No comment left</p>}
            </div>
            {f.ticket_id && <Link className="small" to={`/tickets/${f.ticket_id}`}>View conversation</Link>}
          </div>
        ))}
      </div>
    </Section>
  );
}
