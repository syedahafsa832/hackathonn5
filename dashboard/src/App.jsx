import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import ConnectionBanner from './components/ConnectionBanner';
import { Button, Empty, SkeletonRows, Wordmark } from './components/ui';

// Each page is its own download, so the first screen doesn't wait for all of them.
const importDashboard = () => import('./pages/Dashboard');
const importInbox = () => import('./pages/Inbox');
const importActions = () => import('./pages/Actions');
const Dashboard = lazy(importDashboard);
const Inbox = lazy(importInbox);
const Actions = lazy(importActions);
const Login = lazy(() => import('./pages/Login'));
const Signup = lazy(() => import('./pages/Signup'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const AcceptInvite = lazy(() => import('./pages/AcceptInvite'));
const GoogleAuthCallback = lazy(() => import('./pages/GoogleAuthCallback'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const CustomerVoice = lazy(() => import('./pages/CustomerVoice'));
const Results = lazy(() => import('./pages/Results'));
const Automation = lazy(() => import('./pages/Automation'));
const Training = lazy(() => import('./pages/Training'));
const ReviewQueue = lazy(() => import('./pages/ReviewQueue'));
const QuarantineQueue = lazy(() => import('./pages/QuarantineQueue'));
const Brands = lazy(() => import('./pages/Brands'));
const Settings = lazy(() => import('./pages/Settings'));
const Admin = lazy(() => import('./pages/Admin'));
const Profile = lazy(() => import('./pages/Profile'));
const Upgrade = lazy(() => import('./pages/Upgrade'));
const Pay = lazy(() => import('./pages/Pay'));
const Sandbox = lazy(() => import('./pages/Sandbox'));

function PageSkeleton() {
  return (
    <div className="page" aria-busy="true">
      <div className="skeleton" style={{ height: 24, width: 180, marginBottom: 28 }} />
      <div className="panel"><SkeletonRows rows={6} /></div>
    </div>
  );
}

function AppShell() {
  const location = useLocation();
  useEffect(() => {
    // Fetch the most-used pages once the first one has settled.
    const timer = setTimeout(() => { [importDashboard, importInbox, importActions].forEach((load) => load().catch(() => {})); }, 2500);
    return () => clearTimeout(timer);
  }, []);

  if (!localStorage.getItem('resolv_token')) {
    // Someone arriving to subscribe: bring them back after signing in.
    if (location.pathname === '/upgrade') localStorage.setItem('after_auth', '/upgrade');
    return <Navigate to="/login" replace />;
  }
  return (
    <Layout>
      {/* Keyed by section so a crash on one page clears when you go to another. */}
      <ErrorBoundary key={location.pathname.split('/')[1]}>
        <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
      </ErrorBoundary>
    </Layout>
  );
}

function SignedOutShell() {
  return (
    <ErrorBoundary>
      <ConnectionBanner />
      <Suspense fallback={<div className="auth" aria-busy="true"><Wordmark /></div>}><Outlet /></Suspense>
    </ErrorBoundary>
  );
}

function OnboardingRoute() {
  return localStorage.getItem('resolv_token') ? <Onboarding /> : <Navigate to="/login" replace />;
}

const NotFound = () => (
  <div className="page">
    <Empty luna title="This page doesn't exist" action={<Button variant="primary" to="/dashboard">Go to Home</Button>}>
      The link may be old or mistyped.
    </Empty>
  </div>
);

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route element={<SignedOutShell />}>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/accept-invite" element={<AcceptInvite />} />
          <Route path="/auth/google/callback" element={<GoogleAuthCallback />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/pay" element={<Pay />} />
          <Route path="/onboarding" element={<OnboardingRoute />} />
        </Route>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/tickets/:ticket_id?" element={<Inbox />} />
          <Route path="/actions" element={<Actions />} />
          <Route path="/results" element={<Results />} />
          <Route path="/training" element={<Training />} />
          <Route path="/automation" element={<Automation />} />
          <Route path="/review" element={<ReviewQueue />} />
          <Route path="/sandbox/:scenarioId?" element={<Sandbox />} />
          <Route path="/customer-voice" element={<CustomerVoice />} />
          <Route path="/quarantine" element={<QuarantineQueue />} />
          <Route path="/brands" element={<Brands />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/upgrade" element={<Upgrade />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
