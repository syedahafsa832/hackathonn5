import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Search } from 'lucide-react';
import client from '../api/client';
import { Button, Empty, LoadError, Notice, SkeletonRows, Status, Tabs, Tag, useDocumentTitle } from '../components/ui';
import { useTickets } from '../hooks/useApi';
import { formatAge, formatDateTime } from '../utils/format';
import { customerName, humanize, lastCustomerActivity, statusInfo, ticketGroup } from '../utils/tickets';
import Conversation from '../components/inbox/Conversation';

const VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'attention', label: 'Needs a person' },
  { id: 'progress', label: 'In progress' },
  { id: 'luna', label: 'Answered by Luna' },
  { id: 'closed', label: 'Closed' },
];
const TAGS = ['shipping', 'refund', 'cancel', 'exchange', 'damaged', 'complaint', 'question', 'compliment'];
const MOODS = { angry: 'danger', frustrated: 'warning', positive: 'success' };

const matches = (t, q) => [t.customer_email, t.customer_name, t.sender_id, t.subject, t.id, t.message, t.last_message, t.detected_order_id]
  .some((value) => String(value || '').toLowerCase().includes(q));

export default function Inbox() {
  const { ticket_id } = useParams();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'all';
  const tag = params.get('tag') || '';
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase().replace(/^#/, ''));
  const tickets = useTickets();
  useDocumentTitle(ticket_id ? null : 'Inbox');

  // Only an explicit "not connected" answer shows the banner. A failed check
  // is not proof that the inbox is disconnected.
  const { data: email } = useQuery({
    queryKey: ['gmail-status'],
    queryFn: async () => (await client.get('/api/v1/settings/gmail/status')).data,
    staleTime: 5 * 60_000,
  });

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const counts = useMemo(() => (tickets.data || []).reduce((acc, t) => {
    const group = ticketGroup(t);
    acc[group] = (acc[group] || 0) + 1;
    return acc;
  }, { all: tickets.data?.length }), [tickets.data]);

  // Newest customer message first. Internal updates never reorder the list.
  const rows = useMemo(() => (tickets.data || [])
    .filter((t) => (view === 'all' || ticketGroup(t) === view) && (!tag || (t.tags || []).includes(tag)) && (!query || matches(t, query)))
    .sort((a, b) => new Date(lastCustomerActivity(b) || 0) - new Date(lastCustomerActivity(a) || 0)), [tickets.data, view, tag, query]);

  const filtered = query || tag || view !== 'all';
  const suffix = params.toString() ? `?${params}` : '';

  return (
    <div className={`inbox${ticket_id ? ' has-open' : ''}`}>
      <section className="inbox-list" aria-label="Conversations">
        <div className="inbox-head">
          <div className="spread">
            <h1>Inbox</h1>
            <button type="button" className="icon-btn" aria-label="Refresh" title="Refresh" onClick={() => tickets.refetch()} disabled={tickets.isFetching}>
              <RefreshCw size={16} className={tickets.isFetching ? 'spin' : undefined} />
            </button>
          </div>
          <div className="inbox-tools">
            <div className="search"><Search size={16} aria-hidden /><input className="input" type="search" aria-label="Search conversations" placeholder={ticket_id ? 'Search' : 'Search customer, subject or order'} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <select className="input" aria-label="Filter by topic" value={tag} onChange={(e) => setParam('tag', e.target.value)}>
              <option value="">All topics</option>
              {TAGS.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
            </select>
          </div>
          <Tabs label="Conversation status" value={view} onChange={(id) => setParam('view', id === 'all' ? '' : id)} items={VIEWS.map((v) => ({ ...v, count: tickets.data ? counts[v.id] || 0 : undefined }))} />
        </div>
        <div className="inbox-rows">
          {email?.connected === false && (
            <div style={{ padding: 14 }}>
              <Notice tone="warning" title="Your support email isn't connected" action={<Button size="sm" to="/settings?tab=email">Connect email</Button>}>New customer emails won't arrive here until it is.</Notice>
            </div>
          )}
          {!tickets.data ? (
            tickets.error ? <LoadError title="Your conversations didn't load" error={tickets.error} onRetry={tickets.refetch} retrying={tickets.isFetching} /> : <SkeletonRows rows={9} />
          ) : rows.length === 0 ? (
            filtered ? (
              <Empty title={view === 'attention' && !query && !tag ? 'Nothing needs a person right now' : 'No conversations match'} action={<Button onClick={() => { setSearch(''); setParams({}, { replace: true }); }}>Show all conversations</Button>} />
            ) : (
              <Empty luna title="Your inbox is empty">Customer emails and chats will arrive here, with Luna's answer alongside each one.</Empty>
            )
          ) : rows.map((t) => <Row key={t.id} ticket={t} active={t.id === ticket_id} suffix={suffix} />)}
        </div>
      </section>
      {ticket_id && <Conversation key={ticket_id} id={ticket_id} backTo={`/tickets${suffix}`} />}
    </div>
  );
}

function Row({ ticket: t, active, suffix }) {
  const { label, tone } = statusInfo(t.status);
  const at = lastCustomerActivity(t);
  return (
    <Link to={`/tickets/${t.id}${suffix}`} className={`ticket${active ? ' active' : ''}${t.unread_count > 0 ? ' is-unread' : ''}`} aria-current={active ? 'page' : undefined}>
      <span className="ticket-dot">{t.unread_count > 0 && <span className="sr-only">Unread</span>}</span>
      <span className="ticket-name truncate">{customerName(t)}</span>
      <span className="ticket-line truncate"><span className="ticket-subject">{t.subject || 'No subject'}</span><span className="ticket-text">{t.last_message || t.message}</span></span>
      <span className="ticket-status row"><Status tone={tone}>{label}</Status>{MOODS[t.customer_sentiment] && t.customer_sentiment !== 'positive' && <Tag tone={MOODS[t.customer_sentiment]}>{humanize(t.customer_sentiment)}</Tag>}</span>
      <time className="ticket-time" title={formatDateTime(at)}>{formatAge(at)}</time>
    </Link>
  );
}
