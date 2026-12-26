import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import Login from './pages/Login';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Dashboard from './pages/Dashboard';
import CustomerVoice from './pages/CustomerVoice';
import Automation from './pages/Automation';
import Training from './pages/Training';
import ReviewQueue from './pages/ReviewQueue';
import Tickets from './pages/Tickets';
import TicketDetail from './pages/TicketDetail';
import Actions from './pages/Actions';
import Brands from './pages/Brands';
import Settings from './pages/Settings';
import Signup from './pages/Signup';
import AcceptInvite from './pages/AcceptInvite';
import GoogleAuthCallback from './pages/GoogleAuthCallback';
import Onboarding from './pages/Onboarding';
import QuarantineQueue from './pages/QuarantineQueue';
import Admin from './pages/Admin';
import Profile from './pages/Profile';
import Upgrade from './pages/Upgrade';
import Pay from './pages/Pay';
import Sandbox from './pages/Sandbox';

function ProtectedRoute({ children }) {
  const token = localStorage.getItem('resolv_token');
  const location = useLocation();
  if (!token) {
    // Someone arriving to subscribe: bring them back after signing in.
    if (location.pathname === '/upgrade') localStorage.setItem('after_auth', '/upgrade');
    return <Navigate to="/login" replace />;
  }
  return (
    <Layout>
      {/* key resets the boundary when navigating to a different page/ticket
          instead of getting stuck showing a stale error */}
      <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
    </Layout>
  );
}

function OnboardingRoute({ children }) {
  const token = localStorage.getItem('resolv_token');
  if (!token) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/accept-invite" element={<AcceptInvite />} />
        <Route path="/auth/google/callback" element={<GoogleAuthCallback />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
        <Route path="/customer-voice" element={<ProtectedRoute><CustomerVoice /></ProtectedRoute>} />
        <Route path="/automation" element={<ProtectedRoute><Automation /></ProtectedRoute>} />
        <Route path="/training" element={<ProtectedRoute><Training /></ProtectedRoute>} />
        <Route path="/review" element={<ProtectedRoute><ReviewQueue /></ProtectedRoute>} />
        <Route path="/tickets" element={<ProtectedRoute><Tickets /></ProtectedRoute>} />
        <Route path="/tickets/:ticket_id" element={<ProtectedRoute><TicketDetail /></ProtectedRoute>} />
        <Route path="/actions" element={<ProtectedRoute><Actions /></ProtectedRoute>} />
        <Route path="/quarantine" element={<ProtectedRoute><QuarantineQueue /></ProtectedRoute>} />
        <Route path="/brands" element={<ProtectedRoute><Brands /></ProtectedRoute>} />
        <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
        <Route path="/admin" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
        <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
        <Route path="/pay" element={<Pay />} />
        <Route path="/upgrade" element={<ProtectedRoute><Upgrade /></ProtectedRoute>} />
        <Route path="/sandbox/:scenarioId?" element={<ProtectedRoute><Sandbox /></ProtectedRoute>} />
        <Route path="/onboarding" element={<OnboardingRoute><Onboarding /></OnboardingRoute>} />
      </Routes>
    </BrowserRouter>
  );
}
