import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import client from '../../api/client';
import { formatDate, formatMoney } from '../../utils/format';
import { humanize } from '../../utils/tickets';
import { bad, Button, Dialog, Field, Notice, ok, Result, Tag, useConfirm } from '../ui';

const ADDRESS_FIELDS = [
  ['name', 'Full name'], ['phone', 'Phone (optional)'], ['address1', 'Street address'],
  ['address2', 'Apartment or suite (optional)'], ['city', 'City'], ['province', 'State or province'],
  ['zip', 'ZIP or postal code'], ['country', 'Country'],
];
const REQUIRED = ['address1', 'city', 'country'];
const oneLine = (a) => [a?.address1, a?.city, a?.country].filter(Boolean).join(', ');
const ALREADY_PENDING = <>This request is already waiting for approval. <Link to="/actions">View it</Link></>;

/** The Shopify order behind a conversation, and what you can do with it. */
export default function OrderPanel({ ticket, onChanged }) {
  const queryClient = useQueryClient();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [editingAddress, setEditingAddress] = useState(false);
  const query = useQuery({
    queryKey: ['ticket-order', ticket.id],
    queryFn: async () => (await client.get(`/api/v2/tickets/${ticket.id}/order`)).data?.order || null,
    staleTime: 60_000,
  });
  const order = query.data;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ticket-order', ticket.id] });
    queryClient.invalidateQueries({ queryKey: ['actions'] });
    return onChanged();
  };

  // Runs immediately in Shopify and emails the customer, so it always confirms.
  const execute = async (type) => {
    const name = order.order_name || (order.order_number ? `#${order.order_number}` : 'this order');
    const isRefund = type === 'refund';
    const yes = await confirm({
      title: isRefund ? `Refund ${name}?` : `Cancel ${name}?`,
      body: isRefund
        ? `This issues a full refund of ${formatMoney(order.total_price, order.currency)} in Shopify straight away. It can't be undone.`
        : `This cancels the order for ${ticket.customer_email || 'this customer'} in Shopify straight away. It can't be undone.`,
      action: isRefund ? 'Issue full refund' : 'Cancel the order', cancel: 'Go back', danger: true,
    });
    if (!yes) return;
    setBusy(type);
    setResult(null);
    try {
      const { data } = await client.post(`/api/v2/tickets/${ticket.id}/actions/${type}`, {}, { timeout: 30000 });
      const text = data?.message || 'Done.';
      setResult(data?.email_sent === false ? { tone: 'warning', text: `${text} The confirmation email could not be sent. Check your Gmail connection.` } : ok(text));
      refresh();
    } catch (err) {
      setResult(bad(err, `The ${isRefund ? 'refund' : 'cancellation'} didn't go through. Check the order in Shopify before trying again.`));
    } finally {
      setBusy('');
    }
  };

  const actionPayload = (action_type, extra) => ({
    ticket_id: ticket.id,
    action_type,
    order_id: order?.id || order?.order_number,
    customer_email: ticket.customer_email || '',
    customer_name: ticket.customer_name || ticket.customer_email || '',
    ai_reasoning: 'Manually staged by brand owner from conversation detail',
    ...extra,
  });

  // Only queues a request for approval. Nothing happens in Shopify here.
  const queueReship = async () => {
    setBusy('reship');
    setResult(null);
    try {
      const { data } = await client.post('/api/v1/actions/create', actionPayload('reship'));
      setResult(data?.status === 'duplicate_skipped'
        ? { tone: 'info', text: ALREADY_PENDING }
        : ok(<>Reship request added. <Link to="/actions">Approve it in Needs you</Link> to continue.</>));
      queryClient.invalidateQueries({ queryKey: ['actions'] });
    } catch (err) {
      setResult(bad(err, "The reship request wasn't added. Please try again."));
    } finally {
      setBusy('');
    }
  };

  let body;
  if (query.isPending) {
    body = <div className="stack-sm" role="status" aria-label="Loading order"><div className="skeleton" style={{ height: 14, width: '50%' }} /><div className="skeleton" style={{ height: 12 }} /><div className="skeleton" style={{ height: 12, width: '70%' }} /></div>;
  } else if (query.isError && order === undefined) {
    body = <div className="small"><p className="muted" style={{ marginBottom: 8 }}>We couldn't load the order from Shopify.</p><Button size="sm" onClick={() => query.refetch()} loading={query.isFetching}>Try again</Button></div>;
  } else if (!order) {
    body = <p className="small muted">No order number found in this conversation. If the customer mentions one, it will appear here.</p>;
  } else {
    const shipped = order.fulfillment_status === 'fulfilled';
    const restocked = !!order.cancelled_at && order.fulfillment_status === 'restocked';
    body = (
      <div className="stack-sm">
        <div className="row"><strong>{order.order_name}</strong><Tag tone={order.financial_status === 'paid' ? 'success' : undefined}>{humanize(order.financial_status)}</Tag><Tag>{humanize(order.fulfillment_status || 'unfulfilled')}</Tag>{order.cancelled_at && <Tag tone="danger">Cancelled</Tag>}</div>
        {order.line_items?.length > 0 && <ul className="small">{order.line_items.map((item, i) => <li key={i}>{item.quantity} × {item.title}{item.variant_title ? ` (${item.variant_title})` : ''}</li>)}</ul>}
        <dl className="dl">
          <dt>Total</dt><dd>{formatMoney(order.total_price, order.currency)}</dd>
          {order.created_at && <><dt>Ordered</dt><dd>{formatDate(order.created_at)}</dd></>}
          {order.customer_email && <><dt>Email</dt><dd>{order.customer_email}</dd></>}
        </dl>
        <Shipments order={order} />
        {restocked && <p className="small muted">This order was cancelled and restocked, so it can't be restored. The customer would need to place a new one.</p>}
        <div className="row" style={{ marginTop: 6, gap: 6 }}>
          {order.financial_status === 'paid' && !order.cancelled_at && <Button size="sm" onClick={() => execute('refund')} loading={busy === 'refund'} disabled={!!busy}>Refund</Button>}
          {!shipped && !order.cancelled_at && <Button size="sm" onClick={() => execute('cancel')} loading={busy === 'cancel'} disabled={!!busy}>Cancel order</Button>}
          {!shipped && !order.cancelled_at && <Button size="sm" onClick={() => { setResult(null); setEditingAddress(true); }} disabled={!!busy}>Change address</Button>}
          {!restocked && <Button size="sm" onClick={queueReship} loading={busy === 'reship'} disabled={!!busy}>Request reship</Button>}
        </div>
        <Result value={result} />
      </div>
    );
  }

  return (
    <div className="side-block">
      <h3>Order</h3>
      {body}
      {confirmDialog}
      {editingAddress && <AddressDialog payload={(extra) => actionPayload('change_address', extra)} onClose={() => setEditingAddress(false)} onDone={(value) => { setEditingAddress(false); setResult(value); refresh(); }} />}
    </div>
  );
}

// Live tracking, only ever showing fields the carrier actually returned.
function Shipments({ order }) {
  const shipments = order.shipments?.length ? order.shipments : order.tracking_number ? [{ carrier: order.carrier, tracking_number: order.tracking_number, tracking_url: order.tracking_url }] : [];
  return shipments.map((s, i) => (
    <dl key={i} className="dl" style={{ paddingTop: 8, borderTop: '1px solid var(--line)' }}>
      {shipments.length > 1 && <><dt><strong>Shipment {i + 1}</strong></dt><dd /></>}
      {s.normalized_status && <><dt>Delivery</dt><dd>{humanize(s.normalized_status)}</dd></>}
      {s.latest_event && <><dt>Latest</dt><dd>{s.latest_event}{s.latest_event_location ? `, ${s.latest_event_location}` : ''}</dd></>}
      {s.estimated_delivery && <><dt>Expected</dt><dd>{formatDate(s.estimated_delivery)}</dd></>}
      {s.carrier && <><dt>Carrier</dt><dd>{s.carrier}</dd></>}
      {s.tracking_number && <><dt>Tracking</dt><dd>{s.tracking_url ? <a href={s.tracking_url} target="_blank" rel="noopener noreferrer">{s.tracking_number}</a> : s.tracking_number}</dd></>}
    </dl>
  ));
}

// The merchant acting here is the approval, so a genuinely new request is
// created and approved through the same endpoints the approvals page uses.
// That keeps the audit record, duplicate check and Shopify rules in place.
function AddressDialog({ payload, onClose, onDone }) {
  const [form, setForm] = useState({ name: '', address1: '', address2: '', city: '', province: '', zip: '', country: '', phone: '' });
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setTried(true);
    if (REQUIRED.some((f) => !form[f].trim())) return;
    setSaving(true);
    setError(null);
    try {
      const new_address_text = [form.address1, form.address2, form.city, form.province, form.zip, form.country].filter(Boolean).join(', ');
      const created = await client.post('/api/v1/actions/create', payload({ extracted_data: { new_address: form, new_address_text } }));
      if (created.data?.status === 'duplicate_skipped') {
        onDone({ tone: 'info', text: ALREADY_PENDING });
        return;
      }
      const approved = await client.post(`/api/v1/actions/${created.data?.action_id}/approve`, {});
      const { old_address, new_address } = approved.data?.execution_result || {};
      onDone(ok(<><strong>Address updated in Shopify.</strong>{old_address?.address1 && <div>From: {oneLine(old_address)}</div>}{new_address?.address1 && <div>To: {oneLine(new_address)}</div>}</>));
    } catch (err) {
      setError(bad(err, 'The address could not be updated.'));
      setSaving(false);
    }
  };

  return (
    <Dialog title="Change shipping address" onClose={onClose} footer={<><Button onClick={onClose} disabled={saving}>Cancel</Button><Button variant="primary" type="submit" form="address-form" loading={saving}>Update in Shopify</Button></>}>
      <form id="address-form" className="stack" onSubmit={submit} noValidate>
        <p>This updates the order in Shopify straight away.</p>
        <div className="form-grid">
          {ADDRESS_FIELDS.map(([key, label]) => (
            <Field key={key} label={label} error={tried && REQUIRED.includes(key) && !form[key].trim() ? 'Required' : undefined}>
              <input className="input" autoComplete="off" value={form[key]} disabled={saving} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
            </Field>
          ))}
        </div>
        {error && <Notice tone="danger">{error.text}</Notice>}
      </form>
    </Dialog>
  );
}
