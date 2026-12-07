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

/**
 * Look for a barcode in the given images (HTMLImageElement / canvas).
 * Resolves to the code string, or null. Never throws — barcode reading is a bonus.
 */
export async function findBarcode(images, { timeoutMs = 4000 } = {}) {
  const work = (async () => {
    const detector = await getDetector();
    for (const img of images) {
      const found = await detector.detect(img);
      for (const b of found) {
        const code = normalize(b.rawValue, b.format);
        if (code) return code;
      }
    }
    return null;
  })();
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs));
  try {
    return await Promise.race([work, timeout]);
  } catch (err) {
    console.warn("Barcode reader unavailable:", err);
    return null;
  }
}

/** Load the reader ahead of time (the live scanner calls this while the camera starts). */
export const prepareBarcodeReader = () => getDetector();

/** One quick look at a single frame (canvas/video/image). Resolves to a valid code or null. */
export async function detectCode(source) {
  const detector = await getDetector();
  const found = await detector.detect(source);
  for (const b of found) {
    const code = normalize(b.rawValue, b.format);
    if (code) return code;
  }
  return null;
}

export const _test = { normalize, checksumOk, upcEtoA };
