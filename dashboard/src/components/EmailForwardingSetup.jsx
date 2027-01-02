import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink } from 'lucide-react';
import client from '../api/client';
import GmailUnverifiedNotice from './GmailUnverifiedNotice';
import { bad, Button, CopyButton, LoadError, Notice, Result, Segmented, SkeletonRows, Status } from './ui';

// Must match the version the backend records. Changing the wording of the
// notice below means changing both.
const EMAIL_AI_PROCESSING_CONSENT_VERSION = '2026-11-28-v1';
const GMAIL_FORWARDING_URL = 'https://mail.google.com/mail/u/0/#settings/fwdandpop';
const PRIVACY_URL = 'https://www.tresolv.online/privacy';

/**
 * Five steps, one open at a time. Each step's tick comes from what the server
 * reports, never from a button having been pressed.
 */
export default function EmailForwardingSetup({ brandId, returnTo = 'brands', onContinue, onSkip }) {
  const queryClient = useQueryClient();
  const base = `/api/brands/${brandId}/email-forwarding`;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const query = useQuery({
    queryKey: ['email-forwarding', brandId],
    queryFn: async () => (await client.get(`${base}/status`)).data,
    staleTime: 0,
    // Google's confirmation arrives on its own, so look for it while waiting.
    refetchInterval: ({ state: { data: s } }) => (s?.forwarding_address && !s.verified && !s.verification_code && !s.verification_link ? 12_000 : false),
  });
  const s = query.data;

  const run = async (work, fallback) => {
    setBusy(true);
    setResult(null);
    try {
      await work();
    } catch (err) {
      setResult(bad(err, fallback));
    } finally {
      setBusy(false);
    }
  };
  const reload = async () => (await query.refetch()).data;

  const createAddress = () => run(async () => { await client.post(`${base}/setup`); await reload(); }, "We couldn't create your forwarding address. Please try again.");
  const saveConsent = () => run(async () => {
    await client.post(`${base}/consent`, { accepted: true, policy_version: EMAIL_AI_PROCESSING_CONSENT_VERSION });
    if (!(await reload())?.ai_processing_consent_recorded) throw new Error("We couldn't confirm that your agreement was saved. Please try again.");
  }, "We couldn't save your agreement. Please try again.");
  const confirmAddress = () => run(async () => {
    await client.post(`${base}/confirm`);
    if (!(await reload())?.verified) setResult({ tone: 'info', text: "We've noted that. Google hasn't confirmed the address yet, so give it a moment and check again." });
  }, "We couldn't confirm the address. Please try again.");
  const connectGmail = () => run(async () => {
    const { data } = await client.get(`/api/brands/${brandId}/gmail/send-auth-url`, { params: { return_to: returnTo } });
    window.location.href = data.auth_url;
  }, "We couldn't open Google's sign-in. Please try again.");
  const activate = () => run(async () => {
    await client.post(`${base}/activate`);
    await reload();
    queryClient.invalidateQueries({ queryKey: ['brands'] });
    queryClient.invalidateQueries({ queryKey: ['gmail-status'] });
  }, "We couldn't turn on email support. Please try again.");

  if (!s) return query.error ? <LoadError title="Email setup didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={4} />;

  const steps = [
    { title: 'Create your private address', done: !!s.forwarding_address, summary: <AddressBox address={s.forwarding_address} />, body: <CreateStep busy={busy} onCreate={createAddress} /> },
    { title: 'Agree to how emails are processed', done: !!s.ai_processing_consent_recorded, summary: <span>Agreed. You can read the <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a> at any time.</span>, body: <ConsentStep busy={busy} onAgree={saveConsent} /> },
    { title: 'Confirm the address with Google', done: !!s.verified, summary: 'Google confirmed your address.', body: <VerifyStep status={s} busy={busy} checking={query.isFetching} onCheck={reload} onConfirm={confirmAddress} /> },
    { title: 'Let Luna reply from your Gmail', done: !!s.gmail_send_connected, summary: s.gmail_email ? `Replies are sent from ${s.gmail_email}.` : 'Gmail is connected for sending.', body: <SendStep busy={busy} onConnect={connectGmail} /> },
    { title: 'Turn on forwarding', done: s.ingestion_mode === 'forwarding', summary: 'New support emails are coming to tResolv.', body: <ForwardStep address={s.forwarding_address} busy={busy} onActivate={activate} /> },
  ];
  const current = steps.findIndex((step) => !step.done);

  if (current === -1) {
    return (
      <div className="stack">
        <Notice tone="success" title="Customer email is connected">New support emails come to tResolv, and replies go out from {s.gmail_email || 'your Gmail'}. Your inbox stays in Gmail. We can send email, not read your mailbox.</Notice>
        <AddressBox address={s.forwarding_address} />
        {onContinue && <div><Button variant="primary" onClick={onContinue}>Continue</Button></div>}
      </div>
    );
  }

  return (
    <div>
      <p className="small muted" style={{ marginBottom: 16 }} aria-live="polite">{steps.filter((x) => x.done).length} of {steps.length} done. Your progress is saved, so you can leave and come back.</p>
      <ol className="guide">
        {steps.map((step, i) => (
          <li key={step.title} className={step.done ? 'is-done' : i === current ? 'is-current' : 'is-todo'} aria-current={i === current ? 'step' : undefined}>
            <span className="guide-mark">{step.done ? <Check size={14} aria-label="Done" /> : i + 1}</span>
            <h3>{step.title}</h3>
            {step.done && <div className="small muted">{step.summary}</div>}
            {i === current && <div className="guide-body stack">{step.body}<Result value={result} onDismiss={() => setResult(null)} /></div>}
          </li>
        ))}
      </ol>
      {onSkip && <Button variant="ghost" onClick={onSkip}>Finish this later</Button>}
    </div>
  );
}

function AddressBox({ address }) {
  return <div className="copy-box" style={{ marginTop: 4 }}><code>{address}</code><CopyButton text={address} label="Copy address" /></div>;
}

function CreateStep({ busy, onCreate }) {
  return (
    <>
      <p>Customer emails reach Luna through a private tResolv address. Your inbox stays in Gmail, and we never read it.</p>
      <div><Button variant="primary" onClick={onCreate} loading={busy}>Create my address</Button></div>
    </>
  );
}

function ConsentStep({ busy, onAgree }) {
  const [agreed, setAgreed] = useState(false);
  return (
    <>
      <p className="small">
        When you activate email support, you instruct tResolv to receive the customer messages you forward, store them as support tickets, and process their contents to classify requests, retrieve relevant store information, and prepare replies. For forwarded email content, tResolv uses Cloudflare Workers AI, Mistral AI, and Groq. This email content is not routed to DeepSeek or OpenRouter and is not used by tResolv to train generalized AI models. These providers may retain limited request data under their own security and service policies. Read the <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a>.
      </p>
      <label className="choice">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I am authorised to connect this store and instruct tResolv to receive, store, and process the customer emails I forward for the email-support features described above.</span>
      </label>
      <div><Button variant="primary" onClick={onAgree} loading={busy} disabled={!agreed}>Agree and continue</Button></div>
    </>
  );
}

function VerifyStep({ status, busy, checking, onCheck, onConfirm }) {
  const { verification_code: code, verification_link: link } = status;
  if (code || link) {
    return (
      <>
        <Notice tone="success" title="Google's confirmation has arrived">Use it to finish adding the address, then come back here.</Notice>
        {code && <div><div className="field-label">Enter this code in Gmail</div><div className="copy-box"><code style={{ fontSize: 18, letterSpacing: '.06em' }}>{code}</code><CopyButton text={code} label="Copy code" /></div></div>}
        {link && <div><Button href={link} target="_blank" rel="noopener noreferrer" icon={ExternalLink}>Open Google's confirmation page</Button></div>}
        <div><Button variant="primary" onClick={onConfirm} loading={busy}>I've confirmed it with Google</Button></div>
      </>
    );
  }
  return (
    <>
      <ol className="steps">
        <li>Open Gmail's forwarding settings, in the inbox your customers write to.</li>
        <li>Choose <strong>Add a forwarding address</strong> and paste your tResolv address.</li>
        <li>Click <strong>Next</strong>, then <strong>Proceed</strong>, then <strong>OK</strong>.</li>
        <li>Come back to this page. Google's confirmation is sent to tResolv, not to your inbox.</li>
      </ol>
      <div className="row">
        <Button variant="primary" href={GMAIL_FORWARDING_URL} target="_blank" rel="noreferrer" icon={ExternalLink}>Open Gmail settings</Button>
        <CopyButton text={status.forwarding_address} label="Copy address" />
      </div>
      <div className="notice is-neutral" role="status">
        <span className="spinner" aria-hidden />
        <div className="grow">{checking ? "Checking for Google's confirmation." : "Waiting for Google's confirmation. We keep checking while this page is open."} <button type="button" className="link-btn" onClick={onCheck} disabled={checking}>Check now</button></div>
      </div>
    </>
  );
}

function SendStep({ busy, onConnect }) {
  return (
    <>
      <p>Connect Gmail so customers get replies from your own address. We ask for permission to send only.</p>
      <GmailUnverifiedNotice />
      <div><Button variant="primary" onClick={onConnect} loading={busy}>Connect Gmail</Button></div>
    </>
  );
}

function ForwardStep({ address, busy, onActivate }) {
  const [scope, setScope] = useState('all');
  return (
    <>
      <p>The address is ready. Now tell Gmail which emails to send to it.</p>
      <Segmented label="What this inbox receives" value={scope} onChange={setScope} items={[{ id: 'all', label: 'Only customer emails' }, { id: 'some', label: 'Personal mail too' }]} />
      {scope === 'all' ? (
        <ol className="steps">
          <li>In Gmail's <a href={GMAIL_FORWARDING_URL} target="_blank" rel="noreferrer">forwarding settings</a>, select <strong>Forward a copy of incoming mail to</strong> and choose your tResolv address.</li>
          <li>Next to it, choose <strong>Keep Gmail's copy in the Inbox</strong>.</li>
          <li>Scroll down and click <strong>Save Changes</strong>.</li>
        </ol>
      ) : (
        <ol className="steps">
          <li>In Gmail's <a href={GMAIL_FORWARDING_URL} target="_blank" rel="noreferrer">forwarding settings</a>, leave <strong>Disable forwarding</strong> selected.</li>
          <li>Open <strong>Filters and Blocked Addresses</strong>, then <strong>Create a new filter</strong>.</li>
          <li>Enter your support address in <strong>To</strong>, then click <strong>Create filter</strong>.</li>
          <li>Tick <strong>Forward it to</strong>, choose your tResolv address, and save. Only matching emails reach tResolv.</li>
        </ol>
      )}
      <AddressBox address={address} />
      <div><Button variant="primary" onClick={onActivate} loading={busy}>I've turned it on in Gmail</Button></div>
    </>
  );
}
