import { adminCookieNames, adminSessionCookies, enforceRateLimit, handleError, json, login, productionCmsUnavailable, requireAdmin, requireSameOrigin, responseWithCookies } from "../../api/_lib/http.js";
import { readJson } from "../hosted-members.mjs";
import { isValidEmailAddress } from "../../src/input-validation.mjs";
export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
  try {
    requireSameOrigin(request);
    await enforceRateLimit(request, "login", 8, 900);
    const input = await readJson(request, 4096);
    if (!input || Object.keys(input).some(key => !["email", "password"].includes(key)) || !isValidEmailAddress(input.email) || typeof input.password !== "string" || !input.password || input.password.length > 128) {
      return json({ ok: false, error: "Enter a valid email and password." }, 422);
    }
    const tokens = await login(input.email.trim().toLowerCase(), input.password);
    const admin = await requireAdmin(new Request(request.url, { headers: { cookie: `${adminCookieNames.access}=${encodeURIComponent(tokens.access_token)}` } }));
    return responseWithCookies({ ok: true, expiresIn: tokens.expires_in, role: admin.profile.role }, 200, adminSessionCookies(tokens));
  } catch (error) {
    if (error.status === 400 || error.status === 401) return json({ ok: false, error: "Incorrect email or password. Please try again." }, 401);
    return handleError(error);
  }
} };
