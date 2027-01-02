import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import api from '../api/services';
import ApprovalCard from '../components/actions/ApprovalCard';
import TypeIcon from '../components/actions/TypeIcon';
import { bad, Button, Empty, LoadError, ok, Page, Result, Section, SkeletonRows, Status, Tabs, Tag, useConfirm } from '../components/ui';
import { useActions, useApproveAction, useCompleteManualAction, useEscalations, useRejectAction } from '../hooks/useApi';
import { actionLabel, actionType, decodeHtml, orderRef, outcomeText } from '../utils/actions';
import { buildEscalationBrief, classifyEscalationPriority } from '../utils/escalationTriage';
import { formatAge, formatDateTime, plural } from '../utils/format';
import { customerName, lastCustomerActivity } from '../utils/tickets';

export default function Actions() {
  const [params, setParams] = useSearchParams();
  const pending = useActions('pending');
  const history = useActions('history');
  const escalations = useEscalations();
  const [result, setResult] = useState(null);
  const [confirm, confirmDialog] = useConfirm();

  const past = history.data || [];
  const byStatus = (status) => past.filter((a) => a.status === status);
  const followUps = [...byStatus('failed'), ...byStatus('awaiting_manual_step')];
  const done = [...byStatus('executed'), ...byStatus('rejected')].sort((a, b) => new Date(finishedAt(b) || 0) - new Date(finishedAt(a) || 0));

  // Opens on the list that has something in it. Decided once, so clearing the
  // last approval never moves you to another tab.
  const [opening, setOpening] = useState(null);
  const ready = pending.data && escalations.data && !history.isPending;
  useEffect(() => {
    if (ready && !opening) setOpening(!pending.data.length && !followUps.length && escalations.data.length ? 'conversations' : 'approvals');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, opening]);
  const view = ['approvals', 'conversations', 'history'].includes(params.get('view')) ? params.get('view') : opening || 'approvals';
  const count = (query, extra = 0) => (query.data ? query.data.length + extra : undefined);
  const shared = { setResult, confirm };

  return (
    <Page title="Needs you">
      <Tabs
        label="What needs you"
        value={view}
        onChange={(id) => { setResult(null); setParams({ view: id }, { replace: true }); }}
        items={[
          { id: 'approvals', label: 'Approvals', count: count(pending, followUps.length) },
          { id: 'conversations', label: 'Conversations', count: count(escalations) },
          { id: 'history', label: 'History' },
        ]}
      />
      <div style={{ marginTop: 20 }} className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        {view === 'approvals' && <>{followUps.length > 0 && <FollowUps actions={followUps} {...shared} />}<Approvals query={pending} hasFollowUps={followUps.length > 0} {...shared} /></>}
        {view === 'conversations' && <Escalations query={escalations} {...shared} />}
        {view === 'history' && <History query={history} actions={done} />}
      </div>
      {confirmDialog}
    </Page>
  );
}

const finishedAt = (a) => a.executed_at || a.approved_at || a.updated_at || a.created_at;

function useSelection(items) {
  const [ids, setIds] = useState(() => new Set());
  const selected = items.filter((i) => ids.has(i.id)).map((i) => i.id); // drops rows that have gone
  return {
    selected,
    has: (id) => ids.has(id),
    toggle: (id) => setIds((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; }),
    toggleAll: () => setIds(new Set(selected.length === items.length ? [] : items.map((i) => i.id))),
    clear: () => setIds(new Set()),
  };
}

/* ---------- Approvals ---------- */

function Approvals({ query, hasFollowUps, setResult, confirm }) {
  const queryClient = useQueryClient();
  const approve = useApproveAction();
  const reject = useRejectAction();
  const [working, setWorking] = useState(false);
  const actions = query.data || [];
  const selection = useSelection(actions);

  // The request succeeding only means it was approved. Shopify can still have
  // refused it, which the response reports as success: false. Results show here
  // because the card itself leaves the list either way.
  const onApprove = async (payload, action) => {
    setResult(null);
    const what = `${actionLabel(action)}${orderRef(action) ? ` for order ${orderRef(action)}` : ''}`;
    try {
      const res = await approve.mutateAsync(payload);
      if (res?.success) setResult(ok(res.status === 'awaiting_manual_step' ? `${what} approved. One step is left for you to do in Shopify.` : `${what} approved and completed.`));
      else setResult(bad(res?.error || res?.message || `${what} was approved, but it didn't go through in Shopify. See the details below.`));
    } catch (err) {
      setResult(bad(err, `${what} didn't go through. Please try again.`));
    }
  };
  const onReject = async (id, reason) => {
    setResult(null);
    try { await reject.mutateAsync({ id, reason }); setResult(ok('Request rejected. Nothing was changed in Shopify.')); } catch (err) { setResult(bad(err, "We couldn't reject that request. It's back in the list.")); }
  };

  const bulkReject = async (all) => {
    const n = all ? actions.length : selection.selected.length;
    if (!(await confirm({ title: `Reject ${all ? 'all ' : ''}${plural(n, 'request')}?`, body: "Nothing will be changed in Shopify. This can't be undone.", action: 'Reject', danger: true }))) return;
    setWorking(true);
    setResult(null);
    try {
      await api.bulkRejectActions(all ? { clear_all: true } : { action_ids: selection.selected });
      selection.clear();
      setResult(ok(`${plural(n, 'request')} rejected.`));
    } catch (err) {
      setResult(bad(err, "We couldn't reject those requests. Please try again."));
    } finally {
      setWorking(false);
      queryClient.invalidateQueries({ queryKey: ['actions'] });
    }
  };

  if (!query.data) return <div className="panel">{query.error ? <LoadError title="Approvals didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={3} />}</div>;
  if (!actions.length) return <div className="panel"><Empty title={hasFollowUps ? 'No new requests' : 'Nothing to approve'}>When a customer asks for a refund, cancellation, address change or reship, Luna prepares it and waits for you here.</Empty></div>;

  const list = (
    <div className="panel">
      <BulkBar selection={selection} total={actions.length}>
        {selection.selected.length > 0 && <Button size="sm" variant="danger" loading={working} onClick={() => bulkReject(false)}>Reject selected</Button>}
        {actions.length > 1 && <Button size="sm" variant="ghost" disabled={working} onClick={() => bulkReject(true)}>Reject all</Button>}
      </BulkBar>
      {actions.map((a) => <ApprovalCard key={a.id} action={a} selected={selection.has(a.id)} onSelect={() => selection.toggle(a.id)} onApprove={onApprove} onReject={onReject} />)}
    </div>
  );
  return hasFollowUps ? <Section title="Waiting for your decision">{list}</Section> : list;
}

function BulkBar({ selection, total, children }) {
  const n = selection.selected.length;
  return (
    <div className="bulk-bar">
      <label className="row small"><input type="checkbox" checked={n === total && total > 0} ref={(el) => { if (el) el.indeterminate = n > 0 && n < total; }} onChange={selection.toggleAll} />{n > 0 ? `${n} selected` : 'Select all'}</label>
      <div className="row">{children}</div>
    </div>
  );
}

// Approved, but not finished: Shopify refused it, or a person has to do a step
// by hand. Neither may look completed.
function FollowUps({ actions, setResult }) {
  const approve = useApproveAction();
  const complete = useCompleteManualAction();
  const retry = (a) => approve.mutate({ id: a.id }, {
    onSuccess: (res) => setResult(res?.success ? ok(`${actionLabel(a)} ${orderRef(a)} completed.`) : bad(res?.error || res?.message || 'That failed again. The reason is shown on the request.')),
    onError: (err) => setResult(bad(err, 'That failed again. The reason is shown on the request.')),
  });
  const markDone = (a) => complete.mutate(a.id, {
    onSuccess: () => setResult(ok('Marked as complete.')),
    onError: (err) => setResult(bad(err, "We couldn't mark this complete. Please try again.")),
  });
  return (
    <Section title="Not finished">
      <div className="panel list">
        {actions.map((a) => {
          const failed = a.status === 'failed';
          return (
            <div key={a.id} className={`is-wrap follow-up${failed ? ' is-failed' : ''}`}>
              <TypeIcon type={actionType(a)} />
              <div className="grow">
                <div className="row"><span className="list-title">{actionLabel(a)} {orderRef(a)}</span><Status tone={failed ? 'danger' : 'warning'}>{failed ? 'Failed in Shopify' : 'Waiting for you in Shopify'}</Status></div>
                <div className="list-sub">{a.customer_name || a.customer_email}</div>
                <p className="small" style={{ marginTop: 3 }}>{failed ? decodeHtml(a.error_message) || 'Shopify did not accept this.' : 'Create the replacement shipment in Shopify, then mark it complete here.'}</p>
              </div>
              {failed
                ? <Button size="sm" onClick={() => retry(a)} loading={approve.isPending && approve.variables?.id === a.id} disabled={approve.isPending}>Try again</Button>
                : <Button size="sm" onClick={() => markDone(a)} loading={complete.isPending && complete.variables === a.id} disabled={complete.isPending}>Mark reship complete</Button>}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

/* ---------- Conversations ---------- */

function Escalations({ query, setResult, confirm }) {
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const all = (query.data || []).map((ticket) => ({ ticket, id: ticket.id, ...classifyEscalationPriority(ticket) }));
  const rank = { urgent: 0, needs_attention: 1 };
  const first = all.filter((e) => e.level in rank).sort((a, b) => rank[a.level] - rank[b.level]);
  const others = all.filter((e) => !(e.level in rank));
  const selection = useSelection(others);

  const close = async (everything) => {
    const n = everything ? all.length : selection.selected.length;
    if (!(await confirm({ title: `Mark ${plural(n, 'conversation')} as resolved?`, body: everything ? `This includes the ${first.length} at the top that need a person. It can't be undone.` : 'No message is sent to these customers.', action: 'Mark resolved', danger: everything }))) return;
    setWorking(true);
    setResult(null);
    try {
      await api.bulkCloseEscalations(everything ? { close_all: true } : { ticket_ids: selection.selected });
      selection.clear();
      setResult(ok(`${plural(n, 'conversation')} marked as resolved.`));
    } catch (err) {
      setResult(bad(err, "We couldn't resolve those conversations. Please try again."));
    } finally {
      setWorking(false);
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
    }
  };

  if (!query.data) return <div className="panel">{query.error ? <LoadError title="Conversations didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={4} />}</div>;
  if (!all.length) return <div className="panel"><Empty luna title="No conversations need you">Luna hands a conversation over when she isn't sure, or when a customer asks for a person.</Empty></div>;

  const resolveAll = (
    <div className="panel-foot small"><span className="grow muted">Already handled these somewhere else?</span><button type="button" className="link-btn" disabled={working} onClick={() => close(true)}>Resolve all {all.length}</button></div>
  );
  return (
    <>
      {first.length > 0 && (
        <Section title="Answer these first">
          <div className="panel list">
            {first.map(({ ticket, level, reasonLabel, aiResponded }) => <EscalationRow key={ticket.id} ticket={ticket} tone={level === 'urgent' ? 'danger' : 'warning'} tag={level === 'urgent' ? 'Urgent' : 'Soon'} reason={`${reasonLabel}. ${aiResponded ? 'Luna has already replied.' : 'No reply sent yet.'}`} />)}
            {others.length === 0 && resolveAll}
          </div>
        </Section>
      )}
      {others.length > 0 && (
        <Section title={first.length ? 'Everything else' : 'Handed over'}>
          <div className="panel">
            <BulkBar selection={selection} total={others.length}>
              {selection.selected.length > 0 && <Button size="sm" loading={working} onClick={() => close(false)}>Mark resolved</Button>}
            </BulkBar>
            <div className="list">
              {others.map(({ ticket, reasonLabel }) => <EscalationRow key={ticket.id} ticket={ticket} reason={reasonLabel} checkbox={<input type="checkbox" aria-label={`Select ${customerName(ticket)}`} checked={selection.has(ticket.id)} onChange={() => selection.toggle(ticket.id)} />} />)}
            </div>
            {resolveAll}
          </div>
        </Section>
      )}
    </>
  );
}

function EscalationRow({ ticket, tone, tag, reason, checkbox }) {
  const { customerLine } = buildEscalationBrief(ticket);
  const order = ticket.detected_order_number || ticket.detected_order_id || ticket.order_id;
  return (
    <div>
      {checkbox}
      <Link to={`/tickets/${ticket.id}`} className="row-link grow">
        <span className="grow">
          <span className="row"><span className="list-title">{customerName(ticket)}</span>{tag && <Status tone={tone}>{tag}</Status>}{order && <Tag>Order #{String(order).replace(/^#/, '')}</Tag>}</span>
          {customerLine && <span className="truncate" style={{ display: 'block' }}>{customerLine}</span>}
          <span className="list-sub">{reason}</span>
        </span>
        <span className="small muted num">{formatAge(lastCustomerActivity(ticket))}</span>
        <ChevronRight size={16} className="muted" aria-hidden />
      </Link>
    </div>
  );
}

/* ---------- History ---------- */

function History({ query, actions }) {
  if (!query.data) return <div className="panel">{query.error ? <LoadError title="History didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={5} />}</div>;
  if (!actions.length) return <div className="panel"><Empty title="No decisions yet">Everything you approve or reject is kept here.</Empty></div>;
  return (
    <div className="panel list">
      {actions.map((a) => {
        const rejected = a.status === 'rejected';
        const manual = a.execution_result?.manual_action_required;
        return (
          <div key={a.id}>
            <TypeIcon type={actionType(a)} />
            <div className="grow">
              <div className="row"><span className="list-title">{actionLabel(a)} {orderRef(a)}</span><Status tone={rejected ? 'neutral' : manual ? 'warning' : 'success'}>{rejected ? 'Rejected' : manual ? 'Approved, a manual step remains' : 'Completed'}</Status></div>
              <div className="list-sub">{a.customer_name || a.customer_email}</div>
              <p className="small" style={{ marginTop: 3 }}>{rejected ? [a.rejection_reason && `Reason: ${a.rejection_reason}`, a.approved_by && `By ${a.approved_by}`].filter(Boolean).join('. ') : decodeHtml(outcomeText(a))}</p>
            </div>
            <time className="small muted">{formatDateTime(finishedAt(a))}</time>
          </div>
        );
      })}
    </div>
  );
}
