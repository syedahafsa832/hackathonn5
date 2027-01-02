import { RANGES, rangeText } from '../utils/insights';
import { Picker } from './ui';

/** "Last 30 days compared to Previous period". Comparison is only offered when there is history for it. */
export default function PeriodControls({ period }) {
  const { days, setDays, canCompare, comparing, setComparing } = period;
  return (
    <div className="controls">
      <Picker label="Time period" items={RANGES.map((r) => ({ id: r.id, label: rangeText(r.id) }))} value={days} onChange={setDays} />
      {canCompare && <><span className="muted">compared to</span><Picker label="Comparison" items={[{ id: 'previous', label: 'Previous period' }, { id: 'none', label: 'No comparison' }]} value={comparing ? 'previous' : 'none'} onChange={(id) => setComparing(id === 'previous')} /></>}
    </div>
  );
}
