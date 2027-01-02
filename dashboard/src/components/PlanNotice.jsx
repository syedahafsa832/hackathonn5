import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUsage } from '../hooks/useApi';
import { formatDate, plural } from '../utils/format';
import { Button, LoadError, Notice, SkeletonRows } from './ui';

const PAID_PLANS = ['holiday', 'starter', 'growth', 'enterprise'];
const FREE_PLANS = ['free', 'founding_free'];
const LAST_SEEN_PLAN_KEY = 'resolv_last_seen_plan';
const CHANNEL_LABELS = { gmail: 'Gmail', chat_widget: 'Chat widget', web_form: 'Web form' };

const daysLeft = (n) => (n === 0 ? 'ends today' : `${plural(n, 'day')} left`);

/** Plan news that changes what Luna can do right now. Silent otherwise. */
export function PlanAlert() {
  const { data: usage } = useUsage();
  const [activated, setActivated] = useState(null);

  // One-time "you're now on plan X" confirmation, only on an actual move into
  // a paid plan seen from this browser.
  useEffect(() => {
    if (!usage?.plan) return;
    const lastSeen = localStorage.getItem(LAST_SEEN_PLAN_KEY);
    if (PAID_PLANS.includes(usage.plan) && lastSeen !== usage.plan && !usage.is_super_admin) setActivated(usage.plan_label || usage.plan);
    localStorage.setItem(LAST_SEEN_PLAN_KEY, usage.plan);
  }, [usage]);

  if (!usage || usage.is_super_admin) return null;

  const isTrial = usage.plan === 'trial';
  const trialUsedUp = isTrial && typeof usage.ai_replies_trial_remaining === 'number' && usage.ai_replies_trial_remaining <= 0;
  const trialOver = FREE_PLANS.includes(usage.plan) && usage.trial_expired;
  let alert = null;

  if (usage.was_previously_paid) {
    alert = (
      <Notice tone="warning" title="Your paid plan has ended" action={<Button size="sm" variant="primary" to="/upgrade">Resubscribe</Button>}>
        Your account has reverted to Free.
      </Notice>
    );
  } else if (trialUsedUp || trialOver) {
    alert = (
      <Notice
        tone="warning"
        title={trialUsedUp ? `You've used all ${usage.ai_replies_trial_limit ?? 25} AI replies in your free trial` : 'Your 14-day trial has ended'}
        action={<Button size="sm" variant="primary" to="/upgrade">See plans</Button>}
      >
        AI replies are paused. New customer emails are still received, but Luna won't respond until you upgrade.
        Shopify, Gmail, your knowledge base and past conversations all stay as they are.
      </Notice>
    );
  } else if (isTrial && typeof usage.trial_days_remaining === 'number' && usage.trial_days_remaining <= 3) {
    alert = (
      <Notice tone="warning" title={`Your free trial ${usage.trial_days_remaining === 0 ? 'ends today' : `ends in ${plural(usage.trial_days_remaining, 'day')}`}`} action={<Button size="sm" variant="primary" to="/upgrade">See plans</Button>}>
        Choose a plan to keep Luna replying without a gap.
      </Notice>
    );
  }

  if (!alert && !activated) return null;
  return (
    <div className="stack-sm section">
      {activated && <Notice tone="success" onDismiss={() => setActivated(null)}>Your account is now active on the <strong>{activated}</strong> plan. Thanks for upgrading!</Notice>}
      {alert}
    </div>
  );
}

function Usage({ label, used, limit }) {
  const pct = Math.min(100, Math.round((used / limit) * 100));
  return (
    <div>
      <div className="spread small" style={{ marginBottom: 6 }}><span>{label}</span><span className="num"><strong>{used}</strong> of {limit}</span></div>
      <div className={`meter${pct >= 90 ? ' is-danger' : pct >= 70 ? ' is-warning' : ''}`} role="meter" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit}><i style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

/** Plan name, how much is used, and when it renews. */
export function PlanSummary() {
  const query = useUsage();
  const usage = query.data;
  if (!usage) return <div className="panel">{query.error ? <LoadError title="Your plan didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={1} />}</div>;

  if (usage.is_super_admin) {
    return <div className="panel panel-pad"><strong>Admin account</strong><div className="small muted">Unlimited access</div></div>;
  }

  const isTrial = usage.plan === 'trial';
  const isPaid = PAID_PLANS.includes(usage.plan);
  const isFree = FREE_PLANS.includes(usage.plan);
  const channels = Object.entries(usage.ai_replies_breakdown || {}).filter(([, n]) => n > 0);

  let when = null;
  if (isTrial && typeof usage.trial_days_remaining === 'number') when = daysLeft(usage.trial_days_remaining);
  else if (isPaid && usage.cancels_at) when = `Cancels on ${formatDate(usage.cancels_at)}`;
  else if (isPaid && usage.renews_at) when = `Renews on ${formatDate(usage.renews_at)}`;
  else if (isPaid && typeof usage.plan_days_remaining === 'number') when = daysLeft(usage.plan_days_remaining);

  return (
    <div className="panel panel-pad stack">
      <div className="spread">
        <div><strong>{isTrial ? 'Free trial' : `${usage.plan_label || 'Free'} plan`}</strong>{when && <div className="small muted">{when}</div>}</div>
        <Link to="/upgrade" className="small">{isPaid ? 'Billing' : 'See plans'}</Link>
      </div>
      {isTrial && <Usage label="AI replies" used={usage.ai_replies_used_trial ?? 0} limit={usage.ai_replies_trial_limit ?? 25} />}
      {usage.conversations_limit != null && <Usage label="AI-assisted conversations" used={usage.conversations_used ?? 0} limit={usage.conversations_limit} />}
      {isFree && usage.limits?.tickets_per_day != null && <Usage label="Tickets today" used={usage.usage_today?.tickets ?? 0} limit={usage.limits.tickets_per_day} />}
      {isFree && usage.limits?.ai_replies_per_day != null && <Usage label="AI replies today" used={usage.usage_today?.ai_replies ?? 0} limit={usage.limits.ai_replies_per_day} />}
      {channels.length > 0 && <div className="small muted">{channels.map(([key, n]) => `${CHANNEL_LABELS[key] || key} ${n}`).join(', ')}</div>}
    </div>
  );
}
