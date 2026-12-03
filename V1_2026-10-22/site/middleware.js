import { next } from "@vercel/functions";
import { isProductionCmsEnabled } from "./src/cms/config.mjs";
import { adminCookieNames, adminSessionCookies, clearAdminSessionCookies, cookies, refresh, requireAdmin } from "./api/_lib/http.js";

export const config = { matcher: "/admin/:path*", runtime: "nodejs" };

export default async function middleware(request) {
  if (!isProductionCmsEnabled()) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } });
  const path = new URL(request.url).pathname;
  if (/^\/admin\/login(?:\/|$)/.test(path) || /\/(admin\.(?:css|js)|login\.js)$/.test(path)) {
    return next({ headers: { "x-robots-tag": "noindex, nofollow" } });
  }

  const browserCookies = cookies(request);
  let refreshedTokens;
  try {
    if (browserCookies[adminCookieNames.access]) {
      try { await requireAdmin(request); }
      catch (error) {
        if (error.status !== 401) throw error;
        if (!browserCookies[adminCookieNames.refresh]) throw error;
        try { refreshedTokens = await refresh(browserCookies[adminCookieNames.refresh]); }
        catch (refreshError) { if (refreshError.status === 400) refreshError.status = 401; throw refreshError; }
      }
    } else if (browserCookies[adminCookieNames.refresh]) {
      try { refreshedTokens = await refresh(browserCookies[adminCookieNames.refresh]); }
      catch (refreshError) { if (refreshError.status === 400) refreshError.status = 401; throw refreshError; }
    } else {
      return Response.redirect(new URL("/admin/login/", request.url), 302);
    }

    if (refreshedTokens) {
      const headers = new Headers(request.headers);
      headers.set("cookie", `${adminCookieNames.access}=${encodeURIComponent(refreshedTokens.access_token)}`);
      await requireAdmin(new Request(request.url, { headers }));
    }
    const response = next({ headers: { "x-robots-tag": "noindex, nofollow", "cache-control": "private, no-store" } });
    if (refreshedTokens) for (const value of adminSessionCookies(refreshedTokens)) response.headers.append("set-cookie", value);
    return response;
  } catch (error) {
    if (error.status !== 401 && error.status !== 403) {
      return new Response("Admin access could not be verified.", { status: 503, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } });
    }
    const destination = error.status === 403 ? "/admin/login/?denied=1" : "/admin/login/?expired=1";
    const response = new Response(null, { status: 302, headers: { location: new URL(destination, request.url).href, "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } });
    for (const value of clearAdminSessionCookies()) response.headers.append("set-cookie", value);
    return response;
  }
}
