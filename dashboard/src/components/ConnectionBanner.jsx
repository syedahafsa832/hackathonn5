import { useEffect, useState, useSyncExternalStore } from 'react';
import { getConnectionStatus, probe, subscribeConnection } from '../api/connection';

/** Says what is going on while tResolv wakes up, loses its server, or the browser goes offline. */
export default function ConnectionBanner() {
  const status = useSyncExternalStore(subscribeConnection, getConnectionStatus);
  const [long, setLong] = useState(false);

  useEffect(() => {
    setLong(false);
    if (status !== 'waking') return undefined;
    const timer = setTimeout(() => setLong(true), 15000);
    return () => clearTimeout(timer);
  }, [status]);

  if (status === 'ok') return null;

  if (status === 'waking') {
    return (
      <div className="conn" role="status">
        <span>{long ? 'Nearly there. Thanks for waiting.' : 'Waking tResolv up. This usually takes under 30 seconds.'}</span>
        <span>Your page will fill in by itself.</span>
        <span className="conn-bar" />
      </div>
    );
  }
  return (
    <div className="conn is-bad" role="status">
      <span>{status === 'offline' ? "You're offline. We'll reconnect when your internet is back." : "We can't reach tResolv right now. Trying again every few seconds."}</span>
      {status === 'down' && <button type="button" className="link-btn" onClick={probe}>Try now</button>}
    </div>
  );
}
