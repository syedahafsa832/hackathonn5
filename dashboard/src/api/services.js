import client from './client';

const api = {
  // --- TICKETS / CONVERSATIONS ---

  getConversations: async (params = {}) => {
    const query = {};
    if (params.status && params.status !== 'active') query.status = params.status;
    if (params.store_id) query.store_id = params.store_id;
    // Let request failures propagate as real errors instead of swallowing them
    // into an empty array — React Query then keeps the last good list on screen
    // and exposes `error` separately, rather than the UI reading "no conversations".
    const res = await client.get('/api/tickets', { params: query });
    const data = res.data;
    return Array.isArray(data) ? data : data?.tickets || [];
  },

  getTicket: async (id) => {
    const res = await client.get(`/api/tickets/${id}`);
    return res.data;
  },

  // Returns messages array from ticket — always shows the full conversation.
  // Sources merged in priority order:
  //   1. ticket.messages JSONB array (primary, written by poller + processor + send-reply)
  //   2. ticket.ai_reply / ticket.ai_draft (flat fields, written by older code paths)
  //   3. ticket.message (flat customer body, fallback for very old tickets)
  getConversationMessages: async (id) => {
    const res = await client.get(`/api/tickets/${id}`).catch(() => ({ data: null }));
    const ticket = res.data;
    if (!ticket) return [];

    // Parse messages — may come back as a JSON string or already an array
    let msgs = ticket.messages || [];
    if (typeof msgs === 'string') {
      try { msgs = JSON.parse(msgs); } catch { msgs = []; }
    }

    // Build the thread from the messages array
    const thread = msgs.map(m => ({
      ...m,
      role: m.direction === 'inbound' ? 'user' : m.role || 'ai',
      content: m.body || m.content || '',
      isDraft: m.direction === 'draft',
    }));

    // If the messages array has no inbound customer message (old tickets),
    // prepend from ticket.message flat field
    const hasInbound = thread.some(m => m.role === 'user');
    if (!hasInbound) {
      const customerBody = ticket.message || ticket.content || ticket.body || ticket.email_body;
      if (customerBody) {
        thread.unshift({ role: 'user', content: customerBody, created_at: ticket.created_at });
      }
    }

    // If the messages array has no AI/outbound message (older tickets where ai_reply
    // was stored as a flat field but never appended to the messages array), append it.
    // Backend-appended entries are tagged role="assistant" (see message_processor.py /
    // v2_tickets.py respond_to_ticket), never "ai" — checking only "ai" here made this
    // always true-negative, so this fallback fired on every ticket and duplicated the
    // reply that was already in `messages[]`.
    const hasAiMessage = thread.some(m => m.role === 'ai' || m.role === 'assistant');
    if (!hasAiMessage) {
      const aiText = ticket.ai_reply || ticket.ai_draft || ticket.ai_response;
      if (aiText) {
        thread.push({
          role: 'ai',
          content: aiText,
          created_at: ticket.updated_at,
          isDraft: !ticket.ai_reply,
        });
      }
    }

    // Safety-net dedup: collapse consecutive messages with the same role+content.
    // Backend persistence should already guarantee one write per AI reply, but
    // this protects replay rendering even if a duplicate ever slips through.
    const deduped = thread.filter((m, i) => {
      const prev = thread[i - 1];
      return !prev || prev.role !== m.role || prev.content !== m.content;
    });

    return deduped;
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

  getEscalations: async () => {
    const res = await client.get('/api/tickets', { params: { status: 'escalated' } }).catch(() => ({ data: [] }));
    const data = res.data;
    return Array.isArray(data) ? data : data?.tickets || [];
  },

  markAsRead: async (_id) => ({ success: true }),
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
    const res = await client.get(path).catch(() => ({ data: [] }));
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
    const res = await client.get(`/api/v2/brands/${brandId}/feedback`, { params }).catch(() => ({ data: { feedback: [], summary: null } }));
    return res.data || { feedback: [], summary: null };
  },

  getBrandAnalytics: async (brandId) => {
    if (!brandId) return null;
    const res = await client.get(`/api/v2/brands/${brandId}/analytics`).catch(() => ({ data: null }));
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
    const res = await client.get(`/api/v2/brands/${brandId}/training-readiness`).catch(() => ({ data: null }));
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
    const res = await client.get('/api/tickets/review/queue', { params }).catch(() => ({ data: { items: [], count: 0 } }));
    return res.data || { items: [], count: 0 };
  },

  submitTicketReview: async (ticketId, payload) => {
    const res = await client.post(`/api/tickets/${ticketId}/review`, payload);
    return res.data;
  },

  // --- CANNED RESPONSES ---
  getCannedResponses: async () => {
    const res = await client.get('/api/v1/canned-responses').catch(() => ({ data: { items: [] } }));
    return res.data?.items || [];
  },

  getBrands: async () => {
    const res = await client.get('/api/brands').catch(() => ({ data: [] }));
    const data = res.data;
    return Array.isArray(data) ? data : data?.brands || [];
  },

  // --- STATS ---

  getStats: async () => {
    // Previously .catch()'d both requests into empty arrays, so a transient
    // network/backend failure (cold start, 502/503) rendered as confident
    // "0" stats indistinguishable from a real empty account, instead of
    // React Query's error state — same anti-pattern already fixed in
    // getConversations() above. Let failures propagate; React Query retries
    // automatically and exposes isError/error so the UI can tell the two
    // apart instead of silently lying with zeros.
    const [ticketsRes, actionsRes] = await Promise.all([
      client.get('/api/tickets'),
      client.get('/api/v1/actions/pending'),
    ]);
    const tickets = Array.isArray(ticketsRes.data) ? ticketsRes.data : ticketsRes.data?.tickets || [];
    const pendingActions = Array.isArray(actionsRes.data) ? actionsRes.data : actionsRes.data?.actions || [];
    const active = tickets.filter(t => ['open', 'processing', 'human_managing', 'escalated', 'auto_resolved_review', 'review_needed'].includes(t.status) || !t.status);
    // AI Responded = AI sent the email (regardless of escalation for financial actions)
    const aiHandled = tickets.filter(t =>
      t.email_sent === true ||
      ['auto_resolved', 'auto_resolved_review'].includes(t.status)
    );
    // null (not 0) when there's no data at all — a real 0% and "no tickets yet"
    // are different facts, and every other percentage stat below already uses
    // null for "not enough data" so the '—' rendering is consistent across cards.
    const aiHandledPct = tickets.length > 0 ? Math.round((aiHandled.length / tickets.length) * 100) : null;
    return {
      activeConversations: active.length,
      totalConversations: tickets.length,
      escalatedChats: tickets.filter(t => t.status === 'escalated').length,
      pendingApprovals: pendingActions.length,
      aiHandledPct,
      // Resolved: ticket lifecycle actually reached a close, not just "AI sent a reply".
      resolvedCount: tickets.filter(t => ['resolved', 'closed'].includes(t.status)).length,
      // Median time from ticket creation to Luna's first AUTO-SENT reply,
      // over tickets actually created in the last 7 days — matching what
      // the card's own "(7d)" subtitle claims (previously this pulled from
      // `tickets`, which is every ticket ever, all-time - the label was
      // simply false).
      //
      // Median, not mean: first_response_at is only ever set at the moment
      // _send_email_with_logging() actually sends an AI auto-reply (see
      // message_processor.py STAGE 10) - a ticket held for human review
      // never sets it, so this is already AI-reply-only by construction.
      // But a provider outage recovered later by ProviderRetryWorker can
      // leave a genuine multi-hour gap on a small number of tickets; a
      // mean lets a couple of those outliers dominate the whole card (this
      // is exactly how "459m 38s" happened), while the median reports what
      // a typical customer actually experiences. `aiHandled` (defined
      // above) adds an explicit belt-and-suspenders status filter on top
      // of the first_response_at guarantee.
      avgResponseSeconds: (() => {
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const responded = aiHandled
          .filter(t => t.first_response_at && t.created_at && new Date(t.created_at).getTime() >= sevenDaysAgo)
          .map(t => (new Date(t.first_response_at) - new Date(t.created_at)) / 1000)
          .filter(seconds => Number.isFinite(seconds) && seconds >= 0)
          .sort((a, b) => a - b);
        if (responded.length === 0) return null;
        const mid = Math.floor(responded.length / 2);
        return Math.round(
          responded.length % 2 === 0 ? (responded[mid - 1] + responded[mid]) / 2 : responded[mid]
        );
      })(),
      // CSAT: % of YES responses out of all surveyed tickets
      csatPct: (() => {
        const surveyed = tickets.filter(t => t.csat_sent);
        const positive = surveyed.filter(t => (t.csat_response || '').toUpperCase().trim() === 'YES');
        return surveyed.length > 0 ? Math.round((positive.length / surveyed.length) * 100) : null;
      })(),
      // Avg AI confidence — from ai_result.confidence_score already stored per
      // ticket. Clamped to the valid 0-100 range: a malformed value (negative,
      // >100, NaN) would otherwise silently skew the average with no error.
      avgConfidencePct: (() => {
        const scored = tickets
          .map(t => t.confidence_score)
          .filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100);
        return scored.length > 0
          ? Math.round(scored.reduce((sum, v) => sum + v, 0) / scored.length)
          : null;
      })(),
      // Top customer intents — from ai_result.intent already stored per ticket.
      // Not a new signal: same field Tickets.jsx/TicketDetail.jsx already display per-ticket.
      topIntents: (() => {
        const counts = {};
        tickets.forEach(t => {
          if (!t.intent || t.intent === 'unknown') return;
          counts[t.intent] = (counts[t.intent] || 0) + 1;
        });
        return Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([intent, count]) => ({ intent, count }));
      })(),
    };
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
