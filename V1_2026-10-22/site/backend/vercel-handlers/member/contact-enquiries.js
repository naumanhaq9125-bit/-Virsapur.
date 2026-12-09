import { createSupabaseProvider } from '../../../src/cms/providers/supabase.mjs';
import { handleError, json, methodNotAllowed, requireMember } from '../../../api/_lib/http.js';
import { memberItem } from '../contact-enquiries.js';

export function createMemberContactEnquiryHandler({ member = requireMember, provider = createSupabaseProvider } = {}) {
  return { async fetch(request) {
    if (request.method !== 'GET') return methodNotAllowed(['GET']);
    try {
      const { user } = await member(request);
      const page = Number(new URL(request.url).searchParams.get('page') || 0);
      if (!Number.isInteger(page) || page < 0 || page > 999) throw Object.assign(new Error('Invalid page.'), { status: 422 });
      const rows = await provider().request('/rest/v1/contact_enquiries', { query: { select: 'id,enquiry_type,subject,message,status,reply,replied_at,created_at,updated_at', member_user_id: `eq.${user.id}`, order: 'created_at.desc,id.desc', limit: '100', offset: String(page * 100) } });
      return json({ ok: true, items: rows.map(memberItem), nextPage: rows.length === 100 ? page + 1 : null });
    } catch (error) { return handleError(error); }
  } };
}
export default createMemberContactEnquiryHandler();
