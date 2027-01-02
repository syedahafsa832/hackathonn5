import { Banknote, CircleSlash, ListChecks, MapPin, MessageCircle, PackageCheck, RotateCcw } from 'lucide-react';

const TYPES = {
  refund: [Banknote, 'money'], cancel_order: [CircleSlash, 'stop'], change_address: [MapPin, 'place'],
  reship: [PackageCheck, 'box'], restore_order: [RotateCcw, 'place'], conversation: [MessageCircle, 'talk'],
};

/** The kind of request at a glance. Always sits beside its name, never replaces it. */
export default function TypeIcon({ type, size = 16 }) {
  const [Icon, look] = TYPES[type] || [ListChecks, 'plain'];
  return <span className={`type-icon is-${look}`} aria-hidden><Icon size={size} strokeWidth={1.9} /></span>;
}
