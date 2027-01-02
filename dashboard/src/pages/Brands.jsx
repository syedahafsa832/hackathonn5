import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import client from '../api/client';
import { gmailOAuthErrorMessage } from '../components/gmailOAuthErrors';
import HelpContactLink from '../components/HelpContactLink';
import { bad, Button, Empty, Field, LoadError, Notice, ok, Page, Result, Section, SkeletonRows, Status, Toggle } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { isEmailConnected, isShopifyConnected } from '../utils/brand';
import { formatMoney, plural } from '../utils/format';

export default function Brands() {
  const { brand, loading, error, refetch, invalidate } = useBrand();
  return (
    <Page narrow title="Store" description="How your store appears to customers, and the refund rules Luna follows.">
      <GmailReturn />
      {brand ? (
        <>
          <Connections brand={brand} />
          <Identity key={`i${brand.id}`} brand={brand} onSaved={invalidate} />
          <RefundPolicy key={`r${brand.id}`} brand={brand} onSaved={invalidate} />
        </>
      ) : (
        <div className="panel">
          {error ? <LoadError title="Your store didn't load" error={error} onRetry={refetch} />
            : loading ? <SkeletonRows rows={4} />
              : <Empty title="We couldn't find your store" action={<Button onClick={() => refetch()}>Check again</Button>}>This can happen right after signing up. If it keeps happening, <HelpContactLink context="Store: couldn't find store" />.</Empty>}
        </div>
      )}
    </Page>
  );
}

// Google sends people back here after they connect Gmail from this page.
function GmailReturn() {
  const [params, setParams] = useSearchParams();
  const [back] = useState(() => ({ connected: params.get('gmail_connected') === '1', email: params.get('email'), error: params.get('gmail_error') }));
  useEffect(() => { if (back.connected || back.error) setParams({}, { replace: true }); }, [back, setParams]);
  if (!back.connected && !back.error) return null;
  return (
    <div className="section">
      {back.error
        ? <Notice tone="danger" title="Gmail wasn't connected" action={<Button size="sm" to="/settings?tab=email">Try again</Button>}>{gmailOAuthErrorMessage(back.error)}</Notice>
        : <Notice tone="success" title="Gmail is connected for sending" action={<Button size="sm" to="/settings?tab=email">Finish email setup</Button>}>{back.email}</Notice>}
    </div>
  );
}

function Connections({ brand }) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const shopify = isShopifyConnected(brand);
  const email = isEmailConnected(brand);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const { data } = await client.post(`/api/brands/${brand.id}/test-connection`);
      setResult(data?.success ? ok('Shopify is connected and responding.') : bad(data?.error || "Shopify didn't respond. Try reconnecting in Settings."));
    } catch (err) {
      setResult(bad(err, "We couldn't check the connection. Please try again."));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section title="Connections">
      <div className="panel">
        <div className="list">
          <div className="is-wrap">
            <div className="grow"><div className="row"><span className="list-title">Shopify</span><Status tone={shopify ? 'success' : 'warning'}>{shopify ? 'Connected' : 'Not connected'}</Status></div><div className="list-sub">{shopify ? brand.shopify_shop_name || brand.shopify_domain : 'Luna needs this to look up orders.'}</div></div>
            <div className="row">{shopify && <Button size="sm" variant="ghost" onClick={test} loading={testing}>Test connection</Button>}<Button size="sm" to="/settings?tab=shopify">{shopify ? 'Manage' : 'Connect'}</Button></div>
          </div>
          <div className="is-wrap">
            <div className="grow"><div className="row"><span className="list-title">Support email</span><Status tone={email ? 'success' : 'warning'}>{email ? 'Connected' : 'Not connected'}</Status></div><div className="list-sub">{brand.gmail_send_email || brand.support_email || (email ? 'Connected through Gmail' : 'Luna needs this to answer customer emails.')}</div></div>
            <Button size="sm" to="/settings?tab=email">{email ? 'Manage' : 'Connect'}</Button>
          </div>
        </div>
        {result && <div className="panel-pad" style={{ borderTop: '1px solid var(--line)' }}><Result value={result} onDismiss={() => setResult(null)} /></div>}
      </div>
    </Section>
  );
}

function useForm(initial) {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(initial);
  return {
    form,
    dirty: Object.keys(form).some((k) => form[k] !== saved[k]),
    set: (key) => (e) => setForm((f) => ({ ...f, [key]: e?.target ? e.target.value : e })),
    markSaved: () => setSaved(form),
  };
}

function Identity({ brand, onSaved }) {
  const { form, set, dirty, markSaved } = useForm({ name: brand.name || '', agent_name: brand.agent_name || 'Luna', email_signature: brand.email_signature || '' });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      await client.put(`/api/brands/${brand.id}`, form);
      markSaved();
      onSaved();
      setResult(ok('Saved.'));
    } catch (err) {
      setResult(bad(err, "Your changes weren't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Section title="What customers see">
      <form className="panel" onSubmit={save}>
        <div className="panel-pad stack">
          <div className="form-grid">
            <Field label="Store name"><input className="input" required value={form.name} onChange={set('name')} /></Field>
            <Field label="Assistant name" hint="Shown in chat and email replies"><input className="input" maxLength={20} value={form.agent_name} onChange={set('agent_name')} /></Field>
            <Field className="full" label="Email signature"><input className="input" placeholder="With care, Luna" value={form.email_signature} onChange={set('email_signature')} /></Field>
          </div>
          <Result value={result} onDismiss={() => setResult(null)} />
        </div>
        <div className="panel-foot"><Button variant="primary" type="submit" loading={saving} disabled={!dirty}>Save</Button></div>
      </form>
    </Section>
  );
}

const parseIds = (text) => text.split(',').map((x) => x.trim()).filter(Boolean);
const areIds = (text) => parseIds(text).every((x) => /^\d+$/.test(x));

function RefundPolicy({ brand, onSaved }) {
  const { form, set, dirty, markSaved } = useForm({ return_policy_days: String(brand.return_policy_days ?? 30), exclude_digital_products: !!brand.exclude_digital_products, refund_notes: brand.refund_notes || '' });
  const [lists, setLists] = useState({}); // only what has been edited
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const base = `/api/v2/brands/${brand.id}/refund-policy`;
  const stored = useQuery({
    queryKey: ['refund-exclusions', brand.id],
    queryFn: async () => {
      const [products, collections] = await Promise.all([client.get(`${base}/excluded-products`), client.get(`${base}/excluded-collections`)]);
      return { products: (products.data?.ids || []).join(', '), collections: (collections.data?.ids || []).join(', ') };
    },
  });
  const listValue = (key) => lists[key] ?? stored.data?.[key] ?? '';
  const changedLists = ['products', 'collections'].filter((k) => lists[k] !== undefined && lists[k] !== stored.data?.[k]);
  const days = Number(form.return_policy_days);
  const validDays = form.return_policy_days !== '' && Number.isInteger(days) && days >= 0;

  const save = async (e) => {
    e.preventDefault();
    if (!validDays || !changedLists.every((k) => areIds(lists[k]))) return;
    setSaving(true);
    setResult(null);
    try {
      // Each list is sent only if it loaded and was edited. Saving a list that
      // never loaded would replace the real one with nothing.
      await Promise.all([
        dirty && client.patch(`/api/v2/brands/${brand.id}`, { ...form, return_policy_days: days }),
        ...changedLists.map((k) => client.put(`${base}/excluded-${k}`, { ids: parseIds(lists[k]).map(Number) })),
      ]);
      markSaved();
      await stored.refetch();
      setLists({});
      onSaved();
      setResult(ok('Refund rules saved.'));
    } catch (err) {
      setResult(bad(err, "Some of your refund rules weren't saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const idField = (key, label) => (
    <Field label={label} hint={stored.error ? "These didn't load, so they can't be changed right now." : 'Shopify IDs, separated by commas'} error={areIds(listValue(key)) ? undefined : 'Use numbers only, separated by commas.'}>
      <input className="input num" disabled={!stored.data} placeholder={stored.isPending ? 'Loading' : 'None'} value={listValue(key)} onChange={(e) => setLists((l) => ({ ...l, [key]: e.target.value }))} />
    </Field>
  );

  return (
    <Section title="Refund rules" description="Luna checks these before she prepares a refund.">
      <form className="panel" onSubmit={save}>
        <div className="panel-pad stack">
          <Field label="Return window (days)" error={validDays ? undefined : 'Enter a whole number of days.'} hint={validDays ? (days === 0 ? 'No returns accepted' : `Customers can ask within ${plural(days, 'day')}`) : undefined}><input className="input num" style={{ maxWidth: 120 }} type="number" min="0" step="1" value={form.return_policy_days} onChange={set('return_policy_days')} /></Field>
          <Toggle title="Don't refund digital products" description="Luna will tell customers these can't be returned." checked={form.exclude_digital_products} onChange={set('exclude_digital_products')} />
          <div className="form-grid">{idField('products', 'Products that are final sale')}{idField('collections', 'Collections that are final sale')}</div>
          <Field label="Anything else Luna should know about refunds"><textarea className="input" rows={3} value={form.refund_notes} onChange={set('refund_notes')} /></Field>
          {brand.auto_approve_threshold != null && <p className="small muted">Auto-approve limit on this account: {formatMoney(brand.auto_approve_threshold)}</p>}
          <Result value={result} onDismiss={() => setResult(null)} />
        </div>
        <div className="panel-foot"><Button variant="primary" type="submit" loading={saving} disabled={!dirty && !changedLists.length}>Save</Button></div>
      </form>
    </Section>
  );
}
