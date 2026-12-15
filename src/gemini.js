// Default engine: Google Gemini with Google Search, via this site's /api/gemini (key stays on the server).
import { combine } from "./cloudflare.js";

export class GeminiUnavailable extends Error {}

export async function analyzeWithGemini({ images, paidPrice, notes, location, currency, passcode, onStatus = () => {} }) {
  onStatus("Preparing photo…");
  const image = await combine(images, 1280);
  onStatus("Searching prices near you…");
  let res;
  try {
    res = await fetch("./api/gemini", {
      method: "POST",
      headers: { "content-type": "application/json", ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) },
      body: JSON.stringify({ image, paidPrice, notes, location, currency }),
    });
  } catch {
    throw new Error("No connection. Check your signal and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 || res.status === 405) throw new GeminiUnavailable("Only works on the deployed site.");
  if (data.code === "gemini_not_configured" || data.code === "gemini_quota") throw new GeminiUnavailable(data.error);
  if (!res.ok) throw new Error(data.error || `Gemini failed (${res.status}).`);
  return data;
}
