# BinFlip ♻️💲

Snap a photo of a bin-store / liquidation find and get:

- **Flip rating** (1–10) with a FLIP / MAYBE / PASS verdict and a plain "buy it / pass" line
- **Local market value**: what it realistically sells for on Facebook Marketplace near you (set your
  city in You → AI & Pricing), with the local listings it was based on. This drives the rating by default.
- **Average eBay sold price** and **MSRP** for reference
- Max price worth paying, suggested list price, best platform, estimated profit after fees
- A short result card with four tappable rows: **MSRP** (opens the manufacturer's page), **Facebook
  Marketplace** local value (opens Marketplace), **eBay** average of current listings (opens eBay) and
  **Sell speed** (estimated days to sell locally: 1 day, 1 week, 2 weeks, 3 weeks, 1 month+). Everything
  else is under Details.
- Barcode reading covers UPC/EAN (including Chinese 690–699 EANs), Amazon FNSKU (X00…), ASIN (B0…) and
  LPN return stickers, ITF-14 carton codes, GS1-128 and QR / Data Matrix codes.

Every scan is saved to **History** (photo + prices) and synced to your account, so any phone or laptop signed into it shows the same history and inventory. Mark items as
bought / listed / sold, record what they sold for, search, and export to CSV.

## How it works

The app is a static web app (installable to your home screen) with one small Cloudflare
Worker for the AI. You pick the AI engine in **Settings**:

| Engine | Cost | Prices come from |
|---|---|---|
| **Gemini** (default) | Free (Google AI Studio free tier) | Gemini looks at the photo, then runs live Google searches for eBay sold prices, Facebook Marketplace / Craigslist / OfferUp / Kijiji listings near the area you set in Settings, and retail price. Sources are listed under each result. |
| **Cloudflare AI** | Free (Workers AI free tier, ~10,000 neurons/day) | The AI model's own knowledge (Llama 4 Scout vision). Estimates, no live search. Used automatically when Gemini isn't set up or is out of free quota. |
| **Claude** (optional) | A few cents per scan, your Anthropic API key | Live web search of eBay sold listings, FB Marketplace and retailers. |

- Gemini engine: the photo goes to this site's `/api/gemini` (`worker/gemini.js`), which calls the
  Gemini API with Google Search grounding. Needs the Worker secret `GEMINI_API_KEY` (see below).
- Cloudflare engine: the photo goes to this site's `/api/analyze` (`worker/analyze.js`), which calls Workers AI.
- Claude engine: the API key is kept only in the browser's local storage on your device and sent only to api.anthropic.com.
- History (photos + results) is stored in the browser's IndexedDB on your device.

## Market data (beyond the AI's estimate)

- **Barcode lookup (free, on by default):** every photo is checked for a UPC/EAN barcode
  (built-in reader on Android, bundled WebAssembly reader elsewhere). A found barcode is looked up
  in the UPCitemdb free tier (`/api/upc`) for the exact product name and current US store prices, which
  are passed to the AI and shown on the result. The free tier is rate limited per day; lookups fail quietly.
- **Live eBay listings (optional, free eBay developer account):** add `EBAY_CLIENT_ID` (App ID) and
  `EBAY_CLIENT_SECRET` (Cert ID) from developer.ebay.com as secrets on the Worker. `/api/market` then
  uses the official Browse API to get current listing prices (by barcode, else by the AI's search phrase)
  on the eBay site for your currency, grouped by condition with outliers and for-parts listings removed,
  and flags when the AI's estimate disagrees with the live numbers. These are asking prices, not sold prices.
- **Sold prices:** each result links to eBay sold listings (by name and by barcode) and Terapeak.
- Facebook Marketplace has no public API, so FB prices remain AI estimates.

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

**Cloudflare Workers (recommended — needed for the free AI):**
1. Workers & Pages → Create → Import a repository → pick this repo. Name the Worker `binflipper`
   (it must match `name` in `wrangler.toml`).
2. Build command `npm run build`, deploy command `npx wrangler deploy`, production branch `main`.
3. `wrangler.toml` serves `dist/` as static assets, routes `/api/*` to `worker/index.js`,
   and declares the Workers AI binding (`AI`) — nothing to add in the dashboard.
4. Accounts and crews live in the D1 database `binflip-db` (binding `DB`, already in `wrangler.toml`).
   Tables are created automatically on first use (`worker/schema.js`).
5. Gemini (the default engine): get a free API key at aistudio.google.com (*Get API key*), then add it
   as a **secret** named `GEMINI_API_KEY` (Worker → Settings → Variables and Secrets → Add → Secret).
   Optional variable `GEMINI_MODEL` (default `gemini-2.5-flash`). Until the key is added, scans fall
   back to Cloudflare AI and say so on the result.
6. Optional: to make sign-up invite-only, add a variable `APP_PASSCODE`
   (Worker → Settings → Variables and Secrets). New accounts must enter it as the invite code.

## Accounts, crews and hunts

- Sign in with an email or phone number and a password (hashed with PBKDF2; sessions last 90 days),
  or tap **Continue as guest** for a password-less account. Guests can save it as a full account later
  in You → My Account and keep their XP, gear and crews. The AI and barcode lookups only work for
  signed-in users (guests included).
- Prices default to Canadian dollars (change in You → Region & Currency).
- The flip rating is based on the local Facebook Marketplace value; switch to "best of eBay or Facebook"
  in You → AI & Pricing.
- **Crew** tab: a Discord-style text channel for your crew. Tap `# crew-name` to switch, create or
  join crews; the people icon shows the member list; invite with a code or link (`?join=CODE`).
  Chat, share pulls ("Share with the crew" on any scan, or **+** → Share a find) as rich embeds, upload
  photos (food finds, hauls). Tap a message to react, reply in a thread, or edit/delete your own.
  This week's top 3 is pinned under the channel header; tap it for the full weekly / monthly / yearly
  leaderboard, charts and awards. Profit counts when you mark a shared item Sold in Inventory.
- **Hunts** live inside the crew channel: **+** → Plan a hunt (bin store opening, garage sale run, thrift
  trip) posts an event card into the chat where everyone can RSVP, open its own chat, or add it to their
  calendar. The next hunt is pinned under the leaderboard; the calendar button in the channel header lists
  them all.
- **You** tab: your profile, character and all settings.
- XP: share a pull +10, post a photo +5, sell a shared item +25 and +1 per $1 profit,
  each reaction received +2, each chat message or reply +1, each hunt attended +15.
- **Settings** (the You tab) is split into sections like Discord's: My Account, Character & Armory, AI & Pricing
  (engine + your area), Region & Currency, Market Data, Data & Storage. Changes save as you make them.
- Characters: pick a race (Human, Dwarf or Skeleton) and skin tone / eye fire, then gear up with what
  your level unlocks: weapon, armor, helm, shield and cape/aura are drawn on the body (`src/hero.js`,
  unlock levels in `shared/gear.js`). Characters idle-animate (breathing, blinking, weapon sway, cape
  flutter) and respect reduced-motion settings. Equip in the Armory; the server checks unlocks.
- Scans, history and inventory still stay on your phone; only what you post goes to the crew.

The free AI only works on the deployed site — `npm run dev` serves the UI but not `/api/analyze`
(use `npm run build && npx wrangler dev --remote` for that).

Netlify/Vercel can host the UI, but only the Claude engine works there.

## Notes

- Prices are AI estimates. Gemini searches live, Cloudflare AI does not, so spot-check eBay sold listings before big buys.
- eBay profit uses ~13.6% fees and excludes shipping; FB profit assumes local pickup, no fees.
- Best results: shoot the label / model number / box. Use **Add another angle** for up to 4 photos.
