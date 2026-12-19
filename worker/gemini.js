// POST /api/gemini — the default engine. Google Gemini looks at the photo, then uses Google Search
// (grounding) to find real current prices. Local Facebook Marketplace value near the user's area drives
// the rating; eBay sold listings and retail are references. Prices come back in the user's currency.
//
// Needs a free Gemini API key from Google AI Studio, saved on the Worker as the secret GEMINI_API_KEY.
// Optional: GEMINI_MODEL to pick another model (default below).

const DEFAULT_MODEL = "gemini-2.5-flash";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const prompt = ({ currency, location, paid, notes }) => {
  const near = location ? ` in or near ${location}` : " near the user (their country if no area is given)";
  return `You are an expert reseller. The user buys items at bin stores and liquidation outlets and mostly resells them LOCALLY on Facebook Marketplace${near}. The LOCAL Facebook Marketplace value is the main number their buy decision rests on; eBay is only a reference.

1. Identify the exact item in the photo: brand, product line, model number, size/variant. Read any visible text, labels or barcodes.
2. Find the LOCAL MARKET VALUE first. Use Google Search for Facebook Marketplace listings of this item${near}, for example "<item> facebook marketplace ${location || "<city>"}" and "site:facebook.com/marketplace <item> ${location || ""}". Also use other local listings as comps: Kijiji, Craigslist, OfferUp, Varage Sale and local buy-and-sell groups${near}. Use the same item in similar condition; ignore parts, lots, bundles, wanted ads and obvious overpriced outliers.
   - fb_avg_price = what it realistically SELLS for locally right now. Marketplace asking prices usually close 10-20% lower after haggling, so adjust asking prices down.
   - fb_low / fb_high = the realistic local selling range. fb_listings_found = how many local listings you based it on.
   - fb_note = where the local comps came from and how you got the number (one or two sentences).
   - local_comps = up to 5 of the local listings you used (title, asking price, source site, link if you have it).
   - If you find no local listings at all, estimate the local value from eBay sold prices and retail (local used prices usually sit a little under eBay sold), say so in fb_note, set fb_listings_found to 0 and local_comps to [].
3. MSRP: the original retail price, ideally from the manufacturer's own website or official store. msrp_url = the link to that product page (manufacturer site first; else the official Amazon / retailer listing). Many bin-store items are Chinese-made Amazon brands: then the Amazon listing is the "manufacturer" page.
4. eBay, for reference: ebay_avg_listed = the average asking price of CURRENT active eBay listings for the same item in similar condition (ebay_listed_count = how many you saw), and ebay_avg_sold = the average of SOLD / completed listings.
5. Sell speed: estimate how many days it takes to sell this item locally at the local value. Base it on local supply and demand: how many similar listings are active near the user, how long they've been up, whether similar ones were recently marked sold, and how popular the item is. sell_days = a whole number (1 = sells in a day, 7 = a week, 14 = two weeks, 21 = three weeks, 30 = a month, 60+ = slow). sell_note = one short sentence with the reason (e.g. "Only 2 listed nearby and they go fast").
6. Report EVERY price in ${currency}, including any prices you mention in the notes. Convert from other currencies at today's rate if needed; never quote prices in another currency.
7. Decision (the app recalculates it with this exact formula): payout = the local value (fb_avg_price); only if there is no local value, use the eBay sold price after ~13.6% fees. multiple = payout / bin price. Loss (under 1x) = 0; 1x = 1; 1.5x = 3; 2x = 5; 5x = 8; 10x or more = 10. max_buy_price = payout / 2. buy_advice = one short plain sentence: should they buy it at the bin price to make a profit selling locally, and the most they should pay.

Bin price the user would pay: ${paid != null ? `${paid} ${currency}` : "not given"}.
${notes ? `Notes: ${notes}` : ""}

Finish with ONE fenced \`\`\`json block, no comments, numbers in ${currency} (null when unknown):
{"currency":"${currency}","item_name":string,"brand":string|null,"model":string|null,"category":string,"identification_confidence":0-1,"condition_assumed":string,
"fb_avg_price":number|null,"fb_low":number|null,"fb_high":number|null,"fb_listings_found":number|null,"fb_note":string|null,
"local_comps":[{"title":string,"price":number,"source":string,"url":string|null}],
"msrp":number|null,"msrp_source":string|null,"msrp_url":string|null,"ebay_avg_listed":number|null,"ebay_listed_count":number|null,"ebay_avg_sold":number|null,"ebay_low":number|null,"ebay_high":number|null,"ebay_note":string|null,
"recommended_list_price":number|null,"best_platform":"eBay"|"Facebook Marketplace"|"Either","sell_speed":"fast"|"medium"|"slow","sell_days":number|null,"sell_note":string|null,"flip_rating":number,"verdict":"FLIP"|"MAYBE"|"PASS",
"max_buy_price":number|null,"buy_advice":string,"reasons":[string],"tips":[string],"better_photo_hint":string|null,"ebay_search_query":string,"fb_search_query":string}`;
};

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
  for (const k of ["msrp", "ebay_avg_listed", "ebay_listed_count", "sell_days", "ebay_avg_sold", "ebay_low", "ebay_high", "fb_avg_price", "fb_low", "fb_high", "recommended_list_price", "max_buy_price"]) out[k] = num(d[k]);
  out.flip_rating = Math.max(0, Math.min(10, num(d.flip_rating) ?? 0));
  out.identification_confidence = Math.max(0, Math.min(1, num(d.identification_confidence) ?? 0.5));
  out.currency = /^[A-Z]{3}$/.test(d.currency || "") ? d.currency : currency;
  out.item_name = String(d.item_name || "Unknown item").slice(0, 160);
  out.reasons = Array.isArray(d.reasons) ? d.reasons.slice(0, 4).map(String) : [];
  out.tips = Array.isArray(d.tips) ? d.tips.slice(0, 3).map(String) : [];
  out.fb_listings_found = num(d.fb_listings_found);
  out.msrp_url = /^https:\/\//.test(String(d.msrp_url || "")) ? String(d.msrp_url).slice(0, 500) : null;
  out.sell_note = d.sell_note ? String(d.sell_note).slice(0, 200) : null;
  if (out.sell_days != null) out.sell_days = Math.max(1, Math.min(365, Math.round(out.sell_days)));
  out.buy_advice = d.buy_advice ? String(d.buy_advice).slice(0, 300) : null;
  out.fb_search_query = d.fb_search_query ? String(d.fb_search_query).slice(0, 120) : null;
  out.local_comps = (Array.isArray(d.local_comps) ? d.local_comps : [])
    .filter((c) => c && c.title)
    .slice(0, 5)
    .map((c) => ({
      title: String(c.title).slice(0, 120),
      price: num(c.price),
      source: String(c.source || "").slice(0, 40),
      url: /^https:\/\//.test(String(c.url || "")) ? String(c.url).slice(0, 500) : null,
    }));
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
