// Wording for the order actions Luna prepares and a person approves.
import { formatMoney } from './format';
import { humanize } from './tickets';

// Older records use upper-case names for the same actions.
const ALIASES = { REFUND: 'refund', CANCEL: 'cancel_order', ADDRESS_CHANGE: 'change_address', RESHIP: 'reship', RESTORE_ORDER: 'restore_order' };
export const actionType = (action) => ALIASES[action.action_type] || action.action_type;

const LABELS = { refund: 'Refund', cancel_order: 'Cancel order', change_address: 'Address change', reship: 'Reship', restore_order: 'Restore order' };
export const EXECUTE_LABELS = { refund: 'Issue refund', cancel_order: 'Cancel in Shopify', change_address: 'Update address', reship: 'Arrange reship', restore_order: 'Restore in Shopify' };

// What the merchant would do. 'refund' reads the same for a return.
export const REQUEST_PLURALS = { refund: 'Refunds and returns', cancel_order: 'Cancellations', change_address: 'Address changes', reship: 'Reships', restore_order: 'Restored orders' };

// A return is executed as a refund, but the customer asked for something
// different and whoever approves it needs to see that.
export function actionLabel(action) {
  const type = actionType(action);
  if (type === 'refund' && action.extracted_data?.customer_intent === 'return') return 'Return';
  return LABELS[type] || humanize(type);
}

export const orderRef = (action) => {
  const ref = action.order_id || action.order_number;
  return ref ? `#${String(ref).replace(/^#/, '')}` : '';
};

export const formatAddress = (a) => (a ? [a.address1, a.address2, a.city, a.province, a.zip, a.country].filter(Boolean).join(', ') : '');

export function decodeHtml(text) {
  if (!text) return '';
  const el = document.createElement('textarea');
  el.innerHTML = text;
  return el.value;
}

/** What actually happened, from the stored execution result. */
export function outcomeText(action) {
  const r = action.execution_result || {};
  const order = r.order_name ? `Order ${r.order_name}` : 'The order';
  switch (actionType(action)) {
    case 'refund': return `${r.amount != null ? formatMoney(r.amount, r.currency) : 'The refund was'} ${r.amount != null ? 'refunded' : 'issued'} in Shopify. Shopify emails the customer a confirmation.`;
    case 'cancel_order': return `${order} was cancelled and restocked. Shopify notified the customer.`;
    case 'change_address': {
      if (r.manual_action_required) return `Update the address yourself in Shopify admin.${r.new_address_text ? ` New address: ${r.new_address_text}` : ''}`;
      const now = formatAddress(r.new_address);
      return `Address updated in Shopify.${now ? ` Now: ${now}` : ''}`;
    }
    case 'reship': return 'Reship completed by your team.';
    case 'restore_order': return `${order} was restored and is active again. The customer was notified.`;
    default: return 'Completed.';
  }
}
