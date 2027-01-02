import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, ExternalLink } from 'lucide-react';
import client from '../api/client';
import EmailForwardingSetup from '../components/EmailForwardingSetup';
import { gmailOAuthErrorMessage } from '../components/gmailOAuthErrors';
import HelpContactLink from '../components/HelpContactLink';
import ShopifyConnect from '../components/ShopifyConnect';
import { bad, Button, Empty, LoadError, Luna, Notice, ok, Result, SkeletonRows, Status, useConfirm, useDocumentTitle, Wordmark } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import { useAiMode } from '../hooks/useApi';
import { isEmailConnected, isLiveMode, isShopifyConnected } from '../utils/brand';
import { shopifyError } from '../utils/shopify';

const STEPS = ['Connect Shopify', 'Teach Luna your store', 'Connect support email', 'Choose a reply style', 'Try Luna', 'Go live'];
const importStatus = async (brandId) => (await client.get(`/api/v2/brands/${brandId}/shopify/import-status`)).data;

// Shopify and Google both send people back here with the outcome in the URL.
function readReturn() {
  const p = new URLSearchParams(window.location.search);
  const shop = p.get('shopify_connected') === '1';
  const gmail = p.get('gmail_connected') === '1' || p.get('gmail_error');
  return {
    shopifyError: p.get('shopify_error') && shopifyError(p.get('shopify_error')),
    shop: shop && { name: p.get('shop_name') || p.get('shop_domain') || 'Your store', products: p.get('products'), orders: p.get('orders') },
    gmail: gmail && (p.get('gmail_error') ? bad(gmailOAuthErrorMessage(p.get('gmail_error'))) : ok('Gmail is connected. One step left: turn on forwarding.')),
  };
}

// Pick up at the first step that isn't done, based on the store's own record.
async function resumeStep(brand, back) {
  if (back.gmail) return 3;
  if (back.shopifyError || !isShopifyConnected(brand)) return 1;
  if (back.shop) return 2;
  let imported = true; // if this check fails, don't send someone back a step
  try { imported = (await importStatus(brand.id))?.sources?.some((x) => x.status === 'completed'); } catch { /* keep going */ }
  if (!imported) return 2;
  if (!isEmailConnected(brand)) return 3;
  if (!brand.reply_style_mode && !brand.reply_style_preset && localStorage.getItem('resolv_reply_style_done') !== 'true') return 4;
  return 5;
}

export default function Onboarding() {
  const navigate = useNavigate();
  const { brand, brands, error, refetch } = useBrand();
  const [back] = useState(readReturn);
  const [step, setStep] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const started = useRef(false);
  useDocumentTitle(step ? `Setup: ${STEPS[step - 1]}` : 'Setup');

  useEffect(() => { if (window.location.search) window.history.replaceState({}, '', window.location.pathname); }, []);
  useEffect(() => {
    if (!brand || started.current) return;
    started.current = true;
    resumeStep(brand, back).then(setStep);
  }, [brand, back]);
  useEffect(() => { window.scrollTo(0, 0); }, [step]);

  const done = brand && [isShopifyConnected(brand), step > 2 && isShopifyConnected(brand), isEmailConnected(brand), step > 4, step > 5, false];
  const next = () => setStep((s) => s + 1);
  const retry = async () => { setRetrying(true); await refetch(); setRetrying(false); };

  let content;
  if (error?.response?.status === 401) {
    content = <Empty title="You've been signed out" action={<Button variant="primary" onClick={() => navigate('/login')}>Sign in</Button>}>Sign in again and we'll pick up where you left off.</Empty>;
  } else if (!brand && (error || brands?.length === 0)) {
    // Signing up creates a store, so an empty list means something went wrong.
    content = <LoadError title="We couldn't load your account" error={error || new Error("This can happen right after signing up. Give it a few seconds and try again.")} onRetry={retry} retrying={retrying} />;
  } else if (!step) {
    content = <SkeletonRows rows={4} />;
  } else {
    const View = [Shopify, Import, Email, Style, Try, GoLive][step - 1];
    content = <View brand={brand} back={back} next={next} goTo={setStep} />;
  }

  return (
    <div className="onb">
      <aside className="onb-side">
        <Wordmark />
        <ol className="guide">
          {STEPS.map((title, i) => {
            const n = i + 1;
            const isDone = done?.[i] && n !== step;
            const canOpen = step && n !== step && (isDone || n < step);
            return (
              <li key={title} className={n === step ? 'is-current' : isDone ? 'is-done' : 'is-todo'} aria-current={n === step ? 'step' : undefined}>
                <span className="guide-mark">{isDone ? <Check size={14} aria-label="Done" /> : n}</span>
                <h3>{canOpen ? <button type="button" onClick={() => setStep(n)}>{title}</button> : title}</h3>
              </li>
            );
          })}
        </ol>
        <div className="onb-foot small"><Link to="/dashboard">Finish later</Link><HelpContactLink context={`Onboarding: step ${step || 1}`} label="Get help" /></div>
      </aside>
      <div className="onb-top">
        <div className="spread"><Wordmark /><div className="row small" style={{ gap: 14 }}><HelpContactLink context={`Onboarding: step ${step || 1}`} label="Get help" /><Link to="/dashboard">Finish later</Link></div></div>
        {step && <div style={{ marginTop: 14 }}><div className="small muted">Step {step} of {STEPS.length}</div><div className="meter" style={{ marginTop: 6 }}><i style={{ width: `${(step / STEPS.length) * 100}%` }} /></div></div>}
      </div>
      <main className="onb-main"><div>{content}</div></main>
    </div>
  );
}

function Shopify({ brand, back, next }) {
  if (isShopifyConnected(brand)) {
    return (
      <>
        <h1>Shopify is connected</h1>
        <p>{brand.shopify_shop_name || brand.shopify_domain}</p>
        <Button variant="primary" onClick={next}>Continue</Button>
      </>
    );
  }
  return (
    <>
      <h1>Connect your Shopify store</h1>
      <p>Luna reads your orders, products and policies so she can answer with facts, not guesses.</p>
      <ShopifyConnect brandId={brand.id} initialError={back.shopifyError} secondary={<Button variant="ghost" onClick={next}>Skip for now</Button>} />
    </>
  );
}

const SCOPES = { read_products: 'Products', read_content: 'Pages and blog posts' };

function Import({ brand, back, next, goTo }) {
  const connected = isShopifyConnected(brand);
  const startedAt = useRef(Date.now());
  const start = useQuery({
    queryKey: ['import-start', brand.id],
    queryFn: async () => { try { await client.post(`/api/v2/brands/${brand.id}/shopify/import`); } catch { /* an import may already be running; its status tells us */ } return true; },
    enabled: connected, staleTime: Infinity, retry: false,
  });
  const status = useQuery({
    queryKey: ['import-status', brand.id],
    queryFn: () => importStatus(brand.id),
    enabled: !!start.data,
    staleTime: 0,
    // It can take a moment for a new import to report that it is running.
    refetchInterval: ({ state }) => (state.error ? 3000 : state.data?.status === 'running' || (isWaiting(state.data) && Date.now() - startedAt.current < 30_000) ? 2000 : false),
  });

  if (!connected) {
    return (
      <>
        <h1>Nothing to import yet</h1>
        <p>Luna learns your products and policies from Shopify. You can connect it now, or later in Settings.</p>
        <div className="row"><Button variant="primary" onClick={() => goTo(1)}>Connect Shopify</Button><Button variant="ghost" onClick={next}>Continue without it</Button></div>
      </>
    );
  }

  const data = status.data;
  const missing = (data?.missing_scopes || []).map((x) => SCOPES[x] || x);
  const blocked = data?.status === 'blocked_missing_scopes';
  const running = !data || data.status === 'running' || (isWaiting(data) && status.isFetching);
  const report = data?.report || [];
  const title = blocked ? 'Shopify needs one more permission' : running ? 'Luna is learning your store' : data.status === 'failed' ? "The import didn't finish" : 'Luna knows your store';

  return (
    <>
      <h1>{title}</h1>
      <p>{blocked ? 'The connection works, but Luna can’t read everything she needs yet.' : 'Your products, return policy, shipping details and pages, so her answers match what you actually offer.'}</p>
      <div className="stack">
        {back.shop && <Notice tone="success" title={`${back.shop.name} is connected`}>{[back.shop.products && `${back.shop.products} products`, back.shop.orders && `${back.shop.orders} orders`].filter(Boolean).join(', ')}</Notice>}
        {!blocked && (
          <div className="panel list" aria-live="polite">
            {report.map((r) => (
              <div key={r.resource}>
                <span className="grow list-title">{r.resource}</span>
                {r.status === 'imported' ? <Status tone="success">{r.count} imported</Status> : r.status === 'skipped' ? <Status tone="warning">Skipped: {r.reason}</Status> : <Status>None found</Status>}
              </div>
            ))}
            {running && <div className="muted"><span className="spinner" aria-hidden /><span>{report.length ? 'Still working' : 'Starting the import'}. This carries on if you continue.</span></div>}
            {!running && !report.length && <div className="muted">There was nothing new to import.</div>}
          </div>
        )}
        {missing.length > 0 && !running && (
          <Notice tone="warning" title={`Missing access: ${missing.join(', ')}`}>
            {blocked ? 'Add' : 'You can carry on now, and add'} this in Shopify admin under Settings, Apps and sales channels, Develop apps, your app, Configuration. Save, reinstall the app, then reconnect Shopify here.
          </Notice>
        )}
        {status.error && !data && <Notice tone="info">We're having trouble checking progress. The import is still running and we'll keep trying.</Notice>}
        <div><Button variant="primary" onClick={next}>Continue</Button></div>
      </div>
    </>
  );
}
const isWaiting = (data) => !data?.status || data.status === 'not_started';

function Email({ brand, back, next }) {
  const [result, setResult] = useState(back.gmail);
  return (
    <>
      <h1>Connect your support email</h1>
      <p>Customer emails are forwarded to Luna, and replies go out from your own Gmail address. It takes about five minutes.</p>
      <div className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        <EmailForwardingSetup brandId={brand.id} returnTo="onboarding" onContinue={next} onSkip={next} />
      </div>
    </>
  );
}

function Style({ brand, next }) {
  const query = useQuery({ queryKey: ['reply-style', brand.id], queryFn: async () => (await client.get(`/api/v2/brands/${brand.id}/reply-style`)).data });
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const selected = picked || query.data?.preset || 'warm_friendly';

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      await client.patch(`/api/v2/brands/${brand.id}/reply-style`, { mode: 'preset', preset: selected });
      localStorage.setItem('resolv_reply_style_done', 'true');
      next();
    } catch (err) {
      setResult(bad(err, "Your choice wasn't saved. Try again, or set it later in Settings."));
      setSaving(false);
    }
  };
  return (
    <>
      <h1>How should Luna sound?</h1>
      <p>Pick the one closest to how you'd write. You can adjust it later in Settings.</p>
      <div className="stack">
        {query.data ? (
          <fieldset className="stack-sm">
            <legend className="sr-only">Reply style</legend>
            {(query.data.presets || []).map((p) => (
              <label key={p.id} className={`choice${selected === p.id ? ' is-on' : ''}`}>
                <input type="radio" name="style" checked={selected === p.id} onChange={() => setPicked(p.id)} />
                <span><strong>{p.label}</strong><span className="small muted" style={{ display: 'block' }}>{p.description}</span>{p.example_replies?.[0] && <span className="small" style={{ display: 'block', marginTop: 6 }}>“{p.example_replies[0]}”</span>}</span>
              </label>
            ))}
          </fieldset>
        ) : query.error ? <LoadError title="Reply styles didn't load" error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={3} />}
        <Result value={result} />
        <div className="row"><Button variant="primary" onClick={save} loading={saving} disabled={!query.data}>Save and continue</Button>{(query.error || result) && <Button variant="ghost" onClick={next}>Skip for now</Button>}</div>
      </div>
    </>
  );
}

// The practice store has its own sample data, so this works before anything is
// connected. It opens in a new tab to keep this place in setup.
function Try({ next }) {
  const tried = localStorage.getItem('resolv_test_reply_done') === 'true';
  const proceed = () => {
    if (localStorage.getItem('resolv_test_reply_done') !== 'true') localStorage.setItem('resolv_test_reply_skipped', 'true');
    next();
  };
  return (
    <>
      <h1>See Luna at work</h1>
      <p>In the practice store, Luna reads an order, checks the policy, and asks for your approval before acting. It's all sample data, so no real customer is affected.</p>
      <div className="stack">
        <Luna size={150} />
        {tried && <Status tone="success">You've tried the practice store</Status>}
        <div className="row"><Button variant={tried ? 'secondary' : 'primary'} href="/sandbox" target="_blank" rel="noopener noreferrer" icon={ExternalLink}>Open the practice store</Button><Button variant={tried ? 'primary' : 'ghost'} onClick={proceed}>Continue</Button></div>
      </div>
    </>
  );
}

function GoLive({ brand, goTo }) {
  const navigate = useNavigate();
  const mode = useAiMode(brand.id);
  const [confirm, confirmDialog] = useConfirm();
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const live = isLiveMode(mode.data);
  const checks = [['Shopify', isShopifyConnected(brand), 1], ['Support email', isEmailConnected(brand), 3]];

  const goLive = async () => {
    if (!(await confirm({ title: 'Turn Luna on?', body: 'Luna will draft replies to real customer emails and chats. Nothing is sent until you approve it. You can change this later in Settings.', action: 'Turn Luna on' }))) return;
    setSaving(true);
    setResult(null);
    try {
      await client.patch('/api/ai-mode', { mode: 'supervised', store_id: brand.id });
      await mode.refetch();
    } catch (err) {
      setResult(bad(err, "We couldn't turn Luna on. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h1>{live ? 'Luna is on' : 'Ready when you are'}</h1>
      <p>{live ? 'She is working on customer conversations now. Home shows what she has done and what needs you.' : 'Luna is paused, so no customer has heard from her yet. She starts by drafting replies for you to approve.'}</p>
      <div className="stack">
        <div className="panel list">
          {checks.map(([name, done, step]) => <div key={name}><span className="grow list-title">{name}</span><Status tone={done ? 'success' : 'warning'}>{done ? 'Connected' : 'Not connected'}</Status>{!done && <Button size="sm" onClick={() => goTo(step)}>Connect</Button>}</div>)}
          <div><span className="grow list-title">Luna</span>{mode.isPending ? <span className="skeleton" style={{ width: 80, height: 12 }} /> : mode.error ? <Status>Couldn't check</Status> : <Status tone={live ? 'success' : 'neutral'}>{live ? 'On' : 'Paused'}</Status>}</div>
        </div>
        <Result value={result} />
        <div className="row">
          {live ? <Button variant="primary" onClick={() => navigate('/dashboard')}>Go to Home</Button>
            : <><Button variant="primary" onClick={goLive} loading={saving} disabled={mode.isPending}>Turn Luna on</Button><Button variant="ghost" onClick={() => navigate('/dashboard')}>Do this later</Button></>}
        </div>
      </div>
      {confirmDialog}
    </>
  );
}
