// Turns real conversations into periods, comparisons and chart series. Every
// figure is counted from loaded tickets. Nothing is estimated, and a comparison
// is only offered when the store has history covering the whole earlier period.
import { computeTicketStats, isAnsweredByLuna, medianReplySeconds, ticketGroup } from './tickets.js';

export const RANGES = [
  { id: 7, label: '7 days' }, { id: 30, label: '30 days' }, { id: 90, label: '90 days' }, { id: 0, label: 'All time' },
];
export const rangeText = (days) => (days ? `Last ${days} days` : 'All time');

const ENOUGH = 5; // below this a period is too quiet to say anything useful
const shiftDays = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d; };
const midnight = (date = new Date()) => { const d = new Date(date); d.setHours(0, 0, 0, 0); return d; };
const shortDate = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** First moment of a "last N days" window that includes today. Null means all time. */
export const windowStart = (days, now = new Date()) => (days ? shiftDays(midnight(now), 1 - days) : null);

export const inWindow = (tickets, from, to) => tickets.filter((t) => {
  if (!t.created_at) return !from && !to;
  const at = new Date(t.created_at);
  return (!from || at >= from) && (!to || at < to);
});

/** The shortest period with enough conversations to be worth reading, so a quiet month doesn't look broken. */
export function bestRange(tickets, now = new Date()) {
  return [30, 90].find((days) => inWindow(tickets, windowStart(days, now)).length >= ENOUGH) ?? 0;
}

/** Exactly one outcome per conversation, so the parts always add up to the total. */
export const OUTCOMES = {
  luna: { label: 'Answered by Luna', color: 'var(--c-luna)' },
  person: { label: 'Needs a person', color: 'var(--c-person)' },
  progress: { label: 'In progress', color: 'var(--c-progress)' },
  closed: { label: 'Closed without Luna', color: 'var(--c-rest)' },
};
export function outcomeOf(t) {
  if (isAnsweredByLuna(t)) return 'luna';
  const group = ticketGroup(t);
  return group === 'attention' ? 'person' : group === 'closed' ? 'closed' : 'progress';
}

// Bucket edges, oldest first. Weeks are counted back from today so the newest is always a full week.
// `compact` groups a month into ten points, so a small chart shows its shape and not daily noise.
function edges(from, end, compact) {
  const span = Math.round((end - from) / 86_400_000);
  const out = [];
  if (compact && span > 14 && span <= 31) {
    for (let d = shiftDays(end, -3); d > from; d = shiftDays(d, -3)) out.unshift(d);
    out.unshift(from);
    return { starts: out, unit: 'span' };
  }
  if (span <= 31) for (let d = from; d < end; d = shiftDays(d, 1)) out.push(d);
  else if (span <= 183) {
    for (let d = shiftDays(end, -7); d > from; d = shiftDays(d, -7)) out.unshift(d);
    out.unshift(from);
  } else for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d < end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) out.push(d);
  return { starts: out, unit: span <= 31 ? 'day' : span <= 183 ? 'week' : 'month' };
}

function bucketLabel(start, end, unit) {
  if (unit === 'month') return start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const last = shiftDays(end, -1);
  return unit === 'day' || last <= start ? shortDate(start) : `${shortDate(start)} to ${shortDate(last)}`;
}

const isHappy = (t) => t.csat_response.toUpperCase().trim() === 'YES';
const hasSurvey = (t) => t.csat_sent && (t.csat_response || '').trim();

function measure(tickets) {
  const surveyed = tickets.filter(hasSurvey);
  const luna = tickets.filter(isAnsweredByLuna).length;
  const happy = surveyed.filter(isHappy).length;
  return { total: tickets.length, luna, rate: tickets.length ? Math.round((luna / tickets.length) * 100) : null, other: tickets.length - luna, reply: medianReplySeconds(tickets), happy, unhappy: surveyed.length - happy };
}

/** Everything the results screens need for one period. */
export function summarize(all, days, now = new Date(), { compact } = {}) {
  const dates = all.filter((t) => t.created_at).map((t) => new Date(t.created_at));
  const oldest = dates.length ? new Date(Math.min(...dates)) : null;
  const end = shiftDays(midnight(now), 1);
  const from = windowStart(days, now);
  const tickets = inWindow(all, from);

  // The earlier period stops at the same time of day, so a half-finished today
  // is never compared with a complete day.
  const previousFrom = days ? shiftDays(from, -days) : null;
  const comparable = !!days && !!oldest && oldest <= shiftDays(previousFrom, 1);
  const earlier = comparable ? inWindow(all, previousFrom, shiftDays(now, -days)) : [];

  const { starts, unit } = edges(from || midnight(oldest || now), end, compact);
  const buckets = starts.map((start, i) => {
    const stop = starts[i + 1] || end;
    return {
      start, label: bucketLabel(start, stop, unit),
      ...measure(inWindow(tickets, start, stop)),
      previous: comparable ? measure(inWindow(earlier, shiftDays(start, -days), shiftDays(stop, -days))) : null,
    };
  });

  const outcomes = Object.keys(OUTCOMES).map((id) => ({ id, ...OUTCOMES[id], count: tickets.filter((t) => outcomeOf(t) === id).length }));

  const byIntent = new Map();
  tickets.forEach((t) => {
    if (!t.intent || t.intent === 'unknown') return;
    const row = byIntent.get(t.intent) || { intent: t.intent, count: 0, luna: 0 };
    row.count += 1;
    if (isAnsweredByLuna(t)) row.luna += 1;
    byIntent.set(t.intent, row);
  });
  if (comparable) byIntent.forEach((row) => { row.before = earlier.filter((t) => t.intent === row.intent).length; });

  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  tickets.forEach((t) => { if (t.created_at) hours[new Date(t.created_at).getHours()].count += 1; });

  return {
    days, unit, tickets, buckets, outcomes, hours,
    topics: [...byIntent.values()].sort((a, b) => b.count - a.count),
    now: computeTicketStats(tickets),
    before: comparable ? computeTicketStats(earlier) : null,
  };
}

/**
 * Conversations adding up through the day, against yesterday at the same time.
 * A store too quiet for that gets the shortest period worth reading instead.
 */
export function pulse(all, now = new Date()) {
  const today = midnight(now);
  const yesterday = shiftDays(today, -1);
  const day = inWindow(all, today);
  const last = inWindow(all, yesterday, today);
  const tally = (tickets) => ({ total: tickets.length, luna: tickets.filter(isAnsweredByLuna).length });

  if (day.length + last.length >= ENOUGH) {
    const until = (from, h) => new Date(from.getFullYear(), from.getMonth(), from.getDate(), h);
    const hour = now.getHours();
    return {
      today: true, nowIndex: hour,
      now: tally(day), before: tally(inWindow(last, yesterday, shiftDays(now, -1))),
      buckets: Array.from({ length: 24 }, (_, h) => ({
        start: until(today, h), label: h === hour ? 'Now' : `By ${hourLabel(h + 1)}`,
        ...(h > hour ? { total: null, luna: null } : tally(inWindow(day, today, until(today, h + 1)))),
        previous: tally(inWindow(last, yesterday, until(yesterday, h + 1))),
      })),
    };
  }

  const summary = summarize(all, bestRange(all, now), now);
  const sum = { total: 0, luna: 0 };
  const earlier = { total: 0, luna: 0 };
  const add = (to, from) => { to.total += from.total; to.luna += from.luna; return { ...to }; };
  return {
    today: false, days: summary.days, nowIndex: summary.buckets.length - 1,
    buckets: summary.buckets.map((b) => ({ start: b.start, label: b.label, ...add(sum, b), previous: b.previous && add(earlier, b.previous) })),
    now: sum, before: summary.before && { total: summary.before.total, luna: summary.before.answered },
  };
}

/** The busiest run of three hours, or null when there are too few conversations to call it a pattern. */
export function busiestHours(hours) {
  const total = hours.reduce((n, h) => n + h.count, 0);
  if (total < 20) return null;
  const sums = hours.slice(0, 22).map((_, i) => hours[i].count + hours[i + 1].count + hours[i + 2].count);
  const start = sums.indexOf(Math.max(...sums));
  return { start, end: start + 3, share: Math.round((sums[start] / total) * 100) };
}
export const hourLabel = (h) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;

/**
 * Change against the earlier period as { text, direction, tone }, or null when
 * there is nothing honest to compare. Small counts are shown as a difference:
 * going from 1 to 3 is "+2", not "+200%".
 */
export function change(now, before, { kind = 'count', better } = {}) {
  if (now == null || before == null) return null;
  const diff = now - before;
  const direction = Math.sign(diff);
  const tone = !better || !direction ? 'neutral' : (direction > 0) === (better === 'up') ? 'good' : 'bad';
  if (!direction) return { text: 'No change', direction, tone };
  const size = Math.abs(diff);
  if (kind === 'points') return { text: `${size} ${size === 1 ? 'pt' : 'pts'}`, direction, tone };
  if (kind === 'percent' || before >= ENOUGH) return { text: before ? `${Math.round((size / before) * 100)}%` : `${size}`, direction, tone };
  return { text: String(size), direction, tone };
}

/** Order requests Luna prepared in the period, grouped by what became of them. */
export function summarizeRequests(actions, days, typeOf, now = new Date()) {
  const rows = new Map();
  const refunded = {};
  inWindow(actions, windowStart(days, now)).forEach((a) => {
    const type = typeOf(a);
    const row = rows.get(type) || { type, total: 0, done: 0, waiting: 0, rejected: 0, failed: 0 };
    row.total += 1;
    row[{ executed: 'done', rejected: 'rejected', failed: 'failed' }[a.status] || 'waiting'] += 1;
    rows.set(type, row);
    const r = a.execution_result || {};
    if (type === 'refund' && a.status === 'executed' && Number(r.amount) > 0) {
      const currency = r.currency || 'USD';
      refunded[currency] = (refunded[currency] || 0) + Number(r.amount);
    }
  });
  return { rows: [...rows.values()].sort((a, b) => b.total - a.total), refunded: Object.entries(refunded) };
}
