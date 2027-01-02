import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, ThumbsDown, ThumbsUp } from 'lucide-react';
import FilteredEmailsWidget from '../components/FilteredEmailsWidget';
import { PlanAlert, PlanSummary } from '../components/PlanNotice';
import SetupChecklist from '../components/SetupChecklist';
import VolumeChart from '../components/VolumeChart';
import { Button, Empty, LoadError, Notice, Page, Section, Segmented, SkeletonRows, Status } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { useActions, useAiMode, useBrandFeedback, useQuarantineCount, useTickets } from '../hooks/useApi';
import { useNotifications } from '../hooks/useNotifications';
import { isEmailConnected, isLiveMode } from '../utils/brand';
import { classifyEscalationPriority } from '../utils/escalationTriage';
import { formatAge, formatDuration, plural } from '../utils/format';
import { computeTicketStats, customerName, dailyVolume, humanize, lastCustomerActivity, statusInfo } from '../utils/tickets';

const RANGES = [{ id: 7, label: '7 days' }, { id: 30, label: '30 days' }, { id: 90, label: '90 days' }, { id: 0, label: 'All time' }];
const ACTION_NAMES = { cancel_order: 'cancellation', change_address: 'address change' };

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
  const title = brand?.name || 'Home';

  return (
    <Page
      title={title}
      documentTitle={waiting > 0 ? `(${waiting}) Home` : 'Home'}
      description={<LunaState mode={mode.data} unknown={mode.data === undefined} />}
      actions={<Button to="/tickets">Open inbox</Button>}
    >
      <PlanAlert />
      {brand && <SetupChecklist brand={brand} />}
      <NotificationPrompt />
      <NeedsYou tickets={tickets} actions={actions} />
      <Results tickets={tickets} />
      <div className="two-col">
        <RecentConversations tickets={tickets} emailConnected={!brand || isEmailConnected(brand)} />
        <div>
          <Section title="Your plan"><PlanSummary /></Section>
          <Section title="Email filter" description="Last 7 days"><FilteredEmailsWidget /></Section>
        </div>
      </div>
      {brand && <RecentFeedback brandId={brand.id} />}
    </Page>
  );
}

function LunaState({ mode, unknown }) {
  if (unknown) return 'Your support at a glance.';
  if (!isLiveMode(mode)) return <><Status>Luna is paused</Status> <Link to="/settings?tab=luna" style={{ marginLeft: 8 }}>Change</Link></>;
  return <Status tone="success">Luna is on and answering customers</Status>;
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

function NeedsYou({ tickets, actions }) {
  const { data: held = 0 } = useQuarantineCount();

  const items = [];
  (actions.data || []).forEach((a) => items.push({
    key: `a${a.id}`, to: '/actions', at: a.created_at,
    title: `Approve ${ACTION_NAMES[a.action_type] || humanize(a.action_type).toLowerCase()}${a.order_id ? ` for order #${String(a.order_id).replace(/^#/, '')}` : ''}`,
    sub: a.customer_name || a.customer_email, tag: 'Approval', tone: 'warning',
  }));
  (tickets.data || []).filter((t) => t.status === 'escalated').forEach((t) => {
    const { level, reasonLabel } = classifyEscalationPriority(t);
    items.push({ key: t.id, to: `/tickets/${t.id}`, at: lastCustomerActivity(t), title: t.subject || 'Conversation needs a person', sub: `${customerName(t)}. ${reasonLabel}`, tag: level === 'urgent' ? 'Urgent' : 'Escalated', tone: level === 'urgent' ? 'danger' : 'warning' });
  });

  const loaded = tickets.data && actions.data;
  const failed = !loaded && (tickets.error || actions.error);
  const retry = () => { tickets.refetch(); actions.refetch(); };

  return (
    <Section title="Needs you" action={items.length > 5 && <Link to="/actions">See all {items.length}</Link>}>
      <div className="panel">
        {failed ? <LoadError title="We couldn't check what needs you" error={failed} onRetry={retry} retrying={tickets.isFetching || actions.isFetching} />
          : !loaded ? <SkeletonRows rows={2} />
            : items.length === 0 ? (
              <div className="panel-pad"><Status tone="success">You're all caught up. Nothing is waiting for a decision.</Status></div>
            ) : (
              <div className="list">
                {items.slice(0, 5).map((item) => (
                  <Link key={item.key} to={item.to} className="list-row needs">
                    <span style={{ width: 84, flexShrink: 0 }}><Status tone={item.tone}>{item.tag}</Status></span>
                    <span className="grow"><span className="list-title truncate" style={{ display: 'block' }}>{item.title}</span><span className="list-sub truncate" style={{ display: 'block' }}>{item.sub}</span></span>
                    <span className="small muted num">{formatAge(item.at)}</span>
                    <ChevronRight size={16} className="muted" aria-hidden />
                  </Link>
                ))}
              </div>
            )}
        {held > 0 && <div className="panel-foot small"><span className="grow">{plural(held, 'email')} held back because Luna wasn't sure {held === 1 ? 'it was' : 'they were'} from a customer.</span><Link to="/quarantine">Check {held === 1 ? 'it' : 'them'}</Link></div>}
      </div>
    </Section>
  );
}

function Metric({ label, value, note }) {
  return (
    <div className="metric">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value ?? <span className="muted" style={{ fontSize: 18, fontWeight: 500 }}>No data yet</span>}</div>
      <div className="metric-note">{note}</div>
    </div>
  );
}

function Results({ tickets }) {
  const [range, setRange] = useState(30);
  const { data } = tickets;
  const stats = useMemo(() => (data ? computeTicketStats(data, range) : null), [data, range]);
  const volume = useMemo(() => (data ? dailyVolume(data, range || 90) : null), [data, range]);
  const picker = <Segmented label="Time range" items={RANGES} value={range} onChange={setRange} />;

  if (!stats) {
    return (
      <Section title="Luna's results" action={picker}>
        {tickets.error ? (
          <div className="panel"><LoadError title="We couldn't load your results" error={tickets.error} onRetry={tickets.refetch} retrying={tickets.isFetching} /></div>
        ) : (
          <div className="metrics" role="status" aria-label="Loading results">
            {[0, 1, 2, 3].map((i) => <div key={i} className="metric"><div className="skeleton" style={{ height: 12, width: '60%' }} /><div className="skeleton" style={{ height: 24, width: '40%', margin: '12px 0 10px' }} /><div className="skeleton" style={{ height: 11, width: '75%' }} /></div>)}
          </div>
        )}
      </Section>
    );
  }

  if (stats.total === 0) {
    return (
      <Section title="Luna's results" action={picker}>
        <div className="panel"><Empty title={data.length ? 'No conversations in this period' : 'Results appear with your first conversation'}>{data.length ? 'Try a longer time range.' : "You'll see how much Luna answers, how quickly, and what customers ask about."}</Empty></div>
      </Section>
    );
  }

  const topCount = stats.topIntents[0]?.count || 1;
  return (
    <Section title="Luna's results" description="Conversations started in this period." action={picker}>
      <div className="metrics">
        <Metric label="Answered by Luna" value={`${stats.answeredPct}%`} note={`${stats.answered} of ${plural(stats.total, 'conversation')}`} />
        <Metric label="Typical first reply" value={formatDuration(stats.medianReplySeconds)} note="Median, Luna's replies" />
        <Metric label="Happy customers" value={stats.csatPct != null ? `${stats.csatPct}%` : null} note={stats.surveyed ? `From ${plural(stats.surveyed, 'survey reply', 'survey replies')}` : 'No survey replies yet'} />
        <Metric label="Closed" value={stats.resolved} note={`${stats.active} still active, ${stats.escalated} escalated`} />
      </div>
      <div className="two-col" style={{ marginTop: 24 }}>
        <div>
          <h3 style={{ marginBottom: 12 }}>Conversations per day{range === 0 && <span className="muted" style={{ fontWeight: 400 }}>, last 90 days</span>}</h3>
          <VolumeChart data={volume} />
        </div>
        <div>
          <h3 style={{ marginBottom: 12 }}>What customers ask about</h3>
          {stats.topIntents.length === 0 ? <p className="muted">Topics appear once Luna has sorted a few conversations.</p> : (
            <div className="stack" style={{ gap: 11 }}>
              {stats.topIntents.map(({ intent, count }) => (
                <div key={intent} className="bar-row">
                  <span className="truncate" title={humanize(intent)}>{humanize(intent)}</span>
                  <span className="bar-track"><i style={{ width: `${(count / topCount) * 100}%` }} /></span>
                  <span className="num" style={{ textAlign: 'right' }}>{count}</span>
                </div>
              ))}
            </div>
          )}
          {stats.confidencePct != null && <p className="small muted" style={{ marginTop: 18 }}>Luna's average confidence in her answers was {stats.confidencePct}%.</p>}
        </div>
      </div>
    </Section>
  );
}

function RecentConversations({ tickets, emailConnected }) {
  const recent = (tickets.data || []).slice(0, 6);
  return (
    <Section title="Recent conversations" action={recent.length > 0 && <Link to="/tickets">View inbox</Link>}>
      <div className="panel">
        {!tickets.data ? (tickets.error ? <LoadError error={tickets.error} onRetry={tickets.refetch} retrying={tickets.isFetching} /> : <SkeletonRows rows={5} />)
          : recent.length === 0 ? (
            <Empty luna title="No conversations yet" action={!emailConnected && <Button variant="primary" to="/onboarding">Connect your email</Button>}>
              {emailConnected ? 'New customer messages will show up here.' : 'Connect your support email so Luna can start answering customers.'}
            </Empty>
          ) : (
            <div className="list">
              {recent.map((t) => {
                const { label, tone } = statusInfo(t.status);
                return (
                  <Link key={t.id} to={`/tickets/${t.id}`} className="list-row">
                    <span className="grow">
                      <span className="spread"><span className="list-title truncate">{customerName(t)}</span><span className="small muted num">{formatAge(lastCustomerActivity(t))}</span></span>
                      <span className="spread"><span className="list-sub truncate">{t.subject || t.last_message || t.message || 'No preview'}</span><Status tone={tone}>{label}</Status></span>
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
      </div>
    </Section>
  );
}

// Only real ratings customers left, never samples.
function RecentFeedback({ brandId }) {
  const query = useBrandFeedback(brandId);
  const feedback = query.data?.feedback || [];
  const withText = feedback.filter((f) => f.feedback_text);
  const shown = [...withText, ...feedback.filter((f) => !f.feedback_text)].slice(0, 4);

  return (
    <Section title="What customers said" action={feedback.length > 0 && <Link to="/customer-voice">All feedback</Link>}>
      <div className="panel">
        {!query.data ? (query.error ? <LoadError error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={2} />)
          : shown.length === 0 ? <div className="panel-pad muted">No ratings yet. They'll appear here once customers rate a conversation.</div>
            : (
              <div className="list">
                {shown.map((f) => {
                  const Icon = f.rating === 'positive' ? ThumbsUp : ThumbsDown;
                  const body = (
                    <>
                      <Icon size={16} aria-label={f.rating === 'positive' ? 'Positive' : 'Negative'} color={f.rating === 'positive' ? 'var(--good-mark)' : 'var(--bad-mark)'} style={{ flexShrink: 0 }} />
                      <span className="grow">{f.feedback_text ? `“${f.feedback_text}”` : <span className="muted">No comment left</span>}</span>
                      <span className="small muted num">{formatAge(f.created_at)}</span>
                    </>
                  );
                  return f.ticket_id ? <Link key={f.id} to={`/tickets/${f.ticket_id}`} className="list-row">{body}</Link> : <div key={f.id}>{body}</div>;
                })}
              </div>
            )}
      </div>
    </Section>
  );
}
