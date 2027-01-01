// Who may view the site. Same rule as quiz.ntumedsa.org: characters 4-6 of the
// student ID are 401 (醫學系), plus a manually maintained exception list.

export const GOOGLE_DOMAIN = "g.ntu.edu.tw";
export const MAIL_DOMAIN = "ntu.edu.tw";

const DOMAINS = [GOOGLE_DOMAIN, MAIL_DOMAIN];
const MEDICAL_STUDENT_ID = /^[a-z]\d{2}401[a-z0-9]{3}$/;

/** Returns { email, local, domain } in lower case, or null if not an NTU address. */
export function parseSchoolEmail(input) {
  const email = String(input ?? "").trim().toLowerCase();
  const match = /^([a-z0-9][a-z0-9._-]{0,63})@([a-z0-9.-]+)$/.exec(email);
  if (!match || !DOMAINS.includes(match[2])) return null;
  return { email, local: match[1], domain: match[2] };
}

/**
 * allowList is the ALLOWED_EMAILS variable: comma or whitespace separated.
 * "name@ntu.edu.tw" allows that address only; a bare "b12345678" allows that
 * account on both school domains.
 */
export function isEligible(input, allowList = "") {
  const parsed = parseSchoolEmail(input);
  if (!parsed) return false;
  if (MEDICAL_STUDENT_ID.test(parsed.local)) return true;
  const allowed = allowList.toLowerCase().split(/[\s,]+/).filter(Boolean);
  return allowed.includes(parsed.email) || allowed.includes(parsed.local);
}
