import { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { formatDuration } from '../utils/format';

/** Whole-number axis steps that suit the data, at most four of them. */
function countTicks(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => max / s <= 4) || Math.ceil(max / 4);
  const top = Math.max(1, Math.ceil(max / step)) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}
function durationTicks(max) {
  const step = [5, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200, 14400, 21600, 43200, 86400].find((s) => max / s <= 4) || Math.ceil(max / 4 / 86400) * 86400;
  const top = Math.max(1, Math.ceil(max / step)) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

// One reply that took an hour would flatten a month of one-minute replies. When
// a few values dwarf the rest, scale to the rest; the chart labels what it cuts.
function typicalPeak(values) {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  const peak = sorted.at(-1) ?? 0;
  const usual = sorted[Math.floor((sorted.length - 1) * 0.85)] ?? 0;
  return sorted.length >= 5 && peak > usual * 5 ? usual * 1.5 : peak;
}

// Splits a series into runs, so a day with nothing to measure is a gap and
// never a line drawn through zero.
function runs(values) {
  const out = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const last = out.at(-1);
    if (last && last.at(-1)[0] === i - 1) last.push([i, v]); else out.push([[i, v]]);
  });
  return out;
}

const KINDS = {
  count: { ticks: (values) => countTicks(Math.max(0, ...values)), tick: (t) => t, format: (v) => v ?? 'None' },
  duration: { ticks: (values) => durationTicks(typicalPeak(values)), tick: (t) => (t ? formatDuration(t) : '0'), format: (v) => (v == null ? 'None' : formatDuration(v)) },
  percent: { ticks: () => [0, 50, 100], tick: (t) => `${t}%`, format: (v) => (v == null ? 'None' : `${v}%`) },
};

const dayLabel = (b) => b.start.toLocaleDateString('en-US', b.label.length > 7 && !b.label.includes(' to ') ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' });

// Enough dates to read the axis, always including both ends.
function axisMarks(buckets, most) {
  const n = buckets.length;
  const slots = Math.min(n, n <= 7 ? n : most);
  return (slots === 1 ? [0] : Array.from({ length: slots }, (_, i) => Math.round((i * (n - 1)) / (slots - 1)))).map((i) => ({ i, text: dayLabel(buckets[i]) }));
}

/**
 * One chart, one axis. `series` are [{ key, label, color, value(bucket) }].
 * `columns` stacks them; `line` draws the first, with `compare` as the quiet
 * line behind it. Pointer, arrow keys and the table all give exact values.
 * With `table={false}` the table is kept for screen readers only.
 */
export function TrendChart({ buckets, series, type = 'columns', compare, kind = 'count', height = 210, label, legend = true, rules = 'values', marks, dates = 5, endAt, table = true }) {
  const [active, setActive] = useState(null);
  const plot = useRef(null);
  const tipId = useId();
  const n = buckets.length;
  const all = compare ? [...series, compare] : series;
  const { format, tick, ticks: scale } = KINDS[kind];
  const ticks = scale(buckets.flatMap((b) => (type === 'columns' ? [series.reduce((t, s) => t + (s.value(b) || 0), 0)] : all.map((s) => s.value(b) || 0))));
  const top = ticks.at(-1);
  const x = (i) => ((i + 0.5) / n) * 100;
  const y = (v) => Math.max(0, 100 - (v / top) * 100);
  const lead = series[0];
  const cut = kind === 'duration' ? buckets.map((b, i) => [i, lead.value(b)]).filter(([, v]) => v > top) : [];
  const upright = rules === 'time';

  const point = active != null ? buckets[active] : null;
  const onMove = (e) => {
    const box = plot.current.getBoundingClientRect();
    setActive(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * n))));
  };
  const onKeyDown = (e) => {
    const next = { ArrowRight: (active ?? -1) + 1, ArrowLeft: (active ?? n) - 1, Home: 0, End: n - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    setActive(Math.min(n - 1, Math.max(0, next)));
  };
  const path = (run) => run.map(([at, v]) => `${x(at)},${y(v)}`).join(' ');
  const axis = marks || axisMarks(buckets, dates);
  const rows = (
    <table className="table">
      <thead><tr><th>Date</th>{all.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
      <tbody>{[...buckets].reverse().map((b) => <tr key={b.start.toISOString()}><td>{b.label}</td>{all.map((s) => <td key={s.key} className="num">{format(s.value(b))}</td>)}</tr>)}</tbody>
    </table>
  );

  return (
    <figure className="trend" style={{ '--h': `${height}px` }}>
      {legend && all.length > 1 && <Legend items={all} line={type === 'line'} />}
      <div className={`trend-frame${upright ? ' is-upright' : ''}`}>
        {upright ? <div className="trend-rules" aria-hidden>{buckets.map((_, i) => <i key={i} />)}</div>
          : (
            <>
              <div className="trend-lines" aria-hidden>{ticks.map((t) => <i key={t} style={{ top: `${y(t)}%` }}><span>{tick(t)}</span></i>)}</div>
              <div className="trend-gutter" aria-hidden>{ticks.map((t) => <span key={t}>{tick(t)}</span>)}</div>
            </>
          )}
        <div
          ref={plot}
          className="trend-plot"
          tabIndex={0}
          role="group"
          aria-label={`${label}. Use the arrow keys to read each value.`}
          aria-describedby={point ? tipId : undefined}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          {type === 'columns' ? (
            <div className="trend-columns">
              {buckets.map((b, i) => (
                <span key={i} className={active != null && active !== i ? 'is-dim' : undefined}>
                  {[...series].reverse().map((s) => s.value(b) > 0 && <i key={s.key} style={{ height: `${(s.value(b) / top) * 100}%`, background: s.color }} />)}
                </span>
              ))}
            </div>
          ) : (
            <>
              {point && <i className="trend-cross" style={{ left: `${x(active)}%` }} />}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
                {compare && runs(buckets.map(compare.value)).map((r, i) => <polyline key={i} points={path(r)} stroke={compare.color} strokeWidth="1.25" />)}
                {runs(buckets.map(lead.value)).map((r, i) => <polyline key={i} points={path(r)} stroke={lead.color} strokeWidth="2" />)}
              </svg>
              {cut.map(([i, v]) => <span key={i} className="trend-cut" style={{ left: `${x(i)}%` }}>↑ {format(v)}</span>)}
              {/* A lone value has no line to sit on, so it gets a dot of its own. */}
              {runs(buckets.map(lead.value)).filter((r) => r.length === 1).map(([[at, v]]) => <b key={at} className="trend-dot" style={{ left: `${x(at)}%`, top: `${y(v)}%`, background: lead.color }} />)}
              {endAt != null && !point && <b className="trend-dot" style={{ left: `${x(endAt)}%`, top: `${y(lead.value(buckets[endAt]))}%`, background: lead.color }} />}
              {point && all.map((s) => s.value(point) != null && <b key={s.key} className="trend-dot" style={{ left: `${x(active)}%`, top: `${y(s.value(point))}%`, background: s.color }} />)}
            </>
          )}
          {point && (
            <div id={tipId} role="status" className="trend-tip" style={active >= n / 2 ? { right: `${100 - (active / n) * 100}%` } : { left: `${((active + 1) / n) * 100}%` }}>
              <div className="muted">{point.label}</div>
              {all.filter((s) => s.value(point) !== null || !upright).map((s) => <div key={s.key} className="trend-tip-row"><i style={{ background: s.color }} /><span>{s.label}</span><strong className="num">{format(s.value(point))}</strong></div>)}
            </div>
          )}
        </div>
        <div className="trend-axis" aria-hidden>
          {axis.map(({ i, text, strong }, k) => <span key={i} style={{ left: `${x(i)}%` }} className={[strong && 'is-now', (n > 7 || upright) && (i === 0 ? 'is-first' : k === axis.length - 1 && i === n - 1 ? 'is-last' : '')].filter(Boolean).join(' ') || undefined}>{text}</span>)}
        </div>
      </div>
      {table
        ? <details className="trend-table"><summary>View as a table</summary><div className="table-scroll" tabIndex={0} role="region" aria-label={`${label}, table`}>{rows}</div></details>
        : <div className="sr-only">{rows}</div>}
    </figure>
  );
}

/** Names each series. Given a `total`, it carries the figure too. */
export function Legend({ items, line }) {
  return (
    <div className={`legend${line ? ' is-line' : ''}`}>
      {items.map((s) => <span key={s.key}><i style={{ background: s.color }} /><span>{s.label}{s.total !== undefined && <strong className="num">{s.total ?? 'No data'}</strong>}</span></span>)}
    </div>
  );
}

/** Change against the earlier period. The arrow gives direction; colour only says whether that is good. */
export function Delta({ value, hint }) {
  if (!value) return null;
  const Icon = value.direction > 0 ? ArrowUp : value.direction < 0 ? ArrowDown : Minus;
  const word = value.direction > 0 ? 'Up' : value.direction < 0 ? 'Down' : '';
  return (
    <span className={`delta is-${value.tone}`} title={hint}>
      <Icon size={12} strokeWidth={2.5} aria-hidden /><span className="sr-only">{word} </span>{value.text}{hint && <span className="sr-only">, {hint}</span>}
    </span>
  );
}

/** Parts of a whole, drawn as one bar. */
export function ShareBar({ items, label, size = 12 }) {
  const total = items.reduce((n, i) => n + i.count, 0);
  if (!total) return null;
  return (
    <div className="share" style={{ height: size }} role="img" aria-label={`${label}: ${items.filter((i) => i.count).map((i) => `${i.label} ${i.count}`).join(', ')}`}>
      {items.filter((i) => i.count > 0).map((i) => <i key={i.id} title={`${i.label}: ${i.count}`} style={{ flexGrow: i.count, background: i.color }} />)}
    </div>
  );
}
