import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { TrendChart } from '../components/charts';
import FilteredEmailsWidget from '../components/FilteredEmailsWidget';
import PeriodControls from '../components/PeriodControls';
import { PlanAlert, PlanSummary } from '../components/PlanNotice';
import { SERIES } from '../components/results';
import SetupChecklist from '../components/SetupChecklist';
import { Button, Empty, LoadError, Notice, Page, Picker, SkeletonRows, Status, Tag, Widget } from '../components/ui';
import { inboxLink, OutcomesWidget, TrendWidget } from '../components/widgets';
import { useBrand } from '../context/BrandContext';
import { useActions, useAiMode, useBrandFeedback, useQuarantineCount, useTickets } from '../hooks/useApi';
import { useNotifications } from '../hooks/useNotifications';
import { usePeriod } from '../hooks/usePeriod';
import { actionType } from '../utils/actions';
import { isEmailConnected, isLiveMode } from '../utils/brand';
import { classifyEscalationPriority } from '../utils/escalationTriage';
import { formatAge, plural } from '../utils/format';
import { pulse, rangeText } from '../utils/insights';
import { computeTicketStats, customerName, humanize, lastCustomerActivity, statusInfo } from '../utils/tickets';

const ACTION_NAMES = { cancel_order: 'cancellation', change_address: 'address change' };
const actionName = (a) => ACTION_NAMES[actionType(a)] || humanize(actionType(a)).toLowerCase();

export default function Dashboard() {
  const navigate = useNavigate();
  const { brand, brands } = useBrand();
  const tickets = useTickets();
  const actions = useActions('pending');
  const mode = useAiMode(brand?.id);

  useEffect(() => {
    if (localStorage.getItem('after_auth') !== '/upgrade') return;
    localStorage.removeItem('after_auth');
    navigate('/upgrade');
  }, [navigate]);

  useEffect(() => { if (brands?.length === 0) navigate('/onboarding'); }, [brands, navigate]);

  const live = useMemo(() => (tickets.data ? computeTicketStats(tickets.data) : null), [tickets.data]);
  useNewTicketAlert(live?.active);

  const waiting = (live?.escalated ?? 0) + (actions.data?.length ?? 0);
  const flow = useMemo(() => (tickets.data?.length ? pulse(tickets.data) : null), [tickets.data]);
  // First thing to see while the store is empty, second once Luna has work to show.
  const checklist = brand && <SetupChecklist brand={brand} />;

  return (
    <Page
      title={!flow || flow.today ? 'Today' : 'Home'}
      documentTitle={waiting > 0 ? `(${waiting}) Home` : 'Home'}
      actions={<><LunaState mode={mode.data} unknown={mode.data === undefined} /><Button to="/tickets">Open inbox</Button></>}
    >
      <PlanAlert />
      {checklist && !live?.total && checklist}
      <NotificationPrompt />
      <div className="today">
        <Pulse flow={flow} tickets={tickets} emailConnected={!brand || isEmailConnected(brand)} />
        <Waiting tickets={tickets} actions={actions} />
      </div>
      {checklist && live?.total > 0 && checklist}
      <Overview tickets={tickets} actions={actions} brand={brand} />
    </Page>
  );
}

function LunaState({ mode, unknown }) {
  if (unknown) return null;
  if (!isLiveMode(mode)) return <span className="row small"><Status>Luna is paused</Status><Link to="/settings?tab=luna">Change</Link></span>;
  return <Status tone="success">Luna is on</Status>;
}

// Notify when the number of active conversations goes up, never on first load.
function useNewTicketAlert(active) {
  const { notify } = useNotifications();
  const previous = useRef(null);
  useEffect(() => {
    if (active == null) return;
    if (previous.current != null && active > previous.current) notify('New conversation', `You have ${plural(active, 'active conversation')}`);
    previous.current = active;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}

function NotificationPrompt() {
  const { requestPermission, hasBeenAsked, isSupported } = useNotifications();
  const [show, setShow] = useState(() => isSupported && !hasBeenAsked());
  if (!show) return null;
  return (
    <div className="section">
      <Notice
        tone="info"
        onDismiss={() => { localStorage.setItem('resolv_notifications', 'dismissed'); setShow(false); }}
        action={<button type="button" className="link-btn" onClick={async () => { await requestPermission(); setShow(false); }}>Turn on notifications</button>}
      >
        Get a desktop notification when a new conversation arrives.
      </Notice>
    </div>
  );
}

const FLOWS = [{ id: 'total', label: 'Conversations' }, { id: 'luna', label: 'Answered by Luna' }];

/** How the day is building up, against yesterday. */
function Pulse({ flow, tickets, emailConnected }) {
  const [metric, setMetric] = useState('total');
  if (!flow) {
    if (!tickets.data) return tickets.error ? <LoadError title="We couldn't load your conversations" error={tickets.error} onRetry={tickets.refetch} retrying={tickets.isFetching} /> : <div className="pulse"><div className="skeleton" style={{ height: 44, width: 220 }} /><div className="skeleton" style={{ height: 136, marginTop: 24 }} /></div>;
    return (
      <Empty luna title="No conversations yet" action={!emailConnected && <Button variant="primary" to="/onboarding">Connect your email</Button>}>
        {emailConnected ? 'New customer messages will show up here.' : 'Connect your support email so Luna can start answering customers.'}
      </Empty>
    );
  }
  const { label } = FLOWS.find((f) => f.id === metric);
  const earlier = flow.today ? 'Yesterday' : 'Previous period';
  const hours = [[0, '12 AM'], [flow.nowIndex, `Now, ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`, true], [23, '11:59 PM']];
  // The ends give way when "Now" is close enough to run into them.
  const marks = flow.today ? hours.filter(([i], k) => k === 1 || Math.abs(i - flow.nowIndex) > 3).map(([i, text, strong]) => ({ i, text, strong })) : undefined;
  return (
    <section className="pulse" aria-label={`${label}, ${flow.today ? 'today' : rangeText(flow.days).toLowerCase()}`}>
      <dl className="figures">
        <div><dt><Picker quiet label="Figure to show" items={FLOWS} value={metric} onChange={setMetric} />{!flow.today && <span className="muted">{rangeText(flow.days).toLowerCase()}</span>}</dt><dd className="num">{flow.now[metric]}</dd></div>
        {flow.before && <div><dt>{flow.today ? 'Yesterday by now' : earlier}</dt><dd className="num is-before">{flow.before[metric]}</dd></div>}
      </dl>
      <TrendChart
        type="line" rules="time" height={124} legend={false} table={false} endAt={flow.nowIndex} marks={marks} dates={2}
        buckets={flow.buckets}
        series={[{ ...SERIES[metric], label: flow.today ? 'Today' : label }]}
        compare={flow.before ? { key: 'before', label: earlier, color: 'var(--c-before)', value: (b) => b.previous?.[metric] } : undefined}
        label={`${label} adding up, ${flow.today ? 'today against yesterday' : rangeText(flow.days).toLowerCase()}`}
      />
    </section>
  );
}

const urgencyOf = (t) => classifyEscalationPriority(t);
const escalatedOf = (tickets) => (tickets.data || []).filter((t) => t.status === 'escalated');

/** The three places work can wait for a person, always in the same spot. */
function Waiting({ tickets, actions }) {
  const { data: held = 0 } = useQuarantineCount();
  const requests = actions.data;
  const people = tickets.data && escalatedOf(tickets);
  const kinds = {};
  (requests || []).forEach((a) => { const name = actionName(a); kinds[name] = (kinds[name] || 0) + 1; });
  const urgent = (people || []).filter((t) => urgencyOf(t).level === 'urgent').length;
  return (
    <section className="waiting" aria-label="Waiting for you">
      <Count label="Approvals" to="/actions?view=approvals" value={requests?.length} error={actions.error}>
        {Object.entries(kinds).map(([name, n]) => plural(n, name)).join(', ') || 'Nothing to approve'}
      </Count>
      <Count label="Needs a person" to="/actions?view=conversations" value={people?.length} error={tickets.error} tag={urgent > 0 && <Tag tone="danger">{urgent} urgent</Tag>}>
        {people?.length ? 'Luna handed these to you' : 'No conversations handed over'}
      </Count>
      <Count label="Held emails" to="/quarantine" value={held}>{held ? 'Unsure if a customer wrote them' : 'Nothing to check'}</Count>
    </section>
  );
}

function Count({ label, to, value, error, tag, children }) {
  return (
    <div>
      <div className="spread"><span>{label}</span><Link to={to}>View</Link></div>
      <div className="count num">{value ?? (error ? '–' : <span className="skeleton" />)}{tag}</div>
      <p className="small muted">{value == null && error ? "This didn't load" : children}</p>
    </div>
  );
}

function Overview({ tickets, actions, brand }) {
  const period = usePeriod(tickets.data, { compact: true });
  const { summary } = period;
  const at = tickets.dataUpdatedAt;
  const any = tickets.data?.length > 0;
  return (
    <section>
      <div className="title-row"><h2>Your overview</h2>{any && <Button to="/results">All results</Button>}</div>
      {any && <PeriodControls period={period} />}
      <div className="overview">
        {any && (
          <>
            <OutcomesWidget summary={summary} updatedAt={at} />
            <TrendWidget summary={summary} metric="rate" updatedAt={at} />
            <NeedsYou tickets={tickets} actions={actions} />
            <TrendWidget summary={summary} metric="reply" updatedAt={at} />
            <TopTopics summary={summary} />
            <Recent tickets={tickets} />
          </>
        )}
        {brand && <RecentFeedback brandId={brand.id} />}
        <Widget title="Your plan" sub="What you've used"><PlanSummary /></Widget>
        <Widget title="Email filter" sub="Last 7 days"><FilteredEmailsWidget /></Widget>
      </div>
    </section>
  );
}

function NeedsYou({ tickets, actions }) {
  const items = [
    ...(actions.data || []).map((a) => ({
      key: `a${a.id}`, to: '/actions?view=approvals', at: a.created_at, tag: 'Approve', tone: 'info',
      title: `${humanize(actionName(a))}${a.order_id ? ` for #${String(a.order_id).replace(/^#/, '')}` : ''}`, sub: a.customer_name || a.customer_email,
    })),
    ...escalatedOf(tickets).map((t) => {
      const { level, reasonLabel } = urgencyOf(t);
      const urgent = level === 'urgent';
      return { key: t.id, to: `/tickets/${t.id}`, at: lastCustomerActivity(t), urgent, tag: urgent ? 'Urgent' : 'Reply', tone: urgent ? 'danger' : 'warning', title: customerName(t), sub: reasonLabel };
    }),
  ].sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0));
  return (
    <Widget title="Waiting for you" sub="Most urgent first" className="is-first-narrow" link={items.length > 5 && <Link to="/actions">View all {items.length}</Link>}>
      {items.length ? <Rows items={items.slice(0, 5)} /> : <p className="muted">You're all caught up. Nothing is waiting for a decision.</p>}
    </Widget>
  );
}

const Rows = ({ items }) => (
  <div className="lines">
    {items.map((i) => <Link key={i.key} to={i.to}><span className="grow"><span className="list-title truncate">{i.title}</span><span className="list-sub truncate">{[formatAge(i.at), i.sub].filter(Boolean).join(' · ')}</span></span><Tag tone={i.tone}>{i.tag}</Tag></Link>)}
  </div>
);

function TopTopics({ summary }) {
  const rows = summary.topics.slice(0, 5);
  return (
    <Widget title="Top questions" sub={rangeText(summary.days)} link={rows.length > 0 && <Link to="/results#topics">View all topics</Link>}>
      {rows.length ? (
        <div className="lines">
          {rows.map((t) => <Link key={t.intent} to={inboxLink(summary.days, { intent: t.intent })}><span className="grow"><span className="list-title truncate">{humanize(t.intent)}</span><span className="list-sub">{t.luna} answered by Luna</span></span><strong className="num">{t.count}</strong></Link>)}
        </div>
      ) : <p className="muted">Topics appear once Luna has sorted a few conversations.</p>}
    </Widget>
  );
}

function Recent({ tickets }) {
  const rows = (tickets.data || []).slice(0, 5).map((t) => {
    const { label, tone } = statusInfo(t.status);
    return { key: t.id, to: `/tickets/${t.id}`, at: lastCustomerActivity(t), title: t.subject || t.last_message || t.message || 'No subject', sub: customerName(t), tag: label, tone };
  });
  return <Widget title="Recent conversations" sub="Newest first" link={<Link to="/tickets">View inbox</Link>}><Rows items={rows} /></Widget>;
}

// Only real ratings customers left, never samples.
function RecentFeedback({ brandId }) {
  const query = useBrandFeedback(brandId);
  const feedback = query.data?.feedback || [];
  const shown = [...feedback.filter((f) => f.feedback_text), ...feedback.filter((f) => !f.feedback_text)].slice(0, 4);
  return (
    <Widget title="What customers said" sub="From your survey" link={feedback.length > 0 && <Link to="/customer-voice">All feedback</Link>}>
      {!query.data ? (query.error ? <LoadError error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={2} />)
        : !shown.length ? <p className="muted">No ratings yet. They'll appear here once customers rate a conversation.</p>
          : (
            <div className="lines">
              {shown.map((f) => {
                const good = f.rating === 'positive';
                const Icon = good ? ThumbsUp : ThumbsDown;
                const body = <><Icon size={15} aria-label={good ? 'Positive' : 'Negative'} color={good ? 'var(--good-mark)' : 'var(--bad-mark)'} style={{ flexShrink: 0 }} /><span className="grow">{f.feedback_text ? `“${f.feedback_text}”` : <span className="muted">No comment left</span>}</span><span className="small muted num">{formatAge(f.created_at)}</span></>;
                return f.ticket_id ? <Link key={f.id} to={`/tickets/${f.ticket_id}`}>{body}</Link> : <div key={f.id}>{body}</div>;
              })}
            </div>
          )}
    </Widget>
  );
}
