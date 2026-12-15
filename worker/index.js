// Cloudflare Worker entry: serves the built app from ./dist and handles the API.
import { onRequestPost as analyze } from "./analyze.js";
import { handleRates } from "./rates.js";
import { handleUpc, handleMarket } from "./market.js";
import { handleSocial, currentUser, SOCIAL_ROUTES } from "./social.js";
import { handleGemini } from "./gemini.js";

const json = (data, status) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

/** Only signed-in users may use the AI and lookups (so strangers can't burn the free quota). */
async function allowed(request, env) {
  if (env.DB) return Boolean(await currentUser(request, env).catch(() => null));
  // No database bound yet: fall back to the old optional passcode.
  return !env.APP_PASSCODE || request.headers.get("x-app-passcode") === env.APP_PASSCODE;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (SOCIAL_ROUTES.test(url.pathname)) return handleSocial(request, env);
    if (url.pathname === "/api/rates") return handleRates(request, ctx);
    if (url.pathname === "/api/analyze") {
      if (request.method !== "POST") return json({ error: "Use POST." }, 405);
      if (!(await allowed(request, env))) return json({ error: "Please sign in again." }, 401);
      return analyze({ request, env, ctx });
    }
    if (url.pathname === "/api/gemini") {
      if (request.method !== "POST") return json({ error: "Use POST." }, 405);
      if (!(await allowed(request, env))) return json({ error: "Please sign in again." }, 401);
      return handleGemini(request, env);
    }
    if (url.pathname === "/api/upc" || url.pathname === "/api/market") {
      if (!url.searchParams.has("status") && !(await allowed(request, env))) return json({ error: "Please sign in again." }, 401);
      return url.pathname === "/api/upc" ? handleUpc(request, ctx) : handleMarket(request, env, ctx);
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    // Everything else is the static app (index.html, JS, CSS, icons).
    return env.ASSETS.fetch(request);
  },
};
