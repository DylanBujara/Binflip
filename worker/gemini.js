// POST /api/gemini — the default engine. Google Gemini looks at the photo, then uses Google Search
// (grounding) to find real current prices: eBay sold listings, Facebook Marketplace / local listings
// near the user's area, and retail. Prices come back in the user's currency.
//
// Needs a free Gemini API key from Google AI Studio, saved on the Worker as the secret GEMINI_API_KEY.
// Optional: GEMINI_MODEL to pick another model (default below).

const DEFAULT_MODEL = "gemini-2.5-flash";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const prompt = ({ currency, location, paid, notes }) => `You are an expert reseller who flips items bought at bin stores and liquidation outlets on eBay and Facebook Marketplace.

1. Identify the exact item in the photo: brand, product line, model number, size/variant. Read any visible text, labels or barcodes.
2. Use Google Search to find REAL, CURRENT prices:
   - MSRP / original retail price.
   - eBay SOLD / completed listings (not asking prices) for the same item in similar condition.
   - Facebook Marketplace, Craigslist, OfferUp, Kijiji or other local listings${location ? ` in or near ${location}` : ""}. Local prices matter most for Facebook Marketplace.
   Prefer listings from ${location ? `${location} and its country` : "the user's country"}. Ignore "for parts", lots and bundles.
3. Report EVERY price in ${currency}, including any prices you mention in the notes. Convert from other currencies at today's rate if needed; never quote prices in another currency.
4. Flip rating (the app recalculates it with this exact formula): return multiple = best payout ÷ bin price, where payout = the better of eBay sold price after ~13.6% fees and the Facebook Marketplace price. Loss (under 1×) = 0; 1× = 1; 1.5× = 3; 2× = 5; 5× = 8; 10× or more = 10. max_buy_price = payout ÷ 2.

Bin price the user would pay: ${paid != null ? `${paid} ${currency}` : "not given"}.
${notes ? `Notes: ${notes}` : ""}

Finish with ONE fenced \`\`\`json block, no comments, numbers in ${currency} (null when unknown):
{"currency":"${currency}","item_name":string,"brand":string|null,"model":string|null,"category":string,"identification_confidence":0-1,"condition_assumed":string,
"msrp":number|null,"msrp_source":string|null,"ebay_avg_sold":number|null,"ebay_low":number|null,"ebay_high":number|null,"ebay_note":string|null,
"fb_avg_price":number|null,"fb_low":number|null,"fb_high":number|null,"fb_note":string|null,"recommended_list_price":number|null,
"best_platform":"eBay"|"Facebook Marketplace"|"Either","sell_speed":"fast"|"medium"|"slow","flip_rating":number,"verdict":"FLIP"|"MAYBE"|"PASS",
"max_buy_price":number|null,"reasons":[string],"tips":[string],"better_photo_hint":string|null,"ebay_search_query":string}`;

function extractJson(text) {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).reverse();
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a !== -1 && b > a) fences.push(text.slice(a, b + 1));
  for (const c of fences) {
    try {
      return JSON.parse(c.replace(/\/\/[^\n"]*$/gm, ""));
    } catch { /* next */ }
  }
  return null;
}

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export function normalizeGemini(d, currency, grounding) {
  const out = { ...d };
  for (const k of ["msrp", "ebay_avg_sold", "ebay_low", "ebay_high", "fb_avg_price", "fb_low", "fb_high", "recommended_list_price", "max_buy_price"]) out[k] = num(d[k]);
  out.flip_rating = Math.max(0, Math.min(10, num(d.flip_rating) ?? 0));
  out.identification_confidence = Math.max(0, Math.min(1, num(d.identification_confidence) ?? 0.5));
  out.currency = /^[A-Z]{3}$/.test(d.currency || "") ? d.currency : currency;
  out.item_name = String(d.item_name || "Unknown item").slice(0, 160);
  out.reasons = Array.isArray(d.reasons) ? d.reasons.slice(0, 4).map(String) : [];
  out.tips = Array.isArray(d.tips) ? d.tips.slice(0, 3).map(String) : [];
  out.engine = "gemini";
  const seen = new Set();
  out.sources = (grounding?.groundingChunks || [])
    .map((c) => c.web)
    .filter((w) => w?.uri && !seen.has(w.uri) && seen.add(w.uri))
    .slice(0, 12)
    .map((w) => ({ url: w.uri, title: w.title || w.uri }));
  out.searches = (grounding?.webSearchQueries || []).slice(0, 6);
  return out;
}

export async function handleGemini(request, env) {
  if (!env.GEMINI_API_KEY) {
    return json({ error: "Gemini isn't set up on this site yet.", code: "gemini_not_configured" }, 503);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ""));
  if (!m) return json({ error: "Send a photo." }, 400);
  if (m[2].length > 5_500_000) return json({ error: "Photo too big." }, 413);
  const currency = /^[A-Z]{3}$/.test(body.currency || "") ? body.currency : "USD";
  const location = String(body.location || "").slice(0, 80);
  const model = env.GEMINI_MODEL || DEFAULT_MODEL;

  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { inline_data: { mime_type: m[1], data: m[2] } },
              { text: prompt({ currency, location, paid: num(body.paidPrice), notes: String(body.notes || "").slice(0, 1500) }) },
            ],
          },
        ],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
      }),
    });
  } catch {
    return json({ error: "Couldn't reach Gemini. Try again." }, 502);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) return json({ error: "Gemini's free daily limit is used up. Try again later or switch engines in Settings.", code: "gemini_quota" }, 429);
  if (!res.ok) {
    const msg = data?.error?.message || `Gemini error (${res.status}).`;
    return json({ error: msg, code: res.status === 400 || res.status === 403 ? "gemini_not_configured" : "gemini_error" }, res.status === 403 ? 503 : 502);
  }
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
  const parsed = extractJson(text);
  if (!parsed) return json({ error: "Couldn't read Gemini's answer. Try again or retake the photo." }, 502);
  return json(normalizeGemini(parsed, currency, cand.groundingMetadata));
}
