export function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Compact age for lists: "now", "4m", "3h", "Tue", "Dec 14".
export function formatAge(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return date.toLocaleDateString('en-US', { weekday: 'short' });
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDuration(seconds) {
  if (seconds == null) return null;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) {
    const s = Math.round(seconds % 60);
    return s ? `${Math.floor(seconds / 60)}m ${s}s` : `${Math.floor(seconds / 60)}m`;
  }
  const m = Math.round((seconds % 3600) / 60);
  return m ? `${Math.floor(seconds / 3600)}h ${m}m` : `${Math.floor(seconds / 3600)}h`;
}

export const formatMoney = (amount, currency = 'USD') => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return String(amount ?? '');
  try { return n.toLocaleString('en-US', { style: 'currency', currency }); } catch { return `${currency} ${n.toFixed(2)}`; }
};

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
