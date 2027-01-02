import { useState } from 'react';
import client from '../api/client';
import { parseShopDomain } from '../utils/shopify';
import { bad, Button, Field, Result } from './ui';

/** Store address, what we ask for, and the hand-off to Shopify. */
export default function ShopifyConnect({ brandId, returnTo = 'onboarding', initialError, secondary }) {
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [result, setResult] = useState(initialError ? bad(initialError) : null);
  const [loading, setLoading] = useState(false);
  const shop = parseShopDomain(value);

  const connect = async (e) => {
    e.preventDefault();
    setResult(null);
    if (!shop) {
      setFieldError(value.trim() ? 'Use your myshopify.com address, not your custom domain.' : 'Enter your store address.');
      return;
    }
    if (!brandId) {
      setResult(bad("We couldn't find your workspace. Refresh the page and try again."));
      return;
    }
    setLoading(true);
    try {
      const { data } = await client.get(`/api/v2/brands/${brandId}/shopify/oauth/start`, { params: { shop, return_to: returnTo } });
      window.location.href = data.auth_url;
    } catch (err) {
      setResult(bad(err, "We couldn't start the Shopify connection. Check the store address and try again."));
      setLoading(false);
    }
  };

  return (
    <form className="stack" onSubmit={connect} noValidate>
      <Result value={result} />
      <Field label="Store address" error={fieldError} hint={shop && !value.includes('.myshopify.com') ? `We'll connect ${shop}` : 'In Shopify admin, look under Settings, then Domains.'}>
        <input className="input" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="yourstore.myshopify.com" value={value} onChange={(e) => { setValue(e.target.value); setFieldError(''); }} />
      </Field>
      <div>
        <div className="field-label">What tResolv will be able to do</div>
        <ul className="bullets">
          <li>Look up orders, including who placed them, so Luna can answer order questions</li>
          <li>Read products, policies and pages, so her answers match your store</li>
          <li>Carry out cancellations, refunds and address changes you approve</li>
        </ul>
        <p className="small muted" style={{ marginTop: 8 }}>We don't ask for access to billing, your theme or store settings.</p>
      </div>
      <details className="disclosure">
        <summary>What happens on Shopify</summary>
        <ol className="steps small">
          <li>You'll leave tResolv for a moment and land in your Shopify admin.</li>
          <li>Sign in if asked, with an account that can install apps on this store.</li>
          <li>Review the permissions Shopify lists, then choose <strong>Install app</strong>.</li>
          <li>Shopify brings you straight back here and we confirm the connection.</li>
        </ol>
      </details>
      <div className="row">
        <Button variant="primary" type="submit" loading={loading}>{loading ? 'Opening Shopify' : 'Continue to Shopify'}</Button>
        {secondary}
      </div>
    </form>
  );
}
