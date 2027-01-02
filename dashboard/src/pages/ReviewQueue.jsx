import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { bad, Button, Empty, Field, Page, QueryPanel, Result, Status, Tabs, Tag } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { useReviewQueue, useSubmitTicketReview } from '../hooks/useApi';
import { actionLabel } from '../utils/actions';
import { cleanBody } from '../utils/conversation';
import { formatDateTime } from '../utils/format';

const TABS = [
  { id: 'needs_review', label: 'To review' }, { id: 'approved', label: 'Approved' }, { id: 'edited', label: 'Edited' },
  { id: 'rejected', label: 'Rejected' }, { id: 'all', label: 'All' },
];
const STATUS = { needs_review: ['warning', 'To review'], approved: ['success', 'Approved'], edited: ['info', 'Edited'], rejected: ['danger', 'Rejected'] };
// The server accepts exactly these reasons (REJECTION_REASONS in tickets.py).
const REASONS = ['Wrong tone', 'Wrong information', 'Missing information', 'Policy issue', 'Too verbose', 'Other'];

export default function ReviewQueue() {
  const { brand } = useBrand();
  const [tab, setTab] = useState('needs_review');
  const query = useReviewQueue(tab === 'all' ? undefined : tab);
  const connected = !!(brand?.gmail_connected || brand?.shopify_connected || brand?.shopify_domain);
  const none = (query.data?.total_reviewable ?? 0) === 0;
  const empty = none
    ? (
      <Empty luna title="Luna hasn't replied to anyone yet" action={brand && !connected && <Button variant="primary" to="/onboarding">Finish setup</Button>}>
        {connected ? 'Her replies appear here as soon as she handles a conversation.' : 'Connect your store and support email, and her replies will appear here.'}
      </Empty>
    )
    : tab === 'needs_review' ? <Empty title="You're all caught up">You've reviewed everything Luna has written.</Empty> : <Empty title="Nothing here yet">Replies you mark this way will be listed here.</Empty>;

  return (
    <Page narrow title="Review replies" description="Approve the good ones and fix the rest. Every decision teaches Luna how you write.">
      <Tabs label="Filter replies" items={TABS} value={tab} onChange={setTab} />
      <QueryPanel query={query} rows={4} errorTitle="Luna's replies didn't load" isEmpty={(d) => !d.items?.length} empty={empty}>
        {(d) => d.items.map((item) => <ReviewItem key={item.ticket_id} item={item} />)}
      </QueryPanel>
    </Page>
  );
}

function ReviewItem({ item }) {
  const review = useSubmitTicketReview();
  const [mode, setMode] = useState(null);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const sending = useRef(false); // closes the gap between a click and the disabled button
  const [tone, label] = STATUS[item.review_status] || STATUS.needs_review;

  const decide = (decision, extra) => {
    if (sending.current) return;
    sending.current = true;
    review.mutate({ ticketId: item.ticket_id, decision, ...extra }, { onSuccess: () => setMode(null), onSettled: () => { sending.current = false; } });
  };

  return (
    <article className="approval">
      <div className="grow stack">
        <div className="spread small">
          <div className="row"><Status tone={tone}>{label}</Status><span className="muted">{formatDateTime(item.created_at)}{item.order_id && `, order #${item.order_id}`}</span>{item.actions?.map((a, i) => <Tag key={i}>{actionLabel(a)}</Tag>)}</div>
          <Link to={`/tickets/${item.ticket_id}`}>Open conversation</Link>
        </div>
        <div><div className="field-label">Customer</div><blockquote className="pre clamp">{cleanBody(item.customer_message) || 'No message text'}</blockquote></div>
        {mode === 'edit'
          ? <Field label="Your version"><textarea className="input" rows={6} autoFocus value={text} onChange={(e) => setText(e.target.value)} /></Field>
          : <div><div className="field-label">Luna</div><div className="msg is-luna" style={{ maxWidth: 'none' }}><div className="msg-body pre">{item.luna_reply || 'No reply text'}</div></div></div>}
        {item.review_status === 'rejected' && item.human_outcome?.rejection_reason && <p className="small muted">Reason: {item.human_outcome.rejection_reason}</p>}
        {mode === 'reject' && (
          <fieldset><legend className="field-label">What was wrong? (optional)</legend><div className="row">{REASONS.map((r) => <Button key={r} size="sm" aria-pressed={reason === r} onClick={() => setReason(reason === r ? '' : r)}>{r}</Button>)}</div></fieldset>
        )}
        {review.isError && <Result value={bad(review.error, "Your decision wasn't saved. Please try again.")} />}
        <div className="row">
          {mode === 'edit' ? <><Button variant="primary" size="sm" loading={review.isPending} disabled={!text.trim()} onClick={() => decide('edit_approve', { edited_response: text.trim() })}>Save and approve</Button><Button size="sm" onClick={() => setMode(null)}>Cancel</Button></>
            : mode === 'reject' ? <><Button variant="danger-solid" size="sm" loading={review.isPending} onClick={() => decide('reject', { rejection_reason: reason || undefined })}>Reject reply</Button><Button size="sm" onClick={() => setMode(null)}>Cancel</Button></>
              : <><Button size="sm" variant={item.review_status === 'needs_review' ? 'primary' : 'secondary'} loading={review.isPending} onClick={() => decide('approve')}>Approve</Button><Button size="sm" disabled={review.isPending} onClick={() => { setText(item.luna_reply || ''); setMode('edit'); }}>Edit</Button><Button size="sm" variant="ghost" disabled={review.isPending} onClick={() => { setReason(''); setMode('reject'); }}>Reject</Button></>}
        </div>
      </div>
    </article>
  );
}
