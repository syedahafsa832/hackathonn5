// The one existing, safe way a user can reach tResolv: a plain mailto link.
// This is not a new support platform — hello@tresolv.online already exists
// as the contact channel used inside GmailUnverifiedNotice; this component
// just makes it consistently reachable everywhere instead of living in one
// component. No new backend, no form, no data collection, nothing that can
// leak logs/tokens/customer data — the only payload is a short subject line
// built from `context` (a page name or short error label, e.g. "Settings"
// or "App render error"), never an actual error message, stack trace, or
// any user data.
const SUPPORT_EMAIL = 'hello@tresolv.online';

export function buildMailto(context) {
  const subject = context ? `tResolv help: ${context}` : 'tResolv help';
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
}

/** A plain mailto link, for dropping into a sentence, footer or error. */
export default function HelpContactLink({ context, label = 'contact support', style }) {
  return <a href={buildMailto(context)} style={style}>{label}</a>;
}
