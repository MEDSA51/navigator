// Tracks outstanding login links, one record per account, so that each link works
// once and nobody can flood an inbox. Conditional writes make both checks atomic.

import { parseSchoolEmail } from "./eligibility.js";
import { randomId, sha256 } from "./tokens.js";

export const LINK_TTL_SECONDS = 15 * 60;
const COOLDOWN_MS = 60 * 1000;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const ATTEMPTS = 4;

async function update(store, email, change) {
  // Same account on both school domains shares one limit.
  const key = await sha256(parseSchoolEmail(email).local);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const entry = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    const result = change(entry?.data ?? { sends: [], links: [] });
    if (!result.record) return result;
    const condition = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
    const { modified } = await store.setJSON(key, result.record, condition);
    if (modified) return result;
  }
  return { ok: false };
}

/** Reserves a link id, or returns { ok: false } when this address asked too often. */
export function reserveLink(store, email, now) {
  const id = randomId();
  return update(store, email, (record) => {
    const sends = record.sends.filter((time) => time > now - WINDOW_MS);
    const last = Math.max(0, ...sends);
    if (sends.length >= MAX_PER_WINDOW || last > now - COOLDOWN_MS) return { ok: false };
    const links = record.links.filter((link) => link.exp > now);
    links.push({ id, exp: now + LINK_TTL_SECONDS * 1000 });
    return { ok: true, id, record: { sends: [...sends, now], links } };
  });
}

/** Undoes a reservation whose mail was never sent, so the person can retry at once. */
export function releaseLink(store, email, id, now) {
  return update(store, email, (record) => ({
    ok: true,
    record: {
      sends: record.sends.filter((time) => time !== now),
      links: record.links.filter((link) => link.id !== id),
    },
  }));
}

/** True exactly once per reserved, unexpired link. */
export async function consumeLink(store, email, id, now) {
  const { ok } = await update(store, email, (record) => {
    if (!record.links.some((link) => link.id === id && link.exp > now)) return { ok: false };
    return { ok: true, record: { ...record, links: record.links.filter((link) => link.id !== id) } };
  });
  return ok;
}
