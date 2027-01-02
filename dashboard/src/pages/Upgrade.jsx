import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import client from '../api/client';
import { bad, Button, LoadError, Notice, Page, Result, Section, SkeletonRows, Tag } from '../components/ui';
import { FEATURES, limitsSummary, SHORT_DESCRIPTIONS } from '../components/upgrade/planCopy';
import { useMe, useUsage } from '../hooks/useApi';
import { formatDate } from '../utils/format';

const CALENDAR_URL = 'https://calendar.app.google/YkSqLTsYr18bUP2Z6';
const SUBSCRIBED = ['active', 'trialing', 'past_due', 'paused'];

export default function Upgrade() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const { data: usage } = useUsage();
  const plans = useQuery({ queryKey: ['plans'], queryFn: async () => (await client.get('/api/v2/billing/plans')).data.plans || [] });
  const { data: shopify } = useQuery({ queryKey: ['billing-shopify'], queryFn: async () => (await client.get('/api/v2/billing/shopify')).data });
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [paid] = useState(() => new URLSearchParams(window.location.search).get('checkout') === 'success');

  // Ask Shopify again on every visit, which picks up a new plan, a renewal or a cancellation.
  const billedByShopify = !!(shopify?.enabled && shopify.url);
  useEffect(() => {
    if (!billedByShopify) return;
    client.post('/api/v2/billing/shopify/sync').then(() => ['usage', 'me'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }))).catch(() => {});
  }, [billedByShopify, queryClient]);

  const go = async (key, path, body, field) => {
    setBusy(key);
    setError(null);
    try {
      const { data } = await client.post(path, body);
      window.location.assign(data[field]);
    } catch (err) {
      setError(bad(err, 'Billing is unavailable right now. Please try again.'));
      setBusy(null);
    }
  };
  const subscribed = usage?.billing_provider === 'paddle' && SUBSCRIBED.includes(usage?.billing_status);
  const list = plans.data || [];
  const current = usage?.plan || me?.plan;

  return (
    <Page title="Plan and billing" description={`Monthly plans${shopify?.enabled ? ', billed through Shopify' : ''}. You're never charged extra or moved up automatically.`}>
      <div className="stack section">
        {paid && <Notice tone="success" title="Thanks for subscribing" action={<Button size="sm" onClick={() => ['usage', 'me'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }))}>Check again</Button>}>Your plan switches on once the payment is confirmed, usually within a minute.</Notice>}
        <Result value={error} onDismiss={() => setError(null)} />
        {usage?.billing_status === 'past_due' && <Notice tone="danger" title="Your last payment failed">Please update your payment method to keep your plan.</Notice>}
        {usage && !usage.is_super_admin && (
          <div className="panel panel-pad spread">
            <div>
              <strong>{usage.plan_label} plan</strong>
              <div className="muted small">
                {[
                  usage.conversations_limit != null && `${usage.conversations_remaining} of ${usage.conversations_limit} AI-assisted conversations left`,
                  usage.plan === 'trial' && `${usage.ai_replies_trial_remaining} of ${usage.ai_replies_trial_limit} trial replies left`,
                  usage.cancels_at ? `Cancels on ${formatDate(usage.cancels_at)}` : usage.renews_at && `Renews on ${formatDate(usage.renews_at)}`,
                ].filter(Boolean).join('. ')}
              </div>
            </div>
            {usage.billing_provider === 'paddle' && <Button loading={busy === 'portal'} disabled={!!busy} onClick={() => go('portal', '/api/v2/billing/portal', {}, 'url')}>Manage subscription</Button>}
          </div>
        )}
      </div>
      <Section title="Plans">
        {!plans.data ? <div className="panel">{plans.error ? <LoadError title="Plans didn't load" error={plans.error} onRetry={plans.refetch} retrying={plans.isFetching} /> : <SkeletonRows rows={4} />}</div> : (
          <div className="plans">
            {list.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                current={p.id === current}
                busy={busy === p.id}
                disabled={shopify?.enabled ? !shopify.url : !p.available || subscribed || !!busy}
                onChoose={() => (shopify?.enabled ? window.location.assign(shopify.url) : go(p.id, '/api/v2/billing/checkout', { plan: p.id }, 'checkout_url'))}
              />
            ))}
          </div>
        )}
        <p className="muted" style={{ marginTop: 18 }}>
          {plans.data && !shopify?.enabled && list.length > 0 && !list.some((p) => p.available) && <>Paid plans aren't open yet. <a href="https://www.tresolv.online/early-access">Apply for early access</a>. </>}
          Need more volume? <a href={CALENDAR_URL} target="_blank" rel="noopener noreferrer">Talk to us about Scale</a>.
        </p>
      </Section>
    </Page>
  );
}

function PlanCard({ plan: p, current, busy, disabled, onChoose }) {
  return (
    <div className="panel plan">
      <div className="spread"><h3>{p.label}</h3>{current ? <Tag>Current plan</Tag> : p.id === 'holiday' && <Tag>Holiday offer</Tag>}</div>
      <p className="muted small plan-about">{SHORT_DESCRIPTIONS[p.id]}</p>
      <div className="plan-price">{p.price_monthly == null ? 'Custom' : p.price_monthly === 0 ? 'Free' : <>${p.price_monthly}<span className="muted"> a month</span></>}</div>
      <p className="plan-limit"><strong>{limitsSummary(p.id, p)}</strong></p>
      {p.price_monthly == null && !current ? <Button href={CALENDAR_URL} target="_blank" rel="noopener noreferrer">Talk to us</Button> : <Button variant={current ? 'secondary' : 'primary'} disabled={current || disabled} loading={busy} onClick={onChoose}>{current ? 'Your plan' : 'Subscribe'}</Button>}
      {p.id === 'growth' && <p className="small muted">Everything in Starter, plus:</p>}
      <ul>{(FEATURES[p.id]?.(p) || []).map((f) => <li key={f}><Check size={15} aria-hidden />{f}</li>)}</ul>
    </div>
  );
}
