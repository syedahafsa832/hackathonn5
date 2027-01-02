import { setLoggedInCookie } from './sessionCookie';

/** Stores the tokens returned by any sign-in endpoint. */
export function saveSession({ access_token, refresh_token, expires_in }) {
  localStorage.setItem('resolv_token', access_token);
  if (refresh_token) localStorage.setItem('resolv_refresh_token', refresh_token);
  setLoggedInCookie(expires_in);
}

/** Reads and clears the ?google_error= that a failed Google sign-in returns with. */
export function takeGoogleError() {
  if (!new URLSearchParams(window.location.search).get('google_error')) return '';
  window.history.replaceState(null, '', window.location.pathname);
  return 'Google sign-in failed. Please try again.';
}
