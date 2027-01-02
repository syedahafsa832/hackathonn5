import { useRef, useState } from 'react';
import { useCreateEmailAutomation, useDismissPendingEmail, useEmailAutomations, usePendingEmailSends, useSendPendingEmail, useUpdateEmailAutomation } from '../hooks/useApi';
import { bad, Button, Dialog, Field, ok, QueryPanel, Result, Section, Status, Toggle, useConfirm } from './ui';

const TRIGGERS = [
  { value: 'cancel_order', label: 'Cancellation confirmation', help: 'After an order is cancelled.' },
  { value: 'refund', label: 'Refund confirmation', help: 'After a refund has gone through, never before.' },
  { value: 'exchange', label: 'Exchange confirmation', help: 'After an exchange is confirmed or ready.' },
  { value: 'change_address', label: 'Address change confirmation', help: 'After a shipping address is updated.' },
];
const VARIABLES = {
  customer_name: ['Customer name', 'Alex'], order_number: ['Order number', '#1234'], order_status: ['Order status', 'Cancelled'],
  brand_name: ['Store name', 'Your Store'], refund_amount: ['Refund amount', '$49.00'],
};
// Mirrors the server's own {{variable}} replacement, so the preview is what customers get.
const fill = (text) => Object.entries(VARIABLES).reduce((t, [k, [, sample]]) => t.replaceAll(`{{${k}}}`, sample), text);

function statusOf(a) {
  if (!a) return <Status>Not set up</Status>;
  if (!a.enabled) return <Status>Off</Status>;
  return a.requires_approval ? <Status tone="info">On, waits for your OK</Status> : <Status tone="success">On, sends automatically</Status>;
}

export default function EmailAutomations({ brandId }) {
  const query = useEmailAutomations(brandId);
  const [editing, setEditing] = useState(null);
  const [result, setResult] = useState(null);
  const saved = Object.fromEntries((query.data?.automations || []).map((a) => [a.trigger, a]));
  return (
    <>
      <PendingOutbox brandId={brandId} />
      <Section title="Confirmation emails" description="Sent to the customer only after the action has actually succeeded.">
        <div className="stack">
          <Result value={result} onDismiss={() => setResult(null)} />
          <QueryPanel query={query} rows={4} errorTitle="Your confirmation emails didn't load">
            {() => (
              <div className="list">
                {TRIGGERS.map((t) => (
                  <div key={t.value} className="is-wrap">
                    <div className="grow"><div className="list-title">{t.label}</div><div className="list-sub">{t.help}</div></div>
                    {statusOf(saved[t.value])}
                    <Button size="sm" onClick={() => { setResult(null); setEditing(t); }}>{saved[t.value] ? 'Edit' : 'Set up'}</Button>
                  </div>
                ))}
              </div>
            )}
          </QueryPanel>
        </div>
      </Section>
      {editing && <Editor trigger={editing} existing={saved[editing.value]} brandId={brandId} onClose={() => setEditing(null)} onSaved={() => { setResult(ok(`${editing.label} saved.`)); setEditing(null); }} />}
    </>
  );
}

function Editor({ trigger, existing, brandId, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: existing?.name || trigger.label, subject: existing?.subject || '', body: existing?.body || '',
    enabled: existing?.enabled ?? false, requires_approval: existing?.requires_approval ?? true,
  });
  const [preview, setPreview] = useState(false);
  const bodyRef = useRef(null);
  const create = useCreateEmailAutomation(brandId);
  const update = useUpdateEmailAutomation(brandId);
  const active = existing ? update : create;
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const text = (key) => ({ value: form[key], onChange: (e) => set(key, e.target.value) });
  const insert = (name) => {
    const el = bodyRef.current;
    const at = el?.selectionStart ?? form.body.length;
    set('body', `${form.body.slice(0, at)}{{${name}}}${form.body.slice(el?.selectionEnd ?? at)}`);
    el?.focus();
  };
  const save = (e) => {
    e.preventDefault();
    if (existing) update.mutate({ automationId: existing.id, payload: form }, { onSuccess: onSaved });
    else create.mutate({ trigger: trigger.value, ...form }, { onSuccess: onSaved });
  };
  const complete = form.name.trim() && form.subject.trim() && form.body.trim();
  const variables = Object.keys(VARIABLES).filter((v) => v !== 'refund_amount' || trigger.value === 'refund');

  return (
    <Dialog wide title={trigger.label} onClose={onClose} footer={<><Button className="push-left" variant="ghost" onClick={() => setPreview(!preview)} disabled={!form.subject.trim() || !form.body.trim()}>{preview ? 'Back to editing' : 'Preview'}</Button><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="email-automation" loading={active.isPending} disabled={!complete}>Save</Button></>}>
      <form id="email-automation" className="stack" onSubmit={save}>
        {preview ? (
          <div><div className="field-label">Preview with sample details</div><div className="doc-text"><strong>{fill(form.subject)}</strong><p className="pre" style={{ marginTop: 10 }}>{fill(form.body)}</p></div></div>
        ) : (
          <>
            <Field label="Name" hint="Only your team sees this."><input className="input" maxLength={120} {...text('name')} /></Field>
            <Field label="Subject"><input className="input" maxLength={255} placeholder="Your order {{order_number}} has been cancelled" {...text('subject')} /></Field>
            <div>
              <Field label="Message"><textarea ref={bodyRef} className="input" rows={8} placeholder={'Hi {{customer_name}},\n\nYour order {{order_number}} is now {{order_status}}.\n\nThanks,\n{{brand_name}}'} {...text('body')} /></Field>
              <div className="row small" style={{ gap: 6, marginTop: 8 }}><span className="muted">Insert</span>{variables.map((v) => <Button key={v} size="sm" onClick={() => insert(v)}>{VARIABLES[v][0]}</Button>)}</div>
            </div>
          </>
        )}
        <Toggle title="Send this email" checked={form.enabled} onChange={(v) => set('enabled', v)} />
        <fieldset disabled={!form.enabled}>
          <legend className="field-label">Before it goes out</legend>
          <div className="choice-grid">
            <label className={`choice${form.requires_approval ? ' is-on' : ''}`}><input type="radio" name="approval" checked={form.requires_approval} onChange={() => set('requires_approval', true)} /><span><strong>Ask me first</strong><span className="small muted" style={{ display: 'block' }}>Each email waits here for you.</span></span></label>
            <label className={`choice${form.requires_approval ? '' : ' is-on'}`}><input type="radio" name="approval" checked={!form.requires_approval} onChange={() => set('requires_approval', false)} /><span><strong>Send straight away</strong><span className="small muted" style={{ display: 'block' }}>As soon as the action succeeds.</span></span></label>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>This is only about the email. Cancelling and refunding still follow your approval rules.</p>
        </fieldset>
        {active.isError && <Result value={bad(active.error, "This email wasn't saved. Please try again.")} />}
      </form>
    </Dialog>
  );
}

function PendingOutbox({ brandId }) {
  const { data } = usePendingEmailSends(brandId);
  const send = useSendPendingEmail(brandId);
  const dismiss = useDismissPendingEmail(brandId);
  const [confirm, confirmDialog] = useConfirm();
  const [result, setResult] = useState(null);
  const pending = data?.pending || [];
  if (!pending.length && !result) return null;
  const busy = send.isPending || dismiss.isPending;

  const onSend = (p) => { setResult(null); send.mutate(p.id, { onSuccess: () => setResult(ok(`Sent to ${p.to_email}.`)), onError: (err) => setResult(bad(err, `The email to ${p.to_email} wasn't sent. Please try again.`)) }); };
  const onDismiss = async (p) => {
    if (!(await confirm({ title: "Don't send this email?", body: `${p.to_email} won't get “${p.subject}”.`, action: "Don't send", danger: true }))) return;
    setResult(null);
    dismiss.mutate(p.id, { onSuccess: () => setResult(ok('Email removed without sending.')), onError: (err) => setResult(bad(err, "That didn't work. Please try again.")) });
  };

  return (
    <Section title="Emails waiting for your OK" description="Nothing is sent until you choose Send.">
      <div className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        {pending.length > 0 && (
          <div className="panel list">
            {pending.map((p) => (
              <div key={p.id} className="is-wrap">
                <div className="grow"><div className="list-title">{p.subject}</div><div className="list-sub">To {p.to_email}</div></div>
                <Button size="sm" variant="ghost" onClick={() => onDismiss(p)} disabled={busy}>Don't send</Button>
                <Button size="sm" variant="primary" onClick={() => onSend(p)} disabled={busy} loading={send.isPending && send.variables === p.id}>Send</Button>
              </div>
            ))}
          </div>
        )}
      </div>
      {confirmDialog}
    </Section>
  );
}
