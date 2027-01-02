// Turns a stored ticket into a readable message thread.

export function buildThread(ticket) {
  if (!ticket) return [];

  let stored = ticket.messages || [];
  if (typeof stored === 'string') {
    try { stored = JSON.parse(stored); } catch { stored = []; }
  }

  const thread = stored.map((m) => ({
    ...m,
    role: m.direction === 'inbound' ? 'user' : m.direction === 'internal_note' ? 'internal' : m.role || 'ai',
    content: m.body || m.content || '',
    isDraft: m.direction === 'draft',
  }));

  if (!thread.some((m) => m.role === 'user')) {
    const body = ticket.message || ticket.content || ticket.body || ticket.email_body;
    if (body) thread.unshift({ role: 'user', content: body, created_at: ticket.created_at });
  }

  if (!thread.some((m) => m.role === 'ai' || m.role === 'assistant')) {
    const body = ticket.ai_reply || ticket.ai_draft || ticket.ai_response;
    if (body) thread.push({ role: 'ai', content: body, created_at: ticket.updated_at, isDraft: !ticket.ai_reply });
  }

  return thread.filter((m, i) => {
    const prev = thread[i - 1];
    return !prev || prev.role !== m.role || prev.content !== m.content;
  });
}

// Bodies are almost always strings, but an odd value (a bare order number)
// must not crash the page. Also drops the quoted reply chain from emails.
export function cleanBody(raw) {
  if (raw == null || raw === '') return '';
  const text = String(raw)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\r\n/g, '\n');
  const kept = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (/^On .{10,} wrote:/.test(trimmed)) break;
    if (/^-{3,}/.test(trimmed) && kept.length > 0) break;
    if (trimmed.startsWith('>')) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

// The suggestions endpoint sometimes returns { text: "…" } instead of a plain
// string; String(value) would put "[object Object]" in the reply box.
export function suggestionText(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  if (typeof value === 'object') {
    const nested = value.text ?? value.content ?? value.value ?? value.reply ?? value.message;
    return typeof nested === 'string' ? nested : '';
  }
  return String(value);
}
