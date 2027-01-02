// Tracks whether the backend is reachable so the UI can explain a slow start
// instead of leaving people on a blank or "empty" screen. The backend sleeps
// when idle on its current hosting plan and takes up to ~30s to wake.
//
// Status: 'ok' | 'waking' (slow first response) | 'down' (probe failed, still
// retrying) | 'offline' (the browser itself has no network).

export const API_BASE = import.meta.env.VITE_API_BASE_URL || 'https://backend.tresolv.online';

const SLOW_AFTER_MS = 2500;
const WARM_FOR_MS = 60_000; // a slow reply soon after a good one is just a slow endpoint

let status = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'ok';
let lastOk = 0;
let probing = null;
let retryTimer = null;
const listeners = new Set();
const recoveryListeners = new Set();

function setStatus(next) {
  if (next === status) return;
  const recovered = next === 'ok';
  status = next;
  listeners.forEach((fn) => fn());
  if (recovered) recoveryListeners.forEach((fn) => fn());
}

export const getConnectionStatus = () => status;
export function subscribeConnection(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function onConnectionRecovered(fn) {
  recoveryListeners.add(fn);
  return () => recoveryListeners.delete(fn);
}

export function markReachable() {
  lastOk = Date.now();
  clearTimeout(retryTimer);
  retryTimer = null;
  setStatus('ok');
}

// Called when a request starts; returns a function to call when it settles.
export function trackRequest() {
  if (Date.now() - lastOk < WARM_FOR_MS) return () => {};
  const timer = setTimeout(() => {
    if (Date.now() - lastOk >= WARM_FOR_MS && status === 'ok') setStatus('waking');
  }, SLOW_AFTER_MS);
  return () => clearTimeout(timer);
}

// /health is unauthenticated and touches no data, so it is the cheapest way
// to tell "backend unreachable" apart from "one endpoint had a problem".
export function probe() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setStatus('offline');
    return Promise.resolve(false);
  }
  if (probing) return probing;
  clearTimeout(retryTimer);
  retryTimer = null;
  const done = trackRequest();
  const controller = new AbortController();
  const abort = setTimeout(() => controller.abort(), 40_000);
  probing = fetch(`${API_BASE}/health`, { signal: controller.signal, cache: 'no-store' })
    .then((res) => {
      if (!res.ok) throw new Error(`health ${res.status}`);
      markReachable();
      return true;
    })
    .catch(() => {
      setStatus(navigator.onLine === false ? 'offline' : 'down');
      retryTimer = setTimeout(probe, 6000);
      return false;
    })
    .finally(() => {
      clearTimeout(abort);
      done();
      probing = null;
    });
  return probing;
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => setStatus('offline'));
  window.addEventListener('online', probe);
  // Coming back to a tab that sat idle long enough for the backend to sleep:
  // start waking it right away rather than on the next click.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastOk > 10 * 60_000) probe();
  });
  // index.html fires the first wake-up ping before this bundle even downloads.
  if (window.__tresolvWake) {
    const done = trackRequest();
    window.__tresolvWake.then((ok) => { done(); if (ok) markReachable(); else probe(); });
  }
}
