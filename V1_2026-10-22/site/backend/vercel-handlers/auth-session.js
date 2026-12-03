import { adminCookieNames, adminSessionCookies, clearAdminSessionCookies, cookies, handleError, json, productionCmsUnavailable, refresh, requireAdmin, responseWithCookies } from "../../api/_lib/http.js";
export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed." }, 405);
  try {
    try { const session = await requireAdmin(request); return json({ ok: true, user: { id: session.user.id, email: session.user.email }, profile: session.profile }); }
    catch (initial) {
      if (initial.status !== 401) throw initial;
      const refreshToken = cookies(request)[adminCookieNames.refresh];
      if (!refreshToken) throw initial;
      let tokens;
      try { tokens = await refresh(refreshToken); }
      catch (refreshError) { if (refreshError.status === 400) refreshError.status = 401; throw refreshError; }
      const headers = new Headers(request.headers);
      headers.set("cookie", `${adminCookieNames.access}=${encodeURIComponent(tokens.access_token)}`);
      const session = await requireAdmin(new Request(request.url, { headers }));
      return responseWithCookies({ ok: true, user: { id: session.user.id, email: session.user.email }, profile: session.profile, refreshed: true }, 200, adminSessionCookies(tokens));
    }
  } catch (error) {
    const result = handleError(error);
    if (error.status === 401 || error.status === 403) for (const value of clearAdminSessionCookies()) result.headers.append("set-cookie", value);
    return result;
  }
} };
