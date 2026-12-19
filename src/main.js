import "./style.css";
import { analyzeWithCloudflare } from "./cloudflare.js";
import { analyzeWithGemini, GeminiUnavailable } from "./gemini.js";
import { saveScan, listScans, deleteScan, getScan, fetchPhoto, setSyncAccount } from "./db.js";
import { findBarcode, detectCode, prepareBarcodeReader, warmBarcodeReader, codeKind } from "./barcode.js";
import { flipScore, EBAY_FEE, ASKING_TO_SOLD, TARGET_MULTIPLE } from "./flip.js";
import { lookupUpc, lookupMarket, marketStatus, productHint, ebaySoldUrl, ebayListedUrl, terapeakUrl } from "./market.js";
import { icon, hydrateIcons } from "./icons.js";
import { initSocial, openArmory, renderView as renderSocialView, authToken, shareScan, syncSold, confetti, openComposer } from "./social.js";
import { CURRENCIES, isCurrency, loadRates, ratesInfo, convert, formatMoney, currencySymbol } from "./currency.js";

const $ = (id) => document.getElementById(id);
const DEFAULT_BIN_PRICE = 20;

const settings = {
  get key() { return localStorage.getItem("binflip.key") || ""; },
  set key(v) { localStorage.setItem("binflip.key", v); },
  get location() { return localStorage.getItem("binflip.location") || ""; },
  set location(v) { localStorage.setItem("binflip.location", v); },
  get engine() {
    // Gemini became the default: move phones still on the old Cloudflare default over, once.
    if (!localStorage.getItem("binflip.engine.v2")) {
      localStorage.setItem("binflip.engine.v2", "1");
      if (localStorage.getItem("binflip.engine") === "cloudflare") localStorage.removeItem("binflip.engine");
    }
    return localStorage.getItem("binflip.engine") || "gemini";
  },
  set engine(v) { localStorage.setItem("binflip.engine", v); },
  // What the flip rating is based on: "local" = local Facebook Marketplace value (default), "best" = better of eBay or FB.
  get basis() { return localStorage.getItem("binflip.basis") === "best" ? "best" : "local"; },
  set basis(v) { localStorage.setItem("binflip.basis", v); },
  get passcode() { return localStorage.getItem("binflip.passcode") || ""; },
  set passcode(v) { localStorage.setItem("binflip.passcode", v); },
  get binPrice() {
    const v = localStorage.getItem("binflip.binPrice");
    return v === null || v === "" || isNaN(Number(v)) ? DEFAULT_BIN_PRICE : Number(v);
  },
  set binPrice(v) { localStorage.setItem("binflip.binPrice", String(v)); },
  get currency() {
    // One-time switch to the new default (Canadian dollars) for phones still on the old USD default.
    if (!localStorage.getItem("binflip.currency.v2")) {
      localStorage.setItem("binflip.currency.v2", "1");
      if ((localStorage.getItem("binflip.currency") || "USD") === "USD") localStorage.setItem("binflip.currency", "CAD");
    }
    const c = localStorage.getItem("binflip.currency");
    return isCurrency(c) ? c : "CAD";
  },
  set currency(v) { localStorage.setItem("binflip.currency", v); },
};

// Inventory statuses ("bought" is shown as "In stock").
const INV_STATUSES = [["bought", "In stock"], ["listed", "Listed"], ["sold", "Sold"]];
const statusLabel = (s) => (INV_STATUSES.find(([v]) => v === s) || [, s])[1];
// Older history records used status alone to mean inventory.
const inInventory = (s) => s.inInventory ?? ["bought", "listed", "sold"].includes(s.status);

// ---------- helpers ----------
// ---------- money & currency ----------
// Every scan stores the currency its prices are in (result.currency for AI prices,
// scan.currency for what you paid / sold for). Everything is converted to the
// currency chosen in Settings before it is shown or compared.
const cur = () => settings.currency;
const money = (n) => formatMoney(n, cur()); // n is already in the display currency
const cash = (n) => money(n).replace(/[.,]00(?=\D*$)/, ""); // "$25" instead of "$25.00" (keeps real cents)
const toCur = (amount, from) => convert(amount, from || "USD", cur());
function moneyFrom(amount, from) {
  if (amount == null || amount === "" || isNaN(amount)) return "—";
  const v = toCur(amount, from);
  // No exchange rate available: show the original amount with its currency code rather than a wrong number.
  return v == null ? `${formatMoney(amount, from || "USD")} ${from || "USD"}` : formatMoney(v, cur());
}
const rv = (r, f) => toCur(r[f], r.currency); // AI price, converted (number or null)
const sv = (s, f) => toCur(s[f], s.currency); // your paid/sold amount, converted
const R = (r, f) => moneyFrom(r[f], r.currency);
const S = (s, f) => moneyFrom(s[f], s.currency);
const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// The flip rating is worked out here from your cost and the resale prices (see flip.js),
// so it always follows the same return-on-investment scale and updates when you edit what you paid.
function flipOf(scan) {
  const r = scan.result;
  return flipScore({
    cost: sv(scan, "paid"),
    ebay: rv(r, "ebay_avg_sold"),
    fb: rv(r, "fb_avg_price"),
    liveEbay: r.market ? liveMedian(r) : null,
    basis: settings.basis,
  });
}
const fmtMultiple = (m) => (m == null ? "—" : m === Infinity ? "free" : `${m.toFixed(1)}×`);
const fmtRating = (n) => (n == null ? "?" : n.toFixed(n % 1 ? 1 : 0));
function ratingClass(r) {
  if (r == null) return "none";
  if (r >= 5) return "good"; // FLIP: 2× or better
  if (r >= 3) return "ok"; // MAYBE: 1.5× – 2×
  return "bad";
}
const bestResale = (r) => (settings.basis === "local" ? rv(r, "fb_avg_price") ?? rv(r, "ebay_avg_sold") : rv(r, "ebay_avg_sold") ?? rv(r, "fb_avg_price")) ?? null; // in display currency

// ---------- navigation ----------
let currentView = "scan";
document.querySelectorAll(".tab").forEach((btn) =>
  btn.addEventListener("click", () => {
    // Already on the scan screen? Then the big Scan n' Sell button opens the camera straight away.
    if (btn.dataset.view === "scan" && currentView === "scan") $("camera-input").click();
    else if (btn.dataset.view === "settings" && currentView === "settings" && settingsPage) openSettingsPage(null);
    else showView(btn.dataset.view);
  }),
);


const TITLES = { scan: "Scan n' Sell", history: "History", inventory: "Inventory", crew: "Crew", settings: "You" };
const PAGE_TITLES = { account: "My Account", ai: "AI & Pricing", region: "Region & Currency", market: "Market Data", data: "Data & Storage" };
function setTitle() {
  const inPage = currentView === "settings" && settingsPage;
  $("view-title").innerHTML = inPage
    ? `<button class="back-btn" id="set-back" type="button" aria-label="Back">${icon("chevronLeft")}</button>${PAGE_TITLES[settingsPage]}`
    : TITLES[currentView];
  $("set-back")?.addEventListener("click", () => openSettingsPage(null));
  document.body.dataset.view = currentView;
}

function showView(name) {
  if (name !== "inventory" && pickingFor) { pickingFor = null; $("pick-banner").hidden = true; }
  currentView = name;
  if (name === "settings") openSettingsPage(null);
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  if (name === "history") renderHistory();
  if (name === "inventory") renderInventory();
  renderSocialView(name);
  setTitle();
  window.scrollTo(0, 0);
}
function refreshLists() {
  if (currentView === "history") renderHistory();
  if (currentView === "inventory") renderInventory();
}

// ---------- bin price (remembered, default $20) ----------
$("bin-price").value = settings.binPrice;
$("bin-symbol").textContent = currencySymbol(cur());
$("bin-code").textContent = cur();
$("bin-price").addEventListener("change", () => {
  const v = $("bin-price").value.trim();
  if (v === "" || isNaN(Number(v)) || Number(v) < 0) {
    $("bin-price").value = settings.binPrice;
    return;
  }
  settings.binPrice = Number(v);
});

// ---------- photos ----------
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image.")); };
    img.src = url;
  });
}
function resize(img, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}
async function toPhotos(files) {
  const photos = [];
  for (const file of [...files].slice(0, 4)) {
    const img = await loadImage(file);
    const dataUrl = resize(img, 1568, 0.85);
    photos.push({ mediaType: "image/jpeg", base64: dataUrl.split(",")[1], dataUrl, img });
  }
  return photos;
}

// Camera: one photo, scans immediately. Upload: up to 4 photos of the same item.
for (const id of ["camera-input", "upload-input"]) {
  $(id).addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    try {
      const photos = await toPhotos(files);
      e.target.value = "";
      startScan(photos);
    } catch (err) {
      e.target.value = "";
      alert(err.message);
    }
  });
}

// ---------- live barcode scanner ----------
// Point the camera at boxes: each new barcode is grabbed with a buzz and scanned in the background.
const live = { stream: null, timer: null, seen: new Set(), last: null, streak: 0, busy: false, count: 0, torch: false, ticks: 0, lastHit: 0, zoom: 1, zooms: [] };

async function openLive() {
  if (!navigator.mediaDevices?.getUserMedia) {
    alert("This browser can't open a live camera. Use the big camera button instead.");
    return;
  }
  Object.assign(live, { seen: new Set(), last: null, streak: 0, busy: false, count: 0, torch: false, ticks: 0, lastHit: Date.now(), zoom: 1, zooms: [] });
  $("live-zoom").hidden = true;
  $("live-count").textContent = "0 scanned";
  $("live-status").textContent = "Starting camera…";
  $("live-torch").hidden = true;
  $("live-torch").classList.remove("on");
  $("live").hidden = false;
  document.body.classList.add("no-scroll");
  const reader = prepareBarcodeReader().catch(() => null);
  try {
    live.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (err) {
    closeLive();
    alert(err?.name === "NotAllowedError"
      ? "Camera permission was denied. Allow camera access for this site, or use the big camera button."
      : "Couldn't open the camera. Use the big camera button instead.");
    return;
  }
  if ($("live").hidden) return closeLive(); // closed while waiting for permission
  const video = $("live-video");
  video.srcObject = live.stream;
  await video.play().catch(() => {});
  const track = live.stream.getVideoTracks()[0];
  try {
    const caps = track.getCapabilities?.() || {};
    if (caps.torch) $("live-torch").hidden = false;
    // Keep refocusing: phone cameras often lock focus far away and blur close-up barcodes.
    if (caps.focusMode?.includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
    // Zoom lets you hold the phone further back, where the lens can focus (newer iPhones can't focus up close).
    if (caps.zoom && caps.zoom.max >= 1.5) {
      live.zooms = [1, 2, 3].filter((z) => z >= (caps.zoom.min || 1) && z <= caps.zoom.max);
      $("live-zoom").hidden = live.zooms.length < 2;
    }
  } catch { /* no camera controls */ }
  if (!(await reader)) {
    $("live-status").textContent = "Barcode reader failed to load. Check your connection and try again.";
    return;
  }
  $("live-status").textContent = "Point at a barcode, QR code or Amazon sticker";
  live.timer = setInterval(liveTick, 180);
}

function closeLive() {
  clearInterval(live.timer);
  live.timer = null;
  live.stream?.getTracks().forEach((t) => t.stop());
  live.stream = null;
  $("live-video").srcObject = null;
  $("live").hidden = true;
  if ($("modal").hidden) document.body.classList.remove("no-scroll");
  if (live.count) showView("scan");
}

const liveCanvas = document.createElement("canvas");
async function liveTick() {
  const video = $("live-video");
  if (live.busy || !live.stream || video.readyState < 2 || !video.videoWidth) return;
  live.busy = true;
  try {
    // Usually read the middle band of the frame (where the guide box is): faster and ignores other boxes.
    // Every third look checks the whole frame, in case the barcode isn't lined up with the box.
    const w = video.videoWidth;
    const h = video.videoHeight;
    const full = ++live.ticks % 3 === 0;
    const cropH = full ? h : Math.round(h * 0.5);
    if (Date.now() - live.lastHit > 7000 && !live.hinted) {
      live.hinted = true;
      $("live-status").textContent = live.zooms.length
        ? "Can't read it yet. Hold steady, back up a little and try 2× zoom, or turn on the light."
        : "Can't read it yet. Hold steady, fill the box with the barcode, or turn on the light.";
    }
    const scale = Math.min(1, 1280 / w);
    liveCanvas.width = Math.round(w * scale);
    liveCanvas.height = Math.round(cropH * scale);
    liveCanvas.getContext("2d", { willReadFrequently: true })
      .drawImage(video, 0, (h - cropH) / 2, w, cropH, 0, 0, liveCanvas.width, liveCanvas.height);
    const code = await detectCode(liveCanvas);
    if (!code) {
      if (!full) live.streak = 0;
      return;
    }
    // Same code on two reads in a row = confident, no misreads.
    live.streak = code === live.last ? live.streak + 1 : 1;
    live.last = code;
    if (live.streak < 2) return;
    if (live.seen.has(code)) {
      $("live-status").textContent = `Already got ${code}. Next item!`;
      return;
    }
    live.seen.add(code);
    await liveHit(code, video);
  } catch (err) {
    console.warn("live scan", err);
  } finally {
    live.busy = false;
  }
}

async function liveHit(code, video) {
  live.lastHit = Date.now();
  live.hinted = false;
  navigator.vibrate?.(80);
  live.count++;
  $("live-count").textContent = `${live.count} scanned`;
  const what = { fnsku: "Amazon sticker", asin: "Amazon label", lpn: "Amazon returns tag", url: "QR code", label: "label" }[codeKind(code)];
  const shown = code && code.length > 24 ? `${code.slice(0, 22)}…` : code;
  $("live-status").textContent = code ? `Got ${what ? `${what} ` : ""}${shown}. Scanning in background…` : "Snapped. Scanning in background…";
  const guide = document.querySelector(".live-guide");
  guide.classList.add("hit");
  setTimeout(() => guide.classList.remove("hit"), 600);

  // Keep a photo of the item so the AI (and your history) can see it.
  const scale = Math.min(1, 1568 / Math.max(video.videoWidth, video.videoHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL("image/jpeg", 0.85);
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  startScan([{ mediaType: "image/jpeg", base64: dataUrl.split(",")[1], dataUrl, img }], { barcode: code });
}

/** Snap button: grab this frame, try hard for a barcode, otherwise let the AI identify it from the photo. */
async function liveSnap() {
  const video = $("live-video");
  if (!live.stream || !video.videoWidth || live.busy) return;
  live.busy = true;
  $("live-status").textContent = "Looking for a barcode…";
  try {
    const c = document.createElement("canvas");
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext("2d").drawImage(video, 0, 0);
    const code = await findBarcode([c], { timeoutMs: 3000 });
    if (code && live.seen.has(code)) {
      $("live-status").textContent = `Already got ${code}. Next item!`;
      return;
    }
    if (code) live.seen.add(code);
    await liveHit(code || null, video);
    if (!code) $("live-status").textContent = "No barcode found: the AI will identify it from the photo.";
  } finally {
    live.busy = false;
  }
}
$("live-snap").addEventListener("click", liveSnap);
$("live-zoom").addEventListener("click", async () => {
  const track = live.stream?.getVideoTracks()[0];
  if (!track || !live.zooms.length) return;
  const next = live.zooms[(live.zooms.indexOf(live.zoom) + 1) % live.zooms.length];
  try {
    await track.applyConstraints({ advanced: [{ zoom: next }] });
    live.zoom = next;
    $("live-zoom").textContent = `${next}×`;
  } catch { /* zoom not allowed */ }
});

$("live-btn").addEventListener("click", openLive);
$("live-done").addEventListener("click", closeLive);
$("live-torch").addEventListener("click", async () => {
  const track = live.stream?.getVideoTracks()[0];
  if (!track) return;
  live.torch = !live.torch;
  try {
    await track.applyConstraints({ advanced: [{ torch: live.torch }] });
  } catch {
    live.torch = false;
  }
  $("live-torch").classList.toggle("on", live.torch);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && live.stream) closeLive(); // don't leave the camera running in the background
});

// ---------- scanning (several can run at once) ----------
const jobs = new Map(); // id -> { photos, thumb, paid, el, scan? }

function startScan(photos, { barcode } = {}) {
  const id = crypto.randomUUID();
  const job = {
    id,
    photos,
    ...(barcode ? { barcode } : {}),
    thumb: resize(photos[0].img, 360, 0.7),
    paid: settings.binPrice,
    currency: cur(),
    el: document.createElement("div"),
  };
  job.el.className = "feed-item";
  jobs.set(id, job);
  $("scan-feed").prepend(job.el);
  runJob(job);
}

// Cloudflare Workers AI prices in USD; give it the bin price in USD so its rating compares like with like.
async function cloudflareScan(job, common, hint) {
  await loadRates();
  const paidUsd = convert(job.paid, job.currency, "USD");
  return analyzeWithCloudflare({
    ...common,
    paidPrice: paidUsd == null ? null : round2(paidUsd),
    notes: [paidUsd == null && job.paid != null ? `Bin price: ${job.paid} ${job.currency}` : "", hint].filter(Boolean).join("\n"),
    passcode: authToken(),
  });
}

async function runJob(job) {
  renderPending(job, "Identifying item…");
  const engine = settings.engine;
  try {
    if (engine === "claude" && !settings.key) {
      throw new Error("Add your Anthropic API key in Settings, or switch to the free Gemini engine.");
    }
    // 1) Barcode in any photo? Look it up for the exact product and real store prices (free, no account).
    if (job.barcode === undefined) {
      renderPending(job, "Reading barcode…");
      job.barcode = await findBarcode(job.photos.map((p) => p.img));
    }
    if (job.barcode && job.upc === undefined) {
      renderPending(job, "Looking up barcode…");
      job.upc = await lookupUpc(job.barcode, authToken());
    }
    const hint = productHint(job.barcode, job.upc);

    // 2) AI identifies the item and rates the flip.
    renderPending(job, "Identifying item…");
    const common = { images: job.photos, location: settings.location, onStatus: (s) => renderPending(job, s) };
    let result;
    if (engine === "claude") {
      // Claude searches live listings and reports every price in your currency.
      const { analyzeItem } = await import("./analyze.js"); // loaded only when needed
      result = await analyzeItem({ ...common, apiKey: settings.key, paidPrice: job.paid, currency: job.currency, notes: hint });
      result.engine = "claude";
    } else if (engine === "gemini") {
      try {
        result = await analyzeWithGemini({ ...common, paidPrice: job.paid, currency: job.currency, notes: hint, passcode: authToken() });
      } catch (err) {
        if (!(err instanceof GeminiUnavailable)) throw err;
        // Gemini not set up or out of free quota: fall back to the other free engine for this scan.
        renderPending(job, "Gemini unavailable, using Cloudflare AI…");
        result = await cloudflareScan(job, common, hint);
        result.engine_note = `${err.message} Priced with Cloudflare AI instead (no live search).`;
      }
    } else {
      result = await cloudflareScan(job, common, hint);
    }

    // 3) Live eBay listings (only once eBay keys are added to the Worker; skipped otherwise).
    renderPending(job, "Checking live market…");
    const market = await lookupMarket({
      q: result.ebay_search_query || result.item_name,
      gtin: job.barcode,
      currency: job.currency,
      passcode: authToken(),
    });
    result.barcode = job.barcode || null;
    result.upc = job.upc || null;
    result.market = market;
    if (!isCurrency(result.currency) && !/^[A-Z]{3}$/.test(result.currency || "")) result.currency = result.engine === "cloudflare" ? "USD" : job.currency;
    const scan = {
      id: job.id,
      createdAt: Date.now(),
      paid: job.paid,
      currency: job.currency,
      notes: "",
      thumb: job.thumb,
      photo: job.photos[0].dataUrl,
      result,
      status: "considering",
      inInventory: false,
      soldFor: null,
    };
    await saveScan(scan);
    job.scan = scan;
    job.photos = null; // free memory
    renderDone(job);
    refreshLists();
  } catch (err) {
    console.error(err);
    renderFailed(job, friendlyError(err));
  }
}

function friendlyError(err) {
  const status = err?.status;
  if (status === 401) return "Your API key was rejected. Check it in Settings.";
  if (status === 429) return "Rate limited — wait a moment and try again.";
  if (status === 529 || status === 503) return "The AI service is busy — try again in a minute.";
  if (err?.name === "APIConnectionError" || /failed to fetch|network/i.test(err?.message)) return "Network problem — check your connection and try again.";
  return err?.message || "Something went wrong.";
}

function renderPending(job, msg) {
  job.el.innerHTML = `
    <div class="feed-row pending">
      <img src="${job.thumb}" alt="">
      <div class="feed-main">
        <div class="feed-name"><span class="spinner"></span>${esc(msg)}</div>
        <div class="muted small">Bin price ${formatMoney(job.paid, job.currency)}</div>
      </div>
    </div>`;
}

function renderFailed(job, msg) {
  job.el.innerHTML = `
    <div class="feed-row failed">
      <img src="${job.thumb}" alt="">
      <div class="feed-main">
        <div class="feed-error">${esc(msg)}</div>
        <div class="feed-actions">
          <button class="secondary small" data-act="retry" type="button">Retry</button>
          <button class="ghost small" data-act="discard" type="button">Discard</button>
        </div>
      </div>
    </div>`;
  job.el.querySelector('[data-act="retry"]').addEventListener("click", () => runJob(job));
  job.el.querySelector('[data-act="discard"]').addEventListener("click", () => {
    job.el.remove();
    jobs.delete(job.id);
  });
}

function renderDone(job) {
  job.el.innerHTML = itemRow(job.scan);
  job.el.firstElementChild.addEventListener("click", () => openScan(job.scan.id));
}

/** Compact, glanceable row used in the scan feed, history and inventory. */
function itemRow(s, { mode = "scan" } = {}) {
  const r = s.result;
  const flip = flipOf(s);
  const rating = flip.rating;
  const cls = ratingClass(rating);
  let line2;
  let line3;
  if (mode === "inventory") {
    line2 = `Cost ${S(s, "paid")} · Est. ${money(bestResale(r))}${s.soldFor != null ? ` · Sold ${S(s, "soldFor")}` : ""}`;
    line3 = `<span class="status-chip st-${esc(s.status)}">${esc(statusLabel(s.status))}</span>`;
  } else {
    line2 = `Local ${R(r, "fb_avg_price")} · eBay ${R(r, "ebay_avg_sold")} · MSRP ${R(r, "msrp")}`;
    line3 = `<span class="verdict ${cls}">${esc(flip.verdict)}</span>${flip.multiple != null ? ` · ${fmtMultiple(flip.multiple)}` : ""}${s.paid != null ? ` · paid ${S(s, "paid")}` : ""}${
      mode === "history" ? ` · ${new Date(s.createdAt).toLocaleDateString()}` : ""
    }${r.barcode ? ` · ${icon("barcode", "ic-inline")}` : ""}${inInventory(s) ? ` · ${icon("box", "ic-inline")}` : ""}`;
  }
  return `<button class="feed-row" data-id="${s.id}" type="button">
      <img src="${s.thumb}" alt="" loading="lazy">
      <div class="feed-main">
        <div class="feed-name">${esc(r.item_name)}</div>
        <div class="muted small">${line2}</div>
        <div class="small">${line3}</div>
      </div>
      <div class="pill ${cls}">${fmtRating(rating)}</div>
    </button>`;
}

// ---------- full result (modal) ----------
function fxNote(r) {
  const from = r.currency || "USD";
  if (from === cur()) return "";
  const info = ratesInfo();
  if (toCur(1, from) == null) return `<p class="estimate-note">Exchange rates haven't loaded yet. Prices will switch to ${esc(cur())} once you're online.</p>`;
  return `<p class="muted small">Converted to ${esc(cur())}${info?.date ? ` at the ${esc(info.date)} rate` : ""}.</p>`;
}
// Real market data next to the AI's estimate: barcode store prices and live eBay listings.
const CONDITION_LABEL = { new: "New", open_box: "Open box", refurbished: "Refurbished", used: "Used" };
function marketSection(r) {
  const parts = [];
  if (r.barcode) {
    const u = r.upc;
    const rt = u?.retail;
    parts.push(`<div class="mkt-block">
      <div class="mkt-title">${icon("barcode")} Barcode ${esc(r.barcode)}</div>
      ${u?.title ? `<div class="small">${esc(u.title)}</div>` : `<div class="muted small">Not found in the free product database.</div>`}
      ${rt?.count ? `<div class="mkt-row"><span>Store prices now (new)</span><b>${moneyFrom(rt.low, "USD")} – ${moneyFrom(rt.high, "USD")}</b></div>
        <div class="mkt-row"><span>Median of ${rt.count} store offer${rt.count === 1 ? "" : "s"}</span><b>${moneyFrom(rt.median, "USD")}</b></div>` : ""}
      ${rt?.list_price ? `<div class="mkt-row"><span>List price</span><b>${moneyFrom(rt.list_price, "USD")}</b></div>` : ""}
      ${rt?.stores?.length ? `<div class="muted small">${esc(rt.stores.join(", "))}</div>` : ""}
    </div>`);
  }
  const m = r.market;
  if (m?.groups) {
    const rows = ["used", "open_box", "refurbished", "new"]
      .filter((g) => m.groups[g])
      .map((g) => {
        const x = m.groups[g];
        return `<div class="mkt-row"><span>${CONDITION_LABEL[g]} · ${x.count} listing${x.count === 1 ? "" : "s"}</span><b>${moneyFrom(x.median, m.currency)}</b></div>
          <div class="mkt-sub muted small">middle half ${moneyFrom(x.low, m.currency)} – ${moneyFrom(x.high, m.currency)}</div>`;
      })
      .join("");
    parts.push(`<div class="mkt-block">
      <div class="mkt-title">${icon("chart")} eBay listed now <span class="muted small">${m.matched_by === "barcode" ? "exact barcode match" : "similar items"}</span></div>
      ${rows}
      <div class="muted small">Asking prices: items usually sell for a bit less. <a href="${esc(m.url)}" target="_blank" rel="noopener">See listings ${icon("external", "ic-inline")}</a></div>
      ${marketCheck(r)}
    </div>`);
  }
  return parts.length ? `<h4>Market data</h4>${parts.join("")}` : "";
}

/** Flag when the AI's eBay estimate disagrees a lot with live listings. */
/** Live eBay median for the item's likely condition, in the display currency. */
function liveMedian(r) {
  const g = r.market?.groups;
  if (!g) return null;
  const wantsNew = /new|sealed|unopened/i.test(r.condition_assumed || "") && !/like new/i.test(r.condition_assumed || "");
  const pick = (wantsNew ? g.new || g.open_box : g.used || g.open_box || g.refurbished) || g.used || g.new || g.open_box || g.refurbished;
  return pick ? toCur(pick.median, r.market.currency) : null;
}

function marketCheck(r) {
  const ai = rv(r, "ebay_avg_sold");
  const live = liveMedian(r);
  if (ai == null || live == null || live <= 0) return "";
  if (ai > live * 1.3) return `<p class="estimate-note warn">The AI's eBay estimate (${money(ai)}) is well above what similar items are listed for right now (${money(live)}). The flip rating uses the live number.</p>`;
  if (ai < live * 0.6) return `<p class="estimate-note">Live listings (${money(live)}) are well above the AI's estimate (${money(ai)}). Check sold prices — this could be a better flip than rated.</p>`;
  return `<p class="muted small">Live listings agree with the AI's estimate.</p>`;
}

function ratingExplainer(f) {
  if (f.rating == null) return `<p class="muted small">No resale prices found, so there's no flip rating. Check the sold listings below.</p>`;
  const basis = f.channel === "eBay"
    ? `eBay ${f.usedLive ? `live listings × ${ASKING_TO_SOLD} (asking → sold)` : "sold estimate"} after ~${Math.round(EBAY_FEE * 1000) / 10}% fees`
    : "the local Facebook Marketplace value (what it sells for near you, no fees)";
  const how = settings.basis === "local"
    ? f.channel === "eBay" ? `No local price was found, so the payout falls back to ${basis}.` : `The payout is ${basis}.`
    : `The payout uses the better channel: ${basis}.`;
  return `<details class="rating-why"><summary>Why ${fmtRating(f.rating)}/10? Payout ${money(f.payout)} = ${fmtMultiple(f.multiple)} your cost</summary>
    <p class="small">${how} Change this in You → AI &amp; Pricing.</p>
    <table class="scale">
      <tr><td>Loss (under 1×)</td><td>0</td></tr>
      <tr><td>Break even (1×)</td><td>1</td></tr>
      <tr><td>1.5×</td><td>3</td></tr>
      <tr><td>2×</td><td>5</td></tr>
      <tr><td>5×</td><td>8</td></tr>
      <tr><td>10× or more</td><td>10</td></tr>
    </table>
    <p class="muted small">In between, the rating rises evenly. FLIP = 5+ (2×), MAYBE = 3–4.5, PASS = under 3. Max buy price is what still doubles your money (${TARGET_MULTIPLE}×).</p>
  </details>`;
}

const range = (r, lo, hi) => (r[lo] == null && r[hi] == null ? "" : `<div class="range">${R(r, lo)} – ${R(r, hi)}</div>`);


/** Plain "should I buy it?" line, worked out from the same numbers as the rating. */
function buyAdvice(f, paid) {
  if (f.payout == null) return "";
  const where = f.channel === "eBay" ? "on eBay (after fees)" : "locally";
  const cap = `Pay at most ${cash(f.maxBuy)} to double your money.`;
  if (paid == null) return `Sells for about ${cash(f.payout)} ${where}. ${cap}`;
  const profit = f.payout - paid;
  if (f.rating >= 5) return `Buy it. Sells for about ${cash(f.payout)} ${where}, about ${cash(profit)} profit on ${cash(paid)}.`;
  if (f.rating >= 3) return `Maybe. Sells for about ${cash(f.payout)} ${where}: ${cash(profit)} profit if it sells at that price. ${cap}`;
  if (profit > 0) return `Pass. Only about ${cash(profit)} profit ${where}, not worth the time. ${cap}`;
  return `Pass. Sells for about ${cash(f.payout)} ${where}, less than the ${cash(paid)} you'd pay.`;
}

function localComps(r) {
  const comps = (r.local_comps || []).filter((c) => c.title);
  if (!comps.length) return "";
  return `<div class="r-comps"><div class="r-comps-head">Local listings found</div>${comps.map((c) => {
    const body = `<span class="r-comp-title">${esc(c.title)}</span><span class="r-comp-src">${esc(c.source || "")}</span><b>${c.price != null ? moneyFrom(c.price, r.currency) : "—"}</b>`;
    return c.url ? `<a class="r-comp" href="${esc(c.url)}" target="_blank" rel="noopener">${body}</a>` : `<div class="r-comp">${body}</div>`;
  }).join("")}</div>`;
}

// How fast it sells locally: the AI's estimate in days, shown as a simple label and a 5-step bar.
const SPEED_STEPS = [[1, "1 day"], [3, "2–3 days"], [7, "1 week"], [14, "2 weeks"], [21, "3 weeks"], [35, "1 month"]];
function sellSpeed(r) {
  const days = r.sell_days ?? { fast: 3, medium: 14, slow: 45 }[r.sell_speed] ?? null;
  if (days == null) return null;
  const i = SPEED_STEPS.findIndex(([d]) => days <= d);
  const label = i === -1 ? "1+ months" : SPEED_STEPS[i][1];
  const level = i === -1 ? 0 : Math.max(1, 5 - Math.max(0, i - 1)); // 1 day / 2-3 days = 5 bars ... 1 month = 1
  const word = level >= 4 ? "Sells fast" : level >= 2 ? "Average" : "Slow";
  return { days, label, level, word, tone: level >= 4 ? "good" : level >= 2 ? "ok" : "bad", estimated: r.sell_days == null };
}

/** eBay tile value: live listing median (eBay API) > AI's average of current listings > AI's sold average. */
function ebayValue(r) {
  const live = r.market ? liveMedian(r) : null;
  if (live != null) return { value: live, sub: `Avg of ${r.market.total || "current"} current listings` };
  if (r.ebay_avg_listed != null) return { value: rv(r, "ebay_avg_listed"), sub: `Avg of ${r.ebay_listed_count ? `${r.ebay_listed_count} ` : ""}current listings` };
  if (r.ebay_avg_sold != null) return { value: rv(r, "ebay_avg_sold"), sub: "Avg sold price" };
  return { value: null, sub: "No listings found" };
}

function msrpLink(r) {
  if (r.msrp_url) return { href: r.msrp_url, sub: (() => { try { return new URL(r.msrp_url).hostname.replace(/^www\./, ""); } catch { return "Manufacturer site"; } })() };
  const amazon = cur() === "CAD" ? "www.amazon.ca" : cur() === "GBP" ? "www.amazon.co.uk" : "www.amazon.com";
  if (codeKind(r.barcode) === "asin") return { href: `https://${amazon}/dp/${r.barcode}`, sub: amazon.replace(/^www\./, "") };
  const q = [r.brand, r.model || r.item_name, "official site"].filter(Boolean).join(" ");
  return { href: `https://www.google.com/search?q=${encodeURIComponent(q)}`, sub: "Find manufacturer site" };
}

function renderResult(scan, ctx = "history") {
  const r = scan.result;
  const flip = flipOf(scan);
  const rating = flip.rating;
  const cls = ratingClass(rating);
  const q = encodeURIComponent(r.fb_search_query || r.ebay_search_query || r.item_name);
  const conf = Math.round((Number(r.identification_confidence) || 0) * 100);
  const inv = inInventory(scan);
  const paid = sv(scan, "paid");
  const stat = (label, value, tone = "") => `<div class="r-stat"><span>${label}</span><b class="${tone}">${value}</b></div>`;
  const list = (title, items) => (items?.length ? `<h4>${title}</h4><ul class="r-list">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  const notes = [["Local (Facebook)", r.fb_note], ["eBay", r.ebay_note], ["MSRP", r.msrp_source]].filter(([, n]) => n);

  return `
  <article class="card result">
    <img class="modal-photo" src="${scan.photo || scan.thumb}" alt="">
    <div class="result-head">
      <div class="gauge ${cls}"><div class="gauge-num">${fmtRating(rating)}</div><div class="gauge-sub">/10</div></div>
      <div class="result-title">
        <div class="verdict ${cls}">${esc(flip.verdict)}${flip.multiple != null ? ` · ${fmtMultiple(flip.multiple)} your cost` : ""}</div>
        <h3>${esc(r.item_name)}</h3>
        <div class="muted small">${esc([r.brand, r.model].filter(Boolean).join(" · "))}</div>
      </div>
    </div>

    ${(() => {
      const advice = buyAdvice(flip, paid);
      return advice ? `<p class="r-advice ${cls}">${esc(advice)}</p>` : "";
    })()}

    <div class="r-tiles">
      ${(() => {
        const unit = `<small>${esc(cur())}</small>`;
        const val = (n) => (n == null ? `<b class="muted">—</b>` : `<b>${cash(n)} ${unit}</b>`);
        const tile = (href, ic, label, sub, value, extra = "") => `
          <a class="r-tile ${extra}" href="${esc(href)}" target="_blank" rel="noopener">
            <span class="r-tile-ic">${icon(ic)}</span>
            <span class="r-tile-main"><span class="r-tile-label">${label}</span><small>${sub}</small></span>
            <span class="r-tile-val">${value}</span>
            ${icon("external", "r-tile-go")}
          </a>`;
        const m = msrpLink(r);
        const fbSub = r.fb_avg_price == null
          ? "No local listings found"
          : !settings.location
            ? "Set your city in You → AI &amp; Pricing"
            : `${r.fb_low != null && r.fb_high != null ? `${cash(rv(r, "fb_low"))}–${cash(rv(r, "fb_high"))} · ` : ""}near ${esc(settings.location)}`;
        const e = ebayValue(r);
        const sp = sellSpeed(r);
        return [
          tile(m.href, "tag", "MSRP", esc(m.sub), val(rv(r, "msrp"))),
          tile(`https://www.facebook.com/marketplace/search/?query=${q}`, "home", "Facebook Marketplace", fbSub, val(rv(r, "fb_avg_price")), flip.channel === "Facebook Marketplace" ? "main" : ""),
          tile(ebayListedUrl(r.ebay_search_query || r.item_name, cur()), "cart", "eBay", esc(e.sub), val(e.value), flip.channel === "eBay" ? "main" : ""),
          `<div class="r-tile r-speed">
            <span class="r-tile-ic">${icon("clock")}</span>
            <span class="r-tile-main"><span class="r-tile-label">Sell speed</span><small>${sp ? esc(sp.word + (r.sell_note ? ` · ${r.sell_note}` : "")) : "Not enough local data"}</small></span>
            <span class="r-tile-val">${sp ? `<b class="${sp.tone}-text">${esc(sp.label)}</b><span class="speed-bar">${[1, 2, 3, 4, 5].map((n) => `<i class="${n <= sp.level ? sp.tone : ""}"></i>`).join("")}</span>` : `<b class="muted">—</b>`}</span>
          </div>`,
        ].join("");
      })()}
    </div>

    <div class="r-section">
      <div class="edit-grid">
        <label class="field"><span>Paid (${esc(cur())})</span>
          <input data-act="paid" type="number" inputmode="decimal" step="0.01" min="0" value="${round2(paid) ?? ""}" placeholder="—" /></label>
        ${inv ? `
        <label class="field"><span>Status</span>
          <select data-act="status">${INV_STATUSES.map(([v, l]) => `<option value="${v}" ${scan.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="field"><span>Sold for (${esc(cur())})</span>
          <input data-act="soldFor" type="number" inputmode="decimal" step="0.01" min="0" value="${round2(sv(scan, "soldFor")) ?? ""}" placeholder="—" /></label>` : ""}
      </div>
    </div>

    <div class="r-actions">
      <button class="brag-btn" data-act="brag" type="button">${icon("send")} ${scan.posts && Object.keys(scan.posts).length ? "Share again" : "Share"}</button>
      ${ctx === "inventory" ? "" : inv
        ? `<span class="r-in-inv">${icon("check", "ic-inline")} In inventory</span>`
        : `<button class="secondary" data-act="inv-add" type="button">${icon("box")} Add to inventory</button>`}
    </div>

    <details class="r-details">
      <summary>${icon("chevronRight", "r-chev")} Details</summary>
      <label class="field"><span>Notes</span>
        <input data-act="notes" type="text" value="${esc(scan.notes || "")}" placeholder="Condition, model #, where it's stored" /></label>
      ${r.engine_note ? `<p class="estimate-note">${esc(r.engine_note)}</p>` : ""}
      ${localComps(r)}
      <div class="r-stats">
        ${paid != null && flip.fbNet != null ? stat("FB profit", money(flip.fbNet - paid), flip.fbNet - paid >= 0 ? "pos" : "neg") : ""}
        ${paid != null && flip.ebayNet != null ? stat("eBay profit (after fees)", money(flip.ebayNet - paid), flip.ebayNet - paid >= 0 ? "pos" : "neg") : ""}
        ${stat("Max buy", money(flip.maxBuy))}
        ${stat("List at", R(r, "recommended_list_price"))}
        ${r.ebay_avg_sold != null ? stat("eBay sold avg", R(r, "ebay_avg_sold")) : ""}
      </div>
      ${marketCheck(r)}
      ${ratingExplainer(flip)}
      ${r.buy_advice ? `<h4>AI's take</h4><p class="small">${esc(r.buy_advice)}</p>` : ""}
      ${list("Why", r.reasons)}
      ${list("Tips", r.tips)}
      ${r.better_photo_hint ? `<p class="hint">${esc(r.better_photo_hint)}</p>` : ""}
      ${marketSection(r)}
      ${notes.length ? `<h4>Where the prices came from</h4><ul class="r-list">${notes.map(([k, n]) => `<li><b>${k}:</b> ${esc(n)}</li>`).join("")}</ul>` : ""}
      ${r.sources?.length ? `<h4>Sources</h4><ul class="r-list">${r.sources.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a></li>`).join("")}</ul>` : ""}
      ${r.barcode ? `<p class="small">Code: ${esc(r.barcode)}${codeKind(r.barcode) === "gtin" ? ` · <a href="${ebaySoldUrl(r.barcode, cur())}" target="_blank" rel="noopener">eBay sold by barcode ${icon("external", "ic-inline")}</a>` : ""}</p>` : ""}
      <p class="small"><a href="${ebaySoldUrl(r.ebay_search_query || r.item_name, cur())}" target="_blank" rel="noopener">eBay sold listings ${icon("external", "ic-inline")}</a> · <a href="${terapeakUrl(r.ebay_search_query || r.item_name, cur())}" target="_blank" rel="noopener">Terapeak ${icon("external", "ic-inline")}</a></p>
      <p class="muted small">${esc([
        engineLabel(r),
        conf ? `ID confidence ${conf}%` : "",
        r.condition_assumed ? `Condition: ${r.condition_assumed}` : "",
        r.category || "",
      ].filter(Boolean).join(" · "))}</p>
      ${fxNote(r)}
    </details>

    <div class="modal-foot">
      <span class="muted small">${new Date(scan.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
      ${ctx === "inventory"
        ? `<button class="ghost small danger-text" data-act="delete-inv" type="button">${icon("trash")} Delete from inventory</button>`
        : `<button class="ghost small danger-text" data-act="delete-hist" type="button">${icon("trash")} Delete</button>`}
    </div>
  </article>`;
}

function engineLabel(r) {
  if (r.engine === "gemini") return `Priced by Gemini with a live Google search${settings.location ? ` near ${settings.location}` : ""}`;
  if (r.engine === "claude") return "Priced by Claude with live web search";
  if (r.engine === "cloudflare") return "Estimated by Cloudflare AI (no live search)";
  return "";
}

async function openScan(id, ctx = "history") {
  const scan = await getScan(id);
  if (scan && !ratesInfo()) await loadRates();
  if (!scan) return;
  if (scan.inInventory === undefined) scan.inInventory = inInventory(scan);
  const body = $("modal-body");
  body.innerHTML = renderResult(scan, ctx);
  $("modal").hidden = false;
  document.body.classList.add("no-scroll");
  // Scanned on another device: show the thumbnail now, the full photo once it downloads.
  if (!scan.photo && scan.photoRemote) {
    fetchPhoto(scan.id).then((photo) => {
      if (!photo) return;
      scan.photo = photo;
      scan.photoSynced = true;
      const img = body.querySelector(".modal-photo");
      if (img) img.src = photo;
    });
  }

  const save = async () => { await saveScan(scan); refreshLists(); updateFeedRow(scan); };
  const amounts = () => ({ paid: round2(sv(scan, "paid")), sold: round2(sv(scan, "soldFor")) });
  body.querySelector('[data-act="brag"]').addEventListener("click", async () => {
    const posts = await shareScan(scan, flipOf(scan), amounts());
    if (posts) {
      scan.posts = posts;
      await saveScan(scan);
      openScan(scan.id, ctx);
    }
  });
  const numOrNull = (v) => (v === "" ? null : Number(v));
  // Inputs are in the display currency: re-base this scan's paid/sold amounts to it before editing.
  const rebase = () => {
    if ((scan.currency || "USD") === cur()) return;
    scan.paid = round2(sv(scan, "paid"));
    scan.soldFor = round2(sv(scan, "soldFor"));
    scan.currency = cur();
  };
  body.querySelector('[data-act="paid"]').addEventListener("change", (e) => {
    rebase();
    scan.paid = numOrNull(e.target.value);
    save();
    syncSold(scan, amounts());
  });
  body.querySelector('[data-act="notes"]').addEventListener("change", (e) => { scan.notes = e.target.value.trim(); save(); });
  body.querySelector('[data-act="status"]')?.addEventListener("change", (e) => { scan.status = e.target.value; save(); });
  body.querySelector('[data-act="soldFor"]')?.addEventListener("change", (e) => {
    rebase();
    scan.soldFor = numOrNull(e.target.value);
    if (scan.soldFor != null) {
      scan.status = "sold";
      body.querySelector('[data-act="status"]').value = "sold";
      const a = amounts();
      if (a.paid == null || a.sold > a.paid) confetti();
    }
    save();
    syncSold(scan, amounts());
  });
  body.querySelector('[data-act="inv-add"]')?.addEventListener("click", async () => {
    await addToInventory(scan);
    openScan(scan.id, ctx);
  });
  body.querySelector('[data-act="delete-inv"]')?.addEventListener("click", async () => {
    if (!confirm("Delete this item from your inventory? It stays in your scan history.")) return;
    await removeFromInventory(scan);
    closeModal();
  });
  body.querySelector('[data-act="delete-hist"]')?.addEventListener("click", async () => {
    const msg = inInventory(scan)
      ? "Delete this scan from history? It stays in your inventory."
      : "Delete this scan from history?";
    if (!confirm(msg)) return;
    await removeFromHistory(scan);
    closeModal();
  });
}

// History and inventory are separate lists over the same records:
// a record is only erased once it's in neither.
async function removeFromInventory(scan) {
  scan.inInventory = false;
  scan.status = "considering";
  if (scan.hiddenFromHistory) await deleteScan(scan.id);
  else await saveScan(scan);
  updateFeedRow(scan);
  refreshLists();
}

async function removeFromHistory(scan) {
  if (inInventory(scan)) {
    scan.inInventory = true;
    scan.hiddenFromHistory = true;
    await saveScan(scan);
  } else {
    await deleteScan(scan.id);
  }
  const job = jobs.get(scan.id);
  if (job) { job.el.remove(); jobs.delete(scan.id); }
  refreshLists();
}

const historyScans = async () => (await listScans()).filter((s) => !s.hiddenFromHistory);

async function addToInventory(scan) {
  scan.inInventory = true;
  if (!["bought", "listed", "sold"].includes(scan.status)) scan.status = "bought";
  await saveScan(scan);
  refreshLists();
  updateFeedRow(scan);
}

function updateFeedRow(scan) {
  const job = jobs.get(scan.id);
  if (job?.scan) { job.scan = scan; renderDone(job); }
}

function closeModal() {
  $("modal").hidden = true;
  document.body.classList.remove("no-scroll");
}
$("modal-close").addEventListener("click", closeModal);
$("modal").addEventListener("click", (e) => { if (e.target === $("modal")) closeModal(); });

function bindRows(container, onClick = openScan) {
  container.querySelectorAll(".feed-row[data-id]").forEach((el) => el.addEventListener("click", () => onClick(el.dataset.id)));
}

// ---------- history ----------
async function renderHistory() {
  const q = $("history-search").value.trim().toLowerCase();
  const scans = await historyScans();
  const filtered = q
    ? scans.filter((s) => `${s.result.item_name} ${s.result.brand} ${s.result.model} ${s.notes}`.toLowerCase().includes(q))
    : scans;
  $("history-list").innerHTML = filtered.length
    ? filtered.map((s) => itemRow(s, { mode: "history" })).join("")
    : `<p class="muted center">${scans.length ? "No matches." : "No scans yet. Tap Scan n' Sell to start!"}</p>`;
  bindRows($("history-list"));
}
$("history-search").addEventListener("input", renderHistory);

$("export-btn").addEventListener("click", async () => {
  const scans = await historyScans();
  const cols = ["date", "item", "brand", "model", "flip_rating", "verdict", "return_multiple", "msrp", "ebay_avg_sold", "fb_avg_price", "max_buy_price_display_currency", "price_currency", "barcode", "paid", "sold_for", "paid_currency", "in_inventory", "status", "notes"];
  const rows = scans.map((s) => {
    const r = s.result;
    const f = flipOf(s);
    return [new Date(s.createdAt).toISOString(), r.item_name, r.brand, r.model, f.rating, f.verdict, f.multiple == null ? "" : f.multiple === Infinity ? "free" : f.multiple.toFixed(2), r.msrp, r.ebay_avg_sold, r.fb_avg_price, f.maxBuy == null ? "" : round2(f.maxBuy), r.currency || "USD", r.barcode || "", s.paid, s.soldFor, s.currency || "USD", inInventory(s) ? "yes" : "no", inInventory(s) ? statusLabel(s.status) : "", s.notes];
  });
  const csv = [cols, ...rows].map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `binflip-history-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- inventory ----------
let invFilter = "all";
document.querySelectorAll("#inv-filters .chip").forEach((chip) =>
  chip.addEventListener("click", () => {
    invFilter = chip.dataset.filter;
    document.querySelectorAll("#inv-filters .chip").forEach((c) => c.classList.toggle("active", c === chip));
    renderInventory();
  }),
);

async function renderInventory() {
  const items = (await listScans()).filter(inInventory);
  const unsold = items.filter((s) => s.status !== "sold");
  const sold = items.filter((s) => s.status === "sold");
  let unconverted = 0;
  const v = (n, raw) => { if (n == null && raw != null) unconverted++; return n || 0; };
  const cost = items.reduce((t, s) => t + v(sv(s, "paid"), s.paid), 0);
  const estValue = unsold.reduce((t, s) => t + v(bestResale(s.result), s.result.ebay_avg_sold ?? s.result.fb_avg_price), 0);
  const revenue = sold.reduce((t, s) => t + v(sv(s, "soldFor"), s.soldFor), 0);
  const profit = revenue - sold.reduce((t, s) => t + (sv(s, "paid") || 0), 0);
  $("inv-stats").innerHTML = `
    <div><b>${unsold.length}</b><span>on hand</span></div>
    <div><b>${money(cost)}</b><span>spent</span></div>
    <div><b>${money(estValue)}</b><span>est. value</span></div>
    <div><b class="${profit >= 0 ? "pos" : "neg"}">${money(profit)}</b><span>profit</span></div>
    ${unconverted ? `<p class="estimate-note stats-note">Some amounts couldn't be converted to ${esc(cur())} (exchange rates not loaded) and are left out.</p>` : ""}`;

  const shown = invFilter === "all" ? items : items.filter((s) => s.status === invFilter);
  $("pick-banner").hidden = !pickingFor;
  if (pickingFor) {
    $("pick-banner").innerHTML = `
      <b>Pick a find to share with  ${esc(pickingFor.name)}</b>
      <span class="muted small">${items.length ? "Tap an item below." : "Nothing in your inventory yet: add items you bought from history, or post a photo."}</span>
      <div class="pick-actions">
        <label class="secondary small">${icon("image")} Just a photo<input id="pick-photo" type="file" accept="image/*" hidden /></label>
        <button class="ghost small" data-act="pick-cancel" type="button">Cancel</button>
      </div>`;
    $("pick-photo").addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      endPick(false);
      showView("crew");
      openComposer(f);
    });
    $("pick-banner").querySelector('[data-act="pick-cancel"]').addEventListener("click", () => endPick(true));
  }
  $("inv-list").innerHTML = shown.length
    ? shown.map((s) => itemRow(s, { mode: "inventory" })).join("")
    : `<p class="muted center">${items.length ? "Nothing here." : "Your inventory is empty. Add items you bought from your scan history."}</p>`;
  bindRows($("inv-list"), (id) => (pickingFor ? postFind(id) : openScan(id, "inventory")));
}

// "+ Post a find" in the crew feed: choose the find from your inventory.
let pickingFor = null;
function pickFind(lobby) {
  pickingFor = lobby;
  showView("inventory");
}
function endPick(backToCrew) {
  pickingFor = null;
  $("pick-banner").hidden = true;
  if (backToCrew) showView("crew");
  else if (currentView === "inventory") renderInventory();
}
async function postFind(id) {
  const scan = await getScan(id);
  if (!scan) return;
  const posts = await shareScan(scan, flipOf(scan), { paid: round2(sv(scan, "paid")), sold: round2(sv(scan, "soldFor")) });
  if (!posts) return; // cancelled: stay in pick mode
  scan.posts = posts;
  await saveScan(scan);
  endPick(true);
}

$("inv-add-btn").addEventListener("click", openInventoryPicker);

async function openInventoryPicker() {
  const candidates = (await historyScans()).filter((s) => !inInventory(s));
  const body = $("modal-body");
  body.innerHTML = `
    <div class="card">
      <h3>Add to inventory</h3>
      <p class="muted small">Tap the items you bought.</p>
      <input id="picker-search" type="search" placeholder="Search history…" />
      <div id="picker-list" class="history-list picker"></div>
    </div>`;
  const draw = () => {
    const q = $("picker-search").value.trim().toLowerCase();
    const list = q ? candidates.filter((s) => `${s.result.item_name} ${s.result.brand} ${s.notes}`.toLowerCase().includes(q)) : candidates;
    $("picker-list").innerHTML = list.length
      ? list.map((s) => itemRow(s, { mode: "history" })).join("")
      : `<p class="muted center">${candidates.length ? "No matches." : "Everything in your history is already in inventory."}</p>`;
    bindRows($("picker-list"), async (id) => {
      const scan = candidates.find((s) => s.id === id);
      await addToInventory(scan);
      candidates.splice(candidates.indexOf(scan), 1);
      draw();
      toast(`Added “${scan.result.item_name}”`);
    });
  };
  $("picker-search").addEventListener("input", draw);
  draw();
  $("modal").hidden = false;
  document.body.classList.add("no-scroll");
}

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 1800);
}

// ---------- settings ----------
$("key-input").value = settings.key;
$("location-input").value = settings.location;
$("currency-select").innerHTML = CURRENCIES.map(([c, n]) => `<option value="${c}">${c} — ${n}</option>`).join("");
$("currency-select").value = cur();
document.querySelector(`input[name="engine"][value="${settings.engine}"]`).checked = true;
function syncEngineFields() {
  const claude = document.querySelector('input[name="engine"]:checked').value === "claude";
  $("claude-fields").hidden = !claude;
}
document.querySelectorAll('input[name="engine"]').forEach((r) => r.addEventListener("change", syncEngineFields));
syncEngineFields();
// Discord-style: every change saves on its own.
const ENGINE_NAMES = { gemini: "Gemini", cloudflare: "Cloudflare AI", claude: "Claude" };
function settingsSummary() {
  $("set-ai-value").textContent = ENGINE_NAMES[settings.engine] || "";
  $("set-region-value").textContent = cur();
}
document.querySelectorAll('input[name="engine"]').forEach((r) =>
  r.addEventListener("change", () => {
    settings.engine = r.value;
    syncEngineFields();
    settingsSummary();
    toast(`${ENGINE_NAMES[r.value]} selected`);
  }),
);
$("key-input").addEventListener("change", () => { settings.key = $("key-input").value.trim(); toast("Key saved"); });
;document.querySelector(`input[name="basis"][value="${settings.basis}"]`).checked = true;
document.querySelectorAll('input[name="basis"]').forEach((r) =>
  r.addEventListener("change", () => {
    settings.basis = r.value;
    toast(r.value === "local" ? "Rating by local Facebook value" : "Rating by best of eBay or Facebook");
    rerenderAll();
  }),
);
$("location-input").addEventListener("change", () => { settings.location = $("location-input").value.trim(); toast("Area saved"); });
$("currency-select").addEventListener("change", async () => {
  await changeCurrency($("currency-select").value);
  settingsSummary();
  toast(`Prices now in ${cur()}`);
});
settingsSummary();

// Settings sections: the list, or one page at a time with a back button in the header.
let settingsPage = null;
function openSettingsPage(page) {
  if (page === "character") return openArmory();
  settingsPage = page;
  $("set-home").hidden = Boolean(page);
  document.querySelectorAll(".set-page").forEach((el) => (el.hidden = el.dataset.page !== page));
  setTitle();
  if (page === "market") renderMarketStatus();
  window.scrollTo(0, 0);
}
document.querySelectorAll(".set-row[data-page]").forEach((b) => b.addEventListener("click", () => openSettingsPage(b.dataset.page)));
$("clear-history").addEventListener("click", async () => {
  if (!confirm("Delete ALL scan history? Items in your inventory are kept. This can't be undone.")) return;
  for (const s of await listScans()) await removeFromHistory(s);
  refreshLists();
});

async function changeCurrency(code) {
  const old = cur();
  await loadRates();
  // Carry the remembered bin price over to the new currency (rounded to a whole unit).
  const converted = convert(settings.binPrice, old, code);
  if (converted != null) settings.binPrice = Math.round(converted);
  settings.currency = code;
  $("bin-price").value = settings.binPrice;
  $("bin-symbol").textContent = currencySymbol(code);
  $("bin-code").textContent = code;
  rerenderAll();
}

function rerenderAll() {
  for (const job of jobs.values()) if (job.scan) renderDone(job);
  refreshLists();
}

// Fetch exchange rates in the background (cached 12h), then refresh anything already on screen.
loadRates().then(rerenderAll);

async function renderMarketStatus() {
  const el = $("market-status");
  el.innerHTML = `<div class="ms-row"><span class="dot on"></span><div><b>Barcode lookup: on (free)</b><div class="muted small">Barcodes in your photos are read automatically: UPC/EAN (including Chinese 690–699 codes), Amazon FNSKU / ASIN / LPN stickers, carton codes and QR codes. Retail barcodes are looked up for the exact product and store prices; Amazon stickers point the AI at the Amazon listing.</div></div></div>
    <div class="ms-row" id="ebay-status"><span class="spinner"></span><div class="muted small">Checking live eBay prices</div></div>`;
  const enabled = await marketStatus();
  const box = $("ebay-status");
  if (!box) return;
  if (enabled) {
    box.innerHTML = `<span class="dot on"></span><div><b>Live eBay prices: connected</b><div class="muted small">Every scan also shows what the item is listed for on eBay right now, by condition.</div></div>`;
  } else if (enabled === false) {
    box.innerHTML = `<span class="dot"></span><div><b>Live eBay prices: not connected</b><div class="muted small">Optional and free: create an eBay developer account at developer.ebay.com, then add your production
      <b>App ID</b> and <b>Cert ID</b> as secrets named <code>EBAY_CLIENT_ID</code> and <code>EBAY_CLIENT_SECRET</code> in Cloudflare
      (your Worker, then Settings, then Variables and Secrets). It switches on automatically.</div></div>`;
  } else {
    box.innerHTML = `<span class="dot"></span><div class="muted small">Live eBay status is only available on the deployed site.</div>`;
  }
}

// ---------- accounts + crew ----------
hydrateIcons();
lockBottomBar();
setTitle();
// Fetch the barcode reader in the background so the first barcode scan is instant.
setTimeout(() => (window.requestIdleCallback || setTimeout)(() => warmBarcodeReader()), 2500);
initSocial({
  cur,
  toast,
  showView,
  resize,
  loadImage,
  pickFind,
  onSignedIn: () => renderSocialView(currentView),
  // Scans follow the account: upload this phone's, download the ones made on other devices.
  onAccount: (user, token) => {
    setSyncAccount(user, token, () => refreshLists());
    refreshLists();
  },
});

// iPhone home-screen apps sometimes get a viewport that stops short of the
// screen's bottom edge, so a bottom:0 bar floats above it. Measure that gap
// and let CSS push the bar down onto the real edge.
function lockBottomBar() {
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  if (!standalone) return;
  const measure = () => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return; // keyboard open: leave it
    const landscape = matchMedia("(orientation: landscape)").matches;
    const screenH = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    const gap = Math.round(screenH - window.innerHeight);
    document.documentElement.style.setProperty("--gap", `${gap > 0 && gap <= 60 ? gap : 0}px`);
  };
  measure();
  addEventListener("resize", measure);
  addEventListener("orientationchange", () => setTimeout(measure, 300));
  addEventListener("pageshow", measure);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && measure());
}
