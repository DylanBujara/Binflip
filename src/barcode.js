// Finds a barcode in a photo. Uses the phone's built-in reader when it has one (Android Chrome),
// otherwise a bundled WebAssembly reader (iPhone Safari, desktop). Loaded lazily.
//
// Reads retail codes (UPC / EAN, including Chinese 690-699 EANs) and the other codes liquidation
// stock carries, which are often the only code on imported goods:
//   Amazon FNSKU stickers (X00..., Code 128), ASIN labels (B0...), Amazon returns LPN stickers,
//   ITF-14 carton codes, GS1-128 and QR / Data Matrix codes.

const FORMATS = ["upc_a", "ean_13", "upc_e", "ean_8", "code_128", "itf", "code_39", "code_93", "qr_code", "data_matrix"];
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

/** A GTIN of any length → the shortest retail form (UPC-A 12 or EAN-13), or null if invalid. */
function retailGtin(digits) {
  let code = digits;
  if (code.length === 14) {
    if (!checksumOk(code)) return null;
    // ITF-14 / GS1-128 carton code: drop the packaging indicator and recompute the check digit.
    const body = code.slice(1, 13);
    const sum = body.split("").map(Number).reverse().reduce((t, n, i) => t + n * (i % 2 === 0 ? 3 : 1), 0);
    code = body + ((10 - (sum % 10)) % 10);
  }
  if (code.length === 13 && code.startsWith("0")) code = code.slice(1); // EAN-13 of a US UPC-A
  if (![8, 12, 13].includes(code.length) || !checksumOk(code)) return null;
  return code;
}

/** What kind of code this is: gtin (UPC/EAN), fnsku / asin / lpn (Amazon labels), url, or label. */
export function codeKind(code) {
  const c = String(code || "");
  if (/^\d{8,14}$/.test(c)) return "gtin";
  if (/^X0[0-9A-Z]{8}$/.test(c)) return "fnsku";
  if (/^B0[0-9A-Z]{8}$/.test(c)) return "asin";
  if (/^LPN[0-9A-Z]{6,}$/.test(c)) return "lpn";
  if (/^https?:\/\//i.test(c)) return "url";
  return c ? "label" : null;
}
// Lower = more useful for identifying and pricing the item.
const PRIORITY = { gtin: 0, asin: 1, fnsku: 2, label: 3, url: 4, lpn: 5 };

function normalize(raw, format) {
  const text = String(raw || "").replace(/[\x00-\x1f]/g, "").trim();
  if (["upc_a", "ean_13", "upc_e", "ean_8", "itf"].includes(format) || !format) {
    let code = text.replace(/\D/g, "");
    if (format === "upc_e" && code.length === 8) code = upcEtoA(code);
    return retailGtin(code);
  }
  // GS1-128 / GS1 Data Matrix: "(01)" + 14-digit GTIN, with or without the brackets.
  const gs1 = /^(?:\]C1|\]d2)?\(?01\)?(\d{14})/.exec(text);
  if (gs1) return retailGtin(gs1[1]);
  if (format === "qr_code" || format === "data_matrix") {
    if (/^\d{12,14}$/.test(text)) return retailGtin(text);
    return text.length >= 4 && text.length <= 300 ? text : null;
  }
  // Code 128 / 39 / 93 labels (Amazon FNSKU, ASIN, LPN, part numbers).
  const label = text.toUpperCase().replace(/\s+/g, "");
  if (/^\d{12,14}$/.test(label)) return retailGtin(label) || null;
  return /^[0-9A-Z.\-_/]{6,40}$/.test(label) ? label : null;
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

async function readOne(detector, source) {
  const found = await detector.detect(source);
  let best = null;
  for (const b of found) {
    const code = normalize(b.rawValue, b.format);
    if (code && (!best || PRIORITY[codeKind(code)] < PRIORITY[codeKind(best)])) best = code;
  }
  return best;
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
          // Full-length retail codes and Amazon labels have built-in checks; accept them straight away.
          if (code.length >= 12 || ["fnsku", "asin", "lpn"].includes(codeKind(code))) return code;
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

export const _test = { normalize, checksumOk, upcEtoA, retailGtin };
