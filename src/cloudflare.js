// Free engine: sends the photo to this site's own /api/analyze (Cloudflare Workers AI).

/** Combine several photos into one image (the model takes a single image). */
export async function combine(images, maxSide = 1280) {
  if (images.length === 1) return shrink(images[0].dataUrl, maxSide);
  const imgs = await Promise.all(images.map(async (p) => {
    const img = new Image();
    img.src = p.dataUrl;
    await img.decode();
    return img;
  }));
  const cols = 2;
  const rows = Math.ceil(imgs.length / cols);
  const cell = Math.floor(maxSide / cols);
  const canvas = document.createElement("canvas");
  canvas.width = cell * cols;
  canvas.height = cell * rows;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  imgs.forEach((img, i) => {
    const s = Math.min(cell / img.naturalWidth, cell / img.naturalHeight);
    const w = img.naturalWidth * s;
    const h = img.naturalHeight * s;
    const x = (i % cols) * cell + (cell - w) / 2;
    const y = Math.floor(i / cols) * cell + (cell - h) / 2;
    ctx.drawImage(img, x, y, w, h);
  });
  return canvas.toDataURL("image/jpeg", 0.85);
}

async function shrink(dataUrl, maxSide) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  if (s === 1) return dataUrl;
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

export async function analyzeWithCloudflare({ images, paidPrice, notes, location, passcode, onStatus = () => {} }) {
  onStatus("Identifying item…");
  const image = await combine(images);
  const timer = setTimeout(() => onStatus("Estimating prices…"), 4000);
  let res;
  try {
    res = await fetch("./api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json", ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) },
      body: JSON.stringify({ image, paidPrice, notes, location }),
    });
  } catch {
    throw new Error("Network problem — check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(
      res.status === 404 || res.status === 405
        ? "The free AI only works on the deployed Cloudflare site (not the local preview)."
        : `Server error (${res.status}).`,
    );
  }
  if (!res.ok) throw new Error(data?.error || `Server error (${res.status}).`);
  return data;
}
