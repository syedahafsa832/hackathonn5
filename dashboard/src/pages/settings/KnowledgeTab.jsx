import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, FileText, Store, Upload } from 'lucide-react';
import client from '../../api/client';
import { bad, Button, Dialog, Empty, Field, LoadError, Notice, ok, Result, Section, SkeletonRows, Status, useConfirm } from '../../components/ui';
import { useKnowledgeSources } from '../../hooks/useApi';
import { formatDate, formatDateTime } from '../../utils/format';
import { Loaded } from './shared';

const STATUS = { completed: ['success', 'Ready'], failed: ['danger', 'Failed'] };
const SourceStatus = ({ status }) => { const [tone, label] = STATUS[status] || ['info', 'Processing']; return <Status tone={tone}>{label}</Status>; };
const isFromShopify = (s) => s?.source_type === 'shopify_sync';
const MAX_FILE = 10 * 1024 * 1024;

export default function KnowledgeTab({ brand }) {
  const queryClient = useQueryClient();
  const base = `/api/v2/brands/${brand.id}/knowledge`;
  const query = useKnowledgeSources(brand.id);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['knowledge', brand.id] });
  const [confirm, confirmDialog] = useConfirm();
  const [openId, setOpenId] = useState(null);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const fileInput = useRef(null);

  const run = async (name, work, fallback) => {
    setBusy(name);
    setResult(null);
    try { setResult(ok(await work())); refresh(); } catch (err) { setResult(bad(err, fallback)); } finally { setBusy(''); }
  };
  const upload = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // lets the same file be chosen again
    if (!file) return;
    if (file.size > MAX_FILE) { setResult(bad(`${file.name} is larger than 10 MB.`)); return; }
    run('file', async () => {
      const body = new FormData();
      body.append('file', file);
      await client.post(`${base}/upload-file`, body);
      return `${file.name} was added.`;
    }, `${file.name} wasn't added. Please try again.`);
  };
  const resync = () => run('sync', async () => {
    await client.post(`/api/v2/brands/${brand.id}/shopify/import`, null, { params: { force: true } });
    return 'Luna is reading your store again. This can take a minute, and the list updates as it finishes.';
  }, "We couldn't start that. Please try again.");
  const remove = async (source) => {
    if (!(await confirm({ title: `Delete “${source.name || source.title || 'this document'}”?`, body: "Luna will stop using it in her answers. This can't be undone.", action: 'Delete', danger: true }))) return;
    setOpenId(null);
    run('delete', async () => { await client.delete(`${base}/sources/${source.id}`); return 'Document deleted.'; }, "That document wasn't deleted. Please try again.");
  };

  const sources = query.data || [];
  return (
    <Section
      title="Knowledge base"
      description="What Luna reads before she answers. She can only be as accurate as what's here."
      action={<div className="row"><Button icon={Upload} onClick={() => fileInput.current.click()} loading={busy === 'file'}>Upload file</Button><Button variant="primary" onClick={() => setWriting(true)}>Write a document</Button></div>}
    >
      <input ref={fileInput} type="file" accept=".txt,.md,.pdf,.docx" onChange={upload} hidden />
      <div className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        <div className="panel">
          {!query.data ? (query.error ? <LoadError title="Your documents didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={4} />)
            : sources.length === 0 ? <Empty luna title="Luna hasn't read anything yet">Add your return policy, shipping times and common questions, or connect Shopify to import them.</Empty>
              : (
                <div className="list">
                  {sources.map((s) => {
                    const Icon = isFromShopify(s) ? Store : FileText;
                    return (
                      <button key={s.id} type="button" className="list-row" onClick={() => setOpenId(s.id)}>
                        <Icon size={17} className="muted" aria-hidden style={{ flexShrink: 0 }} />
                        <span className="grow"><span className="list-title truncate" style={{ display: 'block' }}>{s.name || s.title}</span><span className="list-sub">{s.status === 'failed' && s.error_message ? s.error_message : `${isFromShopify(s) ? 'From Shopify' : 'Added by you'}${s.updated_at || s.created_at ? `, updated ${formatDate(s.updated_at || s.created_at)}` : ''}`}</span></span>
                        <SourceStatus status={s.status} />
                        <ChevronRight size={16} className="muted" aria-hidden />
                      </button>
                    );
                  })}
                </div>
              )}
          <div className="panel-foot small"><span className="grow muted">Files can be .txt, .md, .pdf or .docx, up to 10 MB.</span>{sources.some(isFromShopify) && <button type="button" className="link-btn" onClick={resync} disabled={!!busy}>Import from Shopify again</button>}</div>
        </div>
      </div>
      {writing && <WriteDialog base={base} onClose={() => setWriting(false)} onSaved={() => { setWriting(false); setResult(ok('Document added.')); refresh(); }} />}
      {openId && <SourceDialog base={base} id={openId} onClose={() => setOpenId(null)} onSaved={refresh} onDelete={remove} />}
      {confirmDialog}
    </Section>
  );
}

function WriteDialog({ base, onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', content: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await client.post(`${base}/upload`, { name: form.name.trim(), content: form.content.trim() });
      onSaved();
    } catch (err) {
      setError(bad(err, "Your document wasn't saved. Please try again."));
      setSaving(false);
    }
  };
  return (
    <Dialog wide title="Write a document" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="write-doc" loading={saving} disabled={!form.name.trim() || !form.content.trim()}>Add document</Button></>}>
      <form id="write-doc" className="stack" onSubmit={save}>
        <Field label="Title"><input className="input" placeholder="Return policy" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="What Luna should know"><textarea className="input" rows={10} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} /></Field>
        <Result value={error} />
      </form>
    </Dialog>
  );
}

function SourceDialog({ base, id, onClose, onSaved, onDelete }) {
  const query = useQuery({ queryKey: ['knowledge-source', id], queryFn: async () => {
    const { data } = await client.get(`${base}/sources/${id}`);
    if (!data?.source) throw new Error("It may have been deleted. Close this and check the list again.");
    return data.source;
  }, staleTime: 0 });
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const source = query.data;
  const unread = source?.status === 'failed' && !source.content;
  const form = draft || (unread ? { name: source.name || '', content: '' } : null);

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      await client.put(`${base}/sources/${id}`, { name: form.name.trim() || undefined, content: form.content.trim() });
      await query.refetch();
      setDraft(null);
      setResult(ok('Saved. Luna uses the new version from now on.'));
      onSaved();
    } catch (err) {
      setResult(bad(err, "Your changes weren't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      wide
      title={source?.name || 'Document'}
      onClose={onClose}
      footer={source && <>
        <Button variant="danger" onClick={() => onDelete(source)} className="push-left">Delete</Button>
        {form ? <>{draft && <Button onClick={() => { setDraft(null); setResult(null); }}>Cancel</Button>}<Button variant="primary" onClick={save} loading={saving} disabled={!form.content.trim()}>Save</Button></>
          : <><Button onClick={onClose}>Close</Button><Button variant="primary" onClick={() => setDraft({ name: source.name || '', content: source.content || '' })}>Edit</Button></>}
      </>}
    >
      <Loaded query={query} title="This document didn't load">
        {() => (
          <div className="stack">
            <div className="row small muted"><SourceStatus status={source.status} />{isFromShopify(source) ? 'From Shopify' : 'Added by you'}{(source.updated_at || source.created_at) && `, updated ${formatDateTime(source.updated_at || source.created_at)}`}</div>
            {form && isFromShopify(source) && <Notice>Your edits are safe. Importing from Shopify again won't overwrite them.</Notice>}
            {unread && <Notice tone="warning">We couldn't read this document. Paste its text below and save to add it.</Notice>}
            {form ? (
              <><Field label="Title"><input className="input" value={form.name} onChange={(e) => setDraft({ ...form, name: e.target.value })} /></Field><Field label="What Luna should know"><textarea className="input" rows={12} value={form.content} onChange={(e) => setDraft({ ...form, content: e.target.value })} /></Field></>
            ) : <div className="pre doc-text">{source.content || 'This document is empty.'}</div>}
            <Result value={result} />
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}
