// Flip rating: a fixed formula based on how many times your money you get back.
//
//   return multiple = realistic payout ÷ what you paid
//   payout (basis "local", the default) = the local Facebook Marketplace value; eBay after ~13.6% fees
//          only when there's no local price
//   payout (basis "best") = the better of eBay (after fees) and Facebook Marketplace
//
//   loss (under 1×) ....... 0
//   break even (1×) ........ 1
//   1.5× ................... 3
//   2× ..................... 5
//   5× ..................... 8
//   10× or more ............ 10
//   In between, the rating rises evenly from one point to the next and is
//   rounded down to the nearest half point (so a 5 really means at least 2×).

export const EBAY_FEE = 0.136;
// Live eBay prices are asking prices; things usually sell for less. Used only when live data exists.
export const ASKING_TO_SOLD = 0.85;
export const TARGET_MULTIPLE = 2; // what "max buy price" aims for: doubling your money (a 5/10, the FLIP line)

const floorHalf = (x) => Math.floor(x * 2 + 1e-9) / 2;

// [return multiple, rating] anchor points; straight lines in between.
export const SCALE = [
  [1, 1],
  [1.5, 3],
  [2, 5],
  [5, 8],
  [10, 10],
];

export function ratingFromMultiple(m) {
  if (m == null || Number.isNaN(m)) return null;
  if (m < 1) return 0; // any loss
  if (m >= 10) return 10;
  for (let i = 1; i < SCALE.length; i++) {
    const [x1, y1] = SCALE[i];
    if (m < x1) {
      const [x0, y0] = SCALE[i - 1];
      return floorHalf(y0 + ((y1 - y0) * (m - x0)) / (x1 - x0));
    }
  }
  return 10;
}

export function verdictFor(rating) {
  if (rating == null) return "—";
  if (rating >= 5) return "FLIP"; // 2× or better
  if (rating >= 3) return "MAYBE"; // 1.5× – 2×
  return "PASS";
}

/**
 * All amounts in the same currency.
 * @param {{cost:number|null, ebay:number|null, fb:number|null, liveEbay?:number|null, basis?:"local"|"best"}} p
 */
export function flipScore({ cost, ebay, fb, liveEbay = null, basis = "local" }) {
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
  const local = candidates.find(([c]) => c === "Facebook Marketplace");
  const [channel, payout] = basis === "local" && local ? local : candidates.reduce((a, b) => (b[1] > a[1] ? b : a));
  const usedLive = liveEbay != null && channel === "eBay";
  if (cost == null) {
    return { rating: null, verdict: "—", multiple: null, payout, channel, ebayNet, fbNet, maxBuy: payout / TARGET_MULTIPLE, usedLive };
  }
  const multiple = cost <= 0 ? Infinity : payout / cost;
  const rating = ratingFromMultiple(multiple);
  return { rating, verdict: verdictFor(rating), multiple, payout, channel, ebayNet, fbNet, maxBuy: payout / TARGET_MULTIPLE, usedLive };
}
