import { randomUUID } from 'node:crypto';
import { createSupabaseProvider } from '../../src/cms/providers/supabase.mjs';
import { enforceRateLimit, handleError, json, methodNotAllowed, requireAdmin, requireMutationProtection, requireSameOrigin } from '../../api/_lib/http.js';

const TYPES = new Set(['General','Programme or experience','Research or project','Education','Media','Partnership']);
const STATUSES = new Set(['new','reviewing','replied','closed']);
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
async function body(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) throw Object.assign(new Error('Send application/json.'), { status: 415 });
  const raw = await request.text();
  if (raw.length > 16384) throw Object.assign(new Error('Request is too large.'), { status: 413 });
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error('Invalid JSON body.'), { status: 400 }); }
}
const item = row => ({ id: row.id, name: row.name, email: row.email, enquiryType: row.enquiry_type, message: row.message, status: row.status, internalNotes: row.internal_notes, createdAt: row.created_at, updatedAt: row.updated_at });
export default { async fetch(request) {
  try {
    if (request.method === 'POST') {
      requireSameOrigin(request);
      await enforceRateLimit(request, 'contact-enquiries', 5, 3600);
      const input = await body(request);
      const name = clean(input?.name, 120), email = clean(input?.email, 254).toLowerCase(), enquiryType = clean(input?.type, 80), message = clean(input?.message, 5000);
      const errors = [];
      if (name.length < 2) errors.push('Enter your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Enter a valid email address.');
      if (!TYPES.has(enquiryType)) errors.push('Choose a valid enquiry type.');
      if (!message.length) errors.push('Enter a message.');
      if (errors.length) throw Object.assign(new Error(errors.join(' ')), { status: 422 });
      const now = new Date().toISOString(), id = `CE-${randomUUID()}`;
      await createSupabaseProvider().request('/rest/v1/contact_enquiries', { method: 'POST', body: { id, name, email, enquiry_type: enquiryType, message, status: 'new', internal_notes: '', created_at: now, updated_at: now }, headers: { Prefer: 'return=minimal' } });
      return json({ ok: true, receipt: { id, createdAt: now } }, 201);
    }
    if (!['GET','PATCH'].includes(request.method)) return methodNotAllowed(['GET','PATCH']);
    const session = await requireAdmin(request, ['owner','editor']);
    const cms = createSupabaseProvider(), url = new URL(request.url);
    if (request.method === 'GET') {
      const status = url.searchParams.get('status') || '';
      if (status && !STATUSES.has(status)) throw Object.assign(new Error('Invalid enquiry status.'), { status: 422 });
      const rows = await cms.request('/rest/v1/contact_enquiries', { query: { select: '*', order: 'created_at.desc,id.desc', limit: '100', ...(status ? { status: `eq.${status}` } : {}) } });
      return json({ ok: true, items: rows.map(item) });
    }
    requireMutationProtection(request);
    const id = url.searchParams.get('id') || '', input = await body(request), status = clean(input?.status, 20), internalNotes = clean(input?.internalNotes, 10000);
    if (!/^CE-[0-9a-f-]{36}$/i.test(id) || !STATUSES.has(status)) throw Object.assign(new Error('Provide a valid enquiry and status.'), { status: 422 });
    const rows = await cms.request('/rest/v1/contact_enquiries', { method: 'PATCH', query: { id: `eq.${id}` }, body: { status, internal_notes: internalNotes, updated_at: new Date().toISOString(), updated_by: session.user.id }, headers: { Prefer: 'return=representation' } });
    if (!rows.length) throw Object.assign(new Error('Enquiry not found.'), { status: 404 });
    return json({ ok: true, item: item(rows[0]) });
  } catch (error) {
    if (error?.code === 'PGRST205') {
      console.error('Contact enquiry storage is not available in the configured Supabase project.', { code: error.code, upstreamStatus: error.upstreamStatus });
      return json({ ok: false, error: 'The enquiry form is temporarily unavailable. Please email virsapur@gmail.com.' }, 503);
    }
    return handleError(error);
  }
} };
