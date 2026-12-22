import { randomUUID } from 'node:crypto';
import { createSupabaseProvider } from '../../src/cms/providers/supabase.mjs';
import { enforceRateLimit, handleError, json, methodNotAllowed, requireAdmin, requireMember, requireMutationProtection, requireSameOrigin } from '../../api/_lib/http.js';
import { isValidEmailAddress, isValidPersonName } from '../../src/input-validation.mjs';

const TYPES = new Set(['General','Programme or experience','Research or project','Education','Media','Partnership']);
const STATUSES = new Set(['new','reviewing','replied','closed']);
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };
async function body(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) fail('Send application/json.', 415);
  const raw = await request.text();
  if (raw.length > 16384) fail('Request is too large.', 413);
  try { return JSON.parse(raw); } catch { fail('Invalid JSON body.', 400); }
}
const adminItem = row => ({ id: row.id, memberUserId: row.member_user_id, name: row.name, email: row.email, enquiryType: row.enquiry_type, subject: row.subject || '', message: row.message, status: row.status, reply: row.reply || '', repliedAt: row.replied_at, internalNotes: row.internal_notes, createdAt: row.created_at, updatedAt: row.updated_at });
export const memberItem = row => ({ id: row.id, enquiryType: row.enquiry_type, subject: row.subject || '', message: row.message, status: row.status, reply: row.reply || '', repliedAt: row.replied_at, createdAt: row.created_at, updatedAt: row.updated_at });

export function createContactEnquiryHandler({ member = requireMember, admin = requireAdmin, rateLimit = enforceRateLimit, provider = createSupabaseProvider } = {}) {
  return { async fetch(request) {
    try {
      if (request.method === 'POST') {
        requireSameOrigin(request);
        const { user } = await member(request);
        await rateLimit(request, 'contact-enquiries', 5, 3600);
        const input = await body(request);
        const submittedName = clean(user.user_metadata?.full_name || '', 120);
        const name = isValidPersonName(submittedName) ? submittedName : 'Virsapur member';
        const email = clean(user.email, 254).toLowerCase();
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['type','subject','message'].includes(key))) fail('Only enquiry type, subject and message can be submitted.', 422);
        if (typeof input.type !== 'string' || typeof input.subject !== 'string' || typeof input.message !== 'string' || input.type.length > 80 || input.subject.length > 120 || input.message.length > 5000) fail('Check the enquiry fields and keep them within their character limits.', 422);
        const enquiryType = clean(input.type, 80), subject = clean(input.subject, 120), message = clean(input.message, 5000);
        if (!isValidEmailAddress(email)) fail('Your account needs a valid email address before sending an enquiry.', 422);
        if (!TYPES.has(enquiryType)) fail('Choose a valid enquiry type.', 422);
        if (subject.length < 5) fail('Enter a short subject (at least 5 characters).', 422);
        if (message.length < 10) fail('Add a little more detail (at least 10 characters).', 422);
        const now = new Date().toISOString(), id = `CE-${randomUUID()}`;
        const submitted={ id, member_user_id: user.id, name, email, enquiry_type: enquiryType, subject, message, status: 'new', created_at: now, updated_at: now };
        const saved=await provider().request('/rest/v1/contact_enquiries', { method: 'POST', body: submitted, headers: { Prefer: 'return=representation' } });
        if(!Array.isArray(saved)||saved.length!==1||saved[0]?.id!==id||saved[0]?.member_user_id!==user.id||saved[0]?.subject!==subject||saved[0]?.message!==message)fail('The database did not confirm your enquiry. Please try sending it again.',503);
        return json({ ok: true, receipt: { id: saved[0].id, createdAt: saved[0].created_at } }, 201);
      }
      if (!['GET', 'PATCH'].includes(request.method)) return methodNotAllowed(['GET','POST','PATCH']);
      const session = await admin(request, ['owner','editor']);
      const cms = provider(), url = new URL(request.url);
      if (request.method === 'GET') {
        const status = url.searchParams.get('status') || '';
        if (status && !STATUSES.has(status)) fail('Invalid enquiry status.', 422);
        const page = Number(url.searchParams.get('page') || 0);
        if (!Number.isInteger(page) || page < 0 || page > 999) fail('Invalid page.', 422);
        const rows = await cms.request('/rest/v1/contact_enquiries', { query: { select: '*', order: 'created_at.desc,id.desc', limit: '100', offset: String(page * 100), ...(status ? { status: `eq.${status}` } : {}) } });
        return json({ ok: true, items: rows.map(adminItem), nextPage: rows.length === 100 ? page + 1 : null });
      }
      requireMutationProtection(request);
      const id = url.searchParams.get('id') || '', input = await body(request), status = clean(input?.status, 20);
      if (!/^CE-[0-9a-f-]{36}$/i.test(id) || !STATUSES.has(status)) fail('Provide a valid enquiry and status.', 422);
      if (typeof input?.internalNotes !== 'string' || input.internalNotes.length > 10000 || (input.reply !== undefined && (typeof input.reply !== 'string' || input.reply.length > 10000))) fail('Notes and reply must be text within 10,000 characters.', 422);
      const internalNotes = input.internalNotes.trim();
      const previous = await cms.request('/rest/v1/contact_enquiries', { query: { select: 'member_user_id,reply,replied_at,replied_by,status', id: `eq.${id}`, limit: '1' } });
      if (!previous.length) fail('Enquiry not found.', 404);
      const reply = input.reply === undefined ? previous[0].reply || '' : input.reply.trim();
      if (reply && !previous[0].member_user_id) fail('Legacy guest enquiries cannot receive a dashboard reply.', 422);
      if (status === 'replied' && !reply && !(previous[0].status === 'replied' && !previous[0].member_user_id)) fail('Write a reply before marking this enquiry as replied.', 422);
      const changed = previous[0].reply !== reply;
      const rows = await cms.request('/rest/v1/contact_enquiries', { method: 'PATCH', query: { id: `eq.${id}` }, body: { status, reply, internal_notes: internalNotes, replied_at: reply ? changed ? new Date().toISOString() : previous[0].replied_at : null, replied_by: reply ? changed ? session.user.id : previous[0].replied_by : null, updated_at: new Date().toISOString(), updated_by: session.user.id }, headers: { Prefer: 'return=representation' } });
      if (!rows.length) fail('Enquiry not found, or the database did not confirm the update.', 404);
      if(rows.length!==1||rows[0].status!==status||rows[0].reply!==reply||rows[0].internal_notes!==internalNotes)fail('The database did not confirm your update. Reload the enquiry and try again.',503);
      return json({ ok: true, item: adminItem(rows[0]) });
    } catch (error) {
      if (error?.code === 'PGRST205' || error?.code === 'PGRST204' || error?.code === '42703') {
        console.error('Contact enquiry storage schema is not ready.', { code: error.code, upstreamStatus: error.upstreamStatus });
        return json({ ok: false, error: 'Enquiries are temporarily unavailable while the database update is applied.' }, 503);
      }
      return handleError(error);
    }
  } };
}
export default createContactEnquiryHandler();
