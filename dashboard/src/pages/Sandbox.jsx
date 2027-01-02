import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Hand, X } from 'lucide-react';
import client from '../api/client';
import { bad, Button, Empty, LoadError, Notice, Page, Result, Section, SkeletonRows, Status, Tag } from '../components/ui';
import { formatMoney, plural } from '../utils/format';

// Practice only. Every request here goes to /api/v2/sandbox/*, which serves
// sample data and never receives a store id, so nothing on this page can
// reach a real store, inbox or customer. Don't reuse the real approval
// components or endpoints here.
const REVEAL_MS = 260;
const LIMITS = {
  tenant_limit: "You've used today's free questions. The examples above are unlimited.",
  ip_limit: 'Too many questions from this network today. The examples above still work.',
  global_limit: 'Questions are paused for today. The examples above still work.',
  busy: 'Luna is busy with real customers right now. Try again shortly, or use the examples above.',
};

export default function Sandbox() {
  const { scenarioId } = useParams();
  const navigate = useNavigate();
  const meta = useQuery({ queryKey: ['sandbox'], queryFn: async () => (await client.get('/api/v2/sandbox/scenarios')).data, staleTime: Infinity });
  const suggested = meta.data?.scenarios.find((s) => s.default)?.id || 'cancel';
  return (
    <Page title="Practice store" description="Watch Luna handle real kinds of requests in a sample store. Nothing here touches your store or your customers.">
      <Section title="Choose a request">
        {meta.data ? (
          <div className="choice-grid">
            {meta.data.scenarios.map((s) => (
              <button key={s.id} type="button" className={`choice${scenarioId === s.id ? ' is-on' : ''}`} aria-pressed={scenarioId === s.id} onClick={() => navigate(`/sandbox/${s.id}`)}>
                <span><strong>{s.cta}</strong><span className="small muted" style={{ display: 'block' }}>{s.summary}</span></span>
              </button>
            ))}
          </div>
        ) : <div className="panel">{meta.error ? <LoadError title="The examples didn't load" error={meta.error} onRetry={meta.refetch} retrying={meta.isFetching} /> : <SkeletonRows rows={2} />}</div>}
      </Section>
      {scenarioId ? <Scenario key={scenarioId} id={scenarioId} />
        : meta.data && <div className="panel section"><Empty luna title="See Luna work in about a minute" action={<Button variant="primary" onClick={() => navigate(`/sandbox/${suggested}`)}>Start with a cancellation</Button>}>She reads the order, checks the policy, and asks for your approval before acting.</Empty></div>}
      <AskLuna />
    </Page>
  );
}

function Scenario({ id }) {
  const path = `/api/v2/sandbox/scenarios/${encodeURIComponent(id)}`;
  const query = useQuery({ queryKey: ['sandbox', id], queryFn: async () => (await client.get(path)).data, staleTime: Infinity });
  const [outcome, setOutcome] = useState(null);
  const [revealed, setRevealed] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const scenario = query.data;
  const steps = scenario ? [...scenario.steps, ...(outcome?.steps || [])] : [];
  const done = !!scenario && revealed >= steps.length;

  // The steps are already worked out. Showing them in turn makes them easier to follow.
  useEffect(() => {
    if (!scenario || done) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setRevealed(steps.length); return undefined; }
    const timer = setTimeout(() => setRevealed((n) => n + 1), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [scenario, done, revealed, steps.length]);

  const decide = async (decision) => {
    setBusy(decision);
    setError(null);
    try {
      const { data } = await client.post(`${path}/resolve`, { decision });
      setOutcome(data);
      if (decision === 'approve') localStorage.setItem('resolv_test_reply_done', 'true');
    } catch (err) {
      setError(bad(err, "That didn't go through. Please try again."));
    } finally {
      setBusy('');
    }
  };

  if (!scenario) return <div className="panel section">{query.error ? <LoadError title={query.error.response?.status === 404 ? "That example doesn't exist" : "This example didn't load"} error={query.error.response?.status === 404 ? undefined : query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={5} />}</div>;

  const action = scenario.pending_action;
  const resolved = outcome?.ticket_status === 'resolved';
  const after = outcome?.order_after;
  return (
    <div className="two-col section">
      <div className="panel">
        <div className="panel-pad spread"><div><div className="list-title">{scenario.ticket.customer.name}</div><div className="list-sub">Sample customer</div></div><Status tone={outcome ? (resolved ? 'success' : 'warning') : 'info'}>{outcome ? (resolved ? 'Resolved' : 'Left for a person') : 'Open'}</Status></div>
        <div className="panel-pad stack">
          <Message who="Customer" body={scenario.ticket.messages[0].body} />
          {done && !outcome && <Message who="Luna" note="Draft, not sent" draft body={scenario.draft_reply} />}
          {outcome?.final_reply && <Message who="Luna" note="Practice reply, nothing was emailed" body={outcome.final_reply} />}
        </div>
        {done && !outcome && action && (
          <div className="panel-pad stack-sm">
            <strong>Luna needs your approval</strong>
            <p>{action.title}</p>
            <p className="muted">{action.summary}</p>
            <div className="row"><Button variant="primary" onClick={() => decide('approve')} loading={busy === 'approve'} disabled={!!busy}>Approve</Button><Button onClick={() => decide('reject')} loading={busy === 'reject'} disabled={!!busy}>Reject</Button></div>
            <p className="small muted">In your real store this waits for you before anything happens in Shopify. Here it only changes the sample store.</p>
          </div>
        )}
        {(error || outcome) && (
          <div className="panel-pad stack">
            <Result value={error} />
            {outcome && <Notice tone={resolved ? 'success' : 'neutral'} title={outcome.action_label}>{after && `Sample order #${after.order_number}: ${after.cancelled_at ? 'cancelled' : after.fulfillment_status}, ${after.financial_status}`}</Notice>}
          </div>
        )}
        {done && (outcome || !action) && <div className="panel-foot"><Button to="/sandbox">Try another</Button><Button variant="primary" to="/brands">Connect your store</Button></div>}
      </div>
      <div className="stack">
        <div className="panel panel-pad">
          <h3 style={{ marginBottom: 12 }}>What Luna did</h3>
          <ol className="stack-sm" aria-live="polite" style={{ listStyle: 'none', padding: 0 }}>
            {steps.slice(0, revealed).map((s) => {
              const [Icon, color] = { needs_approval: [Hand, 'var(--warn-mark)'], rejected: [X, 'var(--bad-mark)'] }[s.status] || [Check, 'var(--good-mark)'];
              return <li key={s.key} className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 10 }}><Icon size={16} color={color} aria-hidden style={{ flexShrink: 0, marginTop: 3 }} /><div><div>{s.label}</div><div className="small muted">{s.detail}</div></div></li>;
            })}
          </ol>
        </div>
        {done && <Evidence {...scenario.evidence} />}
      </div>
    </div>
  );
}

const Message = ({ who, note, draft, body }) => (
  <article className={`msg${who === 'Luna' ? ' is-out is-luna' : ''}${draft ? ' is-draft' : ''}`}><div className="msg-main"><div className="msg-meta"><strong>{who}</strong>{note && <span>{note}</span>}</div><div className="msg-body pre">{body}</div></div></article>
);

function Evidence({ order, product, source, policy } = {}) {
  const doc = source || policy;
  if (!order && !product && !doc) return null;
  return (
    <div className="panel panel-pad stack small">
      <h3>What she looked at</h3>
      {order && <div><strong>Order #{order.order_number}</strong>, {formatMoney(order.total, order.currency)}<div className="muted">{order.customer_name}. {order.financial_status}, {order.cancelled_at ? 'cancelled' : order.fulfillment_status}</div>{order.line_items?.map((i, n) => <div key={n} className="muted">{i.quantity} × {i.title} ({i.variant})</div>)}</div>}
      {product && <div><strong>{product.title}</strong>, {formatMoney(product.price, product.currency)}<div className="row" style={{ gap: 5, marginTop: 6 }}>{product.variants.map((v) => <Tag key={v.size}>{v.size}: {v.inventory || 'sold out'}</Tag>)}</div></div>}
      {doc && <div><strong>{doc.title}</strong><div className="muted">“{doc.excerpt}”</div></div>}
    </div>
  );
}

function AskLuna() {
  const status = useQuery({ queryKey: ['sandbox-ask'], queryFn: async () => (await client.get('/api/v2/sandbox/ask/status')).data, retry: false });
  const [message, setMessage] = useState('');
  const [left, setLeft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const sending = useRef(false);
  const remaining = left ?? status.data?.remaining;

  const ask = async (e) => {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      const { data } = await client.post('/api/v2/sandbox/ask', { message });
      setAnswer(data);
      if (typeof data?.remaining === 'number') setLeft(data.remaining);
    } catch (err) {
      setError(bad(err, "Luna couldn't answer just now. Please try again."));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Section title="Ask your own question" description="Write what a customer might ask. She answers from the sample store only.">
      <form className="panel panel-pad stack" onSubmit={ask}>
        <textarea className="input" aria-label="Your question" rows={3} maxLength={500} placeholder="Do you ship free over $75?" value={message} onChange={(e) => setMessage(e.target.value)} />
        <div className="row"><Button type="submit" variant="primary" loading={busy} disabled={!message.trim() || remaining === 0}>{busy ? 'Luna is thinking' : 'Ask Luna'}</Button>{remaining != null && <span className="small muted">{plural(remaining, 'free question')} left today</span>}</div>
        <Result value={error} />
        {answer && (answer.reply ? <Message who="Luna" note="From the sample store" body={answer.reply} /> : <Notice>{LIMITS[answer.reason] || "Luna couldn't finish that one. Please try again."}</Notice>)}
      </form>
    </Section>
  );
}
