import { handleGate } from "../lib/auth.js";
import { deps } from "../lib/deps.js";

export default (request, context) => handleGate(request, () => context.next(), deps);

export const config = { path: "/*", onError: "fail" };
