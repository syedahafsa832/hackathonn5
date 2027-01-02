// Results blocks used by both Home and Luna's results, so they always agree.
import { Link } from 'react-router-dom';
import { rangeText } from '../utils/insights';
import { Delta, ShareBar, TrendChart } from './charts';
import { headline, SERIES } from './results';
import { Widget } from './ui';

export const inboxLink = (days, filter) => `/tickets?${new URLSearchParams({ ...filter, ...(days ? { days } : {}) })}`;

export function OutcomesWidget({ summary, updatedAt, confidence }) {
  const { outcomes, now, days } = summary;
  return (
    <Widget title="How conversations went" sub={rangeText(days)} updatedAt={updatedAt} link={<Link to={inboxLink(days, {})}>View conversations</Link>}>
      <ShareBar items={outcomes} label="How conversations went" size={28} />
      <div className="ledger">
        {outcomes.map((o) => (
          <Link key={o.id} to={inboxLink(days, { outcome: o.id })}>
            <i className="ledger-key" style={{ background: o.color }} />
            <span className="grow ledger-name">{o.label}</span>
            <span className="num muted">{now.total ? Math.round((o.count / now.total) * 100) : 0}%</span>
            <strong className="num">{o.count}</strong>
          </Link>
        ))}
      </div>
      {confidence && now.confidencePct != null && <p className="small muted" style={{ marginTop: 10 }}>Luna was {now.confidencePct}% sure of her answers on average.</p>}
    </Widget>
  );
}

const TRENDS = {
  rate: { figure: 'answered', kind: 'percent', series: SERIES.rate, title: 'Answered by Luna', none: 'No conversations in this period.' },
  reply: { figure: 'reply', kind: 'duration', series: SERIES.reply, title: 'First reply time', none: "Luna hasn't sent a reply in this period." },
};

/** One figure over time, with the earlier period drawn behind it. */
export function TrendWidget({ summary, metric, updatedAt }) {
  const { figure, kind, series, title, none } = TRENDS[metric];
  const f = headline(summary)[figure];
  const now = { ...series, label: rangeText(summary.days), total: f.value };
  const before = summary.before && { key: 'before', label: 'Previous period', color: 'var(--c-before)', value: (b) => b.previous?.[metric], total: f.before };
  return (
    <Widget title={title} badge={<Delta value={f.delta} hint={f.hint} />} sub={metric === 'reply' ? 'Typical wait for a first answer' : 'Share of all conversations'} updatedAt={updatedAt} link={<Link to={`/results?metric=${figure}`}>View results</Link>}>
      {f.value == null ? <p className="muted">{none}</p>
        : (
          <>
            {!before && <div className="legend is-line"><span><i style={{ background: now.color }} /><span>{now.label}<strong className="num">{now.total}</strong></span></span></div>}
            <TrendChart type="line" kind={kind} height={150} table={false} dates={2} series={[now]} compare={before || undefined} buckets={summary.buckets} label={`${title}, ${rangeText(summary.days).toLowerCase()}`} />
          </>
        )}
    </Widget>
  );
}
