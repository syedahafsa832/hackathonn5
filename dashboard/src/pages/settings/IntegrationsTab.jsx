import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import client from '../../api/client';
import { bad, Button, Field, ok, Result, Section, Status, useConfirm } from '../../components/ui';
import { Loaded } from './shared';

const CARRIERS = ['TCS', 'Leopards', 'Trax', 'BlueEx', 'PostEx', 'M&P / MNP', 'Speedex', 'Swyft', 'Call Courier', 'DHL', 'FedEx'];

export default function IntegrationsTab() {
  const query = useQuery({ queryKey: ['aftership'], queryFn: async () => (await client.get('/api/v1/settings/aftership')).data });
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [confirm, confirmDialog] = useConfirm();

  const run = async (work, success, fallback) => {
    setSaving(true);
    setResult(null);
    try { await work(); await query.refetch(); setResult(ok(success)); } catch (err) { setResult(bad(err, fallback)); } finally { setSaving(false); }
  };
  const save = (e) => {
    e.preventDefault();
    run(async () => { await client.post('/api/v1/settings/aftership', { aftership_api_key: key.trim() }); setKey(''); }, 'AfterShip is connected. Luna now gives live delivery updates.', "That key wasn't saved. Check it and try again.");
  };
  const remove = async () => {
    if (!(await confirm({ title: 'Remove your AfterShip key?', body: 'Luna will share plain tracking links instead of live updates.', action: 'Remove key', danger: true }))) return;
    run(() => client.delete('/api/v1/settings/aftership'), 'AfterShip key removed.', "The key wasn't removed. Please try again.");
  };

  return (
    <Section title="Delivery tracking" description="With AfterShip, Luna can tell customers where a parcel is and when it should arrive, instead of sharing a tracking link.">
      <div className="stack">
        <Loaded query={query} title="We couldn't check delivery tracking" rows={1}>
          {(s) => (
            <div className="panel panel-pad stack">
              {s?.platform_managed ? <Status tone="success">Live tracking is on. There's nothing to set up.</Status>
                : s?.connected ? <div className="spread"><Status tone="success">Connected{s.key_preview && `, key ending ${s.key_preview}`}</Status><Button size="sm" variant="danger" onClick={remove} loading={saving}>Remove key</Button></div>
                  : (
                    <form className="stack-sm" onSubmit={save}>
                      <Field label="AfterShip API key" hint={<>Create one in <a href="https://admin.aftership.com/apps/api" target="_blank" rel="noreferrer">AfterShip, under Apps, then API</a>. Their free plan covers 100 trackings a month.</>}><input className="input" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
                      <div><Button variant="primary" type="submit" loading={saving} disabled={!key.trim()}>Connect AfterShip</Button></div>
                    </form>
                  )}
              <p className="small muted">Works with {CARRIERS.join(', ')} and more than 1,100 other carriers.</p>
            </div>
          )}
        </Loaded>
        <Result value={result} onDismiss={() => setResult(null)} />
      </div>
      {confirmDialog}
    </Section>
  );
}
