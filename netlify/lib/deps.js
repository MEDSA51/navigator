import { getStore } from "@netlify/blobs";

export const createDeps = (context) => ({
  siteUrl: context.site?.url,
  isDev: Netlify.env.get("NETLIFY_DEV") === "true",
  env: (name) => Netlify.env.get(name),
  getStore: () => getStore("login-links"),
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
});
