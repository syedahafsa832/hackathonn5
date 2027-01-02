// A store counts as connected only with a real Shopify connection, never just
// because its record is active.
export const isShopifyConnected = (brand) => !!(brand?.shopify_connected || brand?.shopify_domain);

// Email works either through the older full Gmail connection or through
// forwarding plus send-only Gmail. Checking only `gmail_connected` told
// merchants on forwarding that their inbox wasn't connected.
export const isEmailConnected = (brand) =>
  !!brand?.gmail_connected || (!!brand?.gmail_send_connected && brand?.email_ingestion_mode === 'forwarding');

export const isLiveMode = (mode) => ['supervised', 'autopilot', 'active'].includes(mode);
