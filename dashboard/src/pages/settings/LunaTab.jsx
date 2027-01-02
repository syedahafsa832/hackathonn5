import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import client from '../../api/client';
import { bad, Notice, ok, Result, Section } from '../../components/ui';
import { useAiMode, useTickets } from '../../hooks/useApi';
import { confidencePercent } from '../../utils/tickets';
import { Loaded, useAccount } from './shared';

const MODES = [
  { id: 'supervised', label: 'You approve every reply', text: 'Luna writes drafts. Nothing reaches a customer until you send it.' },
  { id: 'autopilot', label: 'Luna replies on her own', text: "She sends a reply when she's sure enough, and leaves the rest for you." },
];

export default function LunaTab({ brand }) {
  const queryClient = useQueryClient();
  // Always asked for with this store's id. Without one the server answers for
  // a shared default store, which would show and change the wrong setting.
  const mode = useAiMode(brand.id);
  const account = useAccount();
  const [saving, setSaving] = useState(null);
  const [result, setResult] = useState(null);

  const change = async (id) => {
    if (saving || id === mode.data) return;
    setSaving(id);
    setResult(null);
    try {
      await client.patch('/api/ai-mode', { mode: id, store_id: brand.id });
      queryClient.setQueryData(['ai-mode', brand.id], id);
      setResult(ok(id === 'autopilot' ? 'Luna now replies on her own.' : 'You now approve every reply.'));
    } catch (err) {
      setResult(bad(err, "That wasn't changed. Please try again."));
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      <Section title="Who sends the replies" description="Refunds and cancellations wait for your approval, unless you have turned on automation for them.">
        <div className="stack">
          <Loaded query={mode} title="We couldn't check how Luna is set up" rows={2}>
            {(current) => (
              <>
                {!MODES.some((m) => m.id === (saving || current)) && <Notice tone="info">Luna is paused and not working on customer messages. Choose how she should start.</Notice>}
                <div className="choice-grid" role="radiogroup" aria-label="Who sends the replies">
                  {MODES.map((m) => (
                    <label key={m.id} className={`choice${(saving || current) === m.id ? ' is-on' : ''}`}>
                      <input type="radio" name="ai-mode" checked={(saving || current) === m.id} disabled={!!saving} onChange={() => change(m.id)} />
                      <span><strong>{m.label}</strong><span className="small muted" style={{ display: 'block' }}>{m.text}</span></span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </Loaded>
          <Result value={result} onDismiss={() => setResult(null)} />
        </div>
      </Section>
      <Section title="How sure Luna must be" description="When she replies on her own, she only sends above this level. Higher means fewer automatic replies and more for you to check.">
        <Loaded query={account} title="This setting didn't load" rows={1}>{(a) => <Threshold initial={a.confidence_threshold ?? 80} />}</Loaded>
      </Section>
    </>
  );
}

const scoresOf = (tickets) => tickets.map(confidencePercent).filter((n) => n != null);
const LEVELS = [70, 75, 80, 85, 90, 95];

function Threshold({ initial }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);
  const [result, setResult] = useState(null);
  const { data: scores } = useTickets({ select: scoresOf });
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (next) => {
    setValue(next);
    setResult(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        await client.patch('/api/v1/settings/account', { confidence_threshold: next });
        queryClient.setQueryData(['account'], (a) => a && { ...a, confidence_threshold: next });
        setResult(ok(`Saved. Luna sends on her own at ${next}% or above.`));
      } catch (err) {
        setResult(bad(err, "That wasn't saved. Please try again."));
      }
    }, 500);
  };
  return (
    <div className="stack">
      <div className="panel panel-pad threshold">
        <strong className="num">{value}%</strong>
        <div>
          <input type="range" aria-label="How sure Luna must be" aria-valuetext={`${value}%`} min={70} max={95} step={5} value={value} onChange={(e) => change(Number(e.target.value))} />
          <div className="threshold-scale small muted num" aria-hidden>{LEVELS.map((n) => <span key={n}>{n}%</span>)}</div>
        </div>
        {scores?.length > 0 && <p className="small">Luna was at least {value}% sure in <strong>{scores.filter((s) => s >= value).length} of {scores.length}</strong> conversations so far.</p>}
      </div>
      <Result value={result} onDismiss={() => setResult(null)} />
    </div>
  );
}
