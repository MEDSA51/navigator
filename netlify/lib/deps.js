import { getStore } from "@netlify/blobs";

export const createDeps = (context) => ({
  siteUrl: context.site?.url,
  env: (name) => Netlify.env.get(name),
  getStore: () => getStore("login-links"),
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
});
