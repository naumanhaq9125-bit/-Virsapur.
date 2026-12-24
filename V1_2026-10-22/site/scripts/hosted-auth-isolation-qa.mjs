import assert from "node:assert/strict";
import { adminCookieNames, memberCookieNames, requireAdmin, requireMember, requireMutationProtection } from "../api/_lib/http.js";
import adminLogin from "../backend/vercel-handlers/auth-login.js";
import adminLogout from "../backend/vercel-handlers/auth-logout.js";
import adminSession from "../backend/vercel-handlers/auth-session.js";
import memberLogin from "../backend/vercel-handlers/auth/login.js";
import memberLogout from "../backend/vercel-handlers/auth/logout.js";
import middleware from "../middleware.js";

const originalFetch = globalThis.fetch;
const savedEnv = Object.fromEntries(["PRODUCTION_CMS_ENABLED", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"].map(key => [key, process.env[key]]));
process.env.PRODUCTION_CMS_ENABLED = "true";
process.env.SUPABASE_URL = "https://supabase.example";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable";
process.env.SUPABASE_SECRET_KEY = "test-secret";

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const userForToken = token => {
  if (token === "admin-access" || token === "refreshed-admin-access") return { id: "admin-id", email: "owner@example.test" };
  if (token === "member-access") return { id: "member-id", email: "member@example.test" };
  return null;
};
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.pathname === "/rest/v1/rpc/consume_cms_rate_limit") return json(true);
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    const { email, password } = JSON.parse(options.body);
    if (password !== "test-password") return json({ message: "Invalid login credentials" }, 400);
    const admin = email === "owner@example.test";
    return json({ access_token: admin ? "admin-access" : "member-access", refresh_token: admin ? "admin-refresh" : "member-refresh", expires_in: 3600, user: userForToken(admin ? "admin-access" : "member-access") });
  }
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
    if (JSON.parse(options.body).refresh_token === "admin-refresh") return json({ access_token: "refreshed-admin-access", refresh_token: "new-admin-refresh", expires_in: 3600 });
    return json({ message: "Invalid refresh token" }, 400);
  }
  if (url.pathname === "/auth/v1/user") {
    const user = userForToken(options.headers.authorization?.replace(/^Bearer /, ""));
    return user ? json(user) : json({ message: "Session expired" }, 401);
  }
  if (url.pathname === "/rest/v1/admin_profiles") {
    return json(url.searchParams.get("user_id") === "eq.admin-id" ? [{ user_id: "admin-id", role: "owner", display_name: "Owner" }] : []);
  }
  if (url.pathname === "/auth/v1/logout") return json({});
  throw new Error(`Unexpected Supabase request: ${url.pathname}`);
};

const url = "https://virsapur.example";
const request = (path, cookie = "", method = "GET", body) => new Request(`${url}${path}`, { method, headers: { cookie, ...(method === "POST" ? { origin: url, "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const cookieHeader = (...values) => values.join("; ");
const setCookieNames = response => response.headers.getSetCookie().map(value => value.split("=")[0]);
const adminCookies = cookieHeader(`${adminCookieNames.access}=admin-access`, `${adminCookieNames.refresh}=admin-refresh`, `${adminCookieNames.csrf}=admin-csrf`);
const memberCookies = cookieHeader(`${memberCookieNames.access}=member-access`, `${memberCookieNames.refresh}=member-refresh`, `${memberCookieNames.csrf}=member-csrf`);
const both = cookieHeader(adminCookies, memberCookies);

try {
  const adminLoginResponse = await adminLogin.fetch(request("/api/auth-login", memberCookies, "POST", { email: "owner@example.test", password: "test-password" }));
  assert.equal(adminLoginResponse.status, 200);
  assert.deepEqual(setCookieNames(adminLoginResponse), Object.values(adminCookieNames));
  const invalidAdminLogin = await adminLogin.fetch(request("/api/auth-login", "", "POST", { email: "not-an-email", password: "test-password" }));
  assert.equal(invalidAdminLogin.status, 422);
  const extraAdminLoginField = await adminLogin.fetch(request("/api/auth-login", "", "POST", { email: "owner@example.test", password: "test-password", role: "owner" }));
  assert.equal(extraAdminLoginField.status, 422);
  const failedAdminLogin = await adminLogin.fetch(request("/api/auth-login", "", "POST", { email: "owner@example.test", password: "wrong-password" }));
  assert.equal(failedAdminLogin.status, 401);
  assert.equal((await failedAdminLogin.json()).error, "Incorrect email or password. Please try again.");
  const memberLoginResponse = await memberLogin.fetch(request("/api/auth/login", adminCookies, "POST", { email: "member@example.test", password: "test-password" }));
  assert.equal(memberLoginResponse.status, 200);
  assert.deepEqual(setCookieNames(memberLoginResponse), Object.values(memberCookieNames));

  assert.equal((await requireAdmin(request("/admin/", both))).user.id, "admin-id");
  assert.equal((await requireMember(request("/profile/", both))).user.id, "member-id");
  await assert.rejects(requireAdmin(request("/admin/", memberCookies)), { status: 401 });
  await assert.rejects(requireAdmin(request("/admin/", `${adminCookieNames.access}=member-access`)), { status: 403 });

  const deniedMember = await middleware(request("/admin/", memberCookies));
  assert.equal(deniedMember.status, 302);
  assert.equal(new URL(deniedMember.headers.get("location")).pathname, "/admin/login/");
  const deniedRole = await middleware(request("/admin/", `${adminCookieNames.access}=member-access`));
  assert.equal(deniedRole.status, 302);
  assert.match(deniedRole.headers.get("location"), /denied=1/);
  assert.deepEqual(setCookieNames(deniedRole), Object.values(adminCookieNames));
  const allowedAdmin = await middleware(request("/admin/", both));
  assert.equal(allowedAdmin.status, 200);
  assert.equal(allowedAdmin.headers.get("x-middleware-next"), "1");

  const refreshedPage = await middleware(request("/admin/", cookieHeader(memberCookies, `${adminCookieNames.refresh}=admin-refresh`)));
  assert.equal(refreshedPage.status, 200);
  assert.deepEqual(setCookieNames(refreshedPage), Object.values(adminCookieNames));
  const refreshedSession = await adminSession.fetch(request("/api/auth-session", cookieHeader(memberCookies, `${adminCookieNames.refresh}=admin-refresh`)));
  assert.equal(refreshedSession.status, 200);
  assert.equal((await refreshedSession.json()).user.id, "admin-id");
  assert.deepEqual(setCookieNames(refreshedSession), Object.values(adminCookieNames));
  const expiredPage = await middleware(request("/admin/", cookieHeader(memberCookies, `${adminCookieNames.refresh}=invalid-refresh`)));
  assert.equal(expiredPage.status, 302);
  assert.match(expiredPage.headers.get("location"), /expired=1/);
  assert.deepEqual(setCookieNames(expiredPage), Object.values(adminCookieNames));

  const invalidAdminCsrf = request("/api/auth-logout", both, "POST", {});
  invalidAdminCsrf.headers.set("x-virsapur-csrf", "member-csrf");
  assert.throws(() => requireMutationProtection(invalidAdminCsrf), { status: 403 });
  const validAdminCsrf = request("/api/auth-logout", both, "POST", {});
  validAdminCsrf.headers.set("x-virsapur-csrf", "admin-csrf");
  const adminLogoutResponse = await adminLogout.fetch(validAdminCsrf);
  assert.equal(adminLogoutResponse.status, 200);
  assert.deepEqual(setCookieNames(adminLogoutResponse), Object.values(adminCookieNames));
  assert.ok(adminLogoutResponse.headers.getSetCookie().every(value => value.includes("Max-Age=0")));
  const expiredCsrfLogout = await adminLogout.fetch(request("/api/auth-logout", cookieHeader(memberCookies, `${adminCookieNames.refresh}=admin-refresh`), "POST", {}));
  assert.equal(expiredCsrfLogout.status, 200);
  assert.deepEqual(setCookieNames(expiredCsrfLogout), Object.values(adminCookieNames));
  const crossOriginLogout = request("/api/auth-logout", both, "POST", {});
  crossOriginLogout.headers.set("origin", "https://attacker.example");
  assert.equal((await adminLogout.fetch(crossOriginLogout)).status, 403);
  assert.equal((await adminLogout.fetch(request("/api/auth-logout", both))).status, 405);
  const memberLogoutResponse = await memberLogout.fetch(request("/api/auth/logout", both, "POST", {}));
  assert.deepEqual(setCookieNames(memberLogoutResponse), Object.values(memberCookieNames));
  console.log("Hosted Admin and member sessions remain separate; Admin page and mutation checks enforce the Admin role.");
} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(savedEnv)) value === undefined ? delete process.env[key] : process.env[key] = value;
}
