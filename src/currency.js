// Currency list, live exchange rates (via this site's /api/rates) and formatting.

export const CURRENCIES = [
  ["USD", "US dollar"],
  ["CAD", "Canadian dollar"],
  ["GBP", "British pound"],
  ["EUR", "Euro"],
  ["AUD", "Australian dollar"],
  ["NZD", "New Zealand dollar"],
  ["MXN", "Mexican peso"],
  ["JPY", "Japanese yen"],
  ["INR", "Indian rupee"],
  ["BRL", "Brazilian real"],
  ["ZAR", "South African rand"],
  ["CHF", "Swiss franc"],
  ["SEK", "Swedish krona"],
  ["NOK", "Norwegian krone"],
  ["DKK", "Danish krone"],
  ["PLN", "Polish złoty"],
  ["SGD", "Singapore dollar"],
  ["HKD", "Hong Kong dollar"],
  ["PHP", "Philippine peso"],
];
export const isCurrency = (c) => CURRENCIES.some(([code]) => code === c);

const CACHE_KEY = "binflip.fx";
const MAX_AGE = 12 * 60 * 60 * 1000;

let rates = null; // { base: "USD", date, rates: { USD: 1, CAD: 1.37, ... } }
try { rates = JSON.parse(localStorage.getItem(CACHE_KEY))?.data ?? null; } catch { /* ignore */ }

/** Load rates (cached for 12h on the device). Keeps old rates if offline. */
export async function loadRates({ force = false } = {}) {
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch { /* ignore */ }
  if (!force && cached?.data && Date.now() - cached.fetchedAt < MAX_AGE) return (rates = cached.data);
  try {
    const res = await fetch("./api/rates");
    if (!res.ok) throw new Error(`rates ${res.status}`);
    const data = await res.json();
    if (!data?.rates?.USD) throw new Error("bad rates");
    localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), data }));
    return (rates = data);
  } catch {
    return rates; // stale or null
  }
}
export const ratesInfo = () => rates;

/** Convert an amount between currencies. Returns null if it can't be converted. */
export function convert(amount, from, to) {
  if (amount == null || amount === "" || isNaN(amount)) return null;
  const n = Number(amount);
  from ||= "USD";
  if (from === to) return n;
  const r = rates?.rates;
  if (!r?.[from] || !r?.[to]) return null;
  return (n / r[from]) * r[to];
}

const fmtCache = new Map();
export function formatMoney(amount, code) {
  if (amount == null || isNaN(amount)) return "—";
  const n = Number(amount);
  const big = Math.abs(n) >= 100;
  const key = `${code}|${big}`;
  if (!fmtCache.has(key)) {
    let f;
    try {
      f = new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: code,
        currencyDisplay: "narrowSymbol",
        maximumFractionDigits: big ? 0 : 2,
        minimumFractionDigits: big ? 0 : undefined,
      });
    } catch {
      f = { format: (x) => `${x.toFixed(big ? 0 : 2)} ${code}` };
    }
    fmtCache.set(key, f);
  }
  return fmtCache.get(key).format(n);
}

/** Short symbol for an input prefix, e.g. "$", "£", "€", "CA$" → shown as narrow "$". */
export function currencySymbol(code) {
  try {
    const part = new Intl.NumberFormat(undefined, { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value || code;
  } catch {
    return code;
  }
}
