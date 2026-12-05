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

The app is a static web app (installable to your home screen) with one small Cloudflare
Pages Function. You pick the AI engine in **Settings**:

| Engine | Cost | Prices come from |
|---|---|---|
| **Cloudflare AI** (default) | Free (Workers AI free tier, ~10,000 neurons/day) | The AI model's own knowledge (Llama 4 Scout vision). Estimates — no live search. |
| **Claude** (optional) | A few cents per scan, your Anthropic API key | Live web search of eBay sold listings, FB Marketplace and retailers. |

- Cloudflare engine: the photo goes to this site's `/api/analyze` (`functions/api/analyze.js`), which calls Workers AI.
- Claude engine: the API key is kept only in the browser's local storage on your device and sent only to api.anthropic.com.
- History (photos + results) is stored in the browser's IndexedDB on your device.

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

**Cloudflare Pages (recommended — needed for the free AI):**
1. Workers & Pages → Create → Pages → Connect to Git → pick this repo. Name the project `binflip`.
2. Production branch `main`, framework preset *None*, build command `npm run build`, output directory `dist`.
3. The Workers AI binding comes from `wrangler.toml` (`[ai] binding = "AI"`). If the dashboard
   doesn't pick it up: project → Settings → Bindings → Add → Workers AI, variable name `AI`, then redeploy.
4. Optional: to stop strangers using your free AI quota, add an environment variable
   `APP_PASSCODE` (Settings → Variables and Secrets), redeploy, and enter the same passcode in the app's Settings.

The free AI only works on the deployed site — `npm run dev` locally serves the UI but not `/api/analyze`
(use `npx wrangler pages dev dist` for that).

Netlify/Vercel can host the UI, but only the Claude engine works there.

## Notes

- Prices are AI estimates — the free engine has no live data, so spot-check eBay sold listings before big buys.
- eBay profit uses ~13.6% fees and excludes shipping; FB profit assumes local pickup, no fees.
- Best results: shoot the label / model number / box. Use **Add another angle** for up to 4 photos.
