// Flip rating: a fixed formula based on how many times your money you get back.
//
//   return multiple = best realistic payout ÷ what you paid
//   payout = the better of eBay (after ~13.6% fees) and Facebook Marketplace (local, no fees)
//
//   ≤ 1×  (break even or loss) ........ 1
//   1× → 2.5× ......................... 1 → 7.5, evenly
//   2.5× – 3× ......................... 8
//   3× – 4× / 4× – 5× ................. 9 / 9.5
//   5× or more ........................ 10
//
// Ratings are rounded down to the nearest half point, so 8 really means at least 2.5×.

export const EBAY_FEE = 0.136;
// Live eBay prices are asking prices; things usually sell for less. Used only when live data exists.
export const ASKING_TO_SOLD = 0.85;
export const TARGET_MULTIPLE = 2.5; // what "max buy price" aims for (an 8/10)

const floorHalf = (x) => Math.floor(x * 2 + 1e-9) / 2;

export function ratingFromMultiple(m) {
  if (m == null || Number.isNaN(m)) return null;
  if (m <= 1) return 1;
  if (m < 2.5) return Math.min(7.5, floorHalf(1 + (7 * (m - 1)) / 1.5));
  if (m < 3) return floorHalf(8 + (m - 2.5));        // 8
  if (m < 5) return floorHalf(9 + (m - 3) / 2);      // 9 (3–4×), 9.5 (4–5×)
  return 10;
}

export function verdictFor(rating) {
  if (rating == null) return "—";
  if (rating >= 7) return "FLIP";
  if (rating >= 4.5) return "MAYBE";
  return "PASS";
}

/**
 * All amounts in the same currency.
 * @param {{cost:number|null, ebay:number|null, fb:number|null, liveEbay?:number|null}} p
 */
export function flipScore({ cost, ebay, fb, liveEbay = null }) {
  const ebaySale = liveEbay != null ? liveEbay * ASKING_TO_SOLD : ebay;
  const ebayNet = ebaySale != null ? ebaySale * (1 - EBAY_FEE) : null;
  const fbNet = fb ?? null;
  const candidates = [
    ["eBay", ebayNet],
    ["Facebook Marketplace", fbNet],
  ].filter(([, v]) => v != null && v > 0);
  if (!candidates.length) {
    return { rating: null, verdict: "—", multiple: null, payout: null, channel: null, ebayNet, fbNet, maxBuy: null, usedLive: false };
  }
  const [channel, payout] = candidates.reduce((a, b) => (b[1] > a[1] ? b : a));
  const usedLive = liveEbay != null && channel === "eBay";
  if (cost == null) {
    return { rating: null, verdict: "—", multiple: null, payout, channel, ebayNet, fbNet, maxBuy: payout / TARGET_MULTIPLE, usedLive };
  }
  const multiple = cost <= 0 ? Infinity : payout / cost;
  const rating = ratingFromMultiple(multiple);
  return { rating, verdict: verdictFor(rating), multiple, payout, channel, ebayNet, fbNet, maxBuy: payout / TARGET_MULTIPLE, usedLive };
}
