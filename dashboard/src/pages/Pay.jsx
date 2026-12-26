import { useEffect, useState } from 'react';
import client from '../api/client';

const PADDLE_JS = 'https://cdn.paddle.com/paddle/v2/paddle.js';

// Paddle's payment page (set it as the "default payment link" in Paddle).
// Paddle.js sees ?_ptxn= and opens its hosted checkout. Card details go
// straight to Paddle; nothing here decides whether a plan is active, that
// happens only when our server receives Paddle's signed webhook.
export default function Pay() {
  const [message, setMessage] = useState('Opening secure checkout…');

  useEffect(() => {
    document.title = 'Checkout: tResolv';
    let cancelled = false;

    async function open() {
      if (!new URLSearchParams(window.location.search).get('_ptxn')) {
        setMessage('There is no checkout to open. Choose a plan from your billing page.');
        return;
      }
      const { data } = await client.get('/api/v2/billing/config');
      if (!data.enabled) throw new Error('disabled');
      if (!window.Paddle) {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = PADDLE_JS;
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
      }
      if (cancelled) return;
      if (data.environment === 'sandbox') window.Paddle.Environment.set('sandbox');
      window.Paddle.Initialize({
        token: data.client_token,
        eventCallback: (event) => {
          if (event.name === 'checkout.completed') {
            window.location.assign('/upgrade?checkout=success');
          }
        },
      });
      setMessage(data.environment === 'sandbox' ? 'Sandbox checkout: use a Paddle test card. No real money is taken.' : 'Complete your payment in the secure Paddle window.');
    }

    open().catch(() => setMessage("Checkout couldn't be opened. Please try again from your billing page."));
    return () => { cancelled = true; };
  }, []);

  return (
    <main style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '16px', padding: '24px', textAlign: 'center' }}>
      <p>{message}</p>
      <a href="/upgrade">Back to plan and billing</a>
    </main>
  );
}
