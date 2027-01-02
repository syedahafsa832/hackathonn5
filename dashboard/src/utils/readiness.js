import { plural } from './format';

// Every label maps to a status the server worked out from real action
// history. Nothing here adds its own threshold.
export const READINESS = {
  not_ready: { tone: 'neutral', label: 'Building a track record' },
  almost_there: { tone: 'warning', label: 'Almost ready' },
  ready_for_review: { tone: 'info', label: 'Ready for you to decide' },
};

export function readinessStatus(r) {
  if (!r) return { tone: 'neutral', label: 'You approve each one' };
  if (r.enabled) return { tone: 'success', label: 'Automatic' };
  if (r.autopilot_capable === false) return { tone: 'neutral', label: 'You approve each one' };
  return READINESS[r.status] || READINESS.not_ready;
}

export function readinessReason(r, noun) {
  if (r.status === 'almost_there') {
    return `Luna has enough successful ${noun}s, but ${plural(r.failed_executions, 'recent failure')} in Shopify ${r.failed_executions === 1 ? 'needs' : 'need'} a look first.`;
  }
  if (r.status === 'ready_for_review') return `Luna has enough successful ${noun}s for you to consider letting her handle them.`;
  if (!r.total_requests) return `No ${noun}s yet. Keep approving them yourself while Luna builds a track record.`;
  return `Luna has handled ${plural(r.total_requests, `${noun} request`)}. She needs more confirmed results before you can automate this.`;
}
