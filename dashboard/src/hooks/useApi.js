import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../api/services';
import client from '../api/client';

/**
 * Hook for fetching a single ticket by ID (direct fetch, not filtered by status)
 */
export function useTicket(id) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['ticket', id],
    queryFn: () => api.getTicket(id),
    enabled: !!id,
    // Opening from the inbox shows the row we already have while the full
    // conversation loads.
    placeholderData: () => queryClient.getQueryData(['tickets'])?.find((t) => t.id === id),
    // Keep the open conversation live, faster while Luna is working on it.
    refetchInterval: (query) => (query.state.data?.status === 'processing' ? 4000 : 10_000),
  });
}

/**
 * Every ticket, fetched once and shared. The inbox, dashboard, sidebar counts
 * and escalation queue all derive from this single request; they used to poll
 * the same endpoint three separate ways.
 */
export function useTickets(options = {}) {
  return useQuery({
    queryKey: ['tickets'],
    queryFn: api.getTickets,
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    ...options,
  });
}

const selectEscalated = (tickets) => tickets.filter((t) => t.status === 'escalated');

export function useEscalations() {
  return useTickets({ select: selectEscalated });
}

/**
 * Mutation for taking over a conversation
 */
export function useTakeover() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => api.takeoverConversation(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      // TicketDetail's reply box is gated on ticket.handler from this query —
      // without invalidating it, the box stayed disabled until the next
      // 5s poll instead of updating the moment takeover succeeded.
      queryClient.invalidateQueries({ queryKey: ['ticket', id] });
    },
  });
}

/**
 * Mutation for releasing a conversation to AI
 */
export function useRelease() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => api.releaseConversation(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      queryClient.invalidateQueries({ queryKey: ['ticket', id] });
    },
  });
}

/**
 * Hook for fetching the pending actions queue
 */
export function useActions(status = 'pending') {
  return useQuery({
    queryKey: ['actions', status],
    queryFn: () => api.getActions({ status }),
    staleTime: 10_000,
    refetchInterval: 20_000,
  });
}

/**
 * Recent post-ticket customer feedback for a brand. `rating` optionally
 * filters to 'positive' | 'negative' (used to source real testimonials).
 */
export function useBrandFeedback(brandId, rating) {
  return useQuery({
    queryKey: ['brand-feedback', brandId, rating],
    queryFn: () => api.getBrandFeedback(brandId, rating),
    enabled: !!brandId,
    refetchInterval: 30000,
  });
}

/**
 * Resolution analytics + Autopilot readiness for a brand — real
 * aggregations only (see GET /brands/{id}/analytics).
 */
export function useBrandAnalytics(brandId) {
  return useQuery({
    queryKey: ['brand-analytics', brandId],
    queryFn: () => api.getBrandAnalytics(brandId),
    enabled: !!brandId,
    refetchInterval: 60000,
  });
}

/**
 * Mutations for the Cancellation Autopilot activation/kill-switch. Both
 * invalidate brand-analytics so the Automation page immediately reflects
 * the real, server-verified enabled state (never an optimistic local
 * toggle) and pick up fresh readiness/stats on the next fetch.
 */
export function useEnableCancellationAutopilot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (brandId) => api.enableCancellationAutopilot(brandId),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-analytics'] });
    },
  });
}

export function useDisableCancellationAutopilot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (brandId) => api.disableCancellationAutopilot(brandId),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-analytics'] });
    },
  });
}

/**
 * Same pattern as the Cancellation Autopilot mutations above, for the
 * separate Refund Autopilot flag.
 */
export function useEnableRefundAutopilot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (brandId) => api.enableRefundAutopilot(brandId),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-analytics'] });
    },
  });
}

export function useDisableRefundAutopilot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (brandId) => api.disableRefundAutopilot(brandId),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-analytics'] });
    },
  });
}

/**
 * Training / AI Readiness — Train/Verify/Automate summary for a brand.
 */
export function useTrainingReadiness(brandId) {
  return useQuery({
    queryKey: ['training-readiness', brandId],
    queryFn: () => api.getTrainingReadiness(brandId),
    enabled: !!brandId,
    refetchInterval: 60000,
  });
}

/**
 * Custom Email Automation — merchant-configured confirmation emails.
 * Mutations always invalidate the list (and pending queue, for send/dismiss)
 * so the UI reflects the real server state, never an optimistic guess.
 */
export function useEmailAutomations(brandId) {
  return useQuery({
    queryKey: ['email-automations', brandId],
    queryFn: () => api.getEmailAutomations(brandId),
    enabled: !!brandId,
  });
}

export function useCreateEmailAutomation(brandId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => api.createEmailAutomation(brandId, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['email-automations', brandId] }),
  });
}

export function useUpdateEmailAutomation(brandId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ automationId, payload }) => api.updateEmailAutomation(brandId, automationId, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['email-automations', brandId] }),
  });
}

export function usePendingEmailSends(brandId) {
  return useQuery({
    queryKey: ['email-automations-pending', brandId],
    queryFn: () => api.getPendingEmailSends(brandId),
    enabled: !!brandId,
    refetchInterval: 30000,
  });
}

export function useSendPendingEmail(brandId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pendingId) => api.sendPendingEmail(brandId, pendingId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['email-automations-pending', brandId] }),
  });
}

export function useDismissPendingEmail(brandId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pendingId) => api.dismissPendingEmail(brandId, pendingId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['email-automations-pending', brandId] }),
  });
}

/**
 * "Review Luna's Work" — real Luna-authored conversations awaiting or
 * having received human review.
 */
export function useReviewQueue(reviewStatus, storeId) {
  return useQuery({
    queryKey: ['review-queue', reviewStatus, storeId],
    queryFn: () => api.getReviewQueue({
      ...(reviewStatus ? { review_status: reviewStatus } : {}),
      ...(storeId ? { store_id: storeId } : {}),
    }),
    refetchInterval: 20000,
  });
}

export function useSubmitTicketReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ticketId, ...payload }) => api.submitTicketReview(ticketId, payload),
    // Patch every cached review-queue page directly from this response
    // (which already carries the new review_status) instead of waiting on
    // invalidateQueries' refetch below - that round trip alone measured
    // ~1.5s+ against live Supabase for this endpoint, on top of the
    // request that just completed, which is what made a single click feel
    // "very slow / does nothing": the button re-enabled right away, but
    // the item's badge didn't visibly change until that second fetch
    // finished. This makes the UI update the instant the write succeeds,
    // matching what /review already confirmed happened server-side.
    onSuccess: (data, { ticketId, decision, edited_response, rejection_reason }) => {
      queryClient.setQueriesData({ queryKey: ['review-queue'] }, (old) => {
        if (!old?.items) return old;
        return {
          ...old,
          items: old.items.map((item) => item.ticket_id !== ticketId ? item : {
            ...item,
            review_status: data?.review_status ?? item.review_status,
            luna_reply: decision === 'edit_approve' ? edited_response : item.luna_reply,
            human_outcome: {
              approved: decision !== 'reject',
              edited: decision === 'edit_approve',
              rejected: decision === 'reject',
              rejection_reason: decision === 'reject' ? rejection_reason : item.human_outcome?.rejection_reason,
            },
          }),
        };
      });
    },
    // Still reconcile with the server in the background (e.g. a tab whose
    // filter no longer matches this item's new status should still drop
    // it eventually) - just no longer what the visible update waits on.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['review-queue'] });
      queryClient.invalidateQueries({ queryKey: ['training-readiness'] });
    },
  });
}

/**
 * Mutation to approve an action
 */
export function useApproveAction() {
  const queryClient = useQueryClient();
  return useMutation({
    // Accepts either a bare id (existing callers, unchanged behavior — full
    // refund / no amount) or { id, amount } for a human-entered partial
    // refund override.
    mutationFn: (arg) => typeof arg === 'object' ? api.approveAction(arg.id, arg.amount) : api.approveAction(arg),
    // onSettled (not onSuccess) — a failed approve (e.g. 409 "already
    // cancelled") still changes the action's status server-side (moves it
    // out of "pending"), so the list must refresh on error too. Without
    // this, a failed approve left the stale card on screen looking exactly
    // as actionable as before, even though the backend had already
    // resolved it — the next click would just fail again with no visible
    // change until a manual page refresh.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['actions'] });
    },
  });
}

/**
 * Mutation to confirm the manual step of an approved action is done
 * (reship, today) - e.g. "I created the replacement shipment in Shopify."
 */
export function useCompleteManualAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => api.completeManualAction(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['actions'] });
    },
  });
}

/**
 * Mutation to reject an action
 */
export function useRejectAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }) => api.rejectAction(id, reason),
    // Optimistic removal — actions_service.reject_action() does 3 sequential
    // Supabase round trips (get_action, update, log_event) on a backend with
    // no async DB client, so the real request can take a few seconds. Without
    // this, the Reject button just sat there doing nothing visible until the
    // request finished AND the subsequent list refetch (from onSettled below)
    // came back — two round trips before any feedback. Pull the card out of
    // the pending list immediately; roll back if the request actually fails.
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: ['actions', 'pending'] });
      const previous = queryClient.getQueryData(['actions', 'pending']);
      queryClient.setQueryData(['actions', 'pending'], (old = []) => old.filter(a => a.id !== id));
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['actions', 'pending'], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['actions'] });
    },
  });
}

/**
 * Hook for quarantine pending count
 */
export function useQuarantineCount() {
  return useQuery({
    queryKey: ['quarantine', 'count'],
    queryFn: async () => {
      const res = await client.get('/api/v1/quarantine');
      return res.data?.pending || 0;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/**
 * Mutation for sending an admin message
 */
export function useSendMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, text }) => api.sendAdminMessage(id, text),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      return queryClient.invalidateQueries({ queryKey: ['ticket', id] });
    },
  });
}

/**
 * Current tenant's own profile (email, plan, is_super_admin, ...). Used to
 * gate the Admin nav link and populate the Profile page.
 */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api.getMe(),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

/**
 * Plan, trial and usage summary. Shared by the sidebar, dashboard and billing.
 */
export function useUsage() {
  return useQuery({
    queryKey: ['usage'],
    queryFn: async () => (await client.get('/api/v1/settings/usage')).data,
    staleTime: 60_000,
  });
}

/**
 * Whether Luna is paused, supervised or on autopilot for this store. Always
 * asks with an explicit store id; `data` undefined means "not known yet" and
 * must never be shown as paused.
 */
export function useAiMode(brandId) {
  return useQuery({
    queryKey: ['ai-mode', brandId],
    queryFn: async () => (await client.get('/api/ai-mode', { params: { store_id: brandId } })).data?.mode || null,
    enabled: !!brandId,
    staleTime: 60_000,
  });
}

/** Knowledge base sources of every type (uploaded, pasted or from Shopify). */
export function useKnowledgeSources(brandId) {
  return useQuery({
    queryKey: ['knowledge', brandId],
    queryFn: async () => (await client.get(`/api/v2/brands/${brandId}/knowledge/sources`)).data?.sources || [],
    enabled: !!brandId,
    staleTime: 30_000,
  });
}
