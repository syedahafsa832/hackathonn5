import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import client, { extractErrorMessage } from '../api/client';
import { saveSession } from '../api/session';
import AuthShell from '../components/AuthShell';
import { Button, Field, Notice, Segmented } from '../components/ui';
import GoogleAuthButton from '../components/GoogleAuthButton';

// GoogleAuthButton is a plain <a href> that navigates the whole page to the
// backend's redirect-based OAuth flow (see its own docstring) — there's no
// callback to hand the invite token to once Google redirects back. sessionStorage
// is the handoff: set synchronously on click (before the browser's default
// navigation runs), read back by GoogleAuthCallback.jsx after the round trip.
const PENDING_INVITE_KEY = 'resolv_pending_invite_token';
const ROLES = { admin: 'Admin', team_member: 'Team member', viewer: 'Viewer' };

// Invited user's entry point: preview the invite, then sign up or log in
// through the EXISTING auth endpoints (same as Signup/Login), then accept.
export default function AcceptInvite() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') || '';

  const [invite, setInvite] = useState(null);
  const [mode, setMode] = useState('signup'); // 'signup' | 'login'
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');

  useEffect(() => {
    if (!token) { setPreviewError('Missing invite link.'); return; }
    client.get(`/api/v1/team/invites/${token}`)
      .then(res => setInvite(res.data))
      .catch(err => setPreviewError(extractErrorMessage(err, 'This invite is invalid or has expired.')));
  }, [token]);

  // GoogleAuthCallback.jsx redirects back here with this set when the
  // Google account it signed in couldn't be linked to this invite (e.g. a
  // different email) — surfaced as a normal error, no invite was touched.
  useEffect(() => {
    const oauthError = params.get('oauth_error');
    if (oauthError) {
      setError(oauthError);
      window.history.replaceState(null, '', window.location.pathname + window.location.search.replace(/[?&]oauth_error=[^&]*/, ''));
    }
  }, [params]);

  const startGoogle = () => {
    sessionStorage.setItem(PENDING_INVITE_KEY, token);
  };

  const finishAccept = async () => {
    const res = await client.post(`/api/v1/team/invites/${token}/accept`);
    return res.data;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const path = mode === 'signup' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const body = mode === 'signup'
        ? { email: invite.email, password, company_name: invite.company_name }
        : { email: invite.email, password };
      const res = await client.post(path, body);
      if (!res.data.access_token) {
        setError('Check your email to confirm your account, then come back to this link to accept the invite.');
        return;
      }
      saveSession(res.data);

      await finishAccept();
      navigate('/dashboard');
    } catch (err) {
      setError(extractErrorMessage(err, 'Something went wrong. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const role = ROLES[invite?.role] || invite?.role;

  return (
    <AuthShell
      title={invite ? `Join ${invite.company_name}` : 'Join the team'}
      subtitle={invite ? `You've been invited to tResolv as ${role === 'Admin' ? 'an' : 'a'} ${role}.` : 'Opening your invitation.'}
      documentTitle="Accept invite"
    >
      {previewError ? (
        <Notice tone="danger">{previewError}</Notice>
      ) : !invite ? (
        <div className="stack" role="status" aria-label="Loading invite">
          <div className="skeleton" style={{ height: 36 }} /><div className="skeleton" style={{ height: 36 }} />
        </div>
      ) : invite.status !== 'pending' ? (
        <Notice tone="danger">This invite has already been used or revoked.</Notice>
      ) : (
        <div className="stack">
          <p>Sign up or sign in as <strong>{invite.email}</strong> to accept.</p>
          <Segmented label="Account" value={mode} onChange={setMode} items={[{ id: 'signup', label: 'New here' }, { id: 'login', label: 'I have an account' }]} />
          <div onClick={startGoogle}>
            <GoogleAuthButton text={mode === 'signup' ? 'signup_with' : 'continue_with'} />
          </div>
          <div className="or" style={{ margin: 0 }}>or</div>
          <form onSubmit={handleSubmit} className="stack">
            <Field label={mode === 'signup' ? 'Create a password' : 'Password'} hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
              <input className="input" type="password" required minLength={mode === 'signup' ? 8 : undefined} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Notice tone="danger">{error}</Notice>
            <Button type="submit" variant="primary" loading={loading}>{mode === 'signup' ? 'Sign up and join' : 'Sign in and join'}</Button>
          </form>
        </div>
      )}
    </AuthShell>
  );
}
