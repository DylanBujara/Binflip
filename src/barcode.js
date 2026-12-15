// Finds a retail barcode (UPC / EAN) in a photo. Uses the phone's built-in reader when it has one
// (Android Chrome), otherwise a bundled WebAssembly reader (iPhone Safari, desktop). Loaded lazily.

const FORMATS = ["upc_a", "ean_13", "upc_e", "ean_8"];
let detectorPromise;

function getDetector() {
  detectorPromise ||= (async () => {
    if ("BarcodeDetector" in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const formats = FORMATS.filter((f) => supported.includes(f));
        if (formats.length) return new window.BarcodeDetector({ formats });
      } catch { /* fall through to the bundled reader */ }
    }
    const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
      import("barcode-detector/ponyfill"),
      import("zxing-wasm/reader/zxing_reader.wasm?url"),
    ]);
    // Serve the .wasm from this site instead of a third-party CDN.
    prepareZXingModule({
      overrides: { locateFile: (path, prefix) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) },
    });
    return new BarcodeDetector({ formats: FORMATS });
  })().catch((err) => {
    detectorPromise = null;
    throw err;
  });
  return detectorPromise;
}

/** Valid GS1 check digit (UPC-A, EAN-13, EAN-8). */
function checksumOk(code) {
  const d = code.split("").map(Number);
  const check = d.pop();
  const sum = d.reverse().reduce((t, n, i) => t + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Expand a UPC-E (8 digits) to UPC-A so lookups work. */
function upcEtoA(e) {
  const [ns, d1, d2, d3, d4, d5, d6, check] = e.split("");
  let body;
  if ("012".includes(d6)) body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === "3") body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === "4") body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${ns}${body}${check}`;
}

function normalize(raw, format) {
  let code = String(raw || "").replace(/\D/g, "");
  if (format === "upc_e" && code.length === 8) code = upcEtoA(code);
  if (code.length === 13 && code.startsWith("0")) code = code.slice(1); // EAN-13 of a US UPC-A
  if (![8, 12, 13].includes(code.length) || !checksumOk(code)) return null;
  return code;
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

async function readOne(detector, source) {
  const found = await detector.detect(source);
  for (const b of found) {
    const code = normalize(b.rawValue, b.format);
    if (code) return code;
  }
  return null;
}

/** Copies of an image: tilted both ways and a 2x centre crop, for barcodes held at an angle or small in the frame. */
function variants(img) {
  const w = img.naturalWidth || img.videoWidth || img.width;
  const h = img.naturalHeight || img.videoHeight || img.height;
  if (!w || !h) return [];
  const scale = Math.min(1, 1600 / Math.max(w, h));
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  const make = (draw, cw = W, ch = H) => {
    const c = document.createElement("canvas");
    c.width = cw;
    c.height = ch;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, cw, ch);
    draw(g);
    return c;
  };
  const tilt = (deg) => {
    const side = Math.round(Math.hypot(W, H));
    return make((g) => {
      g.translate(side / 2, side / 2);
      g.rotate((deg * Math.PI) / 180);
      g.drawImage(img, -W / 2, -H / 2, W, H);
    }, side, side);
  };
  const crop = make((g) => g.drawImage(img, w / 4, h / 4, w / 2, h / 2, 0, 0, W, H));
  return [crop, () => tilt(25), () => tilt(-25), () => tilt(45), () => tilt(-45)];
}

/**
 * Look for a barcode in the given images (HTMLImageElement / canvas).
 * Resolves to the code string, or null. Never throws: barcode reading is a bonus.
 * Loading the reader (first use, slow phone connection) gets its own, longer time limit.
 */
export async function findBarcode(images, { timeoutMs = 6000, tryHarder = true } = {}) {
  try {
    const detector = await withTimeout(getDetector(), 20000);
    if (!detector) return null;
    const start = Date.now();
    const work = (async () => {
      for (const img of images) {
        const code = await readOne(detector, img);
        if (code) return code;
      }
      if (!tryHarder) return null;
      // Reads from tilted/cropped copies are less certain: take a full-length code (12-13 digits),
      // or a short one only when two copies agree (a slice of a tilted UPC can pass as a fake EAN-8).
      const short = new Map();
      for (const img of images) {
        for (const v of variants(img)) {
          if (Date.now() - start > timeoutMs) return null;
          const code = await readOne(detector, typeof v === "function" ? v() : v);
          if (!code) continue;
          if (code.length >= 12) return code;
          short.set(code, (short.get(code) || 0) + 1);
          if (short.get(code) >= 2) return code;
        }
      }
      return null;
    })();
    return await withTimeout(work, timeoutMs);
  } catch (err) {
    console.warn("Barcode reader unavailable:", err);
    return null;
  }
}

/** Start downloading the reader in the background so the first scan doesn't wait for it. */
export const warmBarcodeReader = () => getDetector().catch(() => null);

/** Load the reader ahead of time (the live scanner calls this while the camera starts). */
export const prepareBarcodeReader = () => getDetector();

/** One quick look at a single frame (canvas/video/image). Resolves to a valid code or null. */
export async function detectCode(source) {
  return readOne(await getDetector(), source);
}

export const _test = { normalize, checksumOk, upcEtoA };
