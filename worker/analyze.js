// POST /api/analyze handler (called from worker/index.js)
// Identifies an item from a photo with Workers AI (free tier) and estimates resale value.
// Requires a Workers AI binding named "AI" (declared in wrangler.toml).
// Access is checked in worker/index.js (signed-in users only).

const MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

const SYSTEM_PROMPT = `You are an expert reseller who flips items bought at bin stores and liquidation outlets (Amazon returns, Target/Walmart overstock) on eBay and Facebook Marketplace.

From the photo, identify the exact item as precisely as you can: brand, product line, model number, size/color/variant. Read any visible text, labels, barcodes or model numbers.

Then, from your own knowledge of US retail and resale prices (you have no internet access), estimate the following. ALL prices must be in US dollars (USD) for the US market, so eBay and Facebook numbers are directly comparable (the app converts them to the user's currency):
- MSRP / original retail price in USD.
- Typical eBay SOLD prices (not asking prices) for this item in the assumed condition.
- Typical Facebook Marketplace selling prices (local, after haggling). This is the most important number: the user mainly sells locally.
Be realistic and a little conservative: used/opened liquidation items usually sell for 30-60% of MSRP, less for low-demand items. If unsure of the exact model, base prices on the most likely match and lower identification_confidence.

Flip rating scale (the app recalculates it with this exact formula, so stay consistent): return multiple = payout ÷ bin price, where payout = the local Facebook Marketplace selling price (what it realistically sells for locally after haggling); only when there is no local price, use the eBay sold price after ~13.6% fees. The user mainly sells locally, so the Facebook number matters most. Loss (under 1×) = 0; break even (1×) = 1; 1.5× = 3; 2× = 5; 5× = 8; 10× or more = 10; rising evenly in between. max_buy_price = payout ÷ 2 (the most to pay and still double your money). Mention sell speed, size/shipping hassle and liquidation risks (missing parts, opened box) in reasons.
verdict: "FLIP" for rating >= 5, "MAYBE" for 3-4.5, "PASS" below.
If a clearer photo (label, model number, box) would help, say which in better_photo_hint, else null.

Reply with JSON only.`;

const num = { type: ["number", "null"] };
const str = { type: ["string", "null"] };
const SCHEMA = {
  type: "object",
  properties: {
    item_name: { type: "string" },
    brand: str,
    model: str,
    category: { type: "string" },
    identification_confidence: { type: "number" },
    condition_assumed: { type: "string" },
    msrp: num,
    msrp_source: str,
    ebay_avg_sold: num,
    ebay_low: num,
    ebay_high: num,
    ebay_note: str,
    fb_avg_price: num,
    fb_low: num,
    fb_high: num,
    fb_note: str,
    recommended_list_price: num,
    best_platform: { type: "string", enum: ["eBay", "Facebook Marketplace", "Either"] },
    sell_speed: { type: "string", enum: ["fast", "medium", "slow"] },
    flip_rating: { type: "number" },
    verdict: { type: "string", enum: ["FLIP", "MAYBE", "PASS"] },
    max_buy_price: num,
    reasons: { type: "array", items: { type: "string" } },
    tips: { type: "array", items: { type: "string" } },
    better_photo_hint: str,
    ebay_search_query: { type: "string" },
  },
  required: [
    "item_name", "category", "identification_confidence", "condition_assumed", "msrp",
    "ebay_avg_sold", "ebay_low", "ebay_high", "fb_avg_price", "fb_low", "fb_high",
    "recommended_list_price", "best_platform", "sell_speed", "flip_rating", "verdict",
    "max_buy_price", "reasons", "tips", "ebay_search_query",
  ],
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

export async function onRequestPost({ request, env }) {
  if (!env.AI) {
    return json({ error: "Workers AI isn't connected. Check the [ai] binding in wrangler.toml and redeploy." }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const { image, paidPrice, notes, location } = body || {};
  if (typeof image !== "string" || !image.startsWith("data:image/")) {
    return json({ error: "No photo received." }, 400);
  }
  if (image.length > 4_000_000) {
    return json({ error: "Photo too large." }, 413);
  }

  const details = [
    paidPrice != null && paidPrice !== "" ? `Bin price I'd pay: $${Number(paidPrice).toFixed(2)} USD` : "Bin price: not given",
    notes ? `My notes: ${String(notes).slice(0, 500)}` : null,
    location ? `My area: ${String(location).slice(0, 100)}` : null,
  ].filter(Boolean).join("\n");

  let out;
  try {
    out = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: `Rate this bin-store find for flipping.\n${details}` },
            { type: "image_url", image_url: { url: image } },
          ],
        },
      ],
      response_format: { type: "json_schema", json_schema: SCHEMA },
      max_tokens: 1500,
      temperature: 0.2,
    });
  } catch (err) {
    const msg = String(err?.message || err);
    if (/limit|quota|neuron|429/i.test(msg)) {
      return json({ error: "Today's free Cloudflare AI allowance is used up. It resets daily (00:00 UTC)." }, 429);
    }
    return json({ error: `Cloudflare AI error: ${msg}` }, 502);
  }

  const data = typeof out?.response === "object" && out.response !== null ? out.response : extractJson(out?.response);
  if (!data || !data.item_name) {
    return json({ error: "Couldn't read the AI result. Try again or retake the photo." }, 502);
  }
  return json(normalize(data));
}

function extractJson(text) {
  if (typeof text !== "string") return null;
  const candidates = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).reverse();
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a !== -1 && b > a) candidates.push(text.slice(a, b + 1));
  for (const c of candidates) {
    try { return JSON.parse(c); } catch { /* next */ }
  }
  return null;
}

// Keep the UI safe from odd model output (strings instead of numbers, rating out of range, etc.).
function normalize(d) {
  const n = (v) => {
    if (v == null || v === "") return null;
    const x = Number(String(v).replace(/[$,]/g, ""));
    return Number.isFinite(x) ? x : null;
  };
  for (const k of ["msrp", "ebay_avg_sold", "ebay_low", "ebay_high", "fb_avg_price", "fb_low", "fb_high", "recommended_list_price", "max_buy_price"]) {
    d[k] = n(d[k]);
  }
  d.flip_rating = Math.min(10, Math.max(0, n(d.flip_rating) ?? 5));
  let conf = n(d.identification_confidence) ?? 0.5;
  if (conf > 1) conf /= 100;
  d.identification_confidence = Math.min(1, Math.max(0, conf));
  if (!["FLIP", "MAYBE", "PASS"].includes(d.verdict)) {
    d.verdict = d.flip_rating >= 5 ? "FLIP" : d.flip_rating >= 3 ? "MAYBE" : "PASS";
  }
  d.reasons = Array.isArray(d.reasons) ? d.reasons.map(String).slice(0, 5) : [];
  d.tips = Array.isArray(d.tips) ? d.tips.map(String).slice(0, 4) : [];
  d.ebay_search_query = d.ebay_search_query || d.item_name;
  d.sources = [];
  d.engine = "cloudflare";
  d.currency = "USD"; // prompt asks for USD; the app converts for display
  return d;
}
