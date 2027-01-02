import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import client, { extractErrorMessage } from '../api/client';
import { saveSession, takeGoogleError } from '../api/session';
import AuthShell from '../components/AuthShell';
import GoogleAuthButton from '../components/GoogleAuthButton';
import { Button, Field, Notice } from '../components/ui';

export default function Signup() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '', company_name: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmEmailSent, setConfirmEmailSent] = useState(false);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  useEffect(() => { setError((current) => takeGoogleError() || current); }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const { data } = await client.post('/api/v1/auth/register', form);
      if (data.access_token) {
        saveSession(data);
        navigate('/onboarding');
      } else if (data.email_confirmation_required) {
        setConfirmEmailSent(true);
      } else {
        navigate('/login');
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Registration failed. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  if (confirmEmailSent) {
    return (
      <AuthShell title="Check your email" subtitle="One more step to finish creating your account.">
        <Notice tone="success">
          We sent a confirmation link to <strong>{form.email}</strong>. Open it, then come back and sign in.
        </Notice>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your account" subtitle="Connect your store and meet Luna, your AI support employee." footer={<>Already have an account? <Link to="/login">Sign in</Link></>}>
      <GoogleAuthButton text="signup_with" />
      <div className="or">or</div>
      <form onSubmit={handleSubmit} className="stack">
        <Field label="Company name">
          <input className="input" value={form.company_name} onChange={set('company_name')} required placeholder="Your brand name" autoComplete="organization" />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={form.email} onChange={set('email')} required autoComplete="email" placeholder="you@brand.com" />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <input className="input" type="password" value={form.password} onChange={set('password')} required autoComplete="new-password" />
        </Field>
        <Notice tone="danger">{error}</Notice>
        <Button type="submit" variant="primary" loading={loading}>{loading ? 'Creating account' : 'Create account'}</Button>
      </form>
    </AuthShell>
  );
}
