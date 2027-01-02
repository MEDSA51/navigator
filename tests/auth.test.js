import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { handleEmailRequest, handleGate, safeNext } from "../netlify/lib/auth.js";
import { isEligible } from "../netlify/lib/eligibility.js";
import { signToken, toBase64Url, verifyToken } from "../netlify/lib/tokens.js";

const SITE = "https://ntumedsa.org";
const SECRET = "test-secret-that-is-at-least-32-chars";
const STUDENT = "b12401001@g.ntu.edu.tw";

let now, vars, sent, fetchImpl, blobs, deps;

beforeEach(() => {
  now = 1_800_000_000_000;
  vars = {
    AUTH_SECRET: SECRET, GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "google-secret",
    RESEND_API_KEY: "key", EMAIL_FROM: "login@example.test", ALLOWED_EMAILS: "b12345678",
  };
  sent = [];
  fetchImpl = async () => Response.json({});
  blobs = new Map();
  let version = 0;
  const store = {
    async getWithMetadata(key) { return structuredClone(blobs.get(key) ?? null); },
    async setJSON(key, data, { onlyIfMatch, onlyIfNew }) {
      const current = blobs.get(key);
      if (onlyIfNew ? current : current?.etag !== onlyIfMatch) return { modified: false };
      blobs.set(key, { data: structuredClone(data), etag: `v${++version}` });
      return { modified: true };
    },
  };
  deps = {
    env: (name) => vars[name],
    siteUrl: SITE,
    getStore: () => store,
    fetch: async (url, init) => { sent.push({ url, init }); return fetchImpl(url, init); },
    now: () => now,
  };
});

const SECRET_PAGE = "members only";
const cookies = (response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const location = (response) => new URL(response.headers.get("location"));

function gate(path, init = {}) {
  return handleGate(new Request(SITE + path, init), async () => new Response(SECRET_PAGE), deps);
}
async function sessionCookie(email = STUDENT) {
  return `__Host-session=${await signToken("session", { email }, 60, SECRET, now)}`;
}
function post(path, fields, headers = {}) {
  return { method: "POST", body: new URLSearchParams(fields), headers: { origin: SITE, ...headers } };
}
function requestLink(email, next = "/") {
  return handleEmailRequest(new Request(`${SITE}/auth/email`, post("", { email, next })), deps);
}
const sentLink = (index = -1) => new URL(/https:\S+/.exec(JSON.parse(sent.at(index).init.body).text)[0]);

test("only medical student accounts and the exception list are eligible", () => {
  for (const email of [STUDENT, "B12401001@NTU.EDU.TW", " b09401123@ntu.edu.tw "]) assert.ok(isEligible(email), email);
  for (const email of [
    "b12402001@g.ntu.edu.tw", "b12401001@gmail.com", "b12401001@ntu.edu.tw.evil.com", "x@b12401001@ntu.edu.tw",
    "b12401001@evil-ntu.edu.tw", "401@ntu.edu.tw", "b124010011@ntu.edu.tw", "b12401001+x@ntu.edu.tw",
    "b12401001@ntu.edu.tw,evil@x.com", "", null,
    "z99401001@ntu.edu.tw", "r12401001@ntu.edu.tw", "b12401abc@ntu.edu.tw", "b1240100a@g.ntu.edu.tw", "bb2401001@ntu.edu.tw",
  ]) assert.ok(!isEligible(email), String(email));
  assert.ok(isEligible("b12345678@ntu.edu.tw", "b12345678"));
  assert.ok(isEligible("prof@ntu.edu.tw", "x@ntu.edu.tw, Prof@ntu.edu.tw"));
  assert.ok(!isEligible("prof@g.ntu.edu.tw", "prof@ntu.edu.tw"));
});

test("visitors get no content from any path", async () => {
  for (const path of ["/", "/index.html", "/feedback", "/script.js", "/README.md", "/logo.png/", "/auth/email/", "/auth", "//logo.png"]) {
    const response = await gate(path);
    assert.equal(response.status, 303, path);
    assert.equal(location(response).pathname, "/auth/login", path);
    assert.ok(!(await response.text()).includes(SECRET_PAGE));
  }
  assert.equal((await gate("/", post("/", { "form-name": "feedback" }))).status, 401);
  assert.equal((await gate("/script.js", { headers: { "sec-fetch-mode": "no-cors" } })).status, 401);
});

test("signed-in members get pages that are never cached", async () => {
  const response = await gate("/feedback", { headers: { cookie: await sessionCookie() } });
  assert.equal(await response.text(), SECRET_PAGE);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("forged, expired, wrong-type and no-longer-eligible sessions are refused", async () => {
  const good = await signToken("session", { email: STUDENT }, 60, SECRET, now);
  const bad = [
    await signToken("session", { email: STUDENT }, 60, "another-secret-that-is-32-characters", now),
    await signToken("session", { email: STUDENT }, -1, SECRET, now),
    await signToken("email", { email: STUDENT }, 60, SECRET, now),
    await signToken("session", { email: "b12402001@ntu.edu.tw" }, 60, SECRET, now),
    `${good}.x`, `x${good}`, "garbage", "",
  ];
  for (const token of bad) assert.equal((await gate("/", { headers: { cookie: `__Host-session=${token}` } })).status, 303);
  const exception = { headers: { cookie: await sessionCookie("b12345678@ntu.edu.tw") } };
  assert.equal((await gate("/", exception)).status, 200);
  vars.ALLOWED_EMAILS = "";
  assert.equal((await gate("/", exception)).status, 303);
});

test("missing configuration closes the site instead of opening it", async () => {
  const cookie = await sessionCookie();
  for (const secret of [undefined, "short"]) {
    vars.AUTH_SECRET = secret;
    const response = await gate("/", { headers: { cookie } });
    assert.equal(response.status, 503);
    assert.ok(!(await response.text()).includes(SECRET_PAGE));
  }
});

test("login page offers only configured methods and escapes input", async () => {
  let page = await (await gate("/auth/login")).text();
  assert.match(page, /\/auth\/google/);
  assert.match(page, /\/auth\/email/);
  vars.RESEND_API_KEY = undefined;
  page = await (await gate('/auth/login?next=/"><script>x&error=constructor')).text();
  assert.doesNotMatch(page, /\/auth\/email|<script|undefined|\[native/);
  page = await (await gate("/auth/login", { headers: { "user-agent": "Mozilla Safari Line/14.0" } })).text();
  assert.match(page, /openExternalBrowser=1/);
});

test("next only ever points at this site", () => {
  assert.equal(safeNext("/feedback?a=1"), "/feedback?a=1");
  for (const value of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:x", "/auth/logout", null]) assert.equal(safeNext(value), "/", value);
  assert.equal(safeNext("/.//evil.com"), "/evil.com");
  assert.equal(safeNext("blob:https://site.invalid/x"), "/");
  assert.equal(safeNext(`/${"a".repeat(1000)}`), "/");
});

async function googleLogin(claimChanges = {}, { state, next = "/feedback" } = {}) {
  const start = await gate(`/auth/google?next=${next}`);
  const params = location(start).searchParams;
  const claims = {
    iss: "https://accounts.google.com", aud: "client", exp: now / 1000 + 60, nonce: params.get("nonce"),
    email: STUDENT, email_verified: true, hd: "g.ntu.edu.tw", ...claimChanges,
  };
  const idToken = `h.${toBase64Url(new TextEncoder().encode(JSON.stringify(claims)))}.s`;
  fetchImpl = async () => Response.json({ id_token: idToken });
  return gate(`/auth/callback?code=c&state=${state ?? params.get("state")}`, { headers: { cookie: cookies(start) } });
}

test("Google login signs in an eligible student and returns to the page", async () => {
  const response = await googleLogin();
  assert.equal(location(response).href, `${SITE}/feedback`);
  const flags = response.headers.getSetCookie().find((c) => c.startsWith("__Host-session"));
  assert.match(flags, /HttpOnly; SameSite=Lax; Secure/);
  assert.equal((await gate("/", { headers: { cookie: cookies(response) } })).status, 200);
});

test("Google login refuses bad claims, other departments and wrong state", async () => {
  for (const change of [
    { iss: "https://evil.com" }, { aud: "other" }, { exp: 1 }, { nonce: "other" }, { email_verified: false },
    { hd: undefined }, { email: "b12402001@g.ntu.edu.tw" }, { email: "b12401001@gmail.com" }, { email: "b12401001@ntu.edu.tw" },
  ]) {
    const response = await googleLogin(change);
    assert.equal(location(response).searchParams.get("error"), "not_eligible", JSON.stringify(change));
    assert.doesNotMatch(cookies(response), /__Host-session/);
  }
  assert.equal(location(await googleLogin({}, { state: "wrong" })).searchParams.get("error"), "expired");
  assert.equal(location(await gate("/auth/callback?code=c&state=s")).searchParams.get("error"), "expired");
});

test("email link signs in once; opening it does not use it up", async () => {
  assert.equal((await requestLink("B12401001@ntu.edu.tw", "/feedback")).status, 200);
  const link = sentLink();
  assert.deepEqual(JSON.parse(sent[0].init.body).to, ["b12401001@ntu.edu.tw"]);
  for (let i = 0; i < 2; i++) assert.match(await (await gate(link.pathname + link.search)).text(), /確認登入/);
  const confirm = () => gate("/auth/verify", post("", { token: link.searchParams.get("token") }));
  const results = await Promise.all([confirm(), confirm()]);
  const sessions = results.filter((r) => /__Host-session/.test(cookies(r)));
  assert.equal(sessions.length, 1);
  assert.equal(location(sessions[0]).pathname, "/feedback");
  assert.equal(location(await confirm()).searchParams.get("error"), "link_invalid");
});

test("email links expire and cannot be confirmed from another site", async () => {
  await requestLink("b12401001@ntu.edu.tw");
  const token = sentLink().searchParams.get("token");
  assert.equal((await gate("/auth/verify", post("", { token }, { origin: "https://evil.com" }))).status, 403);
  now += 15 * 60 * 1000;
  assert.equal(location(await gate("/auth/verify", post("", { token }))).searchParams.get("error"), "link_invalid");
  assert.equal(await verifyToken("session", token, SECRET, now - 1000), null);
});

test("no mail is sent to ineligible addresses or too often", async () => {
  for (const [email, error] of [["b12402001@ntu.edu.tw", "not_eligible"], ["a@gmail.com", "bad_email"]]) {
    assert.equal(location(await requestLink(email)).searchParams.get("error"), error);
  }
  assert.equal(sent.length, 0);
  await Promise.all([1, 2, 3].map(() => requestLink("b12401001@ntu.edu.tw")));
  assert.equal(sent.length, 1);
  for (let i = 0; i < 6; i++) { now += 61_000; await requestLink("b12401001@ntu.edu.tw"); }
  assert.equal(sent.length, 5);
  await requestLink("b12401001@g.ntu.edu.tw"); // same account, other domain
  assert.equal(sent.length, 5);
  await requestLink("b12401002@ntu.edu.tw");
  assert.equal(sent.length, 6);
});

test("mail failure is reported and logout clears the session", async () => {
  const log = console.error;
  console.error = () => {};
  fetchImpl = async () => new Response("no", { status: 500 });
  assert.equal(location(await requestLink("b12401001@ntu.edu.tw")).searchParams.get("error"), "send_failed");
  console.error = log;
  fetchImpl = async () => Response.json({});
  assert.equal((await requestLink("b12401001@ntu.edu.tw")).status, 200); // may retry at once
  const response = await gate("/auth/logout", post("", {}));
  assert.match(response.headers.get("set-cookie"), /__Host-session=; Path=\/; Max-Age=0/);
});

test("a spoofed host never ends up in a login link or redirect", async () => {
  const body = () => new URLSearchParams({ email: "b12401001@ntu.edu.tw" });
  const spoofed = await handleEmailRequest(new Request("https://evil.com/auth/email", { method: "POST", body: body() }), deps);
  assert.equal(spoofed.status, 403);
  assert.equal(sent.length, 0);
  const visit = await handleGate(new Request("https://evil.com/feedback"), async () => new Response(SECRET_PAGE), deps);
  assert.equal(visit.headers.get("location"), `${SITE}/feedback`);
  vars.EXTRA_HOSTS = "test--site.netlify.app";
  await handleEmailRequest(new Request("https://test--site.netlify.app/auth/email", { method: "POST", body: body() }), deps);
  assert.equal(sentLink().host, "test--site.netlify.app");
  deps.siteUrl = undefined;
  assert.equal((await gate("/")).status, 503);
});

test("public files are read-only and malformed forms are handled", async () => {
  assert.equal((await gate("/style.css")).status, 200);
  assert.equal((await gate("/style.css", { method: "POST" })).status, 401);
  const json = { method: "POST", body: "{}", headers: { "content-type": "application/json" } };
  assert.equal(location(await gate("/auth/verify", json)).searchParams.get("error"), "link_invalid");
  const request = new Request(`${SITE}/auth/email`, json);
  assert.equal(location(await handleEmailRequest(request, deps)).searchParams.get("error"), "bad_email");
});

test("the email path fails closed if its own function did not answer", async () => {
  const skipped = await gate("/auth/email");
  assert.equal(skipped.status, 503);
  assert.ok(!(await skipped.text()).includes(SECRET_PAGE));
  const answered = await handleGate(new Request(`${SITE}/auth/email`), () => requestLink("b12401001@ntu.edu.tw"), deps);
  assert.equal(answered.status, 200);
});

test("localhost is trusted only in development, and plain http never", async () => {
  const visit = (url) => handleGate(new Request(url), async () => new Response(SECRET_PAGE), deps);
  assert.equal(location(await visit("https://localhost:1337/")).href, `${SITE}/`);
  assert.equal(location(await visit("http://ntumedsa.org/feedback")).href, `${SITE}/feedback`);
  deps.isDev = true;
  assert.equal(location(await visit("http://localhost:8888/")).pathname, "/auth/login");
});

test("cross-site posts are refused even without an Origin header", async () => {
  const request = { method: "POST", headers: { "sec-fetch-site": "cross-site" } };
  assert.equal((await gate("/auth/verify", request)).status, 403);
});
