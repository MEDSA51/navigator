import { handleGate } from "../lib/auth.js";
import { createDeps } from "../lib/deps.js";

export default (request, context) => handleGate(request, () => context.next(), createDeps(context));

export const config = { path: "/*", onError: "fail" };
