import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Lock, ThumbsDown, ThumbsUp } from 'lucide-react';
import client from '../../api/client';
import { useRelease, useTakeover, useTicket } from '../../hooks/useApi';
import { buildThread, cleanBody } from '../../utils/conversation';
import { buildEscalationBrief } from '../../utils/escalationTriage';
import { formatDateTime } from '../../utils/format';
import { customerName, humanize, statusInfo } from '../../utils/tickets';
import Avatar, { LunaAvatar } from '../Avatar';
import { bad, Button, Empty, LoadError, Notice, ok, Result, Status, Tag, useDocumentTitle } from '../ui';
import Composer from './Composer';
import OrderPanel from './OrderPanel';

const WRITING_TIMEOUT_MS = 90_000;

export default function Conversation({ id, backTo }) {
  const queryClient = useQueryClient();
  const { data: ticket, error, refetch, isFetching } = useTicket(id);
  const takeover = useTakeover();
  const release = useRelease();
  const [result, setResult] = useState(null);
  const [resolving, setResolving] = useState(false);
  useDocumentTitle(ticket ? `${customerName(ticket)}, ${ticket.subject || 'conversation'}` : 'Conversation');
  useEscalationNotice(ticket?.status, setResult);
  const isWriting = useIsWriting(ticket);

  const back = <Link to={backTo} className="icon-btn" aria-label="Back to inbox"><ArrowLeft size={18} /></Link>;

  if (!ticket) {
    return (
      <section className="convo">
        <div className="convo-head">{back}{!error && <div className="skeleton" style={{ height: 14, width: 180 }} />}</div>
        {error?.response?.status === 404 ? (
          <Empty title="Conversation not found" action={<Button to={backTo}>Back to inbox</Button>}>It doesn't exist, or you don't have access to it.</Empty>
        ) : error ? (
          <LoadError title="This conversation didn't load" error={error} onRetry={refetch} retrying={isFetching} />
        ) : (
          <div className="convo-scroll" role="status" aria-label="Loading conversation">
            <div className="skeleton" style={{ height: 76, width: '60%' }} />
            <div className="skeleton" style={{ height: 130, width: '68%', alignSelf: 'flex-end' }} />
          </div>
        )}
      </section>
    );
  }

  // human_override_active is the authoritative signal: sending a manual reply
  // sets status to "resolved" without handing the conversation back to Luna.
  const isHuman = ticket.human_override_active === true || ticket.status === 'human_managing';
  const isClosed = ticket.status === 'resolved' || ticket.status === 'closed';
  const refresh = () => Promise.all([['ticket', id], ['tickets']].map((queryKey) => queryClient.invalidateQueries({ queryKey })));

  const resolve = async () => {
    setResolving(true);
    setResult(null);
    try {
      await client.post(`/api/v2/tickets/${id}/close`);
      await refresh();
      setResult(ok('Marked as resolved.'));
    } catch (err) {
      setResult(bad(err, "We couldn't mark this as resolved. Please try again."));
    } finally {
      setResolving(false);
    }
  };
  const takeOver = () => takeover.mutate(id, {
    onSuccess: () => setResult(ok('You have this conversation. Luna will not reply until you hand it back.')),
    onError: (err) => setResult(bad(err, "We couldn't hand this over to you. Please try again.")),
  });
  const handBack = () => release.mutate(id, {
    onSuccess: () => setResult(ok('Handed back to Luna.')),
    onError: (err) => setResult(bad(err, "We couldn't hand this back to Luna. Please try again.")),
  });

  const status = statusInfo(ticket.status);
  return (
    <section className="convo" aria-label="Conversation">
      <header className="convo-head">
        {back}
        <Avatar name={customerName(ticket)} email={ticket.customer_email} size={36} />
        <div className="grow">
          <h2 className="truncate">{ticket.subject || customerName(ticket)}</h2>
          <div className="row small muted"><span className="truncate">{ticket.customer_email || customerName(ticket)}</span><Status tone={status.tone}>{status.label}</Status></div>
        </div>
        <div className="row">
          {isHuman
            ? <Button size="sm" onClick={handBack} loading={release.isPending}>Hand back to Luna</Button>
            : <Button size="sm" onClick={takeOver} loading={takeover.isPending}>Take over</Button>}
          {!isClosed && <Button size="sm" onClick={resolve} loading={resolving}>Mark resolved</Button>}
        </div>
      </header>
      <div className="convo-split">
        <div className="convo-thread">
          <Thread ticket={ticket}>
            <Result value={result} onDismiss={() => setResult(null)} />
            {ticket.status === 'escalated' && <Brief ticket={ticket} />}
            {ticket.status === 'ai_retry_pending' && (
              <Notice tone="info" title="Luna is temporarily unavailable">She'll retry on her own when the AI service is back. Nothing is needed from you, but you can take over and reply yourself if you'd rather not wait.</Notice>
            )}
          </Thread>
          <Composer ticket={ticket} isHuman={isHuman} isWriting={isWriting} onTakeOver={takeOver} takingOver={takeover.isPending} onChanged={refresh} />
        </div>
        <Details ticket={ticket} isHuman={isHuman} onChanged={refresh} />
      </div>
    </section>
  );
}

// Driven by the backend's own progress events, never by a fake animation. The
// timeout only covers a pipeline that stopped without reporting an ending.
function useIsWriting(ticket) {
  const last = (ticket?.events || []).at(-1);
  const writing = ticket?.status === 'processing' && last?.stage === 'preparing' && last?.status !== 'failed';
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    setTimedOut(false);
    if (!writing) return undefined;
    const timer = setTimeout(() => setTimedOut(true), WRITING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [writing, last?.id]);
  return writing && !timedOut;
}

// Only on a change into "escalated" while you are looking, not on first load.
function useEscalationNotice(status, setResult) {
  const previous = useRef();
  useEffect(() => {
    if (!status) return;
    if (previous.current && previous.current !== 'escalated' && status === 'escalated') setResult({ tone: 'warning', text: "This conversation was just escalated to your team's queue." });
    previous.current = status;
  }, [status, setResult]);
}

function Thread({ ticket, children }) {
  const ref = useRef(null);
  const messages = buildThread(ticket).filter((m) => !(m.isDraft && m.content === (ticket.ai_draft || ticket.ai_response) && ticket.status !== 'resolved'));

  // Jump to the newest message when one arrives, not on every poll or keystroke.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [messages.length]);

  return (
    <div className="convo-scroll" ref={ref}>
      {messages.length === 0 && <p className="muted">There are no messages in this conversation.</p>}
      {messages.map((m, i) => <Message key={`${m.created_at}-${i}`} message={m} customer={customerName(ticket)} email={ticket.customer_email} />)}
      {children}
    </div>
  );
}

function Message({ message, customer, email }) {
  const at = formatDateTime(message.created_at || message.timestamp);
  const body = cleanBody(message.content || message.message || message.text || '');
  // Notes are for the team only, so they never look like a sent message.
  if (message.role === 'internal') {
    return (
      <article className="msg is-note">
        <div className="msg-meta"><strong><Lock size={12} aria-hidden style={{ verticalAlign: -1 }} /> Team note</strong>{message.from && <span>{message.from}</span>}<span>{at}</span></div>
        <div className="msg-body pre">{body}</div>
      </article>
    );
  }
  const who = message.role === 'user' ? customer : message.role === 'admin' ? 'Your team' : 'Luna';
  const cls = message.role === 'user' ? '' : ` is-out ${message.role === 'admin' ? 'is-team' : 'is-luna'}`;
  return (
    <article className={`msg${cls}${message.isDraft ? ' is-draft' : ''}`}>
      {who === 'Luna' ? <LunaAvatar size={30} /> : <Avatar name={who} email={message.role === 'user' ? email : undefined} size={30} />}
      <div className="msg-main">
        <div className="msg-meta"><strong>{who}</strong>{message.isDraft && <Tag tone="warning">Draft, not sent</Tag>}<span>{at}</span></div>
        <div className="msg-body pre">{body}</div>
      </div>
    </article>
  );
}

function Brief({ ticket }) {
  const brief = buildEscalationBrief(ticket);
  return (
    <Notice tone="warning" title="Why this needs you">
      <p>{brief.whyStopped}</p>
      <p style={{ marginTop: 6 }}><strong>Suggested next step:</strong> {brief.recommendedAction}</p>
      <p className="small" style={{ marginTop: 6 }}>
        {[brief.orderContext, ticket.risk_level && `${humanize(ticket.risk_level)} risk`, brief.confidencePct != null && `Luna was ${Math.round(brief.confidencePct)}% confident`].filter(Boolean).join('  ·  ')}
      </p>
    </Notice>
  );
}

function Details({ ticket, isHuman, onChanged }) {
  const events = ticket.events || [];
  return (
    <aside className="convo-side" aria-label="Customer and order">
      <OrderPanel ticket={ticket} onChanged={onChanged} />
      <div className="side-block">
        <h3>Conversation</h3>
        <dl className="dl">
          <dt>Customer</dt><dd>{customerName(ticket)}</dd>
          <dt>Handled by</dt><dd><strong>{isHuman ? 'Your team' : 'Luna'}</strong></dd>
          <dt>Channel</dt><dd>{humanize(ticket.channel || 'email')}</dd>
          {ticket.customer_sentiment && <><dt>Mood</dt><dd>{humanize(ticket.customer_sentiment)}</dd></>}
          {ticket.unread_count > 0 && <><dt>Unread</dt><dd>{ticket.unread_count}</dd></>}
          <dt>Started</dt><dd>{formatDateTime(ticket.created_at)}</dd>
          <dt>Reference</dt><dd className="num">{String(ticket.id).slice(0, 8)}</dd>
        </dl>
        {ticket.tags?.length > 0 && <div className="row" style={{ marginTop: 10, gap: 5 }}>{ticket.tags.map((t) => <Tag key={t}>{humanize(t)}</Tag>)}</div>}
      </div>
      {ticket.feedback && (
        <div className="side-block">
          <h3>Customer rating</h3>
          <div className="row">{ticket.feedback.rating === 'positive' ? <ThumbsUp size={15} color="var(--good-mark)" aria-hidden /> : <ThumbsDown size={15} color="var(--bad-mark)" aria-hidden />}{ticket.feedback.rating === 'positive' ? 'Helpful' : 'Not helpful'}</div>
          {ticket.feedback.feedback_text && <p className="small" style={{ marginTop: 6 }}>“{ticket.feedback.feedback_text}”</p>}
        </div>
      )}
      {events.length > 0 && (
        <div className="side-block">
          <h3>What Luna did</h3>
          <ol className="timeline">
            {events.map((e, i) => <li key={e.id || i} className={e.status === 'failed' ? 'is-bad' : ''}>{e.label}{e.status === 'failed' && ' (failed)'}</li>)}
          </ol>
        </div>
      )}
    </aside>
  );
}
