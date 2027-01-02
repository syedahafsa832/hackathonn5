import { useState } from 'react';
import client, { extractErrorMessage } from '../api/client';
import AuthShell from '../components/AuthShell';
import { Button, Field, Notice } from '../components/ui';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await client.post('/api/v1/auth/password/reset-request', { email });
      setSent(true);
    } catch (err) {
      setError(extractErrorMessage(err, 'Something went wrong. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Reset your password" subtitle="We'll email you a link to choose a new one.">
      {sent ? (
        <Notice tone="success">If <strong>{email}</strong> has an account, we've sent a password reset link to it.</Notice>
      ) : (
        <form onSubmit={handleSubmit} className="stack">
          <Field label="Email">
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@brand.com" />
          </Field>
          <Notice tone="danger">{error}</Notice>
          <Button type="submit" variant="primary" loading={loading}>{loading ? 'Sending' : 'Send reset link'}</Button>
        </form>
      )}
    </AuthShell>
  );
}
