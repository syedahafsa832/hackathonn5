import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import client, { extractErrorMessage } from '../api/client';
import { saveSession, takeGoogleError } from '../api/session';
import AuthShell from '../components/AuthShell';
import GoogleAuthButton from '../components/GoogleAuthButton';
import { Button, Field, Notice } from '../components/ui';

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setError((current) => takeGoogleError() || current); }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data } = await client.post('/api/v1/auth/login', { email, password });
      if (!data.access_token) throw new Error("We couldn't sign you in. Please try again.");
      saveSession(data);
      navigate('/dashboard');
    } catch (err) {
      setError(extractErrorMessage(err, 'Invalid email or password.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Sign in" subtitle="Welcome back." footer={<>New to tResolv? <Link to="/signup">Create an account</Link></>}>
      <GoogleAuthButton />
      <div className="or">or</div>
      <form onSubmit={handleSubmit} className="stack">
        <Field label="Email">
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@brand.com" />
        </Field>
        <div>
          <Field label="Password">
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
          </Field>
          <div className="small" style={{ marginTop: 6 }}><Link to="/forgot-password">Forgot password?</Link></div>
        </div>
        <Notice tone="danger">{error}</Notice>
        <Button type="submit" variant="primary" loading={loading}>{loading ? 'Signing in' : 'Sign in'}</Button>
      </form>
    </AuthShell>
  );
}
