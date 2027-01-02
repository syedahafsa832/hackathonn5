// Plain-Node test (no test framework configured in this project) — run with:
//   node src/utils/insights.test.js
import assert from 'node:assert/strict';
import { bestRange, busiestHours, change, outcomeOf, pulse, summarize, summarizeRequests } from './insights.js';

const NOW = new Date(2027, 0, 2, 15, 0);
const ago = (days, hour = 12) => new Date(2027, 0, 2 - days, hour).toISOString();
const ticket = (days, extra = {}) => ({ id: `${days}-${Math.random()}`, status: 'auto_resolved', created_at: ago(days), ...extra });

// A quiet recent month falls back to a longer period instead of looking empty.
assert.equal(bestRange([ticket(1), ...[40, 45, 50, 55].map((d) => ticket(d))], NOW), 90);
assert.equal(bestRange([1, 2, 3, 4, 5].map((d) => ticket(d)), NOW), 30);
assert.equal(bestRange([ticket(200)], NOW), 0);

// No comparison unless history covers the whole earlier period.
assert.equal(summarize([ticket(1), ticket(40)], 30, NOW).before, null);
const compared = summarize([ticket(1), ticket(2), ticket(35), ticket(70)], 30, NOW);
assert.equal(compared.now.total, 2);
assert.equal(compared.before.total, 1);
assert.equal(summarize([ticket(1), ticket(70)], 0, NOW).before, null);

// The earlier period stops at the same time of day as now.
const late = summarize([ticket(0, { created_at: ago(0, 9) }), ticket(7, { created_at: ago(7, 20) }), ticket(7, { created_at: ago(7, 9) }), ticket(60)], 7, NOW);
assert.equal(late.before.total, 1);

// Buckets and outcomes always add up to the total, whatever the unit.
const mixed = [ticket(0), ticket(3, { status: 'escalated' }), ticket(20, { status: 'closed' }), ticket(85, { status: 'open' }), ticket(89), ticket(300)];
for (const [days, unit, count] of [[7, 'day', 7], [30, 'day', 30], [90, 'week', 13], [0, 'month', 11]]) {
  const s = summarize(mixed, days, NOW);
  assert.equal(s.unit, unit);
  assert.equal(s.buckets.length, count);
  assert.equal(s.buckets.reduce((n, b) => n + b.total, 0), s.now.total);
  assert.equal(s.outcomes.reduce((n, o) => n + o.count, 0), s.now.total);
}

// An escalated conversation Luna did reply to counts as answered, matching the headline figure.
assert.equal(outcomeOf({ status: 'escalated', email_sent: true }), 'luna');
assert.equal(outcomeOf({ status: 'escalated' }), 'person');

// An empty store produces empty figures, not a crash.
assert.equal(summarize([], 0, NOW).now.answeredPct, null);

// Small counts are a difference, larger ones a percentage.
assert.equal(change(3, 1).text, '2');
assert.equal(change(12, 10).text, '20%');
assert.equal(change(40, 60, { better: 'down' }).tone, 'good');
assert.equal(change(80, 76, { kind: 'points', better: 'up' }).text, '4 pts');
assert.equal(change(5, null), null);

assert.equal(busiestHours(summarize(mixed, 0, NOW).hours), null);

// A busy store compares today with yesterday at the same time of day.
const busy = pulse([ticket(0, { created_at: ago(0, 9) }), ticket(0, { created_at: ago(0, 14), status: 'open' }), ...[8, 10, 20].map((h) => ticket(1, { created_at: ago(1, h) }))], NOW);
assert.equal(busy.today, true);
assert.deepEqual(busy.now, { total: 2, luna: 1 });
assert.deepEqual(busy.before, { total: 2, luna: 2 });
assert.equal(busy.buckets[15].total, 2);
assert.equal(busy.buckets[16].total, null); // the future is not zero
assert.equal(busy.buckets[23].previous.total, 3);

// A quiet one falls back to a longer period that still adds up.
const quiet = pulse([1, 40, 45, 50, 55].map((d) => ticket(d)), NOW);
assert.equal(quiet.today, false);
assert.equal(quiet.days, 90);
assert.equal(quiet.buckets.at(-1).total, 5);
assert.equal(pulse([], NOW).now.total, 0);

// Grouping a month into fewer points loses nothing.
const grouped = summarize(mixed, 30, NOW, { compact: true });
assert.equal(grouped.buckets.length, 10);
assert.equal(grouped.buckets.reduce((n, b) => n + b.total, 0), grouped.now.total);

const requests = summarizeRequests([
  { action_type: 'refund', status: 'executed', created_at: ago(1), execution_result: { amount: 20, currency: 'USD' } },
  { action_type: 'refund', status: 'awaiting_manual_step', created_at: ago(2) },
  { action_type: 'refund', status: 'executed', created_at: ago(50), execution_result: { amount: 99, currency: 'USD' } },
], 30, (a) => a.action_type, NOW);
assert.deepEqual(requests.rows[0], { type: 'refund', total: 2, done: 1, waiting: 1, rejected: 0, failed: 0 });
assert.deepEqual(requests.refunded, [['USD', 20]]);

console.log('insights: all tests passed');
