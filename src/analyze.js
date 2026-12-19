import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";

const SYSTEM_PROMPT = `You are an expert reseller who flips items bought at bin stores and liquidation outlets (Amazon returns, Target/Walmart overstock pallets) on eBay and Facebook Marketplace.

Given photos of an item, do this:
1. Identify the exact item as precisely as you can: brand, product line, model number, size/color/variant. Read any visible text, labels, barcodes or model numbers in the photos.
2. Use web search to find:
   - MSRP / original retail price (manufacturer or major retailer listing).
   - eBay SOLD / completed listing prices (not asking prices) for the same item in similar condition.
   - FIRST and most important: Facebook Marketplace listings near the user's area (plus Kijiji, Craigslist, OfferUp if FB isn't indexed). fb_avg_price = what it realistically sells for locally (asking prices usually close 10-20% lower).
   Keep searches efficient: a few targeted queries are enough.
3. Flip rating scale (the app recalculates it with this exact formula, so stay consistent): return multiple = payout ÷ bin price, where payout = the local Facebook Marketplace selling price (what it realistically sells for locally after haggling); only when there is no local price, use the eBay sold price after ~13.6% fees. The user mainly sells locally, so the Facebook number matters most. Loss (under 1×) = 0; break even (1×) = 1; 1.5× = 3; 2× = 5; 5× = 8; 10× or more = 10; rising evenly in between. max_buy_price = payout ÷ 2 (the most to pay and still double your money). Mention sell speed, size/shipping hassle and liquidation risks (missing parts, opened box) in reasons.

If you cannot identify the item confidently, give your best guess, lower identification_confidence, and say what photo (label, model number, box) would help.

Currency: the user names a currency in their message. Report EVERY price (MSRP, eBay, Facebook, list price, max buy price) in that currency so they can be compared directly. Prefer listings from the user's country (e.g. eBay.ca, eBay.co.uk); when a source is in a different currency (e.g. eBay.com in USD), convert it at the current exchange rate before averaging, and mention the conversion in ebay_note / fb_note.

Finish your reply with ONE fenced \`\`\`json block containing exactly this shape (numbers in the user's currency, use null when truly unknown; do NOT include the // comments):
{
  "currency": string,                      // ISO code of the currency all prices are in, e.g. "CAD"
  "item_name": string,
  "brand": string | null,
  "model": string | null,
  "category": string,
  "identification_confidence": number,     // 0 to 1
  "condition_assumed": string,
  "msrp": number | null,
  "msrp_source": string | null,
  "ebay_avg_sold": number | null,
  "ebay_low": number | null,
  "ebay_high": number | null,
  "ebay_note": string | null,               // e.g. "based on 12 sold listings, last 90 days"
  "fb_avg_price": number | null,
  "fb_low": number | null,
  "fb_high": number | null,
  "fb_note": string | null,
  "recommended_list_price": number | null,
  "best_platform": "eBay" | "Facebook Marketplace" | "Either",
  "sell_speed": "fast" | "medium" | "slow",
  "flip_rating": number,                   // 1-10, may use .5
  "verdict": "FLIP" | "MAYBE" | "PASS",
  "max_buy_price": number | null,
  "reasons": string[],                     // 2-4 short bullets
  "tips": string[],                        // 0-3 short listing/testing tips
  "better_photo_hint": string | null,
  "ebay_search_query": string              // query to search eBay sold listings yourself
}`;

/**
 * Analyze item photos. `images` is an array of { mediaType, base64 }.
 * `onStatus` receives short human-readable progress strings.
 */
export async function analyzeItem({ apiKey, images, paidPrice, notes, location, currency = "USD", onStatus = () => {} }) {
  const client = new Anthropic({
    apiKey,
    // The key belongs to the person using the app and lives only on their device.
    dangerouslyAllowBrowser: true,
  });

  const details = [
    `Currency: report EVERY price in ${currency}.`,
    paidPrice != null && paidPrice !== "" ? `Bin price I'd pay: ${Number(paidPrice).toFixed(2)} ${currency}` : "Bin price: not given",
    notes ? `My notes: ${notes}` : null,
    location ? `My area (for Facebook Marketplace): ${location}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const messages = [
    {
      role: "user",
      content: [
        ...images.map((img) => ({
          type: "image",
          source: { type: "base64", media_type: img.mediaType, data: img.base64 },
        })),
        { type: "text", text: `Rate this bin-store find for flipping.\n${details}` },
      ],
    },
  ];

  let searches = 0;
  let final;
  // Server-side web search can pause long turns (pause_turn); continue a few times.
  for (let attempt = 0; attempt < 4; attempt++) {
    onStatus(attempt === 0 ? "Identifying item…" : "Still researching prices…");
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      system: SYSTEM_PROMPT,
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 6 }],
      messages,
    });

    stream.on("streamEvent", (event) => {
      if (event.type === "content_block_start") {
        const t = event.content_block?.type;
        if (t === "server_tool_use") {
          searches++;
          onStatus(`Searching prices online (${searches})…`);
        } else if (t === "text" && searches > 0) {
          onStatus("Crunching the numbers…");
        }
      }
    });

    final = await stream.finalMessage();

    if (final.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: final.content });
      continue;
    }
    break;
  }

  if (final.stop_reason === "refusal") {
    throw new Error("The model declined to analyze this photo. Try a different photo.");
  }

  const text = final.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");

  const data = extractJson(text);
  if (!data) {
    throw new Error("Couldn't read the result. Try again or retake the photo.");
  }

  // The model is asked to put the currency it used in the JSON; trust it only if it's a real code.
  data.currency = /^[A-Z]{3}$/.test(data.currency || "") ? data.currency : currency;
  data.sources = collectSources(final.content);
  return data;
}

function extractJson(text) {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)];
  const candidates = fences.map((m) => m[1]).reverse();
  const lastBrace = text.lastIndexOf("}");
  const firstBrace = text.indexOf("{");
  if (firstBrace !== -1 && lastBrace > firstBrace) candidates.push(text.slice(firstBrace, lastBrace + 1));
  for (const c of candidates) {
    try {
      // strip // comments in case the model echoes them
      return JSON.parse(c.replace(/\/\/[^\n"]*$/gm, ""));
    } catch {
      /* try next */
    }
  }
  return null;
}

function collectSources(content) {
  const seen = new Map();
  for (const block of content) {
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) {
        if (r.url && !seen.has(r.url)) seen.set(r.url, { url: r.url, title: r.title || r.url });
      }
    }
    if (block.type === "text" && Array.isArray(block.citations)) {
      for (const c of block.citations) {
        if (c.url && !seen.has(c.url)) seen.set(c.url, { url: c.url, title: c.title || c.url });
      }
    }
  }
  return [...seen.values()].slice(0, 12);
}
