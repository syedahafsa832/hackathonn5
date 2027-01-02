import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import client from '../api/client';
import Avatar from '../components/Avatar';
import { bad, Button, Field, LoadError, ok, Page, Result, Section, SkeletonRows, Tag } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useUsage } from '../hooks/useApi';

const ROLES = { admin: 'Admin', team_member: 'Team member', viewer: 'Viewer' };

export default function Profile() {
  const account = useQuery({
    queryKey: ['account'],
    queryFn: async () => (await client.get('/api/v1/settings/account')).data,
  });
  const { data: usage } = useUsage();

  return (
    <Page narrow title="Profile" description="Your account details and password.">
      {account.data ? (
        <>
          <Details settings={account.data.settings || {}} role={account.data.team_role || 'admin'} planLabel={usage?.plan_label} />
          <ChangePassword />
        </>
      ) : (
        <div className="panel">
          {account.error ? <LoadError error={account.error} onRetry={account.refetch} retrying={account.isFetching} /> : <SkeletonRows rows={3} />}
        </div>
      )}
    </Page>
  );
}

function Details({ settings, role, planLabel }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(settings.company_name || '');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const canEdit = role === 'admin';

  useEffect(() => setName(settings.company_name || ''), [settings.company_name]);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      await client.put('/api/v1/settings/account', { company_name: name });
      setResult(ok('Saved.'));
      ['account', 'me'].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
    } catch (err) {
      setResult(bad(err, "Your changes weren't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="Account">
      <form className="panel" onSubmit={save}>
        <div className="panel-pad stack">
          <div className="row" style={{ gap: 14 }}>
            <Avatar name={settings.company_name} email={settings.email} size={44} />
            <div>
              <div className="row"><strong>{settings.company_name || 'Unnamed account'}</strong>{planLabel && <Tag>{planLabel}</Tag>}{!canEdit && <Tag>{ROLES[role] || role}</Tag>}</div>
              <div className="small muted">{settings.email}</div>
            </div>
          </div>
          <div className="form-grid">
            <Field label="Name" hint={canEdit ? undefined : 'Only admins can change account settings.'}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name or company" disabled={!canEdit} />
            </Field>
            <Field label="Login email">
              <input className="input" value={settings.email || ''} disabled />
            </Field>
          </div>
          <Result value={result} onDismiss={() => setResult(null)} />
        </div>
        {canEdit && <div className="panel-foot"><Button type="submit" variant="primary" loading={saving} disabled={name === (settings.company_name || '')}>Save changes</Button></div>}
      </form>
    </Section>
  );
}

function ChangePassword() {
  const { logout } = useAuth();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setResult(null);
    if (form.next.length < 8) { setResult(bad('New password must be at least 8 characters.')); return; }
    if (form.next !== form.confirm) { setResult(bad('Passwords do not match.')); return; }
    setBusy(true);
    try {
      await client.post('/api/v1/auth/change-password', { current_password: form.current, new_password: form.next });
      setForm({ current: '', next: '', confirm: '' });
      setResult(ok('Password updated. Signing you out so you can use the new one.'));
      // A password change requires signing in again, so this session ends
      // instead of running on a token issued under the old password.
      setTimeout(logout, 1500);
    } catch (err) {
      setResult(bad(err, 'Could not update password.'));
      setBusy(false);
    }
  };

  return (
    <Section title="Password" description="You'll be signed out after changing it.">
      <form className="panel" onSubmit={submit}>
        <div className="panel-pad stack">
          <div className="form-grid">
            <Field label="Current password" className="full"><input className="input" type="password" value={form.current} onChange={set('current')} autoComplete="current-password" /></Field>
            <Field label="New password" hint="At least 8 characters."><input className="input" type="password" value={form.next} onChange={set('next')} autoComplete="new-password" /></Field>
            <Field label="Confirm new password"><input className="input" type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
          </div>
          <Result value={result} onDismiss={() => setResult(null)} />
        </div>
        <div className="panel-foot"><Button type="submit" loading={busy} disabled={!form.current || !form.next || !form.confirm}>Change password</Button></div>
      </form>
    </Section>
  );
}
