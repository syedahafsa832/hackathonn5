import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../api/services';
import { bad, Button, Empty, ok, Page, QueryPanel, Result, Section, Status, Tag, useConfirm } from '../components/ui';
import { formatDate } from '../utils/format';
import { startImpersonation } from '../utils/impersonation';

const Connected = ({ yes }) => <Status tone={yes ? 'success' : 'neutral'}>{yes ? 'Connected' : 'No'}</Status>;

function Table({ head, children }) {
  return <div className="table-scroll"><table className="table"><thead><tr>{head.map((h) => <th key={h}>{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}

export default function Admin() {
  const tenants = useQuery({ queryKey: ['admin', 'tenants'], queryFn: async () => (await api.getAdminTenants()).tenants || [] });
  const allowed = tenants.error?.response?.status !== 403;
  const requests = useQuery({ queryKey: ['admin', 'upgrades'], queryFn: async () => (await api.getAdminUpgradeRequests()).requests || [], enabled: allowed });
  const applications = useQuery({ queryKey: ['admin', 'early-access'], queryFn: async () => (await api.getAdminEarlyAccess()).applications || [], enabled: allowed });
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [confirm, confirmDialog] = useConfirm();

  if (!allowed) return <Page title="Admin"><div className="panel"><Empty title="You don't have access to this page" action={<Button to="/dashboard">Go to Home</Button>}>It's only for tResolv staff.</Empty></div></Page>;

  const activate = async (r) => {
    if (!(await confirm({ title: `Activate ${r.requested_plan} for ${r.email}?`, body: "Only do this once you've confirmed the bank transfer.", action: 'Activate plan' }))) return;
    setBusy(r.id);
    setResult(null);
    try {
      await api.activateUpgradeRequest(r.id);
      setResult(ok(`${r.email} is now on ${r.requested_plan}.`));
      requests.refetch();
      tenants.refetch();
    } catch (err) {
      setResult(bad(err, "The plan wasn't activated. Please try again."));
    } finally {
      setBusy(null);
    }
  };
  // Swaps this session for a short-lived one limited to that customer, then
  // opens their Home page.
  const open = async (t) => {
    setBusy(t.id);
    setResult(null);
    try {
      const res = await api.impersonateTenant(t.id);
      startImpersonation(res.tenant, res.access_token);
    } catch (err) {
      setResult(bad(err, `We couldn't open ${t.company_name || t.email}'s account.`));
      setBusy(null);
    }
  };

  const count = (q) => (q.data ? ` (${q.data.length})` : '');
  return (
    <Page title="Admin">
      <Result value={result} onDismiss={() => setResult(null)} />
      <Section title={`Customers${count(tenants)}`} description="Open an account to see exactly what that customer sees.">
        <QueryPanel query={tenants} rows={5} errorTitle="Customers didn't load" isEmpty={(d) => !d.length} empty={<Empty title="No customers yet" />}>
          {(list) => (
            <Table head={['Customer', 'Plan', 'Signed up', 'Last sign-in', 'Gmail', 'Shopify', 'Conversations', '']}>
              {list.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.company_name || 'No name'}</strong> {t.is_super_admin && <Tag>Admin</Tag>}<div className="small muted">{t.email}</div></td>
                  <td>{t.plan_label || t.plan}</td><td>{formatDate(t.created_at)}</td><td>{formatDate(t.last_login_at) || 'Never'}</td>
                  <td><Connected yes={t.brands?.some((b) => b.gmail_connected)} /></td><td><Connected yes={t.brands?.some((b) => b.shopify_connected)} /></td>
                  <td className="num">{t.ticket_count}</td>
                  <td><Button size="sm" onClick={() => open(t)} loading={busy === t.id} disabled={!!busy}>Open account</Button></td>
                </tr>
              ))}
            </Table>
          )}
        </QueryPanel>
      </Section>
      <Section title="Upgrade requests" description="Activate after you've confirmed a bank transfer. Nothing is billed automatically.">
        <QueryPanel query={requests} rows={2} errorTitle="Upgrade requests didn't load" isEmpty={(d) => !d.length} empty={<Empty title="No upgrade requests" />}>
          {(list) => (
            <Table head={['Customer', 'Store', 'Plan', 'Payment reference', 'Submitted', 'Status', '']}>
              {list.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.name}</strong><div className="small muted">{r.email}</div></td><td>{r.brand || 'Not given'}</td><td>{r.requested_plan}</td>
                  <td style={{ overflowWrap: 'anywhere' }}>{r.transaction_reference || 'Not given'}</td><td>{formatDate(r.created_at)}</td>
                  <td><Status tone={r.status === 'pending' ? 'warning' : 'success'}>{r.status}</Status></td>
                  <td>{r.status === 'pending' && <Button size="sm" variant="primary" onClick={() => activate(r)} loading={busy === r.id} disabled={!!busy}>Activate</Button>}</td>
                </tr>
              ))}
            </Table>
          )}
        </QueryPanel>
      </Section>
      <Section title={`Early access${count(applications)}`}>
        <QueryPanel query={applications} rows={2} errorTitle="Applications didn't load" isEmpty={(d) => !d.length} empty={<Empty title="No applications yet" />}>
          {(list) => <Table head={['Name', 'Store', 'Monthly tickets', 'Note', 'Submitted']}>{list.map((a) => <tr key={a.email}><td><strong>{a.name}</strong><div className="small muted">{a.email}</div></td><td>{a.store_url}</td><td>{a.monthly_tickets || 'Not given'}</td><td>{a.note}</td><td>{formatDate(a.created_at)}</td></tr>)}</Table>}
        </QueryPanel>
      </Section>
      {confirmDialog}
    </Page>
  );
}
