import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import client, { extractErrorMessage } from '../api/client';
import AuthShell from '../components/AuthShell';
import { Button, Field, Notice } from '../components/ui';

export default function ResetPassword() {
  const navigate = useNavigate();
  const [accessToken, setAccessToken] = useState(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    // React 18 StrictMode double-invokes effects in dev (mount, cleanup,
    // mount again) on the same component instance — without this guard,
    // the second pass would read the hash this same effect already
    // scrubbed on the first pass and incorrectly overwrite the correct
    // state with "invalid link".
    if (initialized.current) return;
    initialized.current = true;

    // Supabase's recovery email redirects here with the session in the URL
    // hash fragment (#access_token=...&type=recovery), not a query string.
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = params.get('access_token');
    // Scrub the token out of the visible URL/history immediately — the
    // hash fragment is never sent to any server, but it stays in the
    // address bar and browser history for as long as this page is open
    // otherwise, which is its own exposure (shoulder-surfing, screen
    // shares, synced history) even though it's never transmitted.
    window.history.replaceState(null, '', window.location.pathname);
    if (params.get('type') !== 'recovery' || !token) {
      setError('This reset link is invalid or has expired. Request a new one.');
      return;
    }
    setAccessToken(token);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      // Bypasses the shared `client` on purpose — its request interceptor
      // always attaches the signed-in user's own resolv_token, which would
      // overwrite this one-time recovery token.
      await axios.post(
        `${client.defaults.baseURL}/api/v1/auth/password/reset-confirm`,
        { new_password: password },
        { headers: { Authorization: `Bearer ${accessToken}` }, timeout: 35000 }
      );
      setDone(true);
      setTimeout(() => navigate('/login', { replace: true }), 2000);
    } catch (err) {
      setError(extractErrorMessage(err, 'Could not reset your password. The link may have expired.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Choose a new password" subtitle="You'll use it the next time you sign in." documentTitle="Reset password">
      {done ? (
        <Notice tone="success">Your password has been updated. Taking you to sign in.</Notice>
      ) : (
        <form onSubmit={handleSubmit} className="stack">
          <Field label="New password" hint="At least 8 characters.">
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" disabled={!accessToken} />
          </Field>
          <Field label="Confirm new password">
            <input className="input" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required autoComplete="new-password" disabled={!accessToken} />
          </Field>
          <Notice tone="danger">{error}</Notice>
          <Button type="submit" variant="primary" loading={loading} disabled={!accessToken}>{loading ? 'Updating' : 'Update password'}</Button>
          <div className="small"><Link to="/forgot-password">Request a new link</Link></div>
        </form>
      )}
    </AuthShell>
  );
}
