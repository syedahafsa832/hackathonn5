export const SHOPIFY_ERRORS = {
  denied: 'The Shopify connection was cancelled, so nothing was connected. You can try again whenever you like.',
  invalid_state: 'That connection link expired. Start again to get a fresh one.',
  missing_params: "Shopify didn't send back what we needed. Please try again.",
  token_exchange_failed: "Shopify approved the connection, but we couldn't finish it. Please try again.",
  domain_taken: 'This Shopify store is already connected to a different tResolv account.',
  connection_failed: "We couldn't connect to Shopify. Check the store address and try again.",
};
export const shopifyError = (code) => SHOPIFY_ERRORS[code] || SHOPIFY_ERRORS.connection_failed;

/**
 * Accepts whatever a merchant is likely to paste (a bare store name, the
 * myshopify address, or a link from their admin). Returns null for a custom
 * domain, which Shopify can't be asked to authorise.
 */
export function parseShopDomain(input) {
  const text = String(input || '').trim().toLowerCase().replace(/^https?:\/\//, '');
  const admin = text.match(/^admin\.shopify\.com\/store\/([a-z0-9-]+)/);
  if (admin) return `${admin[1]}.myshopify.com`;
  const host = text.split(/[/?#]/)[0];
  if (/^[a-z0-9][a-z0-9-]*$/.test(host)) return `${host}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host) ? host : null;
}
