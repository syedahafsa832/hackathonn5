import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import client from '../api/client';
import { bad, Button, Empty, ok, Page, QueryPanel, Result, Tabs, Tag, useConfirm } from '../components/ui';
import { formatAge } from '../utils/format';

const KIND = { customer_support: 'Customer support', unknown: 'Not sure', promotion: 'Promotion', newsletter: 'Newsletter', outreach: 'Sales outreach', spam: 'Spam', automation: 'Automated message' };
const ABOUT = {
  pending: "Luna couldn't tell whether these came from a customer. Move the real ones to your inbox.",
  auto_blocked: "Luna was confident these weren't from customers. If a customer's email is missing, look here.",
};

export default function QuarantineQueue() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('pending');
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const key = ['quarantine', 'list', tab];
  const query = useQuery({ queryKey: key, queryFn: async () => (await client.get('/api/v1/quarantine', { params: { status: tab, limit: 50 } })).data });

  const act = async (item, verb, done, fallback) => {
    setBusy(`${item.id}:${verb}`);
    setResult(null);
    try {
      await client.post(`/api/v1/quarantine/${item.id}/${verb}`);
      // The reply already tells us it left the list, so there's no need to
      // wait on (or fail because of) a second request.
      const count = tab === 'pending' ? 'pending' : 'blocked';
      queryClient.setQueryData(key, (d) => d && { ...d, items: d.items.filter((x) => x.id !== item.id), [count]: Math.max(0, (d[count] || 0) - 1) });
      queryClient.invalidateQueries({ queryKey: ['quarantine', 'count'] });
      if (verb === 'promote') queryClient.invalidateQueries({ queryKey: ['tickets'] });
      setResult(ok(done));
    } catch (err) {
      setResult(bad(err, fallback));
    } finally {
      setBusy(null);
    }
  };
  const promote = (item) => act(item, 'promote', `The email from ${item.sender_email} is now in your inbox.`, "That email wasn't moved. Please try again.");
  const discard = async (item) => {
    if (await confirm({ title: 'Discard this email?', body: `“${item.subject || 'No subject'}” from ${item.sender_email} won't reach your inbox. This can't be undone.`, action: 'Discard', danger: true })) act(item, 'discard', 'Email discarded.', "That email wasn't discarded. Please try again.");
  };

  return (
    <Page narrow title="Held emails" description={ABOUT[tab]}>
      <Tabs label="Held emails" value={tab} onChange={(t) => { setTab(t); setResult(null); }} items={[{ id: 'pending', label: 'To check', count: query.data?.pending || null }, { id: 'auto_blocked', label: 'Blocked', count: query.data?.blocked || null }]} />
      <div className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        <QueryPanel
          query={query}
          rows={4}
          errorTitle="Your held emails didn't load"
          isEmpty={(d) => !d.items?.length}
          empty={tab === 'pending' ? <Empty title="Nothing to check">Emails Luna isn't sure about will wait here for you.</Empty> : <Empty title="Nothing blocked recently">Marketing and automated emails Luna blocks are listed here.</Empty>}
        >
          {(d) => d.items.map((item) => (
            <article key={item.id} className="approval">
              <div className="grow stack-sm">
                <div className="spread" style={{ alignItems: 'flex-start' }}>
                  <div className="grow"><h3>{item.subject || 'No subject'}</h3><div className="small muted" style={{ overflowWrap: 'anywhere' }}>{item.sender_email}, {formatAge(item.created_at)}</div></div>
                  <Tag>{KIND[item.ai_classification] || item.ai_classification?.replaceAll('_', ' ') || 'Not sure'}{item.ai_confidence != null && `, ${Math.round(item.ai_confidence * 100)}% sure`}</Tag>
                </div>
                {item.body_preview && <p className="pre clamp">{item.body_preview}</p>}
                <div className="row">
                  <Button size="sm" variant={tab === 'pending' ? 'primary' : 'secondary'} disabled={!!busy} loading={busy === `${item.id}:promote`} onClick={() => promote(item)}>Move to inbox</Button>
                  {tab === 'pending' && <Button size="sm" variant="ghost" disabled={!!busy} loading={busy === `${item.id}:discard`} onClick={() => discard(item)}>Discard</Button>}
                </div>
              </div>
            </article>
          ))}
        </QueryPanel>
      </div>
      {confirmDialog}
    </Page>
  );
}
