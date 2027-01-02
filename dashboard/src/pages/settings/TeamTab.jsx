import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import client from '../../api/client';
import Avatar from '../../components/Avatar';
import { bad, Button, Field, ok, Result, Section, Status, useConfirm } from '../../components/ui';
import { Loaded, useAccount } from './shared';

const ROLES = { admin: 'Admin', team_member: 'Team member', viewer: 'Viewer' };

export default function TeamTab() {
  const members = useQuery({ queryKey: ['team'], queryFn: async () => (await client.get('/api/v1/team/members')).data?.members || [] });
  const { data: me } = useAccount();
  const isAdmin = me?.team_role === 'admin';
  const [form, setForm] = useState({ email: '', role: 'team_member' });
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [confirm, confirmDialog] = useConfirm();

  const run = async (name, work, success, fallback) => {
    setBusy(name);
    setResult(null);
    try { await work(); setResult(ok(success)); members.refetch(); } catch (err) { setResult(bad(err, fallback)); } finally { setBusy(''); }
  };
  const invite = (e) => {
    e.preventDefault();
    run('invite', async () => { await client.post('/api/v1/team/invite', form); setForm({ ...form, email: '' }); }, `Invite sent to ${form.email}.`, "Your invite wasn't sent. Please try again.");
  };
  const revoke = async (m) => {
    if (!(await confirm({ title: `Remove ${m.full_name || m.email}?`, body: 'They will lose access to this account straight away.', action: 'Remove access', danger: true }))) return;
    run(m.id, () => client.post(`/api/v1/team/members/${m.id}/revoke`), `${m.email} no longer has access.`, "Their access wasn't removed. Please try again.");
  };

  return (
    <Section title="Team" description="People who can see conversations and help customers.">
      <div className="stack">
        {isAdmin && (
          <form className="panel panel-pad row" style={{ alignItems: 'flex-end', gap: 12 }} onSubmit={invite}>
            <Field className="grow" label="Invite by email"><input className="input" type="email" required placeholder="teammate@company.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} style={{ minWidth: 180 }} /></Field>
            <Field label="Role"><select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{Object.entries(ROLES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
            <Button variant="primary" type="submit" loading={busy === 'invite'}>Send invite</Button>
          </form>
        )}
        <Result value={result} onDismiss={() => setResult(null)} />
        <Loaded query={members} title="Your team didn't load">
          {(list) => (
            <div className="panel list">
              {list.length === 0 && <div className="muted">It's just you so far.</div>}
              {list.map((m) => (
                <div key={m.id} className="is-wrap">
                  <Avatar name={m.full_name || m.email} />
                  <div className="grow"><div className="list-title">{m.full_name || m.email}</div><div className="list-sub">{m.full_name ? `${m.email}, ` : ''}{ROLES[m.role] || m.role}</div></div>
                  <Status tone={m.status === 'active' ? 'success' : 'warning'}>{m.status === 'active' ? 'Active' : 'Invited'}</Status>
                  {isAdmin && m.email !== me.email && <Button size="sm" variant="ghost" onClick={() => revoke(m)} loading={busy === m.id}>Remove</Button>}
                </div>
              ))}
            </div>
          )}
        </Loaded>
      </div>
      {confirmDialog}
    </Section>
  );
}
