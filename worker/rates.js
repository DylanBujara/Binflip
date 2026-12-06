// GET /api/rates — USD-based exchange rates from free public sources, cached at the edge for 6 hours.

const SOURCES = [
  {
    url: "https://api.frankfurter.dev/v1/latest?base=USD",
    parse: (d) => d?.rates && { date: d.date, rates: { ...d.rates, USD: 1 }, source: "European Central Bank (frankfurter.dev)" },
  },
  {
    url: "https://open.er-api.com/v6/latest/USD",
    parse: (d) =>
      d?.result === "success" && d.rates && {
        date: d.time_last_update_utc ? new Date(d.time_last_update_utc).toISOString().slice(0, 10) : null,
        rates: { ...d.rates, USD: 1 },
        source: "open.er-api.com",
      },
  },
];

const json = (data, status, maxAge) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${maxAge}` },
  });

export async function handleRates(request, ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(new URL("/api/rates", request.url).toString());
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  for (const s of SOURCES) {
    try {
      const res = await fetch(s.url, { headers: { accept: "application/json" } });
      if (!res.ok) continue;
      const parsed = s.parse(await res.json());
      if (!parsed || !Object.keys(parsed.rates).length) continue;
      const out = json({ base: "USD", ...parsed }, 200, 21600);
      if (cache) ctx?.waitUntil?.(cache.put(cacheKey, out.clone()));
      return out;
    } catch {
      /* try next source */
    }
  }
  return json({ error: "Exchange rates unavailable right now." }, 503, 60);
}
