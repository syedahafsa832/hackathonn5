import client from './client';

const api = {
  // --- TICKETS / CONVERSATIONS ---

  // Request failures propagate everywhere in this file rather than turning into
  // empty lists: an outage must never look like "nothing here".
  getTickets: async () => {
    const res = await client.get('/api/tickets');
    return Array.isArray(res.data) ? res.data : res.data?.tickets || [];
  },

  getTicket: async (id) => {
    const res = await client.get(`/api/tickets/${id}`);
    return res.data;
  },

  updateTicket: async (id, updates) => {
    const res = await client.patch(`/api/tickets/${id}`, updates);
    return res.data;
  },

  sendReply: async (id, body) => {
    const res = await client.post(`/api/tickets/${id}/send-reply`, { body });
    return res.data;
  },

  cancelOrder: async (ticketId) => {
    const res = await client.post(`/api/v2/tickets/${ticketId}/actions/cancel`, {}, { timeout: 30000 });
    return res.data;
  },

  approveAiResponse: async (id) => {
    const res = await client.post(`/api/tickets/${id}/approve-ai`);
    return res.data;
  },

  takeoverConversation: async (id) => {
    const res = await client.post(`/api/tickets/${id}/takeover`, {});
    return res.data;
  },
  releaseConversation: async (id) => {
    const res = await client.post(`/api/tickets/${id}/release`);
    return res.data;
  },
  sendAdminMessage: async (id, text) => {
    const res = await client.post(`/api/tickets/${id}/send-reply`, { body: text });
    return res.data;
  },

  // --- ACTIONS ---

  getActions: async (params = {}) => {
    // v1 endpoint uses tenant_id isolation (correct for this auth system)
    const path = params.status === 'pending' ? '/api/v1/actions/pending' : '/api/v1/actions/history';
    const res = await client.get(path);
    const data = res.data;
    return Array.isArray(data) ? data : data?.actions || [];
  },

  approveAction: async (id, amount) => {
    // v1 approve calls actions_service.approve_action() which runs _post_execution_notify.
    // amount, when provided, is a human-entered partial refund override —
    // never AI-suggested. Omitted entirely (not even sent as null) when
    // absent, matching the existing full-refund-by-default behavior.
    const body = amount != null ? { amount } : undefined;
    const res = await client.post(`/api/v1/actions/${id}/approve`, body);
    return res.data;
  },

  rejectAction: async (id, reason) => {
    const res = await client.post(`/api/v1/actions/${id}/reject`, { reason });
    return res.data;
  },

  // Merchant confirms they finished a manual step (reship, today) by hand
  // in Shopify. Never calls Shopify itself - see actions_service.complete_manual_action.
  completeManualAction: async (id) => {
    const res = await client.post(`/api/v1/actions/${id}/complete-manual`, {});
    return res.data;
  },

  bulkRejectActions: async ({ action_ids, clear_all } = {}) => {
    const res = await client.post('/api/v2/actions/bulk-reject', { action_ids, clear_all });
    return res.data;
  },

  bulkCloseEscalations: async ({ ticket_ids, close_all } = {}) => {
    const res = await client.post('/api/v2/tickets/bulk-escalation-close', { ticket_ids, close_all });
    return res.data;
  },

  // --- BRANDS ---

  // Recent post-ticket customer feedback (rating + optional comment) for a
  // brand — powers the dashboard's Recent Feedback section and the
  // testimonials block (rating: 'positive' to filter to real quotes only).
  getBrandFeedback: async (brandId, rating) => {
    if (!brandId) return { feedback: [], summary: null };
    const params = rating ? { rating } : {};
    const res = await client.get(`/api/v2/brands/${brandId}/feedback`, { params });
    return res.data || { feedback: [], summary: null };
  },

  getBrandAnalytics: async (brandId) => {
    if (!brandId) return null;
    const res = await client.get(`/api/v2/brands/${brandId}/analytics`);
    return res.data;
  },

  // Dedicated, authenticated activation/kill-switch endpoints — never a
  // generic brand settings PATCH. Errors are intentionally NOT swallowed
  // here (unlike the .catch()-to-empty reads above): the caller needs the
  // real 400/402 detail to show the merchant why activation was refused.
  enableCancellationAutopilot: async (brandId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/automation/cancellation/enable`);
    return res.data;
  },

  disableCancellationAutopilot: async (brandId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/automation/cancellation/disable`);
    return res.data;
  },

  enableRefundAutopilot: async (brandId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/automation/refund/enable`);
    return res.data;
  },

  disableRefundAutopilot: async (brandId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/automation/refund/disable`);
    return res.data;
  },

  // Training / AI Readiness — Train/Verify/Automate summary, composed
  // server-side from Reply Style, Knowledge Base, ticket review outcomes,
  // and existing Autopilot readiness. See GET /brands/{id}/training-readiness.
  getTrainingReadiness: async (brandId) => {
    if (!brandId) return null;
    const res = await client.get(`/api/v2/brands/${brandId}/training-readiness`);
    return res.data;
  },

  // --- CUSTOM EMAIL AUTOMATION ---
  // Merchant-configured confirmation emails for support actions. See
  // backend src/services/email_automation_service.py for the
  // trigger/variable contract this mirrors.

  getEmailAutomations: async (brandId) => {
    if (!brandId) return { automations: [], available_triggers: [], variables_by_trigger: {} };
    const res = await client.get(`/api/v2/brands/${brandId}/email-automations`);
    return res.data;
  },

  createEmailAutomation: async (brandId, payload) => {
    const res = await client.post(`/api/v2/brands/${brandId}/email-automations`, payload);
    return res.data;
  },

  updateEmailAutomation: async (brandId, automationId, payload) => {
    const res = await client.put(`/api/v2/brands/${brandId}/email-automations/${automationId}`, payload);
    return res.data;
  },

  previewEmailAutomation: async (brandId, automationId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/email-automations/${automationId}/preview`);
    return res.data;
  },

  getPendingEmailSends: async (brandId) => {
    if (!brandId) return { pending: [] };
    const res = await client.get(`/api/v2/brands/${brandId}/email-automations/pending`);
    return res.data;
  },

  sendPendingEmail: async (brandId, pendingId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/email-automations/pending/${pendingId}/send`);
    return res.data;
  },

  dismissPendingEmail: async (brandId, pendingId) => {
    const res = await client.post(`/api/v2/brands/${brandId}/email-automations/pending/${pendingId}/dismiss`);
    return res.data;
  },

  // --- REVIEW LUNA'S WORK ---

  getReviewQueue: async (params = {}) => {
    const res = await client.get('/api/tickets/review/queue', { params });
    return res.data || { items: [], count: 0 };
  },

  submitTicketReview: async (ticketId, payload) => {
    const res = await client.post(`/api/tickets/${ticketId}/review`, payload);
    return res.data;
  },

  // --- CANNED RESPONSES ---
  getCannedResponses: async () => {
    const res = await client.get('/api/v1/canned-responses');
    return res.data?.items || [];
  },

  // --- PLATFORM ADMIN ---

  getAdminTenants: async () => {
    const res = await client.get('/api/v2/admin/tenants');
    return res.data;
  },

  getAdminEarlyAccess: async () => {
    const res = await client.get('/api/v2/admin/early-access');
    return res.data;
  },

  getAdminUpgradeRequests: async () => {
    const res = await client.get('/api/v2/admin/upgrade-requests');
    return res.data;
  },

  activateUpgradeRequest: async (id) => {
    const res = await client.post(`/api/v2/admin/upgrade-requests/${id}/activate`);
    return res.data;
  },

  impersonateTenant: async (tenantId) => {
    const res = await client.post(`/api/v2/admin/tenants/${tenantId}/impersonate`);
    return res.data;
  },

  // --- ACCOUNT / UPGRADE ---

  getMe: async () => {
    const res = await client.get('/api/v1/auth/me');
    return res.data;
  },

  requestUpgrade: async (payload) => {
    const res = await client.post('/api/v2/upgrade-requests', payload);
    return res.data;
  },
};

export default api;
