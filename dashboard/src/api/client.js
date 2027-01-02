import axios from 'axios';
import { setLoggedInCookie, clearLoggedInCookie } from './sessionCookie';
import { clearImpersonationMarkers } from '../utils/impersonation';
import { API_BASE, markReachable, probe, trackRequest } from './connection';

const client = axios.create({
  baseURL: API_BASE,
  timeout: 35000, // covers Render free-tier cold start (~30s)
});

client.interceptors.request.use((config) => {
  const token = localStorage.getItem('resolv_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  config._done = trackRequest();
  return config;
});

// No response, or a gateway error, usually means the backend is waking up.
// These are worth retrying and must never be treated as "signed out" or "empty".
export function isUnavailable(err) {
  if (err?.code === 'ERR_CANCELED') return false;
  return !err?.response || [502, 503, 504].includes(err.response.status);
}

let redirecting = false;
let refreshPromise = null;

// Supabase access tokens are short-lived (typically 1hr, vs. the old
// custom JWT's 24hr) — a silent refresh-and-retry-once on 401 keeps a
// signed-in user signed in across normal usage instead of bouncing them to
// /login every time the access token expires.
//
// Resolves to 'refreshed', 'expired' (the session is really over) or
// 'unavailable' (we couldn't ask). Only 'expired' may sign anyone out: a
// timeout while the backend wakes up says nothing about the session.
function refreshSession() {
  const refreshToken = localStorage.getItem('resolv_refresh_token');
  if (!refreshToken) return Promise.resolve('expired');

  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${client.defaults.baseURL}/api/v1/auth/refresh`, { refresh_token: refreshToken }, { timeout: 35000 })
      .then((res) => {
        const { access_token, refresh_token, expires_in } = res.data || {};
        if (!access_token) throw new Error('No access token in refresh response');
        localStorage.setItem('resolv_token', access_token);
        if (refresh_token) localStorage.setItem('resolv_refresh_token', refresh_token);
        // Slides forward with every successful silent refresh, so the
        // marketing-site flag stays accurate for as long as the session
        // keeps renewing itself.
        setLoggedInCookie(expires_in);
        return 'refreshed';
      })
      .catch((err) => {
        if (![400, 401, 403, 422].includes(err?.response?.status)) return 'unavailable';
        // The refresh token itself was invalid/expired — the session is
        // genuinely over, not just the access token. Clear the flag so the
        // marketing site never shows "Dashboard" for a session that's
        // actually gone.
        localStorage.removeItem('resolv_token');
        localStorage.removeItem('resolv_refresh_token');
        clearLoggedInCookie();
        clearImpersonationMarkers();
        return 'expired';
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

client.interceptors.response.use(
  (response) => {
    response.config._done?.();
    markReachable();
    return response;
  },
  async (error) => {
    const original = error.config;
    original?._done?.();
    if (isUnavailable(error)) probe();
    else if (error.response) markReachable();

    if (error.response?.status === 401 && original && !original._retried && localStorage.getItem('resolv_refresh_token')) {
      original._retried = true;
      const result = await refreshSession();
      if (result === 'refreshed') return client(original);
      if (result === 'unavailable') {
        error.sessionUnconfirmed = true;
        return Promise.reject(error);
      }
      // The session is over and its tokens are already cleared.
      if (!redirecting) {
        redirecting = true;
        window.location.href = '/login';
      }
      return Promise.reject(error);
    }

    if (error.response?.status === 401 && !redirecting) {
      // Only redirect if the user has (or had) a token — avoids redirect loops on public endpoints
      const hadToken = !!localStorage.getItem('resolv_token');
      if (hadToken) {
        redirecting = true;
        localStorage.removeItem('resolv_token');
        localStorage.removeItem('resolv_refresh_token');
        clearLoggedInCookie();
        // An impersonation token has no refresh token, so its expiry lands
        // here too — drop the stale "viewing as" markers so a later sign-in
        // in this same tab doesn't inherit them.
        clearImpersonationMarkers();
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// Plan/usage-limit endpoints return a structured 402 body
// ({error, resource, current, limit, upgrade_required}) instead of a plain
// string `detail`. Rendering that object directly as JSX text crashes React
// ("Objects are not valid as a React child") — always go through this to get
// a safe, friendly string regardless of which shape the backend sent.
export function extractErrorMessage(err, fallback = 'Something went wrong.') {
  if (err && !err.response && !err.request && err.message && !err.isAxiosError) return err.message;
  if (err?.isAxiosError && isUnavailable(err) && !err.response?.data?.detail) {
    return "We couldn't reach tResolv just now. It may still be starting up. Please try again in a few seconds.";
  }
  const detail = err?.response?.data?.detail;
  if (!detail) return err?.response?.data?.error || fallback;
  if (typeof detail === 'string') return detail;
  // FastAPI validation errors arrive as a list of {loc, msg}.
  if (Array.isArray(detail)) return detail.map((d) => d?.msg).filter(Boolean).join('. ') || fallback;
  if (detail.error === 'PLAN_LIMIT_REACHED') {
    const resource = (detail.resource || 'this').replace(/_/g, ' ');
    return `Your plan allows ${detail.limit} ${resource}. Upgrade to continue.`;
  }
  return detail.message || (typeof detail.error === 'string' && detail.error) || fallback;
}

export default client;
