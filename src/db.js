// Scan history and inventory: stored on the phone in IndexedDB (photos are large; localStorage would
// fill up) and synced to the signed-in account, so every device signed into it sees the same scans.
//
// Sync rules:
// - Every local change stamps the scan with updatedAt and is pushed to /api/scans/:id.
// - Each device pulls everything the server stored since its last pull (by server time).
// - The newest change wins. Deletes are pushed as tombstones so other devices remove the scan too.
// - Photos upload once (shrunk to ~1024px); other devices fetch a photo when the scan is opened.
// - Scans made while signed out belong to whoever signs in next; another account's synced scans
//   on a shared device stay hidden.
const DB_NAME = "binflip";
const STORE = "scans";

let dbPromise;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const result = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
        t.onerror = () => reject(t.error);
      }),
  );
}

const rawPut = (scan) => tx("readwrite", (s) => s.put(scan));
const rawDelete = (id) => tx("readwrite", (s) => s.delete(id));
const rawAll = () => tx("readonly", (s) => s.getAll());
export const getScan = (id) => tx("readonly", (s) => s.get(id));

// ---------- account ----------
const sync = { userId: null, token: "", timer: null, running: null, again: false, pushTimer: null, onChange: () => {} };
const mine = (scan) => !scan.owner || scan.owner === sync.userId;

// ---------- public API (same as before, plus sync) ----------
export async function saveScan(scan) {
  scan.updatedAt = Math.max(Date.now(), (scan.updatedAt || 0) + 1);
  await rawPut(scan);
  schedulePush();
}

export async function deleteScan(id) {
  await rawDelete(id);
  const dead = tombstones();
  dead.push({ id, at: Date.now() });
  localStorage.setItem("binflip.sync.deleted", JSON.stringify(dead.slice(-2000)));
  schedulePush();
}

export const clearScans = () => tx("readwrite", (s) => s.clear());

export async function listScans() {
  const all = (await rawAll()).filter(mine);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

/** Full photo for a scan made on another device (lists use the small thumbnail). */
export async function fetchPhoto(id) {
  const scan = await getScan(id);
  if (!scan || scan.photo || !scan.photoRemote || !sync.token) return scan?.photo || null;
  const res = await api(`scans/${encodeURIComponent(id)}/photo`).catch(() => null);
  if (!res?.photo) return null;
  const fresh = (await getScan(id)) || scan;
  fresh.photo = res.photo;
  fresh.photoSynced = true;
  await rawPut(fresh);
  return res.photo;
}

/** Called when someone signs in (user) or out (null). */
export function setSyncAccount(user, token, onChange) {
  const changed = user?.id !== sync.userId;
  sync.userId = user?.id || null;
  sync.token = token || "";
  if (onChange) sync.onChange = onChange;
  clearInterval(sync.timer);
  sync.timer = null;
  if (!sync.userId) return;
  sync.timer = setInterval(() => document.visibilityState === "visible" && syncNow(), 45000);
  if (changed) syncNow();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && sync.userId) syncNow();
});
addEventListener("online", () => sync.userId && syncNow());

export function syncNow() {
  if (!sync.userId) return Promise.resolve();
  if (sync.running) {
    sync.again = true;
    return sync.running;
  }
  sync.running = (async () => {
    let changed = false;
    try {
      await pushAll();
      changed = await pullAll();
    } catch (err) {
      console.warn("Scan sync:", err.message || err);
    } finally {
      sync.running = null;
    }
    if (changed) sync.onChange();
    if (sync.again) {
      sync.again = false;
      syncNow();
    }
  })();
  return sync.running;
}

function schedulePush() {
  if (!sync.userId) return;
  clearTimeout(sync.pushTimer);
  sync.pushTimer = setTimeout(syncNow, 1200);
}

// ---------- internals ----------
function tombstones() {
  try {
    return JSON.parse(localStorage.getItem("binflip.sync.deleted") || "[]");
  } catch {
    return [];
  }
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`./api/${path}`, {
    method,
    headers: { authorization: `Bearer ${sync.token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Sync failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Fields that only make sense on this device.
const LOCAL_ONLY = ["photo", "thumb", "owner", "syncedAt", "photoSynced", "photoRemote", "updatedAt"];

/** Shrink a photo for upload (the server keeps a ~1024px copy). */
function shrink(dataUrl, max = 1024, quality = 0.75) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function pushAll() {
  const me = sync.userId;
  for (const scan of await rawAll()) {
    if (sync.userId !== me) return; // signed out mid-way
    if (!mine(scan)) continue;
    if (!scan.updatedAt) scan.updatedAt = scan.createdAt || Date.now(); // made before sync existed
    if (scan.owner === me && scan.syncedAt === scan.updatedAt && (scan.photoSynced || !scan.photo)) continue;
    const data = Object.fromEntries(Object.entries(scan).filter(([k]) => !LOCAL_ONLY.includes(k)));
    const body = { data, updated_at: scan.updatedAt, thumb: scan.thumb || null };
    const sendPhoto = scan.photo && !scan.photoSynced;
    if (sendPhoto) body.photo = await shrink(scan.photo);
    try {
      await api(`scans/${encodeURIComponent(scan.id)}`, { method: "PUT", body });
    } catch (err) {
      if (err.status === 401) return;
      if (err.status === 413 && sendPhoto) {
        // Photo still too big: sync the scan without it.
        delete body.photo;
        await api(`scans/${encodeURIComponent(scan.id)}`, { method: "PUT", body });
      } else throw err;
    }
    // Save the sync marks without touching updatedAt (unless the scan changed while uploading).
    const now = await getScan(scan.id);
    if (!now) continue;
    now.owner = me;
    if (now.updatedAt == null || now.updatedAt === scan.updatedAt) {
      now.updatedAt = scan.updatedAt;
      now.syncedAt = scan.updatedAt;
    }
    if (sendPhoto && body.photo) now.photoSynced = true;
    if (sendPhoto && !body.photo) now.photoSynced = true; // too big to sync: don't retry forever
    await rawPut(now);
  }
  const dead = tombstones();
  const left = [];
  for (const d of dead) {
    try {
      await api(`scans/${encodeURIComponent(d.id)}?updated_at=${d.at}`, { method: "DELETE" });
    } catch (err) {
      if (err.status !== 400) left.push(d);
    }
  }
  localStorage.setItem("binflip.sync.deleted", JSON.stringify(left));
}

async function pullAll() {
  const me = sync.userId;
  const key = `binflip.sync.cursor.${me}`;
  let cursor = Number(localStorage.getItem(key)) || 0;
  let changed = false;
  for (let page = 0; page < 200; page++) {
    const res = await api(`scans?since=${cursor}`);
    if (sync.userId !== me) return changed;
    for (const row of res.scans) {
      const local = await getScan(row.id);
      if (local && !mine(local)) continue;
      if (row.deleted) {
        if (local && (local.updatedAt || 0) <= row.updated_at) {
          await rawDelete(row.id);
          changed = true;
        }
        continue;
      }
      if (!local || (local.updatedAt || 0) < row.updated_at) {
        await rawPut({
          ...row.data,
          id: row.id,
          thumb: row.thumb || local?.thumb || "",
          photo: local?.photo || null,
          photoSynced: local?.photo ? Boolean(local.photoSynced) : row.has_photo,
          photoRemote: row.has_photo,
          owner: me,
          updatedAt: row.updated_at,
          syncedAt: row.updated_at,
        });
        changed = true;
      } else if (local.updatedAt === row.updated_at && !local.owner) {
        await rawPut({ ...local, owner: me, syncedAt: row.updated_at });
      }
    }
    const next = res.cursor;
    localStorage.setItem(key, String(next));
    if (!res.more || next === cursor) break;
    cursor = next;
  }
  return changed;
}
