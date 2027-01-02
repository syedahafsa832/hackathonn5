import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import client from '../../api/client';
import { bad, Button, Field, ok, Result, Section, useConfirm } from '../../components/ui';
import { Loaded } from './shared';

const BLANK = { title: '', trigger_keywords: '', response_text: '' };

export default function CannedTab() {
  const query = useQuery({ queryKey: ['canned'], queryFn: async () => (await client.get('/api/v1/canned-responses')).data?.items || [] });
  const [form, setForm] = useState(BLANK);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const text = (key) => ({ value: form[key], onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })) });

  const create = async (e) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      await client.post('/api/v1/canned-responses', form);
      setForm(BLANK);
      setResult(ok('Saved reply added.'));
      query.refetch();
    } catch (err) {
      setResult(bad(err, "Your reply wasn't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (item) => {
    if (!(await confirm({ title: `Delete “${item.title}”?`, body: 'Luna will write her own answer instead.', action: 'Delete', danger: true }))) return;
    setResult(null);
    try { await client.delete(`/api/v1/canned-responses/${item.id}`); setResult(ok('Saved reply deleted.')); query.refetch(); } catch (err) { setResult(bad(err, "That reply wasn't deleted. Please try again.")); }
  };

  return (
    <>
      <Section title="Saved replies" description="When a message contains one of these keywords, the customer gets this exact text instead of an answer written by Luna.">
        <Loaded query={query} title="Your saved replies didn't load" rows={2}>
          {(items) => (
            <div className="panel list">
              {items.length === 0 && <div className="muted">No saved replies yet.</div>}
              {items.map((item) => (
                <div key={item.id}>
                  <div className="grow"><div className="list-title">{item.title}</div><div className="list-sub">Keywords: {item.trigger_keywords}</div><p className="pre small" style={{ marginTop: 4 }}>{item.response_text}</p></div>
                  <Button size="sm" variant="ghost" onClick={() => remove(item)}>Delete</Button>
                </div>
              ))}
            </div>
          )}
        </Loaded>
      </Section>
      <Section title="Add a saved reply">
        <form className="panel" onSubmit={create}>
          <div className="panel-pad stack">
            <div className="form-grid">
              <Field label="Title"><input className="input" placeholder="Return policy" {...text('title')} /></Field>
              <Field label="Keywords" hint="Separated by commas"><input className="input" placeholder="return, refund, money back" {...text('trigger_keywords')} /></Field>
              <Field className="full" label="Reply"><textarea className="input" rows={4} {...text('response_text')} /></Field>
            </div>
            <Result value={result} onDismiss={() => setResult(null)} />
          </div>
          <div className="panel-foot"><Button variant="primary" type="submit" loading={saving} disabled={Object.values(form).some((v) => !v.trim())}>Add reply</Button></div>
        </form>
      </Section>
      {confirmDialog}
    </>
  );
}
