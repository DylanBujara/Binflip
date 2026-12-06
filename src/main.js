import "./style.css";
import { analyzeWithCloudflare } from "./cloudflare.js";
import { saveScan, listScans, deleteScan, clearScans, getScan } from "./db.js";

const $ = (id) => document.getElementById(id);
const EBAY_FEE = 0.136; // approx. final value fee + per-order fee for most categories
const DEFAULT_BIN_PRICE = 20;

const settings = {
  get key() { return localStorage.getItem("binflip.key") || ""; },
  set key(v) { localStorage.setItem("binflip.key", v); },
  get location() { return localStorage.getItem("binflip.location") || ""; },
  set location(v) { localStorage.setItem("binflip.location", v); },
  get engine() { return localStorage.getItem("binflip.engine") || "cloudflare"; },
  set engine(v) { localStorage.setItem("binflip.engine", v); },
  get passcode() { return localStorage.getItem("binflip.passcode") || ""; },
  set passcode(v) { localStorage.setItem("binflip.passcode", v); },
  get binPrice() {
    const v = localStorage.getItem("binflip.binPrice");
    return v === null || v === "" || isNaN(Number(v)) ? DEFAULT_BIN_PRICE : Number(v);
  },
  set binPrice(v) { localStorage.setItem("binflip.binPrice", String(v)); },
};

// Inventory statuses ("bought" is shown as "In stock").
const INV_STATUSES = [["bought", "In stock"], ["listed", "Listed"], ["sold", "Sold"]];
const statusLabel = (s) => (INV_STATUSES.find(([v]) => v === s) || [, s])[1];
// Older history records used status alone to mean inventory.
const inInventory = (s) => s.inInventory ?? ["bought", "listed", "sold"].includes(s.status);

// ---------- helpers ----------
const money = (n) => (n == null || isNaN(n) ? "—" : `$${Number(n).toFixed(n >= 100 ? 0 : 2)}`);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ratingOf = (r) => Number(r?.flip_rating) || 0;
const fmtRating = (n) => n.toFixed(n % 1 ? 1 : 0);
function ratingClass(r) {
  if (r >= 7) return "good";
  if (r >= 4.5) return "ok";
  return "bad";
}
const bestResale = (r) => r.ebay_avg_sold ?? r.fb_avg_price ?? null;

// ---------- navigation ----------
let currentView = "scan";
document.querySelectorAll(".tab").forEach((btn) =>
  btn.addEventListener("click", () => {
    // Already on the scan screen? Then the big Scan n' Sell button opens the camera straight away.
    if (btn.dataset.view === "scan" && currentView === "scan") $("camera-input").click();
    else showView(btn.dataset.view);
  }),
);
$("settings-btn").addEventListener("click", () => showView(currentView === "settings" ? "scan" : "settings"));

function showView(name) {
  currentView = name;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  if (name === "history") renderHistory();
  if (name === "inventory") renderInventory();
  window.scrollTo(0, 0);
}
function refreshLists() {
  if (currentView === "history") renderHistory();
  if (currentView === "inventory") renderInventory();
}

// ---------- bin price (remembered, default $20) ----------
$("bin-price").value = settings.binPrice;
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

// ---------- scanning (several can run at once) ----------
const jobs = new Map(); // id -> { photos, thumb, paid, el, scan? }

function startScan(photos) {
  const id = crypto.randomUUID();
  const job = {
    id,
    photos,
    thumb: resize(photos[0].img, 360, 0.7),
    paid: settings.binPrice,
    el: document.createElement("div"),
  };
  job.el.className = "feed-item";
  jobs.set(id, job);
  $("scan-feed").prepend(job.el);
  runJob(job);
}

async function runJob(job) {
  renderPending(job, "Identifying item…");
  const engine = settings.engine;
  try {
    if (engine === "claude" && !settings.key) {
      throw new Error("Add your Anthropic API key in Settings, or switch to the free Cloudflare engine.");
    }
    const common = {
      images: job.photos,
      paidPrice: job.paid,
      notes: "",
      location: settings.location,
      onStatus: (s) => renderPending(job, s),
    };
    let result;
    if (engine === "claude") {
      const { analyzeItem } = await import("./analyze.js"); // loaded only when needed
      result = await analyzeItem({ ...common, apiKey: settings.key });
      result.engine = "claude";
    } else {
      result = await analyzeWithCloudflare({ ...common, passcode: settings.passcode });
    }
    const scan = {
      id: job.id,
      createdAt: Date.now(),
      paid: job.paid,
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
        <div class="muted small">Bin price ${money(job.paid)}</div>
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
  const rating = ratingOf(r);
  const cls = ratingClass(rating);
  let line2;
  let line3;
  if (mode === "inventory") {
    line2 = `Cost ${money(s.paid)} · Est. ${money(bestResale(r))}${s.soldFor != null ? ` · Sold ${money(s.soldFor)}` : ""}`;
    line3 = `<span class="status-chip st-${esc(s.status)}">${esc(statusLabel(s.status))}</span>`;
  } else {
    line2 = `MSRP ${money(r.msrp)} · eBay ${money(r.ebay_avg_sold)} · FB ${money(r.fb_avg_price)}`;
    line3 = `<span class="verdict ${cls}">${esc(r.verdict || "")}</span>${s.paid != null ? ` · paid ${money(s.paid)}` : ""}${
      mode === "history" ? ` · ${new Date(s.createdAt).toLocaleDateString()}` : ""
    }${inInventory(s) ? ` · 📦` : ""}`;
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
function profitRows(r, paid) {
  if (paid == null) return "";
  const rows = [];
  if (r.ebay_avg_sold != null) {
    const net = r.ebay_avg_sold * (1 - EBAY_FEE) - paid;
    rows.push(`<div class="profit ${net >= 0 ? "pos" : "neg"}"><span>eBay profit (after ~13.6% fees, before shipping)</span><b>${money(net)}</b></div>`);
  }
  if (r.fb_avg_price != null) {
    const net = r.fb_avg_price - paid;
    rows.push(`<div class="profit ${net >= 0 ? "pos" : "neg"}"><span>FB Marketplace profit (local, no fees)</span><b>${money(net)}</b></div>`);
  }
  return rows.join("");
}
const range = (lo, hi) => (lo == null && hi == null ? "" : `<div class="range">${money(lo)} – ${money(hi)}</div>`);

function renderResult(scan) {
  const r = scan.result;
  const rating = ratingOf(r);
  const cls = ratingClass(rating);
  const q = encodeURIComponent(r.ebay_search_query || r.item_name);
  const conf = Math.round((Number(r.identification_confidence) || 0) * 100);
  const inv = inInventory(scan);

  return `
  <article class="card result">
    <img class="modal-photo" src="${scan.photo || scan.thumb}" alt="">
    <div class="result-head">
      <div class="gauge ${cls}">
        <div class="gauge-num">${fmtRating(rating)}</div>
        <div class="gauge-sub">/10</div>
      </div>
      <div class="result-title">
        <div class="verdict ${cls}">${esc(r.verdict || "")}</div>
        <h3>${esc(r.item_name)}</h3>
        <div class="muted small">${esc([r.brand, r.model, r.category].filter(Boolean).join(" · "))}</div>
        <div class="muted small">ID confidence ${conf}% · ${esc(r.condition_assumed || "")}</div>
      </div>
    </div>

    <div class="prices">
      <div class="price-box"><div class="label">MSRP</div><div class="value">${money(r.msrp)}</div><div class="note">${esc(r.msrp_source || "")}</div></div>
      <div class="price-box"><div class="label">eBay sold avg</div><div class="value">${money(r.ebay_avg_sold)}</div>${range(r.ebay_low, r.ebay_high)}<div class="note">${esc(r.ebay_note || "")}</div></div>
      <div class="price-box"><div class="label">FB Marketplace avg</div><div class="value">${money(r.fb_avg_price)}</div>${range(r.fb_low, r.fb_high)}<div class="note">${esc(r.fb_note || "")}</div></div>
    </div>

    <div class="kv">
      <div><span>Max buy price</span><b>${money(r.max_buy_price)}</b></div>
      <div><span>List it at</span><b>${money(r.recommended_list_price)}</b></div>
      <div><span>Best place to sell</span><b>${esc(r.best_platform || "—")}</b></div>
      <div><span>Sells</span><b>${esc(r.sell_speed || "—")}</b></div>
    </div>
    ${profitRows(r, scan.paid)}

    ${r.reasons?.length ? `<h4>Why</h4><ul>${r.reasons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${r.tips?.length ? `<h4>Tips</h4><ul>${r.tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${r.better_photo_hint ? `<p class="hint">📸 ${esc(r.better_photo_hint)}</p>` : ""}
    ${r.engine === "cloudflare" ? `<p class="estimate-note">ⓘ Prices are AI estimates (Cloudflare free AI, no live search). Tap “eBay sold listings” to confirm before buying.</p>` : ""}

    <div class="links">
      <a href="https://www.ebay.com/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1" target="_blank" rel="noopener">eBay sold listings ↗</a>
      <a href="https://www.facebook.com/marketplace/search/?query=${q}" target="_blank" rel="noopener">FB Marketplace ↗</a>
    </div>
    ${r.sources?.length ? `<details class="sources"><summary>Sources (${r.sources.length})</summary><ul>${r.sources
      .map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join("")}</ul></details>` : ""}

    <div class="edit-grid">
      <label class="field"><span>Paid $</span>
        <input data-act="paid" type="number" inputmode="decimal" step="0.01" min="0" value="${scan.paid ?? ""}" placeholder="—" /></label>
      ${inv ? `
      <label class="field"><span>Status</span>
        <select data-act="status">${INV_STATUSES.map(([v, l]) => `<option value="${v}" ${scan.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="field"><span>Sold for $</span>
        <input data-act="soldFor" type="number" inputmode="decimal" step="0.01" min="0" value="${scan.soldFor ?? ""}" placeholder="—" /></label>` : ""}
    </div>
    <label class="field"><span>Notes</span>
      <input data-act="notes" type="text" value="${esc(scan.notes || "")}" placeholder="condition, model #, where it's stored…" /></label>

    ${inv
      ? `<button class="secondary full" data-act="inv-remove" type="button">Remove from inventory</button>`
      : `<button class="primary full" data-act="inv-add" type="button">📦 Add to inventory</button>`}
    <div class="modal-foot">
      <span class="muted small">${new Date(scan.createdAt).toLocaleString()}</span>
      <button class="ghost small danger-text" data-act="delete" type="button">Delete scan</button>
    </div>
  </article>`;
}

async function openScan(id) {
  const scan = await getScan(id);
  if (!scan) return;
  if (scan.inInventory === undefined) scan.inInventory = inInventory(scan);
  const body = $("modal-body");
  body.innerHTML = renderResult(scan);
  $("modal").hidden = false;
  document.body.classList.add("no-scroll");

  const save = async () => { await saveScan(scan); refreshLists(); updateFeedRow(scan); };
  const numOrNull = (v) => (v === "" ? null : Number(v));
  body.querySelector('[data-act="paid"]').addEventListener("change", (e) => { scan.paid = numOrNull(e.target.value); save(); });
  body.querySelector('[data-act="notes"]').addEventListener("change", (e) => { scan.notes = e.target.value.trim(); save(); });
  body.querySelector('[data-act="status"]')?.addEventListener("change", (e) => { scan.status = e.target.value; save(); });
  body.querySelector('[data-act="soldFor"]')?.addEventListener("change", (e) => {
    scan.soldFor = numOrNull(e.target.value);
    if (scan.soldFor != null) {
      scan.status = "sold";
      body.querySelector('[data-act="status"]').value = "sold";
    }
    save();
  });
  body.querySelector('[data-act="inv-add"]')?.addEventListener("click", async () => {
    await addToInventory(scan);
    openScan(scan.id);
  });
  body.querySelector('[data-act="inv-remove"]')?.addEventListener("click", async () => {
    scan.inInventory = false;
    scan.status = "considering";
    await save();
    openScan(scan.id);
  });
  body.querySelector('[data-act="delete"]').addEventListener("click", async () => {
    if (!confirm("Delete this scan?")) return;
    await deleteScan(scan.id);
    const job = jobs.get(scan.id);
    if (job) { job.el.remove(); jobs.delete(scan.id); }
    closeModal();
    refreshLists();
  });
}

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
  const scans = await listScans();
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
  const scans = await listScans();
  const cols = ["date", "item", "brand", "model", "flip_rating", "verdict", "msrp", "ebay_avg_sold", "fb_avg_price", "max_buy_price", "paid", "in_inventory", "status", "sold_for", "notes"];
  const rows = scans.map((s) => {
    const r = s.result;
    return [new Date(s.createdAt).toISOString(), r.item_name, r.brand, r.model, r.flip_rating, r.verdict, r.msrp, r.ebay_avg_sold, r.fb_avg_price, r.max_buy_price, s.paid, inInventory(s) ? "yes" : "no", inInventory(s) ? statusLabel(s.status) : "", s.soldFor, s.notes];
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
  const cost = items.reduce((t, s) => t + (s.paid || 0), 0);
  const estValue = unsold.reduce((t, s) => t + (bestResale(s.result) || 0), 0);
  const revenue = sold.reduce((t, s) => t + (s.soldFor || 0), 0);
  const profit = revenue - sold.reduce((t, s) => t + (s.paid || 0), 0);
  $("inv-stats").innerHTML = `
    <div><b>${unsold.length}</b><span>on hand</span></div>
    <div><b>${money(cost)}</b><span>spent</span></div>
    <div><b>${money(estValue)}</b><span>est. value</span></div>
    <div><b class="${profit >= 0 ? "pos" : "neg"}">${money(profit)}</b><span>profit</span></div>`;

  const shown = invFilter === "all" ? items : items.filter((s) => s.status === invFilter);
  $("inv-list").innerHTML = shown.length
    ? shown.map((s) => itemRow(s, { mode: "inventory" })).join("")
    : `<p class="muted center">${items.length ? "Nothing here." : "Your inventory is empty. Add items you bought from your scan history."}</p>`;
  bindRows($("inv-list"));
}

$("inv-add-btn").addEventListener("click", openInventoryPicker);

async function openInventoryPicker() {
  const candidates = (await listScans()).filter((s) => !inInventory(s));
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
$("passcode-input").value = settings.passcode;
document.querySelector(`input[name="engine"][value="${settings.engine}"]`).checked = true;
function syncEngineFields() {
  const claude = document.querySelector('input[name="engine"]:checked').value === "claude";
  $("claude-fields").hidden = !claude;
  $("cloudflare-fields").hidden = claude;
}
document.querySelectorAll('input[name="engine"]').forEach((r) => r.addEventListener("change", syncEngineFields));
syncEngineFields();
$("save-settings").addEventListener("click", () => {
  settings.engine = document.querySelector('input[name="engine"]:checked').value;
  settings.key = $("key-input").value.trim();
  settings.passcode = $("passcode-input").value.trim();
  settings.location = $("location-input").value.trim();
  $("settings-saved").hidden = false;
  setTimeout(() => ($("settings-saved").hidden = true), 1500);
});
$("clear-history").addEventListener("click", async () => {
  if (!confirm("Delete ALL scan history and inventory? This can't be undone.")) return;
  await clearScans();
  refreshLists();
});
