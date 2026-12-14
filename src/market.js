// Browser side of the market-data lookups served by the Worker (worker/market.js).

const withTimeout = (ms) => (typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

async function getJson(url, passcode, ms) {
  try {
    const res = await fetch(url, {
      headers: passcode ? { authorization: `Bearer ${passcode}` } : {},
      signal: withTimeout(ms),
    });
    if (!res.ok && res.status !== 200) return null;
    return await res.json();
  } catch {
    return null; // market data is a bonus: never block a scan on it
  }
}

/** Product name + US retail store prices for a barcode, or null. */
export async function lookupUpc(code, passcode) {
  if (!code) return null;
  const data = await getJson(`./api/upc?code=${encodeURIComponent(code)}`, passcode, 6000);
  return data?.found ? data : null;
}

/** Live eBay listing prices grouped by condition, or null when not connected / nothing found. */
export async function lookupMarket({ q, gtin, currency, passcode }) {
  const params = new URLSearchParams({ currency: currency || "USD" });
  if (q) params.set("q", q);
  if (gtin) params.set("gtin", gtin);
  const data = await getJson(`./api/market?${params}`, passcode, 8000);
  if (!data?.enabled || !data.groups || !Object.keys(data.groups).length) return null;
  return data;
}

export async function marketStatus() {
  const data = await getJson("./api/market?status=1", "", 5000);
  return data ? Boolean(data.enabled) : null; // null = couldn't tell (e.g. local preview)
}

const EBAY = {
  USD: ["www.ebay.com", "EBAY-US"],
  CAD: ["www.ebay.ca", "EBAY-ENCA"],
  GBP: ["www.ebay.co.uk", "EBAY-GB"],
  EUR: ["www.ebay.de", "EBAY-DE"],
  AUD: ["www.ebay.com.au", "EBAY-AU"],
  CHF: ["www.ebay.ch", "EBAY-CH"],
  PLN: ["www.ebay.pl", "EBAY-PL"],
  HKD: ["www.ebay.com.hk", "EBAY-HK"],
  SGD: ["www.ebay.com.sg", "EBAY-SG"],
};
const ebay = (currency) => EBAY[currency] || EBAY.USD;

export const ebaySoldUrl = (q, currency) =>
  `https://${ebay(currency)[0]}/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1`;
export const terapeakUrl = (q, currency) =>
  `https://www.ebay.com/sh/research?marketplace=${ebay(currency)[1]}&keywords=${encodeURIComponent(q)}&tabName=SOLD`;

/** Text added to the AI request so it identifies the exact product and uses real retail prices. */
export function productHint(barcode, upc) {
  if (!barcode) return "";
  let s = `Barcode (UPC/EAN) on the item: ${barcode}.`;
  if (upc?.found) {
    s += ` A product database lists this barcode as: "${upc.title}"`;
    if (upc.brand) s += `, brand ${upc.brand}`;
    if (upc.model) s += `, model ${upc.model}`;
    s += ". Treat that as the exact item unless the photo clearly shows something else.";
    const r = upc.retail;
    if (r?.count) {
      s += ` Current US store prices (new, USD): $${r.low}–$${r.high}, median $${r.median} across ${r.count} offers`;
      if (r.list_price) s += `, list price $${r.list_price}`;
      s += ". Use these as the retail/MSRP reference.";
    }
  }
  return s;
}
