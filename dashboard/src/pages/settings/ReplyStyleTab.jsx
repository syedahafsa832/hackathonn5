import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import client from '../../api/client';
import { bad, Button, Field, LoadError, Notice, ok, Result, Section, SkeletonRows, Status, Toggle } from '../../components/ui';
import { plural } from '../../utils/format';
import { Loaded } from './shared';

const TRAITS = { tone: 'Tone', greeting_style: 'Greeting', closing_style: 'Sign-off', emoji_usage: 'Emoji', sentence_length: 'Sentence length', paragraph_style: 'Paragraphs', use_bullets: 'Bullet points', use_customer_name: "Uses the customer's name" };
const QUESTIONS = [
  ["Why isn't Luna copying my example exactly?", "Examples teach her patterns and wording. She still has to answer the customer's actual question and follow your policies."],
  ['Why do I still hear the preset?', "The preset is her fallback. Your examples and learned style take priority when they're available."],
  ['When can she learn my own style?', 'After 20 replies that you approved, or edited and approved. You can keep teaching her after that, with no limit.'],
  ['Do examples count toward the 20?', "No. They work straight away, on their own."],
  ['Do rejected replies teach her anything?', 'No. Only approved replies are used.'],
  ["What if she writes something I don't like?", 'Edit it, then approve it. She learns from your edited version.'],
  ['Can I go back to a preset?', 'Yes, at any time. Your learned style stays saved.'],
  ['Does this change what she is allowed to do?', 'No. Style controls how she sounds. Your knowledge base and refund rules decide what she can say and do, and they always win.'],
];
const markDone = () => localStorage.setItem('resolv_reply_style_done', 'true');

export default function ReplyStyleTab({ brand }) {
  const queryClient = useQueryClient();
  const base = `/api/v2/brands/${brand.id}/reply-style`;
  const query = useQuery({ queryKey: ['reply-style', brand.id], queryFn: async () => (await client.get(base)).data });
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  const run = async (name, work, success, fallback = "That wasn't saved. Please try again.") => {
    setBusy(name);
    setResult(null);
    try {
      await work();
      markDone();
      await query.refetch();
      queryClient.invalidateQueries({ queryKey: ['brands'] });
      if (success) setResult(ok(success));
    } catch (err) {
      setResult(bad(err, fallback));
    } finally {
      setBusy('');
    }
  };
  const patch = (name, body, success) => run(name, () => client.patch(base, body), success);

  return (
    <>
      <Identity brand={brand} />
      <Loaded query={query} title="Reply style didn't load" rows={5}>
        {(data) => {
          const mode = data.mode || 'preset';
          const progress = Math.min(100, (data.approved_reply_count / Math.max(1, data.min_replies_required)) * 100);
          return (
            <>
              <Section title="How Luna sounds" description="Tone, greetings and formatting. It never changes facts, refund decisions or policy.">
                <div className="stack">
                  <Result value={result} onDismiss={() => setResult(null)} />
                  {mode !== 'disabled' && mode !== 'learned' && data.learned_profile && data.eligible_for_learning && (
                    <Notice tone="info" title="Luna has learned how your team writes" action={<Button size="sm" loading={busy === 'switch'} onClick={() => run('switch', () => client.post(`${base}/switch-to-learned`), 'Luna now writes in your learned style.')}>Use my learned style</Button>}>It's based on the replies you approved. You can switch back to a preset at any time.</Notice>
                  )}
                  {mode === 'learned' && <LearnedProfile data={data} busy={busy === 'regenerate'} onRegenerate={() => run('regenerate', () => client.post(`${base}/regenerate`), 'Updated from your recent approved replies.', "We couldn't update it. You may need more approved replies first.")} />}
                  {mode !== 'disabled' && (
                    <fieldset>
                      <legend className="field-label">{mode === 'learned' ? 'Or switch to a preset' : 'Preset'}</legend>
                      <div className="choice-grid">
                        {(data.presets || []).map((p) => {
                          const on = mode === 'preset' && data.preset === p.id;
                          return (
                            <label key={p.id} className={`choice${on ? ' is-on' : ''}`}>
                              <input type="radio" name="preset" checked={on} disabled={!!busy} onChange={() => patch('preset', { mode: 'preset', preset: p.id }, `Luna now sounds ${p.label.toLowerCase()}.`)} />
                              <span><strong>{p.label}</strong><span className="small muted" style={{ display: 'block' }}>{p.description}</span>{p.example_replies?.[0] && <span className="small" style={{ display: 'block', marginTop: 6 }}>“{p.example_replies[0]}”</span>}</span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                  <Toggle title="Use a reply style" description="When off, Luna writes in a plain, neutral tone." checked={mode !== 'disabled'} disabled={!!busy} onChange={(on) => patch('mode', { mode: on ? 'preset' : 'disabled' }, on ? 'Reply style is on.' : 'Luna now writes in a neutral tone.')} />
                </div>
              </Section>
              {mode !== 'disabled' && (
                <>
                  <Section title="Learning from your team" description="Every reply you approve teaches Luna how you write." action={<Button size="sm" to="/review">Review replies</Button>}>
                    <div className="panel panel-pad stack">
                      <div>
                        <div className="spread small"><span>{plural(data.approved_reply_count, 'approved reply', 'approved replies')}</span><span className="muted">{data.eligible_for_learning ? (mode === 'learned' ? 'Learned style in use' : 'Learned style available') : `${data.min_replies_required} needed for a learned style`}</span></div>
                        <div className="meter" style={{ marginTop: 6 }}><i style={{ width: `${progress}%` }} /></div>
                      </div>
                      <Toggle title="Learn from approved replies" checked={!!data.learn_automatically} disabled={!!busy} onChange={(v) => patch('learn', { learn_automatically: v })} />
                      <Toggle title="Use only my examples" description="Ignores past conversations. Needed before you can add examples below." checked={!!data.use_uploaded_only} disabled={!!busy} onChange={(v) => patch('only', { use_uploaded_only: v })} />
                    </div>
                  </Section>
                  <Examples base={base} brandId={brand.id} enabled={!!data.use_uploaded_only} />
                  <Section title="Common questions"><div className="panel list">{QUESTIONS.map(([q, a]) => <details key={q} className="faq"><summary>{q}</summary><p className="muted">{a}</p></details>)}</div></Section>
                </>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Identity({ brand }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ agent_name: brand.agent_name || 'Luna', email_signature: brand.email_signature || '' });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      await client.patch(`/api/v2/brands/${brand.id}`, form);
      queryClient.invalidateQueries({ queryKey: ['brands'] });
      setResult(ok('Saved.'));
    } catch (err) {
      setResult(bad(err, "That wasn't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Section title="Name and sign-off">
      <form className="panel" onSubmit={save}>
        <div className="panel-pad stack">
          <div className="form-grid">
            <Field label="Assistant name"><input className="input" maxLength={20} value={form.agent_name} onChange={(e) => setForm({ ...form, agent_name: e.target.value })} /></Field>
            <Field label="Email signature"><textarea className="input" rows={2} placeholder={`Best,\n${form.agent_name || 'Luna'}`} value={form.email_signature} onChange={(e) => setForm({ ...form, email_signature: e.target.value })} /></Field>
          </div>
          <Result value={result} onDismiss={() => setResult(null)} />
        </div>
        <div className="panel-foot"><Button type="submit" variant="primary" loading={saving}>Save</Button></div>
      </form>
    </Section>
  );
}

function LearnedProfile({ data, busy, onRegenerate }) {
  const show = (v) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v || 'Not clear yet');
  return (
    <div className="panel">
      <div className="panel-pad stack">
        <div className="spread"><strong>Your learned style</strong><Status tone="success">In use</Status></div>
        {data.learned_profile && <dl className="facts">{Object.entries(TRAITS).map(([key, label]) => <div key={key} style={{ display: 'contents' }}><dt>{label}</dt><dd>{show(data.learned_profile[key])}</dd></div>)}</dl>}
        {data.reasoning && <p className="small muted">{data.reasoning}</p>}
      </div>
      <div className="panel-foot"><Button size="sm" onClick={onRegenerate} loading={busy}>Update from recent replies</Button></div>
    </div>
  );
}

function Examples({ base, brandId, enabled }) {
  const query = useQuery({ queryKey: ['reply-examples', brandId], queryFn: async () => (await client.get(`${base}/examples`)).data?.examples || [] });
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  const run = async (name, work, fallback) => {
    setBusy(name);
    setResult(null);
    try { await work(); await query.refetch(); } catch (err) { setResult(bad(err, fallback)); } finally { setBusy(''); }
  };
  const add = (e) => {
    e.preventDefault();
    run('add', async () => {
      await client.post(`${base}/examples`, { content: `Customer: ${question.trim()}\n\nLuna's reply: ${reply.trim()}` });
      markDone();
      setQuestion('');
      setReply('');
    }, "Your example wasn't added. Please try again.");
  };
  const remove = (id) => run(id, () => client.delete(`${base}/examples/${id}`), "That example wasn't deleted. Please try again.");

  return (
    <Section title="Examples" description="Optional. Show Luna how you'd answer, and she'll pick up the wording straight away.">
      <div className="panel">
        <form className="panel-pad stack" onSubmit={add}>
          <Field label="A customer writes"><textarea className="input" rows={2} placeholder="Hey, can I change the size of my order?" value={question} onChange={(e) => setQuestion(e.target.value)} /></Field>
          <Field label="You'd reply"><textarea className="input" rows={2} placeholder="Of course! If it hasn't shipped yet, we can change the size for you." value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
          {!enabled && <p className="small muted">Turn on “Use only my examples” above to add one.</p>}
          <Result value={result} onDismiss={() => setResult(null)} />
          <div><Button type="submit" loading={busy === 'add'} disabled={!enabled || !question.trim() || !reply.trim()}>Add example</Button></div>
        </form>
        <div style={{ borderTop: '1px solid var(--line)' }}>
          {!query.data ? (query.error ? <LoadError title="Your examples didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={1} />)
            : query.data.length === 0 ? <p className="panel-pad muted">No examples yet.</p>
              : <div className="list">{query.data.map((ex) => <Example key={ex.id} content={ex.content || ''} busy={busy === ex.id} onDelete={() => remove(ex.id)} />)}</div>}
        </div>
      </div>
    </Section>
  );
}

function Example({ content, busy, onDelete }) {
  const [question, reply] = content.split("\n\nLuna's reply: ");
  return (
    <div>
      <div className="grow small">{reply ? <><p><span className="muted">Customer:</span> {question.replace(/^Customer: /, '')}</p><p><span className="muted">Luna:</span> {reply}</p></> : <p className="pre">{content}</p>}</div>
      <Button size="sm" variant="ghost" onClick={onDelete} loading={busy}>Delete</Button>
    </div>
  );
}
