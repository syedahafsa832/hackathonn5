import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import Sidebar from './Sidebar';
import ImpersonationBanner from './ImpersonationBanner';
import ConnectionBanner from './ConnectionBanner';
import { Wordmark } from './ui';

const COLLAPSE_KEY = 'resolv_sidebar_collapsed';

export default function Layout({ children }) {
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === 'true');
  const mainRef = useRef(null);

  const toggleCollapsed = () => {
    localStorage.setItem(COLLAPSE_KEY, String(!collapsed));
    setCollapsed(!collapsed);
  };

  useEffect(() => {
    setDrawerOpen(false);
    mainRef.current?.scrollTo(0, 0);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && setDrawerOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  return (
    <div className="app">
      <Sidebar collapsed={collapsed} onToggle={toggleCollapsed} />
      {drawerOpen && (
        <div className="drawer" onClick={(e) => e.target === e.currentTarget && setDrawerOpen(false)}>
          <Sidebar onClose={() => setDrawerOpen(false)} />
        </div>
      )}
      <div className="app-body">
        <ImpersonationBanner />
        <div className="mobile-bar">
          <button type="button" className="icon-btn" aria-label="Open menu" onClick={() => setDrawerOpen(true)}><Menu size={19} /></button>
          <Wordmark />
        </div>
        <ConnectionBanner />
        <main className="app-main" ref={mainRef}>{children}</main>
      </div>
    </div>
  );
}
