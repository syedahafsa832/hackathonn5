import { useMemo, useState } from 'react';
import { bestRange, summarize } from '../utils/insights';

/**
 * The chosen period and its figures. Until someone chooses, it is the shortest
 * one worth reading. `canCompare` is false when the store's history doesn't
 * cover the earlier period; switching comparison off removes it everywhere.
 */
export function usePeriod(tickets, { compact = false } = {}) {
  const [picked, setPicked] = useState(null);
  const [comparing, setComparing] = useState(true);
  const days = picked ?? (tickets ? bestRange(tickets) : 30);
  const full = useMemo(() => (tickets ? summarize(tickets, days, new Date(), { compact }) : null), [tickets, days, compact]);
  const summary = useMemo(() => (full && !comparing
    ? { ...full, before: null, topics: full.topics.map(({ before, ...t }) => t), buckets: full.buckets.map((b) => ({ ...b, previous: null })) }
    : full), [full, comparing]);
  return { days, setDays: setPicked, summary, canCompare: !!full?.before, comparing, setComparing };
}
