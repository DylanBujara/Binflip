# BinFlip ♻️💲

Snap a photo of a bin-store / liquidation find and get:

- **Flip rating** (1–10) with a FLIP / MAYBE / PASS verdict and reasons
- **MSRP** (original retail)
- **Average eBay sold price** (with low–high range)
- **Average Facebook Marketplace price** (local to your area if set)
- Max price worth paying, suggested list price, best platform, estimated profit after fees
- One-tap links to eBay sold listings and FB Marketplace to double-check

Every scan is saved to **History** on your phone (photo + prices). Mark items as
bought / listed / sold, record what they sold for, search, and export to CSV.

## How it works

The app is a static web app (installable to your home screen). Photos are resized on
the phone and sent to Claude (`claude-opus-5-5`), which identifies the item and uses
web search to look up retail, eBay sold and Facebook Marketplace prices, then scores the flip.

- Your Anthropic API key is entered in **Settings** and kept only in the browser's local storage on your device.
- History (photos + results) is stored in the browser's IndexedDB on your device — nothing is uploaded anywhere else.
- Each scan costs a few cents of API usage (image + a handful of web searches).

## Run it

```bash
npm install
npm run dev        # open the printed Network URL on your phone (same Wi-Fi)
npm run build      # static files in dist/
```

The camera needs HTTPS (or localhost), so for real use deploy it:

**GitHub Pages:** `.github/workflows/deploy.yml` builds and publishes on every push to `main`.
In the repo go to *Settings → Pages → Source: GitHub Actions*. Then open the Pages URL on
your phone and use *Share → Add to Home Screen*.

**Cloudflare Pages (from Git):** Workers & Pages → Create → Pages → Connect to Git → pick this repo.
Framework preset: *None* (or Vite), build command `npm run build`, output directory `dist`.
Node 22 is pinned via `.nvmrc`.

**Cloudflare Pages (no Git):** run `npm run build`, then Workers & Pages → Create → Pages →
*Upload assets* and drop in the contents of `dist/` (or a zip of it).

Netlify and Vercel work the same way: build `npm run build`, output `dist`.

## Notes

- Prices are AI-gathered estimates from public listings — spot-check before big buys.
- eBay profit uses ~13.6% fees and excludes shipping; FB profit assumes local pickup, no fees.
- Best results: shoot the label / model number / box. Use **Add another angle** for up to 4 photos.
