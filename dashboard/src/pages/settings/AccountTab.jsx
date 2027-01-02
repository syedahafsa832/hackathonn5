import { useState } from 'react';
import client from '../../api/client';
import { bad, Button, Field, ok, Result, Section } from '../../components/ui';
import { Loaded, useAccount } from './shared';

export default function AccountTab() {
  const query = useAccount();
  return (
    <Section title="Account">
      <Loaded query={query} title="Your account didn't load" rows={2}>{(a) => <AccountForm account={a} onSaved={query.refetch} />}</Loaded>
    </Section>
  );
}

function AccountForm({ account, onSaved }) {
  const [name, setName] = useState(account.full_name || account.company_name || account.name || '');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      await client.put('/api/v1/settings/account', { company_name: name });
      setResult(ok('Saved.'));
      onSaved();
    } catch (err) {
      setResult(bad(err, "Your name wasn't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="panel" onSubmit={save}>
      <div className="panel-pad stack">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Email" hint="Your sign-in email can't be changed here."><input className="input" value={account.email || ''} readOnly disabled /></Field>
        <Result value={result} onDismiss={() => setResult(null)} />
      </div>
      <div className="panel-foot"><Button variant="primary" type="submit" loading={saving}>Save</Button></div>
    </form>
  );
}
