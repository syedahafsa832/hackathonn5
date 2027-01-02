import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Empty, Button, LoadError, Page, SkeletonRows } from '../components/ui';
import { useBrand } from '../context/BrandContext';
import AccountTab from './settings/AccountTab';
import CannedTab from './settings/CannedTab';
import EmailTab from './settings/EmailTab';
import FilterTab from './settings/FilterTab';
import IntegrationsTab from './settings/IntegrationsTab';
import KnowledgeTab from './settings/KnowledgeTab';
import LunaTab from './settings/LunaTab';
import ReplyStyleTab from './settings/ReplyStyleTab';
import ShopifyTab from './settings/ShopifyTab';
import TeamTab from './settings/TeamTab';
import WidgetTab from './settings/WidgetTab';

const GROUPS = [
  { label: 'Connections', tabs: [
    { id: 'email', label: 'Support email', View: EmailTab, store: true },
    { id: 'shopify', label: 'Shopify', View: ShopifyTab, store: true },
    { id: 'widget', label: 'Chat widget', View: WidgetTab, store: true },
    { id: 'integrations', label: 'Delivery tracking', View: IntegrationsTab },
  ] },
  { label: 'Luna', tabs: [
    { id: 'luna', label: 'Sending replies', View: LunaTab, store: true },
    { id: 'reply-style', label: 'Reply style', View: ReplyStyleTab, store: true },
    { id: 'kb', label: 'Knowledge base', View: KnowledgeTab, store: true },
    { id: 'canned', label: 'Saved replies', View: CannedTab },
    { id: 'filter', label: 'Email filter', View: FilterTab },
  ] },
  { label: 'Account', tabs: [
    { id: 'team', label: 'Team', View: TeamTab },
    { id: 'account', label: 'Your account', View: AccountTab },
  ] },
];
const TABS = GROUPS.flatMap((g) => g.tabs);
const pathFor = (id) => `/settings?tab=${id}`;

// Google and Shopify send people back with the outcome in the URL.
const readReturn = (p) => ({
  gmailConnected: p.get('gmail_connected') === '1',
  gmailError: p.get('gmail_error'),
  shopifyShop: p.get('shopify_connected') === '1' ? p.get('shop_name') || p.get('shop_domain') || 'Your store' : null,
  shopifyError: p.get('shopify_error'),
});

export default function Settings() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const [back] = useState(() => readReturn(params));
  const returnTab = params.has('shopify_connected') || params.has('shopify_error') ? 'shopify' : params.has('gmail_connected') || params.has('gmail_error') ? 'email' : null;
  const wanted = returnTab || params.get('tab') || location.state?.tab;
  const tab = TABS.find((t) => t.id === wanted) || TABS[0];
  const { brand, loading, error, refetch } = useBrand();

  useEffect(() => { if (returnTab) navigate(pathFor(returnTab), { replace: true }); }, [returnTab, navigate]);

  return (
    <Page title="Settings" documentTitle={`${tab.label}, Settings`}>
      <div className="settings">
        <nav className="settings-nav" aria-label="Settings">
          {GROUPS.map((g) => (
            <div key={g.label}>
              <div className="nav-label">{g.label}</div>
              {g.tabs.map((t) => <Link key={t.id} to={pathFor(t.id)} className={t === tab ? 'active' : undefined} aria-current={t === tab ? 'page' : undefined}>{t.label}</Link>)}
            </div>
          ))}
        </nav>
        <select className="input settings-pick" aria-label="Settings section" value={tab.id} onChange={(e) => navigate(pathFor(e.target.value))}>
          {GROUPS.map((g) => <optgroup key={g.label} label={g.label}>{g.tabs.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</optgroup>)}
        </select>
        <div key={tab.id}>
          {!tab.store || brand ? <tab.View brand={brand} back={back} />
            : <div className="panel">{error ? <LoadError title="Your store didn't load" error={error} onRetry={refetch} /> : loading ? <SkeletonRows rows={4} /> : <Empty title="We couldn't find your store" action={<Button onClick={() => refetch()}>Check again</Button>}>These settings belong to a store, so there's nothing to change yet.</Empty>}</div>}
        </div>
      </div>
    </Page>
  );
}
