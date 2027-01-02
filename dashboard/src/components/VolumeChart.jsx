import { useState } from 'react';

const COLORS = { luna: '#0891B2', other: '#D97706' };
const label = (date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Conversations per day, split by whether Luna answered. Hover, focus or the table give exact values. */
export default function VolumeChart({ data }) {
  const [active, setActive] = useState(null);
  const max = Math.max(1, ...data.map((d) => d.luna + d.other));
  const point = active != null ? data[active] : null;
  const side = active > data.length / 2 ? { right: `${100 - (active / data.length) * 100}%` } : { left: `${((active + 1) / data.length) * 100}%` };

  return (
    <div>
      <div className="spread" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="chart-legend">
          <span style={{ '--c': COLORS.luna }}>Answered by Luna</span>
          <span style={{ '--c': COLORS.other }}>Not answered by Luna</span>
        </div>
        <span className="small muted">Busiest day: {max === 1 && !data.some((d) => d.luna + d.other) ? 0 : max}</span>
      </div>
      <div className="chart" onMouseLeave={() => setActive(null)}>
        {data.map((d, i) => (
          <div
            key={d.date.toISOString()}
            className="chart-col"
            tabIndex={0}
            role="img"
            aria-label={`${label(d.date)}: ${d.luna} answered by Luna, ${d.other} not answered by Luna`}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          >
            {d.other > 0 && <i style={{ height: `${(d.other / max) * 94}%`, background: COLORS.other }} />}
            {d.luna > 0 && <i style={{ height: `${(d.luna / max) * 94}%`, background: COLORS.luna }} />}
          </div>
        ))}
        {point && (
          <div className="chart-tip" style={side}>
            <div className="muted">{label(point.date)}</div>
            <div><strong>{point.luna}</strong> answered by Luna</div>
            <div><strong>{point.other}</strong> not answered by Luna</div>
          </div>
        )}
      </div>
      <div className="chart-axis"><span>{label(data[0].date)}</span><span>{label(data[Math.floor(data.length / 2)].date)}</span><span>Today</span></div>
      <details className="small" style={{ marginTop: 10 }}>
        <summary className="muted" style={{ cursor: 'pointer' }}>View as a table</summary>
        <div className="table-scroll" style={{ maxHeight: 260, marginTop: 8 }}>
          <table className="table">
            <thead><tr><th>Day</th><th>Answered by Luna</th><th>Not answered by Luna</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.date.toISOString()}><td>{label(d.date)}</td><td className="num">{d.luna}</td><td className="num">{d.other}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
