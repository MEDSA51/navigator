import { handleEmailRequest } from "../lib/auth.js";
import { deps } from "../lib/deps.js";

export default (request) => handleEmailRequest(request, deps);

// Campus Wi-Fi shares IP addresses, so this is looser than the per-address limit.
export const config = {
  path: "/auth/email",
  onError: "fail",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
