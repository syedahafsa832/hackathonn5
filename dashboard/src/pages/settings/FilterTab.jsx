import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import client from '../../api/client';
import { bad, Button, Field, ok, Result, Section, Toggle } from '../../components/ui';
import { Loaded } from './shared';

const parseDomains = (text) => text.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);

export default function FilterTab() {
  const query = useQuery({ queryKey: ['email-filter'], queryFn: async () => (await client.get('/api/v1/settings/email-filter')).data, staleTime: 0, refetchOnWindowFocus: false });
  return (
    <Section title="Email filter" description={<>Decides which emails become conversations. Anything Luna isn't sure about waits in <Link to="/quarantine">Held emails</Link>.</>}>
      <Loaded query={query} title="Your filter settings didn't load" rows={5}>{(d) => <FilterForm data={d} />}</Loaded>
    </Section>
  );
}

function FilterForm({ data: d }) {
  const [form, setForm] = useState({
    blocked_domains: (d.blocked_domains || []).join(', '),
    whitelisted_domains: (d.whitelisted_domains || []).join(', '),
    max_auto_replies: String(d.max_auto_replies ?? 2),
    promotion_filter_enabled: d.promotion_filter_enabled ?? true,
    loop_protection_enabled: d.loop_protection_enabled ?? true,
    support_only_mode: d.support_only_mode ?? true,
    auto_reply_enabled: d.auto_reply_enabled ?? true,
    confidence_threshold: String(Math.round((d.confidence_threshold ?? 0.75) * 100)),
  });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const text = (key) => ({ value: form[key], onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })) });
  const toggle = (key) => ({ checked: form[key], onChange: (v) => setForm((f) => ({ ...f, [key]: v })) });
  const within = (value, max) => value.trim() !== '' && Number(value) >= 0 && Number(value) <= max;
  const repliesOk = within(form.max_auto_replies, 10);
  const levelOk = within(form.confidence_threshold, 100);

  const save = async (e) => {
    e.preventDefault();
    if (!repliesOk || !levelOk) return;
    setSaving(true);
    setResult(null);
    try {
      await client.patch('/api/v1/settings/email-filter', {
        ...form,
        blocked_domains: parseDomains(form.blocked_domains),
        whitelisted_domains: parseDomains(form.whitelisted_domains),
        max_auto_replies: Number(form.max_auto_replies),
        confidence_threshold: Number(form.confidence_threshold) / 100,
      });
      setResult(ok('Saved. Changes take effect within a minute.'));
    } catch (err) {
      setResult(bad(err, "Your filter settings weren't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="panel" onSubmit={save} noValidate>
      <div className="panel-pad stack">
        <h3>What gets through</h3>
        <Toggle title="Customer support emails only" description="Everything else is discarded without creating a conversation." {...toggle('support_only_mode')} />
        <Toggle title="Block promotional emails" description="Newsletters, webinars, discount offers and similar." {...toggle('promotion_filter_enabled')} />
        <Field label="How sure Luna must be that it's a customer (%)" error={levelOk ? undefined : 'Enter a number from 0 to 100.'} hint="Below this, the email is held for you to check."><input className="input num" style={{ maxWidth: 110 }} type="number" min="0" max="100" step="5" {...text('confidence_threshold')} /></Field>
      </div>
      <div className="panel-pad stack">
        <h3>Senders</h3>
        <Field label="Always block" hint="Domains, separated by commas"><input className="input" placeholder="newsletter.example.com" {...text('blocked_domains')} /></Field>
        <Field label="Always trust" hint="Skips sender and category checks. Automatic replies are still caught."><input className="input" placeholder="partner.example.com" {...text('whitelisted_domains')} /></Field>
      </div>
      <div className="panel-pad stack">
        <h3>Automatic replies</h3>
        <Toggle title="Let Luna reply automatically" description="When off, conversations are created and your team replies to all of them." {...toggle('auto_reply_enabled')} />
        <Toggle title="Stop endless back-and-forth" description="Luna stops replying when a conversation passes the limit below." {...toggle('loop_protection_enabled')} />
        <Field label="Most automatic replies in one conversation" error={repliesOk ? undefined : 'Enter a number from 0 to 10.'} hint="With 0, every reply needs your approval."><input className="input num" style={{ maxWidth: 110 }} type="number" min="0" max="10" {...text('max_auto_replies')} /></Field>
        <Result value={result} onDismiss={() => setResult(null)} />
      </div>
      <div className="panel-foot"><Button variant="primary" type="submit" loading={saving}>Save</Button></div>
    </form>
  );
}
