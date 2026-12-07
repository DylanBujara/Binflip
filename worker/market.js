// Market data for a scanned item.
//   GET /api/upc?code=012345678905   -> product name + real retail store prices (UPCitemdb free tier, no account)
//   GET /api/market?q=...&gtin=...&currency=USD
//        -> live eBay listing prices via the official eBay Browse API.
//           Turns on automatically when EBAY_CLIENT_ID and EBAY_CLIENT_SECRET are set on the Worker;
//           until then it answers { enabled: false }.

const json = (data, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
  });

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
};
const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);

/** Summarise a list of prices, trimming outliers outside 1.5×IQR. */
export function summarize(prices) {
  const xs = prices.filter((p) => Number.isFinite(p) && p > 0);
  if (!xs.length) return null;
  let kept = xs;
  if (xs.length >= 5) {
    const q1 = quantile(xs, 0.25);
    const q3 = quantile(xs, 0.75);
    const iqr = q3 - q1;
    kept = xs.filter((p) => p >= q1 - 1.5 * iqr && p <= q3 + 1.5 * iqr);
  }
  return {
    count: kept.length,
    median: round2(median(kept)),
    low: round2(quantile(kept, 0.25)),
    high: round2(quantile(kept, 0.75)),
  };
}

async function cached(request, ctx, key, maxAge, producer) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(new URL(key, request.url).toString());
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  const res = await producer();
  if (cache && res.status === 200 && maxAge) ctx?.waitUntil?.(cache.put(cacheKey, res.clone()));
  return res;
}

// ---------- UPC lookup (free, no account) ----------
export async function handleUpc(request, ctx) {
  const code = new URL(request.url).searchParams.get("code")?.replace(/\D/g, "") || "";
  if (![8, 12, 13, 14].includes(code.length)) return json({ found: false, error: "Bad barcode." }, 400);

  return cached(request, ctx, `/api/upc?code=${code}`, 7 * 86400, async () => {
    let res;
    try {
      res = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${code}`, {
        headers: { accept: "application/json", "user-agent": "BinFlip/1.0" },
      });
    } catch {
      return json({ found: false, code, unavailable: true });
    }
    if (res.status === 429) return json({ found: false, code, limited: true });
    if (!res.ok) return json({ found: false, code, unavailable: true });
    let data;
    try { data = await res.json(); } catch { return json({ found: false, code, unavailable: true }); }
    const item = data?.items?.[0];
    if (!item) return json({ found: false, code }, 200, 86400);

    // Store offers are almost all US retailers in USD. Skip used/refurb and anything clearly in another currency.
    const offers = (item.offers || []).filter(
      (o) => Number(o.price) > 0 && (!o.currency || o.currency === "USD") && !/used|refurb|pre-?owned/i.test(o.condition || ""),
    );
    const prices = offers.map((o) => Number(o.price));
    const listPrices = (item.offers || []).map((o) => Number(o.list_price)).filter((p) => p > 0);
    const s = summarize(prices);
    return json(
      {
        found: true,
        code,
        title: item.title || null,
        brand: item.brand || null,
        model: item.model || null,
        category: item.category || null,
        retail: {
          currency: "USD",
          count: s?.count ?? 0,
          median: s?.median ?? null,
          low: prices.length ? round2(Math.min(...prices)) : null,
          high: prices.length ? round2(Math.max(...prices)) : null,
          list_price: listPrices.length ? round2(Math.max(...listPrices)) : null,
          lowest_recorded: Number(item.lowest_recorded_price) > 0 ? round2(Number(item.lowest_recorded_price)) : null,
          highest_recorded: Number(item.highest_recorded_price) > 0 ? round2(Number(item.highest_recorded_price)) : null,
          stores: [...new Set(offers.map((o) => o.merchant).filter(Boolean))].slice(0, 6),
        },
      },
      200,
      7 * 86400,
    );
  });
}

// ---------- live eBay listings (official Browse API, needs free eBay developer keys) ----------
const MARKETPLACES = {
  USD: ["EBAY_US", "www.ebay.com"],
  CAD: ["EBAY_CA", "www.ebay.ca"],
  GBP: ["EBAY_GB", "www.ebay.co.uk"],
  EUR: ["EBAY_DE", "www.ebay.de"],
  AUD: ["EBAY_AU", "www.ebay.com.au"],
  CHF: ["EBAY_CH", "www.ebay.ch"],
  PLN: ["EBAY_PL", "www.ebay.pl"],
  HKD: ["EBAY_HK", "www.ebay.com.hk"],
  SGD: ["EBAY_SG", "www.ebay.com.sg"],
};
export const marketplaceFor = (currency) => MARKETPLACES[currency] || MARKETPLACES.USD;

// Condition groups by eBay conditionId. 7000 (for parts / not working) is excluded entirely.
const GROUPS = {
  new: [1000],
  open_box: [1500],
  refurbished: [2000, 2010, 2020, 2030, 2500],
  used: [2750, 3000, 4000, 5000, 6000],
};
const JUNK = /\b(for parts|not working|broken|as[- ]is|lot of|bundle of|empty box|box only|case only|manual only|replacement (part|cover|shell)|read description)\b/i;

let tokenCache = { token: null, exp: 0 };
async function ebayToken(env) {
  if (tokenCache.token && Date.now() < tokenCache.exp) return tokenCache.token;
  const res = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${btoa(`${env.EBAY_CLIENT_ID}:${env.EBAY_CLIENT_SECRET}`)}`,
    },
    body: "grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope",
  });
  if (!res.ok) throw new Error(`eBay auth failed (${res.status}). Check EBAY_CLIENT_ID / EBAY_CLIENT_SECRET.`);
  const data = await res.json();
  tokenCache = { token: data.access_token, exp: Date.now() + (Number(data.expires_in || 7200) - 300) * 1000 };
  return tokenCache.token;
}

async function ebaySearch(env, marketplaceId, params) {
  const token = await ebayToken(env);
  const url = new URL("https://api.ebay.com/buy/browse/v1/item_summary/search");
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  url.searchParams.set("limit", "100");
  url.searchParams.set("filter", "buyingOptions:{FIXED_PRICE}");
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, "x-ebay-c-marketplace-id": marketplaceId, accept: "application/json" },
  });
  if (!res.ok) throw new Error(`eBay search failed (${res.status}).`);
  return (await res.json()).itemSummaries || [];
}

export function groupListings(items, currency) {
  const buckets = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, []]));
  for (const it of items) {
    const price = Number(it?.price?.value);
    if (!(price > 0) || it?.price?.currency !== currency) continue;
    if (JUNK.test(it.title || "")) continue;
    const id = Number(it.conditionId);
    const group = Object.keys(GROUPS).find((g) => GROUPS[g].includes(id));
    if (group) buckets[group].push(price);
  }
  const out = {};
  for (const [g, prices] of Object.entries(buckets)) {
    const s = summarize(prices);
    if (s) out[g] = s;
  }
  return out;
}

export async function handleMarket(request, env, ctx) {
  const url = new URL(request.url);
  const enabled = Boolean(env.EBAY_CLIENT_ID && env.EBAY_CLIENT_SECRET);
  if (url.searchParams.has("status") || !enabled) return json({ enabled });

  const q = (url.searchParams.get("q") || "").trim().slice(0, 200);
  const gtin = (url.searchParams.get("gtin") || "").replace(/\D/g, "");
  const currency = (url.searchParams.get("currency") || "USD").toUpperCase();
  if (!q && !gtin) return json({ enabled, error: "Nothing to search for." }, 400);
  const [marketplaceId, domain] = marketplaceFor(currency);
  const mktCurrency = Object.entries(MARKETPLACES).find(([, m]) => m[0] === marketplaceId)[0];

  const key = `/api/market?m=${marketplaceId}&gtin=${gtin}&q=${encodeURIComponent(q.toLowerCase())}`;
  return cached(request, ctx, key, 6 * 3600, async () => {
    try {
      let items = [];
      let matchedBy = null;
      // Exact product match by barcode first; fall back to the AI's search phrase.
      if (gtin) {
        items = await ebaySearch(env, marketplaceId, { gtin });
        if (items.length >= 3) matchedBy = "barcode";
      }
      if (!matchedBy && q) {
        items = await ebaySearch(env, marketplaceId, { q });
        matchedBy = "search";
      }
      const groups = groupListings(items, mktCurrency);
      return json(
        {
          enabled,
          marketplace: marketplaceId,
          currency: mktCurrency,
          matched_by: matchedBy,
          total: items.length,
          groups,
          url: `https://${domain}/sch/i.html?_nkw=${encodeURIComponent(gtin && matchedBy === "barcode" ? gtin : q)}`,
          fetched_at: new Date().toISOString(),
        },
        200,
        6 * 3600,
      );
    } catch (err) {
      return json({ enabled, error: String(err.message || err) }, 502);
    }
  });
}
