// Shared ticket vocabulary. Every screen reads status wording, grouping and
// metrics from here so the inbox, dashboard and navigation can't disagree.

export const TICKET_STATUS = {
  open: { label: 'Open', tone: 'info' },
  pending: { label: 'Open', tone: 'info' },
  processing: { label: 'Luna is working', tone: 'info' },
  ai_retry_pending: { label: 'Retrying soon', tone: 'info' },
  ai_suggested: { label: 'Draft ready', tone: 'warning' },
  auto_resolved: { label: 'Answered by Luna', tone: 'success' },
  auto_resolved_review: { label: 'Needs review', tone: 'warning' },
  review_needed: { label: 'Needs review', tone: 'warning' },
  requires_human: { label: 'Needs a person', tone: 'warning' },
  escalated: { label: 'Escalated', tone: 'warning' },
  human_managing: { label: 'With your team', tone: 'neutral' },
  resolved: { label: 'Resolved', tone: 'neutral' },
  closed: { label: 'Closed', tone: 'neutral' },
};

export const statusInfo = (status) =>
  TICKET_STATUS[status] || { label: status ? humanize(status) : 'Open', tone: 'neutral' };

const ATTENTION = ['escalated', 'human_managing', 'requires_human', 'auto_resolved_review', 'review_needed', 'ai_suggested'];
const CLOSED = ['resolved', 'closed'];

// One of: attention | progress | luna | closed
export function ticketGroup(t) {
  if (ATTENTION.includes(t.status)) return 'attention';
  if (CLOSED.includes(t.status)) return 'closed';
  if (t.status === 'auto_resolved') return 'luna';
  return 'progress';
}

// last_customer_message_at is when the customer actually last wrote in;
// updated_at moves on any internal write and is only a fallback for old rows.
export const lastCustomerActivity = (t) => t.last_customer_message_at || t.updated_at || t.created_at;

export const customerName = (t) => t?.customer_name || t?.customer_email || t?.sender_id || 'Unknown customer';

export function humanize(value) {
  const text = String(value || '').replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ACTIVE = ['open', 'processing', 'human_managing', 'escalated', 'auto_resolved_review', 'review_needed'];
const DAY = 24 * 60 * 60 * 1000;

// Luna answered = Luna's email was sent, even if a financial action on the
// same conversation still went to a person.
export const isAnsweredByLuna = (t) =>
  t.email_sent === true || ['auto_resolved', 'auto_resolved_review'].includes(t.status);

function median(sorted) {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

// Percentages are null (not 0) when there is nothing to measure: "0%" and
// "no data yet" are different facts. `days` limits to conversations created
// in that window; omit it for all time.
export function computeTicketStats(allTickets, days) {
  const since = days ? Date.now() - days * DAY : null;
  const tickets = since
    ? allTickets.filter((t) => t.created_at && new Date(t.created_at).getTime() >= since)
    : allTickets;
  const answered = tickets.filter(isAnsweredByLuna);

  // Median, not mean: a provider outage that recovers hours later would
  // otherwise let one or two outliers define the number.
  const replySeconds = answered
    .filter((t) => t.first_response_at && t.created_at)
    .map((t) => (new Date(t.first_response_at) - new Date(t.created_at)) / 1000)
    .filter((s) => Number.isFinite(s) && s >= 0)
    .sort((a, b) => a - b);

  // Out of customers who answered. Counting silence as unhappy would mislead.
  const surveyed = tickets.filter((t) => t.csat_sent && (t.csat_response || '').trim());
  const happy = surveyed.filter((t) => t.csat_response.toUpperCase().trim() === 'YES');
  const scored = tickets
    .map((t) => t.confidence_score)
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100);

  const intents = {};
  tickets.forEach((t) => {
    if (t.intent && t.intent !== 'unknown') intents[t.intent] = (intents[t.intent] || 0) + 1;
  });

  return {
    total: tickets.length,
    active: tickets.filter((t) => !t.status || ACTIVE.includes(t.status)).length,
    escalated: tickets.filter((t) => t.status === 'escalated').length,
    resolved: tickets.filter((t) => CLOSED.includes(t.status)).length,
    answered: answered.length,
    answeredPct: tickets.length ? Math.round((answered.length / tickets.length) * 100) : null,
    medianReplySeconds: median(replySeconds),
    surveyed: surveyed.length,
    csatPct: surveyed.length ? Math.round((happy.length / surveyed.length) * 100) : null,
    confidencePct: scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null,
    topIntents: Object.entries(intents)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([intent, count]) => ({ intent, count })),
  };
}

// Conversations per local calendar day, oldest first.
export function dailyVolume(tickets, days) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const buckets = Array.from({ length: days }, (_, i) => {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    return { date, luna: 0, other: 0 };
  });
  const index = new Map(buckets.map((b, i) => [b.date.toDateString(), i]));
  tickets.forEach((t) => {
    const i = t.created_at ? index.get(new Date(t.created_at).toDateString()) : undefined;
    if (i !== undefined) buckets[i][isAnsweredByLuna(t) ? 'luna' : 'other'] += 1;
  });
  return buckets;
}
