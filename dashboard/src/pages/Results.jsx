import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowDown } from 'lucide-react';
import { Delta, TrendChart } from '../components/charts';
import PeriodControls from '../components/PeriodControls';
import { headline, SERIES } from '../components/results';
import { Button, Empty, LoadError, Page, Section, SkeletonRows, Widget } from '../components/ui';
import { inboxLink, OutcomesWidget } from '../components/widgets';
import { useActions, useTickets } from '../hooks/useApi';
import { usePeriod } from '../hooks/usePeriod';
import { actionType, REQUEST_PLURALS } from '../utils/actions';
import { formatMoney, plural } from '../utils/format';
import { busiestHours, change, hourLabel, rangeText, summarizeRequests } from '../utils/insights';
import { humanize } from '../utils/tickets';

const CHARTS = {
  answered: { title: 'Who answered', type: 'columns', series: [SERIES.luna, SERIES.other] },
  total: { title: 'Conversations', type: 'line', series: [SERIES.total], compare: (b) => b.previous?.total },
  reply: { title: 'Typical first reply', type: 'line', kind: 'duration', series: [SERIES.reply], compare: (b) => b.previous?.reply },
  happy: { title: 'Survey replies', type: 'columns', series: [SERIES.happy, SERIES.unhappy] },
};

export default function Results() {
  const tickets = useTickets();
  const period = usePeriod(tickets.data);
  const { days, setDays, summary } = period;
  const { hash } = useLocation();
  const ready = !!summary;
  useEffect(() => { if (ready && hash) document.getElementById(hash.slice(1))?.scrollIntoView(); }, [ready, hash]);

  let body;
  if (!summary) {
    body = tickets.error ? <LoadError title="We couldn't load your results" error={tickets.error} onRetry={tickets.refetch} retrying={tickets.isFetching} /> : <SkeletonRows rows={6} />;
  } else if (!tickets.data.length) {
    body = <Empty luna title="Results start with your first conversation" action={<Button to="/dashboard">Go to Home</Button>}>You'll see how much Luna answers, how quickly, and what customers ask about.</Empty>;
  } else {
    body = (
      <>
        <PeriodControls period={period} />
        {!summary.now.total ? <Empty title="No conversations in this period" action={<Button onClick={() => setDays(0)}>Show all time</Button>} />
          : (
            <>
              <Headline summary={summary} />
              <div className="overview is-two">
                <OutcomesWidget confidence summary={summary} updatedAt={tickets.dataUpdatedAt} />
                <Hours summary={summary} />
              </div>
              <Topics summary={summary} />
            </>
          )}
        <Requests days={days} />
      </>
    );
  }
  return <Page title="Luna's results">{body}</Page>;
}

/** Four figures. Choosing one draws it over time below. */
function Headline({ summary }) {
  const [params, setParams] = useSearchParams();
  const metric = CHARTS[params.get('metric')] ? params.get('metric') : 'answered';
  const setMetric = (id) => setParams({ metric: id }, { replace: true });
  const figures = headline(summary);
  const ids = Object.keys(figures);
  const { title, compare, ...chart } = CHARTS[metric];
  const before = compare && summary.before && { key: 'before', label: 'Previous period', color: 'var(--c-before)', value: compare };
  const nothing = metric === 'happy' && !summary.now.surveyed ? "Customers haven't answered a survey in this period." : metric === 'reply' && summary.now.medianReplySeconds == null ? "Luna hasn't sent a reply in this period." : null;

  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = ids[(ids.indexOf(metric) + step + ids.length) % ids.length];
    setMetric(next);
    e.currentTarget.querySelector(`[data-id="${next}"]`)?.focus();
  };

  return (
    <section className="section" aria-label="Headline results">
      <div className="metric-tabs" role="tablist" aria-label="Choose a figure to chart" onKeyDown={onKeyDown}>
        {ids.map((id) => {
          const f = figures[id];
          return (
            <button key={id} type="button" role="tab" data-id={id} className="metric-tab" aria-selected={id === metric} aria-controls="result-chart" tabIndex={id === metric ? 0 : -1} onClick={() => setMetric(id)}>
              <span className="metric-label">{f.label}<Delta value={f.delta} hint={f.hint} /></span>
              <span className="metric-value num">{f.value ?? <span className="muted">No data yet</span>}</span>
              <span className="metric-note">{f.note}</span>
            </button>
          );
        })}
      </div>
      <div className="metric-panel" id="result-chart" role="tabpanel" aria-label={title}>
        {nothing ? <Empty title="Nothing to chart yet">{nothing}</Empty>
          : <TrendChart key={metric} {...chart} height={232} compare={before || undefined} buckets={summary.buckets} label={`${title} per ${summary.unit}, ${rangeText(summary.days).toLowerCase()}`} />}
      </div>
    </section>
  );
}

const SORTS = { count: (a, b) => b.count - a.count, rate: (a, b) => a.luna / a.count - b.luna / b.count || b.count - a.count };

/** Every topic, with how often Luna could answer it. Sorting by that finds what to teach her next. */
function Topics({ summary }) {
  const [sort, setSort] = useState('count');
  const [all, setAll] = useState(false);
  const rows = [...summary.topics].sort(SORTS[sort]);
  const Head = ({ id, children }) => <th aria-sort={sort === id ? (id === 'rate' ? 'ascending' : 'descending') : undefined}><button type="button" onClick={() => setSort(id)}>{children}{sort === id && <ArrowDown size={12} aria-hidden className={id === 'rate' ? 'is-up' : undefined} />}</button></th>;
  return (
    <Section id="topics" title="What customers asked about" description={sort === 'rate' && rows.length ? 'Luna answers the topics at the top least often. Adding to her knowledge base helps most there.' : undefined} action={<Link to="/settings?tab=kb">Knowledge base</Link>}>
      {!rows.length ? <p className="muted">Topics appear once Luna has sorted a few conversations.</p>
        : (
          <>
            <div className="panel table-scroll">
              <table className="table is-numbers topics">
                <thead><tr><th>Topic</th><Head id="count">Conversations</Head>{summary.before && <th>Change</th>}<Head id="rate">Answered by Luna</Head></tr></thead>
                <tbody>
                  {(all ? rows : rows.slice(0, 7)).map((t) => {
                    const rate = Math.round((t.luna / t.count) * 100);
                    return (
                      <tr key={t.intent}>
                        <td><Link className="list-title" to={inboxLink(summary.days, { intent: t.intent })}>{humanize(t.intent)}</Link></td>
                        <td className="num">{t.count}</td>
                        {summary.before && <td><Delta value={change(t.count, t.before)} hint={`${t.before} in the ${summary.days} days before`} /></td>}
                        <td><span className="rate"><span className="meter"><i style={{ width: `${rate}%` }} /></span><span className="num">{rate}%</span></span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > 7 && <p className="table-note small"><button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button></p>}
          </>
        )}
    </Section>
  );
}

function Hours({ summary }) {
  const { hours } = summary;
  const max = Math.max(1, ...hours.map((h) => h.count));
  const peak = busiestHours(hours);
  return (
    <Widget title="When customers write" sub={peak ? `Busiest from ${hourLabel(peak.start)} to ${hourLabel(peak.end)}, with ${peak.share}% of conversations` : 'By hour of the day, in your time zone'}>
      <div className="hours" role="img" aria-label={`Conversations by hour: ${hours.filter((h) => h.count).map((h) => `${hourLabel(h.hour)} ${h.count}`).join(', ')}`}>
        {hours.map((h) => <span key={h.hour} title={`${hourLabel(h.hour)}: ${plural(h.count, 'conversation')}`} className={peak && h.hour >= peak.start && h.hour < peak.end ? 'is-peak' : undefined}><i style={{ height: `${(h.count / max) * 100}%` }} /></span>)}
      </div>
      <div className="hours-axis" aria-hidden><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span></div>
    </Widget>
  );
}

const HISTORY_LIMIT = 100; // the server returns this many past requests at most

function Requests({ days }) {
  const pending = useActions('pending');
  const history = useActions('history');
  const data = useMemo(() => {
    if (!pending.data || !history.data) return null;
    const ids = new Set(history.data.map((a) => a.id));
    return summarizeRequests([...pending.data.filter((a) => !ids.has(a.id)), ...history.data], days, actionType);
  }, [pending.data, history.data, days]);
  const failed = pending.error || history.error;

  return (
    <Section title="Order requests" action={<Link to="/actions?view=history">See decisions</Link>}>
      {!data ? (failed ? <LoadError title="Order requests didn't load" error={failed} onRetry={() => { pending.refetch(); history.refetch(); }} /> : <div className="panel"><SkeletonRows rows={3} /></div>)
        : !data.rows.length ? <p className="muted">No refunds, cancellations or changes were asked for in this period.</p>
          : (
            <>
              <div className="panel table-scroll">
                <table className="table is-numbers">
                  <thead><tr><th>Request</th><th>Asked for</th><th>Done</th><th>Waiting</th><th>Rejected</th><th>Failed</th></tr></thead>
                  <tbody>{data.rows.map((r) => <tr key={r.type}><td className="list-title">{REQUEST_PLURALS[r.type] || humanize(r.type)}</td>{['total', 'done', 'waiting', 'rejected', 'failed'].map((k) => <td key={k} className={`num${r[k] ? '' : ' muted'}`}>{r[k]}</td>)}</tr>)}</tbody>
                </table>
              </div>
              <p className="table-note small muted">
                {data.refunded.length > 0 && <span>Refunded in total <strong className="num">{data.refunded.map(([currency, n]) => formatMoney(n, currency)).join(' + ')}</strong></span>}
                {history.data.length >= HISTORY_LIMIT && <span>Counts your latest {HISTORY_LIMIT} decisions.</span>}
              </p>
            </>
          )}
    </Section>
  );
}
