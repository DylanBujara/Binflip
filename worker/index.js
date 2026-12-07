// Cloudflare Worker entry: serves the built app from ./dist and handles the AI API.
import { onRequestPost as analyze } from "./analyze.js";
import { handleRates } from "./rates.js";
import { handleUpc, handleMarket } from "./market.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/analyze") {
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Use POST." }), {
          status: 405,
          headers: { "content-type": "application/json", allow: "POST" },
        });
      }
      return analyze({ request, env, ctx });
    }
    if (url.pathname === "/api/rates") return handleRates(request, ctx);
    if (url.pathname === "/api/upc" || url.pathname === "/api/market") {
      // Same optional passcode as the AI endpoint, so strangers can't use up free lookups.
      if (env.APP_PASSCODE && request.headers.get("x-app-passcode") !== env.APP_PASSCODE && !url.searchParams.has("status")) {
        return new Response(JSON.stringify({ error: "Wrong or missing app passcode." }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      return url.pathname === "/api/upc" ? handleUpc(request, ctx) : handleMarket(request, env, ctx);
    }
    // Everything else is the static app (index.html, JS, CSS, icons).
    return env.ASSETS.fetch(request);
  },
};
