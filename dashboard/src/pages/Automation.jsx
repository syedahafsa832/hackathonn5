import { useState } from 'react';
import { Link } from 'react-router-dom';
import EmailAutomations from '../components/EmailAutomations';
import { bad, Button, Dialog, LoadError, ok, Page, Result, Section, SkeletonRows, Status, Tag } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { useBrandAnalytics, useDisableCancellationAutopilot, useDisableRefundAutopilot, useEnableCancellationAutopilot, useEnableRefundAutopilot } from '../hooks/useApi';
import { formatDateTime } from '../utils/format';
import { readinessReason, readinessStatus } from '../utils/readiness';

const CANCELLATION = {
  key: 'cancellation', title: 'Cancellations', noun: 'cancellation', past: 'cancelled',
  manual: 'Luna prepares the cancellation and asks you before anything happens.',
  automatic: "Luna cancels orders that meet your store's rules. Anything uncertain still comes to you.",
  confirm: "Luna will automatically cancel eligible orders when all of your store's cancellation rules are satisfied.",
};
const REFUND = {
  key: 'refund', title: 'Refunds', noun: 'refund', past: 'refunded', money: true,
  manual: 'Luna prepares the refund and asks you before any money moves.',
  automatic: "Luna refunds orders that meet your store's rules. Anything uncertain still comes to you.",
  confirm: "Luna will automatically refund eligible orders when all of your store's refund rules are satisfied. This is a financial action.",
};

export default function Automation() {
  const { brand, loading } = useBrand();
  const analytics = useBrandAnalytics(brand?.id);
  const cancelOn = useEnableCancellationAutopilot();
  const cancelOff = useDisableCancellationAutopilot();
  const refundOn = useEnableRefundAutopilot();
  const refundOff = useDisableRefundAutopilot();
  const readiness = analytics.data?.category_readiness;

  return (
    <Page title="Automation" description="Start by approving everything. When Luna has earned it, let her handle the routine requests herself.">
      <Section title="Order requests" description="Automatic handling only applies to requests that pass your store's rules, and you can turn it off at any time.">
        <div className="panel">
          {analytics.data ? (
            <>
              <Category config={CANCELLATION} readiness={readiness?.cancellation} brandId={brand.id} enable={cancelOn} disable={cancelOff} />
              <Category config={REFUND} readiness={readiness?.refund} brandId={brand.id} enable={refundOn} disable={refundOff} />
              <div className="automation"><div className="spread"><div className="grow"><h3>Exchanges</h3><p className="muted">Luna prepares the exchange for your approval. Automatic exchanges aren't available yet.</p></div><Status>You approve each one</Status></div></div>
            </>
          ) : analytics.error ? <LoadError title="Automation didn't load" error={analytics.error} onRetry={analytics.refetch} retrying={analytics.isFetching} />
            : !brand && !loading ? <p className="panel-pad">Automation starts once your store is set up. <Link to="/onboarding">Finish setup</Link></p>
              : <SkeletonRows rows={3} />}
        </div>
      </Section>
      {brand && <EmailAutomations brandId={brand.id} />}
    </Page>
  );
}

function Category({ config, readiness: r, brandId, enable, disable }) {
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState(null);
  const status = readinessStatus(r);
  const canEnable = r?.status === 'ready_for_review';

  const turnOn = () => enable.mutate(brandId, {
    onSuccess: () => { setAsking(false); setResult(ok(`Luna now handles eligible ${config.noun}s on her own.`)); },
  });
  const turnOff = () => disable.mutate(brandId, {
    onSuccess: () => setResult(ok(`Every ${config.noun} now waits for your approval.`)),
    onError: (err) => setResult(bad(err, `Automatic ${config.noun}s are still on. Please try turning them off again.`)),
  });

  return (
    <div className="automation">
      <div className="spread" style={{ alignItems: 'flex-start' }}>
        <div className="grow">
          <h3 className="row" style={{ gap: 8 }}>{config.title}{config.money && <Tag>Moves money</Tag>}</h3>
          <p className="muted">{r?.enabled ? config.automatic : config.manual}</p>
        </div>
        <Status tone={status.tone}>{status.label}</Status>
      </div>
      {r && <p>{r.enabled ? null : readinessReason(r, config.noun)}</p>}
      {r && (r.enabled ? <AutomaticResults config={config} stats={r.autopilot || {}} /> : <TrackRecord r={r} />)}
      {!r?.enabled && r?.recent_failures?.length > 0 && <Failures items={r.recent_failures} />}
      <Result value={result} onDismiss={() => setResult(null)} />
      {r && (r.enabled
        ? <div><Button size="sm" onClick={turnOff} loading={disable.isPending}>Turn off automatic {config.noun}s</Button></div>
        : canEnable && <div><Button size="sm" variant="primary" onClick={() => { enable.reset(); setAsking(true); }}>Let Luna handle {config.noun}s</Button></div>)}
      {asking && (
        <Dialog title={`Turn on automatic ${config.noun}s?`} onClose={() => setAsking(false)} footer={<><Button onClick={() => setAsking(false)} disabled={enable.isPending}>Cancel</Button><Button variant="primary" onClick={turnOn} loading={enable.isPending}>Turn on</Button></>}>
          <div className="stack-sm"><p>{config.confirm}</p><p>Anything uncertain will still be sent to your team.</p>{enable.isError && <Result value={bad(enable.error, "It wasn't turned on. Please try again.")} />}</div>
        </Dialog>
      )}
    </div>
  );
}

const Numbers = ({ items }) => <dl className="numbers">{items.filter(([, v]) => v != null).map(([label, v]) => <div key={label}><dt>{label}</dt><dd className="num">{v}</dd></div>)}</dl>;

function TrackRecord({ r }) {
  if (!r.total_requests) return null;
  return <Numbers items={[['Requests', r.total_requests], ['Completed', r.successful], ['Rejected by you', r.escalated], ['Success rate', r.approval_rate != null ? `${r.approval_rate}%` : null]]} />;
}

function AutomaticResults({ config, stats }) {
  return (
    <>
      {stats.handled_automatically
        ? <Numbers items={[['Handled by Luna', stats.handled_automatically], ['Success rate', stats.success_rate != null ? `${stats.success_rate}%` : null], ['Sent to you', stats.escalated_for_review ?? 0]]} />
        : <p className="muted">No {config.noun} requests have come in since you turned this on.</p>}
      {stats.recent_escalations?.length > 0 && (
        <details className="disclosure"><summary>Recently sent to you</summary>
          <ul className="bullets">{stats.recent_escalations.map((e, i) => <li key={i}>Order #{e.order_id} was not {config.past} automatically. {e.reason}</li>)}</ul>
        </details>
      )}
    </>
  );
}

function Failures({ items }) {
  return (
    <details className="disclosure" open>
      <summary>Recent failures in Shopify</summary>
      <ul className="bullets">
        {items.map((f, i) => <li key={i}><strong>{f.order_id ? `Order #${f.order_id}` : 'Order unknown'}</strong>: {f.category}. {f.reason} <span className="muted">{formatDateTime(f.occurred_at)}</span></li>)}
      </ul>
      <Link className="small" to="/actions?view=history">See all activity</Link>
    </details>
  );
}
