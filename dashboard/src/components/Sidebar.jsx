import { useEffect, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  ChartNoAxesCombined, ClipboardCheck, CreditCard, FlaskConical, GraduationCap, House, Inbox, LifeBuoy, LogOut, MailWarning,
  MessageSquareHeart, PanelLeftClose, PanelLeftOpen, Settings, ShieldCheck, Store, UserRound, UserRoundCheck, Workflow, X,
} from 'lucide-react';
import { useActions, useEscalations, useMe, useQuarantineCount, useTickets } from '../hooks/useApi';
import { useAuth } from '../hooks/useAuth';
import { buildMailto } from './HelpContactLink';
import Avatar from './Avatar';
import { Wordmark } from './ui';

// Grouped by what a merchant is doing: running support, seeing and improving
// Luna's work, hearing from customers. Setup sits apart at the bottom. Only
// work that is waiting for a person gets a filled badge.
const NAV = [
  { items: [
    { to: '/dashboard', label: 'Home', icon: House },
    { to: '/tickets', label: 'Inbox', icon: Inbox, count: 'unread' },
    { to: '/actions', label: 'Needs you', icon: UserRoundCheck, count: 'waiting', alert: true },
  ] },
  { label: 'Luna', items: [
    { to: '/results', label: 'Results', icon: ChartNoAxesCombined },
    { to: '/training', label: 'Training', icon: GraduationCap },
    { to: '/review', label: 'Review replies', icon: ClipboardCheck },
    { to: '/automation', label: 'Automation', icon: Workflow },
    { to: '/sandbox', label: 'Practice store', icon: FlaskConical },
  ] },
  { label: 'Customers', items: [
    { to: '/customer-voice', label: 'Feedback', icon: MessageSquareHeart },
    { to: '/quarantine', label: 'Held emails', icon: MailWarning, count: 'held' },
  ] },
  { foot: true, items: [
    { to: '/brands', label: 'Store', icon: Store },
    { to: '/settings', label: 'Settings', icon: Settings },
  ] },
];

const countUnread = (tickets) => tickets.filter((t) => t.unread_count > 0).length;

export default function Sidebar({ collapsed = false, onToggle, onClose }) {
  const { data: escalations = [] } = useEscalations();
  const { data: actions = [] } = useActions('pending');
  const { data: held = 0 } = useQuarantineCount();
  const { data: unread = 0 } = useTickets({ select: countUnread });
  const counts = { unread, held, waiting: actions.length + escalations.length };

  return (
    <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}`}>
      <div className="sidebar-head">
        {!collapsed && <Link to="/dashboard" aria-label="tResolv home" style={{ textDecoration: 'none' }}><Wordmark /></Link>}
        {onClose
          ? <button type="button" className="icon-btn" aria-label="Close menu" onClick={onClose}><X size={18} /></button>
          : (
            <button type="button" className="icon-btn" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={onToggle}>
              {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          )}
      </div>
      <nav aria-label="Main">
        {NAV.map((group) => (
          <div key={group.items[0].to} className={group.foot ? 'nav-foot' : undefined}>
            {group.label && <div className="nav-label">{group.label}</div>}
            {group.items.map(({ to, label, icon: Icon, count, alert }) => (
              <NavLink key={to} to={to} className="nav-link" title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined} onClick={onClose}>
                <Icon size={16} strokeWidth={1.9} aria-hidden />
                {!collapsed && <span className="grow truncate">{label}</span>}
                {counts[count] > 0 && <span className={`nav-count${alert ? ' is-alert' : ''}`}>{counts[count] > 99 ? '99+' : counts[count]}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <AccountMenu collapsed={collapsed} onNavigate={onClose} />
    </aside>
  );
}

// team_role is "admin" for the account owner, so only invited people see a role.
const TEAM_ROLES = { team_member: 'Team member', viewer: 'Viewer' };

function AccountMenu({ collapsed, onNavigate }) {
  const { data: me } = useMe();
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (e.key === 'Escape' || (e.type === 'mousedown' && !ref.current.contains(e.target))) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  const name = me?.company_name || me?.email || 'Your account';
  const role = TEAM_ROLES[me?.team_role];
  const choose = () => { setOpen(false); onNavigate?.(); };

  return (
    <div className="sidebar-foot" ref={ref}>
      {open && (
        <div className="menu" style={{ bottom: 'calc(100% + 4px)', left: 10 }}>
          <Link className="menu-item" to="/profile" onClick={choose}><UserRound size={16} />Profile</Link>
          <Link className="menu-item" to="/upgrade" onClick={choose}><CreditCard size={16} />Plan and billing</Link>
          {me?.is_super_admin && <Link className="menu-item" to="/admin" onClick={choose}><ShieldCheck size={16} />Admin</Link>}
          <a className="menu-item" href={buildMailto('tResolv dashboard')}><LifeBuoy size={16} />Email support</a>
          <button type="button" className="menu-item" onClick={logout}><LogOut size={16} />Sign out</button>
        </div>
      )}
      <button type="button" className="account-btn" aria-expanded={open} aria-label="Account menu" onClick={() => setOpen(!open)}>
        <Avatar name={me?.company_name} email={me?.email} size={26} />
        {!collapsed && (
          <span className="grow">
            <span className="truncate" style={{ display: 'block', fontWeight: 500, lineHeight: 1.3 }}>{name}</span>
            {role && <span className="muted">{role}</span>}
          </span>
        )}
      </button>
    </div>
  );
}
