// The login gate. Runs on the server, before any page content is sent.
// deps: { env: (name) => string | undefined, siteUrl, isDev, getStore: () => BlobStore, fetch, now }

import { GOOGLE_DOMAIN, isEligible, parseSchoolEmail } from "./eligibility.js";
import { LINK_TTL_SECONDS, consumeLink, releaseLink, reserveLink } from "./email-links.js";
import { confirmPage, emailSentPage, loginEmail, loginPage, unavailablePage } from "./pages.js";
import { decodeJson, randomId, sha256, signToken, verifyToken } from "./tokens.js";

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const OAUTH_TTL_SECONDS = 10 * 60;
const MAX_NEXT_LENGTH = 500; // it travels inside a cookie and the emailed link
const PUBLIC_PATHS = new Set(["/style.css", "/logo.png"]); // used by the login page

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  // Not "no-referrer": that makes browsers send "Origin: null" on our forms.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

function html(body, status = 200) {
  return new Response(body, { status, headers: PAGE_HEADERS });
}

function redirect(url, path, cookies = []) {
  const headers = new Headers({
    Location: new URL(path, url.origin).href,
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function loginRedirect(url, error, next = "/", cookies = []) {
  const query = new URLSearchParams({ next });
  if (error) query.set("error", error);
  return redirect(url, `/auth/login?${query}`, cookies);
}

// Set by the login-email function, so the gate can tell its answer from site content.
export const HANDLED_HEADER = "X-Login-Email";

/** Only ever returns a path on this site, so `next` cannot redirect elsewhere. */
export function safeNext(value) {
  try {
    const base = "https://site.invalid";
    const target = new URL(value || "/", base);
    const path = target.pathname.replace(/^\/+/, "/");
    const local = target.protocol === "https:" && target.origin === base;
    if (!local || path === "/auth" || path.startsWith("/auth/")) return "/";
    const next = path + target.search;
    return next.length <= MAX_NEXT_LENGTH ? next : "/";
  } catch {
    return "/";
  }
}

// __Host- cookies must be Secure, which plain-http local development cannot rely on.
function cookieName(url, name) {
  return url.protocol === "https:" ? `__Host-${name}` : name;
}

function setCookie(url, name, value, maxAge) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${cookieName(url, name)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function readCookie(request, url, name) {
  const prefix = `${cookieName(url, name)}=`;
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const cookie = part.trim();
    if (cookie.startsWith(prefix)) return cookie.slice(prefix.length);
  }
  return null;
}

function isCrossSite(request, url) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  return (origin !== null && origin !== url.origin) || site === "cross-site" || site === "same-site";
}

/**
 * The host can be influenced by request headers such as X-Forwarded-Host, and login
 * links are built from it. Only accept our own, so a link can never point elsewhere.
 * Returns null when trusted, otherwise the response to send.
 */
function rejectUntrustedHost(request, url, { env, siteUrl, isDev }) {
  if (isDev && url.hostname === "localhost") return null;
  if (!siteUrl) return html(unavailablePage(), 503);
  const main = new URL(siteUrl).host;
  const extra = (env("EXTRA_HOSTS") ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  const known = url.host === main || extra.includes(url.host);
  if (known && url.protocol === "https:") return null;
  if (!isReadMethod(request)) return new Response("Forbidden", { status: 403 });
  return redirect(url, `https://${known ? url.host : main}${safeNext(url.pathname + url.search)}`);
}

function isReadMethod(request) {
  return request.method === "GET" || request.method === "HEAD";
}

async function readForm(request) {
  try {
    return await request.formData();
  } catch {
    return new FormData(); // malformed body: treated as an empty form
  }
}

function config(env) {
  const secret = env("AUTH_SECRET") ?? "";
  const google = Boolean(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET"));
  const email = Boolean(env("RESEND_API_KEY") && env("EMAIL_FROM"));
  return {
    secret, google, email,
    allowList: env("ALLOWED_EMAILS") ?? "",
    ready: secret.length >= 32 && (google || email),
  };
}

async function startSession(url, settings, email, next, now, cookies = []) {
  const token = await signToken("session", { email }, SESSION_TTL_SECONDS, settings.secret, now);
  return redirect(url, safeNext(next), [...cookies, setCookie(url, "session", token, SESSION_TTL_SECONDS)]);
}

async function startGoogle(url, settings, { env, now }) {
  const state = randomId();
  const nonce = randomId();
  const verifier = randomId();
  const next = safeNext(url.searchParams.get("next"));
  const cookie = await signToken("oauth", { state, nonce, verifier, next }, OAUTH_TTL_SECONDS, settings.secret, now());
  const target = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  target.search = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: "code",
    scope: "openid email",
    state,
    nonce,
    code_challenge: await sha256(verifier),
    code_challenge_method: "S256",
    hd: GOOGLE_DOMAIN, // only a hint to Google; checked again in the callback
    prompt: "select_account",
  });
  return redirect(url, target.href, [setCookie(url, "oauth", cookie, OAUTH_TTL_SECONDS)]);
}

/** Checks the ID token claims. It came straight from Google over TLS, so per OpenID
 *  Connect Core 3.1.3.7 its signature does not need to be checked separately. */
export function verifiedGoogleEmail(claims, { clientId, nonce, now }) {
  const parsed = parseSchoolEmail(claims?.email);
  const valid =
    ["https://accounts.google.com", "accounts.google.com"].includes(claims?.iss) &&
    claims.aud === clientId &&
    claims.exp > now / 1000 &&
    claims.nonce === nonce &&
    claims.email_verified === true &&
    claims.hd === GOOGLE_DOMAIN &&
    parsed?.domain === GOOGLE_DOMAIN;
  return valid ? parsed.email : null;
}

async function finishGoogle(request, url, settings, { env, fetch, now }) {
  const clear = [setCookie(url, "oauth", "", 0)];
  const saved = await verifyToken("oauth", readCookie(request, url, "oauth"), settings.secret, now());
  if (!saved || url.searchParams.get("state") !== saved.state) {
    return loginRedirect(url, "expired", saved?.next, clear);
  }
  const code = url.searchParams.get("code");
  if (!code) return loginRedirect(url, "cancelled", saved.next, clear);

  let claims;
  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        code,
        client_id: env("GOOGLE_CLIENT_ID"),
        client_secret: env("GOOGLE_CLIENT_SECRET"),
        redirect_uri: `${url.origin}/auth/callback`,
        grant_type: "authorization_code",
        code_verifier: saved.verifier,
      }),
    });
    if (!response.ok) throw new Error(`token endpoint returned ${response.status}`);
    claims = decodeJson((await response.json()).id_token.split(".")[1]);
  } catch (error) {
    console.error("Google login failed:", error.message);
    return loginRedirect(url, "failed", saved.next, clear);
  }

  const email = verifiedGoogleEmail(claims, { clientId: env("GOOGLE_CLIENT_ID"), nonce: saved.nonce, now: now() });
  if (!email || !isEligible(email, settings.allowList)) {
    return loginRedirect(url, "not_eligible", saved.next, clear);
  }
  return startSession(url, settings, email, saved.next, now(), clear);
}

async function verifyLink(request, url, settings, { getStore, now }) {
  const posted = request.method === "POST";
  const token = posted ? (await readForm(request)).get("token") : url.searchParams.get("token");
  const link = await verifyToken("email", token, settings.secret, now());
  if (!link || !isEligible(link.email, settings.allowList)) return loginRedirect(url, "link_invalid");
  if (!posted) return html(confirmPage(link.email, token));
  if (!(await consumeLink(getStore(), link.email, link.id, now()))) return loginRedirect(url, "link_invalid");
  return startSession(url, settings, link.email, link.next, now());
}

/** POST /auth/email. Lives in its own edge function so it can be rate limited by IP. */
export async function handleEmailRequest(request, deps) {
  const response = await answerEmailRequest(request, deps);
  response.headers.set(HANDLED_HEADER, "1");
  return response;
}

async function answerEmailRequest(request, deps) {
  const url = new URL(request.url);
  const rejected = rejectUntrustedHost(request, url, deps);
  if (rejected) return rejected;
  const settings = config(deps.env);
  if (!settings.ready) return html(unavailablePage(), 503);
  if (request.method !== "POST" || !settings.email) return loginRedirect(url);
  if (isCrossSite(request, url)) return new Response("Forbidden", { status: 403 });

  const form = await readForm(request);
  const next = safeNext(form.get("next"));
  const parsed = parseSchoolEmail(form.get("email"));
  if (!parsed) return loginRedirect(url, "bad_email", next);
  if (!isEligible(parsed.email, settings.allowList)) return loginRedirect(url, "not_eligible", next);

  const now = deps.now();
  const reserved = await reserveLink(deps.getStore(), parsed.email, now);
  if (!reserved.ok) return loginRedirect(url, "too_many", next);

  const token = await signToken("email", { email: parsed.email, id: reserved.id, next }, LINK_TTL_SECONDS, settings.secret, now);
  try {
    const response = await deps.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: deps.env("EMAIL_FROM"),
        to: [parsed.email],
        ...loginEmail(`${url.origin}/auth/verify?token=${token}`),
      }),
    });
    if (!response.ok) throw new Error(`email service returned ${response.status}`);
  } catch (error) {
    console.error("Sending login email failed:", error.message);
    await releaseLink(deps.getStore(), parsed.email, reserved.id, now);
    return loginRedirect(url, "send_failed", next);
  }
  return html(emailSentPage(parsed.email));
}

/** Runs on every request. `passThrough` continues to the requested file. */
export async function handleGate(request, passThrough, deps) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isRead = isReadMethod(request);
  if (isRead && PUBLIC_PATHS.has(path)) return passThrough();
  if (path === "/auth/email") {
    // If routing ever skips login-email, this would be site content: refuse it.
    const answer = await passThrough();
    return answer.headers.has(HANDLED_HEADER) ? answer : html(unavailablePage(), 503);
  }

  const rejected = rejectUntrustedHost(request, url, deps);
  if (rejected) return rejected;

  const settings = config(deps.env);
  if (!settings.ready) return html(unavailablePage(), 503); // never fall open

  if (!isRead && isCrossSite(request, url)) return new Response("Forbidden", { status: 403 });

  if (path === "/auth/logout" && request.method === "POST") {
    return redirect(url, "/auth/login", [setCookie(url, "session", "", 0)]);
  }
  if (path === "/auth/google" && settings.google) return startGoogle(url, settings, deps);
  if (path === "/auth/callback" && settings.google) return finishGoogle(request, url, settings, deps);
  if (path === "/auth/verify" && settings.email) return verifyLink(request, url, settings, deps);

  const session = await verifyToken("session", readCookie(request, url, "session"), settings.secret, deps.now());
  // Checked on every request, so removing someone from ALLOWED_EMAILS takes effect.
  const signedIn = session !== null && isEligible(session.email, settings.allowList);

  if (path === "/auth" || path.startsWith("/auth/")) {
    if (path !== "/auth/login") return loginRedirect(url);
    const next = safeNext(url.searchParams.get("next"));
    if (signedIn) return redirect(url, next);
    return html(loginPage({
      error: url.searchParams.get("error"),
      next,
      google: settings.google,
      email: settings.email,
      userAgent: request.headers.get("user-agent") ?? "",
    }));
  }

  if (!signedIn) {
    const mode = request.headers.get("sec-fetch-mode");
    if (isRead && (mode === null || mode === "navigate")) return loginRedirect(url, null, safeNext(path + url.search));
    return new Response("Login required", { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const upstream = await passThrough();
  const response = new Response(upstream.body, upstream);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}
