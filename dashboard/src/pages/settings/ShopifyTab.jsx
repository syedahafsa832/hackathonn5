import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import client from '../../api/client';
import ShopifyConnect from '../../components/ShopifyConnect';
import { bad, Button, Field, ok, Result, Section, Status, Tag, useConfirm } from '../../components/ui';
import { shopifyError } from '../../utils/shopify';
import { Loaded } from './shared';

const ABILITIES = ['Look up orders', 'Refund', 'Cancel orders', 'Change shipping addresses', 'Reship', 'Check stock'];

export default function ShopifyTab({ brand, back }) {
  const queryClient = useQueryClient();
  // "Couldn't check" and "not connected" are different answers, so a failed
  // check shows an error instead of inviting you to connect again.
  const status = useQuery({ queryKey: ['shopify-status'], queryFn: async () => (await client.get('/api/v1/settings/shopify')).data });
  const [result, setResult] = useState(() => (back.shopifyShop ? ok(`${back.shopifyShop} is connected.`) : null));
  const refresh = () => Promise.all([['shopify-status'], ['shopify-health'], ['brands']].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  return (
    <Section title="Shopify" description="Luna uses your store to answer order questions and prepare refunds, cancellations and changes.">
      <div className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        <Loaded query={status} title="We couldn't check your Shopify connection">
          {(s) => (s?.connected
            ? <Connected status={s} brand={brand} refresh={refresh} setResult={setResult} />
            : <div className="panel panel-pad"><ShopifyConnect brandId={brand.id} returnTo="settings" initialError={back.shopifyError && shopifyError(back.shopifyError)} /></div>)}
        </Loaded>
      </div>
    </Section>
  );
}

function Connected({ status, brand, refresh, setResult }) {
  const [confirm, confirmDialog] = useConfirm();
  const [disconnecting, setDisconnecting] = useState(false);
  const { data: health } = useQuery({ queryKey: ['shopify-health', brand.id], queryFn: async () => (await client.get(`/api/v2/brands/${brand.id}/shopify/health`)).data });
  const missing = health?.missing_scopes || [];

  const disconnect = async () => {
    if (!(await confirm({ title: 'Disconnect Shopify?', body: "Luna won't be able to look up orders or prepare refunds, cancellations and changes until you connect again.", action: 'Disconnect', danger: true }))) return;
    setDisconnecting(true);
    setResult(null);
    try {
      await client.post('/api/v1/settings/shopify/disconnect');
      setResult(ok('Shopify is disconnected.'));
      await refresh();
    } catch (err) {
      setResult(bad(err, "Shopify wasn't disconnected. Please try again."));
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-pad stack">
        <div className="spread">
          <div><div className="list-title">{status.shop_name || 'Shopify store'}</div><div className="list-sub">{status.shop_domain}</div></div>
          <Status tone={missing.length ? 'warning' : 'success'}>{missing.length ? 'Connected, needs a permission' : 'Connected'}</Status>
        </div>
        <div><div className="field-label">What Luna can do</div><div className="row" style={{ gap: 6 }}>{ABILITIES.map((a) => <Tag key={a}>{a}</Tag>)}</div></div>
        {health?.connected && (
          <details className="disclosure" open={missing.length > 0}>
            <summary>Permissions</summary>
            <dl className="facts">
              <dt>App</dt><dd>{health.app_name || 'Unknown'}</dd>
              {missing.length > 0 && <><dt>Missing</dt><dd className="row" style={{ gap: 5 }}>{missing.map((x) => <Tag key={x} tone="warning">{x}</Tag>)}</dd></>}
              <dt>Granted</dt><dd className="row" style={{ gap: 5 }}>{health.granted_scopes?.length ? health.granted_scopes.map((x) => <Tag key={x}>{x}</Tag>) : 'None'}</dd>
            </dl>
          </details>
        )}
        <details className="disclosure"><summary>Update the access token</summary><TokenForm status={status} refresh={refresh} setResult={setResult} /></details>
      </div>
      <div className="panel-foot"><Button variant="danger" size="sm" onClick={disconnect} loading={disconnecting}>Disconnect Shopify</Button></div>
      {confirmDialog}
    </div>
  );
}

function TokenForm({ status, refresh, setResult }) {
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setResult(null);
    try {
      const { data } = await client.post('/api/v1/settings/shopify/connect', { shop_domain: status.shop_domain, access_token: token.trim() });
      setToken('');
      setResult(ok(`Access token updated for ${data.shop_name || status.shop_domain}.`));
      refresh();
    } catch (err) {
      setError(bad(err, "Shopify didn't accept that token. Check it and try again.").text);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="stack-sm" onSubmit={save}>
      <Field label="New Admin API access token" error={error} hint="In Shopify, go to Settings, then Apps, then Develop apps to create one."><input className="input" type="password" autoComplete="off" placeholder="shpat_" value={token} onChange={(e) => setToken(e.target.value)} /></Field>
      <div><Button size="sm" type="submit" loading={saving} disabled={!token.trim()}>Update token</Button></div>
    </form>
  );
}
