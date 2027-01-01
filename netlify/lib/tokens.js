// HMAC-signed, expiring tokens. Signed but not encrypted: never put secrets in them.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64Url(text) {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function decodeJson(text) {
  return JSON.parse(decoder.decode(fromBase64Url(text)));
}

export function randomId() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256(text) {
  return toBase64Url(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

function importKey(secret) {
  return crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

/** `type` keeps a token made for one purpose from being accepted for another. */
export async function signToken(type, data, ttlSeconds, secret, now = Date.now()) {
  const payload = { ...data, type, exp: Math.floor(now / 1000) + ttlSeconds };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", await importKey(secret), encoder.encode(body));
  return `${body}.${toBase64Url(signature)}`;
}

/** Returns the payload, or null if forged, expired, malformed or of another type. */
export async function verifyToken(type, token, secret, now = Date.now()) {
  try {
    const [body, signature, extra] = String(token ?? "").split(".");
    if (!body || !signature || extra !== undefined) return null;
    const valid = await crypto.subtle.verify(
      "HMAC", await importKey(secret), fromBase64Url(signature), encoder.encode(body),
    );
    if (!valid) return null;
    const payload = decodeJson(body);
    return payload.type === type && payload.exp > now / 1000 ? payload : null;
  } catch {
    return null;
  }
}
