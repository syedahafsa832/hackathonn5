// The four headline figures, defined once so Home and Results always agree.
import { formatDuration, plural } from '../utils/format';
import { change } from '../utils/insights';

export const SERIES = {
  total: { key: 'total', label: 'Conversations', color: 'var(--c-luna)', value: (b) => b.total },
  luna: { key: 'luna', label: 'Answered by Luna', color: 'var(--c-luna)', value: (b) => b.luna },
  other: { key: 'other', label: 'Not answered by Luna', color: 'var(--c-rest)', value: (b) => b.other },
  rate: { key: 'rate', label: 'Answered by Luna', color: 'var(--c-luna)', value: (b) => b.rate },
  reply: { key: 'reply', label: 'First reply', color: 'var(--c-luna)', value: (b) => b.reply },
  happy: { key: 'happy', label: 'Happy', color: 'var(--c-luna)', value: (b) => b.happy },
  unhappy: { key: 'unhappy', label: 'Not happy', color: 'var(--c-person)', value: (b) => b.unhappy },
};

export function headline({ now, before, days }) {
  const earlier = `in the ${days} days before`;
  return {
    answered: {
      label: 'Answered by Luna', value: now.answeredPct == null ? null : `${now.answeredPct}%`,
      delta: change(now.answeredPct, before?.answeredPct, { kind: 'points', better: 'up' }),
      before: before?.answeredPct != null ? `${before.answeredPct}%` : null,
      note: `${now.answered} of ${plural(now.total, 'conversation')}`,
      hint: before?.answeredPct != null ? `${before.answeredPct}% ${earlier}` : undefined,
    },
    total: {
      label: 'Conversations', value: now.total,
      delta: change(now.total, before?.total),
      note: before ? `${before.total} ${earlier}` : `${now.active} still active`,
      hint: before ? `${before.total} ${earlier}` : undefined,
    },
    reply: {
      label: 'Typical first reply', value: formatDuration(now.medianReplySeconds),
      delta: change(now.medianReplySeconds, before?.medianReplySeconds, { kind: 'percent', better: 'down' }),
      before: before ? formatDuration(before.medianReplySeconds) : null,
      note: before?.medianReplySeconds != null ? `${formatDuration(before.medianReplySeconds)} ${earlier}` : "Median of Luna's replies",
      hint: before?.medianReplySeconds != null ? `${formatDuration(before.medianReplySeconds)} ${earlier}` : undefined,
    },
    happy: {
      label: 'Happy customers', value: now.csatPct == null ? null : `${now.csatPct}%`,
      delta: change(now.csatPct, before?.csatPct, { kind: 'points', better: 'up' }),
      note: now.surveyed ? `From ${plural(now.surveyed, 'survey reply', 'survey replies')}` : 'No survey replies yet',
      hint: before?.csatPct != null ? `${before.csatPct}% ${earlier}` : undefined,
    },
  };
}
