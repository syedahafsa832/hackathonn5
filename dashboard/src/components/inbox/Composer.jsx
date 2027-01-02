import { useState } from 'react';
import client from '../../api/client';
import { useSendMessage } from '../../hooks/useApi';
import { suggestionText } from '../../utils/conversation';
import { bad, Button, ok, Result, Segmented } from '../ui';

/** Reply, approve Luna's draft, or leave a note for the team. */
export default function Composer({ ticket, isHuman, isWriting, onTakeOver, takingOver, onChanged }) {
  const savedDraft = ticket.status !== 'resolved' ? ticket.ai_draft || ticket.ai_response || '' : '';
  const [picked, setPicked] = useState(null);
  const [reply, setReply] = useState('');
  const [draft, setDraft] = useState(null); // null until edited, so a later draft still shows
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const send = useSendMessage();

  const modes = [{ id: 'reply', label: 'Reply' }, savedDraft && { id: 'draft', label: "Luna's draft" }, { id: 'note', label: 'Team note' }].filter(Boolean);
  const mode = modes.some((m) => m.id === picked) ? picked : savedDraft && !isHuman ? 'draft' : 'reply';
  const draftValue = draft ?? savedDraft;

  const sendReply = () => {
    setResult(null);
    send.mutate({ id: ticket.id, text: reply }, {
      onSuccess: () => { setReply(''); setResult(ok('Reply sent.')); },
      onError: (err) => setResult(bad(err, "Your reply wasn't sent. Please try again.")),
    });
  };

  const run = async (work) => {
    setBusy(true);
    setResult(null);
    try { setResult(await work()); } catch (err) { setResult(bad(err, 'That didn’t work. Nothing was sent. Please try again.')); } finally { setBusy(false); }
  };

  const approveDraft = () => run(async () => {
    const { data } = await client.post(`/api/v2/tickets/${ticket.id}/approve-ai`, { body: draftValue });
    await onChanged();
    return data?.success ? ok("Luna's reply was approved and sent.") : { tone: 'warning', text: data?.error || 'Approved, but the email could not be sent. Check your Gmail connection in Settings.' };
  });

  const addNote = () => run(async () => {
    await client.post(`/api/v2/tickets/${ticket.id}/internal-note`, { body: note.trim() });
    setNote('');
    await onChanged();
    return ok('Note added. Only your team can see it.');
  });

  if (isWriting) {
    return <div className="composer muted" role="status">Luna is writing a reply<span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" /></div>;
  }

  return (
    <div className={`composer stack-sm is-${mode}`}>
      <div><Segmented label="What to write" items={modes} value={mode} onChange={setPicked} /></div>
      {mode === 'reply' && (isHuman ? (
        <>
          <textarea className="input" aria-label="Your reply" placeholder="Write your reply" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && reply.trim() && !send.isPending) sendReply(); }} />
          <div className="spread stack-mobile" style={{ alignItems: 'flex-end' }}>
            {ticket.ai_draft || ticket.ai_reply ? <Suggestions id={ticket.id} onPick={setReply} /> : <span />}
            <Button variant="primary" onClick={sendReply} loading={send.isPending} disabled={!reply.trim()}>Send reply</Button>
          </div>
        </>
      ) : (
        <div className="spread stack-mobile">
          <span className="muted">Luna is handling this conversation. Take over to reply yourself.</span>
          <Button onClick={onTakeOver} loading={takingOver}>Take over</Button>
        </div>
      ))}
      {mode === 'draft' && (
        <>
          <textarea className="input" aria-label="Luna's draft" rows={6} value={draftValue} onChange={(e) => setDraft(e.target.value)} />
          <div className="spread stack-mobile">
            <span className="small muted">Edit anything you like. Nothing is sent until you approve.</span>
            <Button variant="primary" onClick={approveDraft} loading={busy} disabled={!draftValue.trim()}>Approve and send</Button>
          </div>
        </>
      )}
      {mode === 'note' && (
        <>
          <textarea className="input" aria-label="Team note" placeholder="Add a note for your team" value={note} onChange={(e) => setNote(e.target.value)} style={{ background: 'var(--warn-soft)' }} />
          <div className="spread stack-mobile">
            <span className="small muted">Customers and Luna never see notes.</span>
            <Button onClick={addNote} loading={busy} disabled={!note.trim()}>Add note</Button>
          </div>
        </>
      )}
      <Result value={result} onDismiss={() => setResult(null)} />
    </div>
  );
}

function Suggestions({ id, onPick }) {
  const [state, setState] = useState({ status: 'idle' });
  const load = async () => {
    setState({ status: 'loading' });
    try {
      const { data } = await client.get(`/api/tickets/${id}/reply-suggestions`);
      const raw = data?.suggestions || {};
      const items = [['Short', raw.short], ['Detailed', raw.detailed], ['Empathetic', raw.empathetic]].map(([label, value]) => [label, suggestionText(value)]).filter(([, text]) => text);
      setState(items.length ? { status: 'done', items } : { status: 'error' });
    } catch {
      setState({ status: 'error' });
    }
  };
  if (state.status === 'done') {
    return <div className="row small"><span className="muted">Start from:</span>{state.items.map(([label, text]) => <Button key={label} size="sm" title={text} onClick={() => onPick(text)}>{label}</Button>)}</div>;
  }
  return (
    <div className="row small">
      <Button size="sm" variant="ghost" onClick={load} loading={state.status === 'loading'}>Suggest replies</Button>
      {state.status === 'error' && <span className="muted">No suggestions right now. Try again shortly.</span>}
    </div>
  );
}
