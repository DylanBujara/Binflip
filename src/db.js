// Tiny IndexedDB wrapper for scan history (photos are large; localStorage would fill up).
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

export const saveScan = (scan) => tx("readwrite", (s) => s.put(scan));
export const deleteScan = (id) => tx("readwrite", (s) => s.delete(id));
export const clearScans = () => tx("readwrite", (s) => s.clear());
export const getScan = (id) => tx("readonly", (s) => s.get(id));
export async function listScans() {
  const all = await tx("readonly", (s) => s.getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
