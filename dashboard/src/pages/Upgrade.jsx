import { useState, useEffect } from 'react';
import client, { extractErrorMessage } from '../api/client';
import { useMe } from '../hooks/useApi';
import PricingCard from '../components/upgrade/PricingCard';
import PricingCardSkeleton from '../components/upgrade/PricingCardSkeleton';

const CALENDAR_URL = 'https://calendar.app.google/YkSqLTsYr18bUP2Z6';

const formatDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export default function Upgrade() {
  const { data: me } = useMe();
  const [plans, setPlans] = useState([]);
  const [usage, setUsage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null); // plan id or 'portal'
  const [error, setError] = useState('');
  const [shopify, setShopify] = useState(null);
  const paidReturn = new URLSearchParams(window.location.search).get('checkout') === 'success';

  useEffect(() => {
    document.title = 'Plan and billing: tResolv';
    client.get('/api/v2/billing/plans')
      .then(res => setPlans(res.data.plans || []))
      .catch(err => setError(extractErrorMessage(err, "Couldn't load plans.")))
      .finally(() => setLoading(false));
    client.get('/api/v2/billing/shopify').then(res => {
      setShopify(res.data);
      // Re-check with Shopify on every visit: covers a new plan, a renewal and a cancellation.
      if (res.data.enabled && res.data.url) {
        client.post('/api/v2/billing/shopify/sync')
          .then(() => client.get('/api/v1/settings/usage')).then(u => setUsage(u.data)).catch(() => {});
      }
    }).catch(() => {});
    client.get('/api/v1/settings/usage').then(res => setUsage(res.data)).catch(() => {});
  }, []);

  const redirect = async (key, path, body, field) => {
    setBusy(key);
    setError('');
    try {
      const res = await client.post(path, body);
      window.location.assign(res.data[field]);
    } catch (err) {
      setError(extractErrorMessage(err, 'Billing is temporarily unavailable. Please try again.'));
      setBusy(null);
    }
  };

  const subscribed = usage?.billing_provider === 'paddle' && ['active', 'trialing', 'past_due', 'paused'].includes(usage?.billing_status);

  return (
    <div style={{ padding: '40px 32px 60px', display: 'flex', flexDirection: 'column', gap: '28px', maxWidth: '1080px' }}>
      <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '560px', margin: '0 auto' }}>
        <h1 style={{ margin: 0, fontSize: '28px', fontWeight: '700', color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
          Plan and billing
        </h1>
        <p style={{ margin: 0, fontSize: '14px', color: 'var(--text-secondary)', lineHeight: '1.6' }}>
          Monthly subscriptions{shopify?.enabled ? ', billed securely through Shopify' : ''}. No automatic overage charges or upgrades.
        </p>
      </div>

      {paidReturn && (
        <div role="status" style={notice}>
          Thanks. Your plan switches on as soon as Paddle confirms the payment, usually within a minute. Refresh to check.
        </div>
      )}
      {error && <div role="alert" style={{ ...notice, background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B' }}>{error}</div>}

      {usage && !usage.is_super_admin && (
        <div style={{ ...notice, background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>{usage.plan_label} plan</strong>
            {usage.conversations_limit != null && ` · ${usage.conversations_remaining} of ${usage.conversations_limit} AI-assisted conversations left`}
            {usage.plan === 'trial' && ` · ${usage.ai_replies_trial_remaining} of ${usage.ai_replies_trial_limit} trial replies left`}
            {usage.cancels_at
              ? ` · Cancels on ${formatDate(usage.cancels_at)}`
              : usage.renews_at ? ` · Renews on ${formatDate(usage.renews_at)}` : ''}
            {usage.billing_status === 'past_due' && ' · Your last payment failed. Please update your payment method.'}
          </span>
          {usage.billing_provider === 'paddle' && (
            <button disabled={busy === 'portal'} onClick={() => redirect('portal', '/api/v2/billing/portal', {}, 'url')} style={portalButton}>
              {busy === 'portal' ? 'Opening…' : 'Manage Subscription'}
            </button>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '18px' }}>
        {loading
          ? Array.from({ length: 3 }, (_, i) => <PricingCardSkeleton key={i} />)
          : plans.map(p => (
            <PricingCard
              key={p.id}
              plan={p}
              isCurrent={p.id === me?.plan}
              isPopular={p.id === 'holiday'}
              disabled={shopify?.enabled ? !shopify.url : !p.available || subscribed || busy !== null}
              busy={busy === p.id}
              onUpgrade={() => shopify?.enabled
                ? window.location.assign(shopify.url)
                : redirect(p.id, '/api/v2/billing/checkout', { plan: p.id }, 'checkout_url')}
            />
          ))}
      </div>

      <p style={{ margin: 0, textAlign: 'center', fontSize: '13px', color: 'var(--text-secondary)' }}>
        {!loading && !shopify?.enabled && plans.length > 0 && !plans.some(p => p.available) && (
          <>Paid plans are not open yet. <a href="https://www.tresolv.online/early-access">Apply for early access</a>. </>
        )}
        Need more volume? <a href={CALENDAR_URL} target="_blank" rel="noopener noreferrer">Talk to us about Scale</a>.
      </p>
    </div>
  );
}

const notice = { padding: '12px 16px', borderRadius: '10px', fontSize: '13px', background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46' };
const portalButton = { padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--border-default)', background: 'white', fontSize: '13px', fontWeight: 600, cursor: 'pointer' };
