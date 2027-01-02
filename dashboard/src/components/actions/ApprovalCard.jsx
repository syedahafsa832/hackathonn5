import { useState } from 'react';
import { Link } from 'react-router-dom';
import { actionLabel, actionType, decodeHtml, EXECUTE_LABELS, formatAddress, orderRef } from '../../utils/actions';
import { formatAge, formatDateTime, formatMoney } from '../../utils/format';
import { humanize } from '../../utils/tickets';
import { Button, Field, Notice, Tag } from '../ui';

/**
 * One request waiting for a decision. Shows what the customer asked, why a
 * person has to decide, and every fact we have, and only facts we have.
 */
export default function ApprovalCard({ action, selected, onSelect, onApprove, onReject }) {
  const data = action.extracted_data || {};
  const type = actionType(action);
  const isRefund = type === 'refund';
  const total = data.order_total || 0;
  const [amount, setAmount] = useState(data.requested_amount != null ? String(data.requested_amount) : '');
  const [amountError, setAmountError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const eligibility = data.eligibility;
  const needsPolicyCheck = !!data.policy_evidence || !!(eligibility && !eligibility.eligible && (eligibility.staging_required || eligibility.requires_manual_review));
  // Only an explicit false is a warning. Requests your team started, and older
  // ones, have no identity check at all.
  const identityUnverified = type === 'change_address' && data.identity_verified === false;

  const approve = async () => {
    let value;
    setAmountError('');
    if (isRefund && amount.trim()) {
      value = Number(amount);
      if (!Number.isFinite(value) || value <= 0) {
        setAmountError('Enter an amount above zero, or leave it blank for a full refund.');
        return;
      }
    }
    setBusy(true);
    await onApprove({ id: action.id, amount: value }, action);
    setBusy(false);
  };
  const reject = async (e) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true);
    await onReject(action.id, reason);
    setBusy(false);
  };

  const label = actionLabel(action);
  return (
    <article className="approval has-rail">
      <input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Select ${label} ${orderRef(action)}`} />
      <div className="approval-main stack-sm">
        <div>
          <h3>{label}{orderRef(action) && `${/order$/i.test(label) ? '' : ' for order'} ${orderRef(action)}`}</h3>
          <p className="small muted">{action.customer_name || action.customer_email}{'  ·  '}<time title={formatDateTime(action.created_at)}>{formatAge(action.created_at)}</time></p>
        </div>

        {action.original_message && <blockquote>{decodeHtml(action.original_message).slice(0, 200)}</blockquote>}

        {identityUnverified && (
          <Notice tone="warning" title="We couldn't confirm this order belongs to the person asking">
            {data.identity_verification_reason || "Check who they are before you approve this."}
          </Notice>
        )}

        <dl className="facts">
          {action.ai_reasoning && <><dt>Why it needs you</dt><dd>{decodeHtml(action.ai_reasoning)} {needsPolicyCheck && <Tag tone="warning">Check policy</Tag>}</dd></>}
          <OrderFacts snapshot={data.order_snapshot} />
          {type === 'change_address' && <AddressFacts data={data} />}
        </dl>

        {needsPolicyCheck && (
          <details className="disclosure">
            <summary>What your policy says</summary>
            <p className="pre">{data.policy_evidence ? decodeHtml(data.policy_evidence) : 'We found policy information that needs a person to read it.'}</p>
          </details>
        )}
      </div>

      <div className="approval-rail">
        {total > 0 && <div className="approval-total"><span className="small muted">Order total</span><strong className="num">{formatMoney(total)}</strong></div>}
        {rejecting ? (
          <form className="stack-sm" onSubmit={reject}>
            <Field label="Why are you rejecting this?"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button variant="danger-solid" type="submit" loading={busy} disabled={!reason.trim()}>Reject request</Button>
            <Button onClick={() => setRejecting(false)} disabled={busy}>Go back</Button>
          </form>
        ) : (
          <div className="stack-sm">
            {isRefund && (
              <Field
                label="Amount to refund"
                error={amountError}
                hint={data.requested_amount != null ? `They asked for ${formatMoney(data.requested_amount)}. Blank refunds it all.` : 'Blank refunds it all.'}
              >
                <input className="input num" type="number" inputMode="decimal" min="0.01" step="0.01" placeholder={total > 0 ? `Full, ${formatMoney(total)}` : 'Full refund'} value={amount} disabled={busy} onChange={(e) => setAmount(e.target.value)} />
              </Field>
            )}
            <Button variant="primary" onClick={approve} loading={busy}>{EXECUTE_LABELS[type] || 'Approve'}</Button>
            <Button onClick={() => setRejecting(true)} disabled={busy}>Reject</Button>
            {action.ticket_id && <Link className="small approval-open" to={`/tickets/${action.ticket_id}`}>Open conversation</Link>}
          </div>
        )}
      </div>
    </article>
  );
}

function OrderFacts({ snapshot }) {
  if (!snapshot) return null;
  const address = formatAddress(snapshot.shipping_address);
  return (
    <>
      {snapshot.items?.length > 0 && <><dt>Items</dt><dd>{snapshot.items.map((it, i) => <div key={i}>{it.quantity} × {it.title}{it.variant_title ? ` (${it.variant_title})` : ''}</div>)}</dd></>}
      {snapshot.fulfillment_status && <><dt>Fulfillment</dt><dd>{humanize(snapshot.fulfillment_status)}</dd></>}
      {snapshot.tracking_number && <><dt>Tracking</dt><dd>{snapshot.tracking_company} {snapshot.tracking_url ? <a href={snapshot.tracking_url} target="_blank" rel="noopener noreferrer">{snapshot.tracking_number}</a> : snapshot.tracking_number}</dd></>}
      {address && <><dt>Ships to</dt><dd>{address}</dd></>}
    </>
  );
}

function AddressFacts({ data }) {
  const current = formatAddress(data.current_shipping_address);
  const requested = formatAddress(data.new_address) || data.new_address_text;
  const status = data.current_fulfillment_status;
  return (
    <>
      {current && <><dt>Current address</dt><dd>{current}</dd></>}
      {requested && <><dt>New address</dt><dd><strong>{requested}</strong></dd></>}
      {status && <><dt>Fulfillment</dt><dd>{humanize(status)}{status === 'fulfilled' && '. Already shipped, so Shopify will reject this change.'}</dd></>}
    </>
  );
}
