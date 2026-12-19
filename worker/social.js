// Accounts, crews (lobbies), the crew feed, reactions, comments, leaderboard stats and meetups.
// Data lives in Cloudflare D1 (binding "DB"). All money is stored in USD; the app converts for display.
import { SCHEMA } from "./schema.js";
import { GEAR, SLOTS, RACES, levelInfo } from "../shared/gear.js";

const DAY = 86400000;
const SESSION_DAYS = 90;
const REACTIONS = ["🔥", "🤑", "😂", "💀", "🗑️", "👑"];
const MEETUP_KINDS = ["garage", "binstore", "thrift", "pallet", "other"];
const AVATARS = ["🦝", "🐀", "🦅", "🐺", "🦈", "🐉", "🤠", "👺", "🧙", "🥷", "🦖", "🐸", "🦊", "🐻", "🤖", "👑"];

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const now = () => Date.now();
const uid = () => crypto.randomUUID();
const clean = (s, max) => String(s ?? "").trim().slice(0, max);
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
async function hashPassword(password, saltB64) {
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return b64(bits);
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Email (lower-cased) or phone number (digits, +country code) → the sign-in key. */
export function normalizeIdent(raw) {
  const s = String(raw || "").trim();
  if (s.includes("@")) {
    const email = s.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 200 ? email : null;
  }
  let digits = s.replace(/[\s().-]/g, "");
  if (!/^\+?\d{7,15}$/.test(digits)) return null;
  if (!digits.startsWith("+")) digits = digits.length === 10 ? `+1${digits}` : `+${digits}`; // 10 digits = US/Canada
  return digits;
}

/** A data:image/jpeg URL no bigger than maxBytes, or null. */
function image(v, maxBytes) {
  if (v == null || v === "") return null;
  const s = String(v);
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) fail(400, "Bad image.");
  if (s.length > maxBytes) fail(413, "Image too big.");
  return s;
}

// Columns added after launch: ALTER fails harmlessly when the column already exists.
const MIGRATIONS = [
  "ALTER TABLE users ADD COLUMN gear TEXT",
  "ALTER TABLE users ADD COLUMN xp INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE posts ADD COLUMN edited_at INTEGER",
  "ALTER TABLE comments ADD COLUMN edited_at INTEGER",
];
let schemaReady = null;
async function ensureSchema(db) {
  schemaReady ||= db
    .batch(SCHEMA.split(";").map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)))
    .then(() => Promise.all(MIGRATIONS.map((m) => db.prepare(m).run().catch(() => null))))
    .catch((err) => {
      schemaReady = null;
      throw err;
    });
  return schemaReady;
}

// ---------- sessions ----------
export async function currentUser(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || !env.DB) return null;
  await ensureSchema(env.DB);
  const row = await env.DB.prepare(
    "SELECT u.id, u.name, u.avatar, u.ident, u.gear, u.xp, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
  )
    .bind(await sha256(token))
    .first();
  if (!row || row.expires_at < now()) return null;
  return { id: row.id, name: row.name, avatar: row.avatar, ident: row.ident, gear: row.gear, xp: row.xp, tokenHash: await sha256(token) };
}

async function newSession(env, userId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]);
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), userId, now(), now() + SESSION_DAYS * DAY)
    .run();
  return token;
}

async function tooManyAttempts(env, keys) {
  const since = now() - 15 * 60000;
  for (const [key, limit] of keys) {
    const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND ts > ?").bind(key, since).first();
    if (r.n >= limit) return true;
  }
  return false;
}
async function recordAttempt(env, keys) {
  await env.DB.batch(keys.map(([key]) => env.DB.prepare("INSERT INTO login_attempts (key, ts) VALUES (?, ?)").bind(key, now())));
  // keep the table small
  await env.DB.prepare("DELETE FROM login_attempts WHERE ts < ?").bind(now() - DAY).run();
}

// ---------- auth ----------
async function signup(req, env) {
  const body = await req.json();
  const ident = normalizeIdent(body.ident);
  if (!ident) fail(400, "Enter a valid email or phone number.");
  const name = clean(body.name, 24);
  if (name.length < 2) fail(400, "Pick a name with at least 2 characters.");
  const password = String(body.password || "");
  if (password.length < 8) fail(400, "Password needs at least 8 characters.");
  if (env.APP_PASSCODE && String(body.invite || "").trim() !== env.APP_PASSCODE) fail(403, "Wrong invite code.");
  const ip = req.headers.get("cf-connecting-ip") || "?";
  if (await tooManyAttempts(env, [[`signup:${ip}`, 10]])) fail(429, "Too many sign-ups from here. Try again in 15 minutes.");
  await recordAttempt(env, [[`signup:${ip}`]]);
  const exists = await env.DB.prepare("SELECT 1 FROM users WHERE ident = ?").bind(ident).first();
  if (exists) fail(409, "An account with that email or phone already exists. Sign in instead.");
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const user = { id: uid(), name, avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)] };
  await env.DB.prepare("INSERT INTO users (id, ident, name, avatar, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(user.id, ident, name, user.avatar, await hashPassword(password, salt), salt, now())
    .run();
  return json({ token: await newSession(env, user.id), user: { ...user, ident } });
}

async function login(req, env) {
  const body = await req.json();
  const ident = normalizeIdent(body.ident);
  if (!ident) fail(400, "Enter a valid email or phone number.");
  const ip = req.headers.get("cf-connecting-ip") || "?";
  const keys = [[`login:${ident}`, 10], [`loginip:${ip}`, 30]];
  if (await tooManyAttempts(env, keys)) fail(429, "Too many tries. Wait 15 minutes and try again.");
  const u = await env.DB.prepare("SELECT * FROM users WHERE ident = ?").bind(ident).first();
  const ok = u && safeEqual(await hashPassword(String(body.password || ""), u.pw_salt), u.pw_hash);
  if (!ok) {
    await recordAttempt(env, keys);
    fail(401, "Wrong email/phone or password.");
  }
  return json({ token: await newSession(env, u.id), user: { id: u.id, name: u.name, avatar: u.avatar, ident: u.ident } });
}

// Guests get a real (password-less) account so scans, the AI and crews all work.
// Their sign-in key is "guest:<uuid>", which normalizeIdent never produces, so nobody can log into one.
const isGuest = (ident) => String(ident || "").startsWith("guest:");
const publicIdent = (ident) => (isGuest(ident) ? null : ident);

async function guest(req, env) {
  const body = await req.json().catch(() => ({}));
  if (env.APP_PASSCODE && String(body.invite || "").trim() !== env.APP_PASSCODE) fail(403, "Wrong invite code.");
  const ip = req.headers.get("cf-connecting-ip") || "?";
  if (await tooManyAttempts(env, [[`guest:${ip}`, 10]])) fail(429, "Too many guest sign-ins from here. Try again in 15 minutes.");
  await recordAttempt(env, [[`guest:${ip}`]]);
  const user = { id: uid(), name: `Guest ${Math.floor(1000 + Math.random() * 9000)}`, avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)] };
  await env.DB.prepare("INSERT INTO users (id, ident, name, avatar, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, '', '', ?)")
    .bind(user.id, `guest:${user.id}`, user.name, user.avatar, now())
    .run();
  return json({ token: await newSession(env, user.id), user: { ...user, ident: null, guest: true } });
}

/** Turn a guest into a full account, keeping everything they've done. */
async function upgrade(req, user, env) {
  if (!isGuest(user.ident)) fail(400, "You already have an account.");
  const body = await req.json();
  const ident = normalizeIdent(body.ident);
  if (!ident) fail(400, "Enter a valid email or phone number.");
  const password = String(body.password || "");
  if (password.length < 8) fail(400, "Password needs at least 8 characters.");
  const name = body.name != null && clean(body.name, 24).length >= 2 ? clean(body.name, 24) : user.name;
  const exists = await env.DB.prepare("SELECT 1 FROM users WHERE ident = ?").bind(ident).first();
  if (exists) fail(409, "An account with that email or phone already exists.");
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  await env.DB.prepare("UPDATE users SET ident = ?, name = ?, pw_hash = ?, pw_salt = ? WHERE id = ?")
    .bind(ident, name, await hashPassword(password, salt), salt, user.id)
    .run();
  return json({ ok: true });
}

// ---------- profile + XP ----------
const xpFrom = (s) =>
  Math.max(0, Math.round(s.pulls * 10 + s.photos * 5 + s.sales * 25 + Math.max(0, s.banked) + s.reactions * 2 + s.comments + s.meetups * 15));

async function lifetime(env, userId) {
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a).first();
  const [p, r, c, m] = await Promise.all([
    q(
      `SELECT COUNT(DISTINCT CASE WHEN kind='pull' THEN COALESCE(scan_id, id) END) AS pulls,
              SUM(kind='photo') AS photos,
              SUM(kind='text') AS texts,
              COUNT(DISTINCT CASE WHEN sold_usd IS NOT NULL THEN COALESCE(scan_id, id) END) AS sales,
              SUM(CASE WHEN sold_usd IS NOT NULL THEN sold_usd - COALESCE(paid_usd, 0) END) AS banked
       FROM posts WHERE user_id = ?`,
      userId,
    ),
    q("SELECT COUNT(*) AS n FROM reactions x JOIN posts p ON p.id = x.post_id WHERE p.user_id = ? AND x.user_id <> ?", userId, userId),
    q("SELECT COUNT(*) AS n FROM comments WHERE user_id = ?", userId),
    q("SELECT COUNT(*) AS n FROM rsvps r JOIN meetups m ON m.id = r.meetup_id WHERE r.user_id = ? AND r.status = 'going' AND m.starts_at < ?", userId, now()),
  ]);
  const s = {
    pulls: p.pulls || 0,
    photos: p.photos || 0,
    sales: p.sales || 0,
    banked: p.banked || 0,
    reactions: r.n || 0,
    comments: (c.n || 0) + (p.texts || 0), // a chat message earns what a comment does
    meetups: m.n || 0,
  };
  return { ...s, xp: xpFrom(s) };
}

async function me(user, env) {
  const { results: lobbies } = await env.DB.prepare(
    `SELECT l.id, l.name, l.code, l.owner_id,
            (SELECT COUNT(*) FROM members WHERE lobby_id = l.id) AS member_count,
            (SELECT MAX(t) FROM (
               SELECT MAX(created_at) AS t FROM posts WHERE lobby_id = l.id AND user_id <> ?1
               UNION ALL SELECT MAX(c.created_at) FROM comments c JOIN posts p ON p.id = c.post_id WHERE p.lobby_id = l.id AND c.user_id <> ?1
               UNION ALL SELECT MAX(created_at) FROM meetups WHERE lobby_id = l.id AND user_id <> ?1
             )) AS activity_at
     FROM members mb JOIN lobbies l ON l.id = mb.lobby_id WHERE mb.user_id = ?1 ORDER BY mb.joined_at`,
  )
    .bind(user.id)
    .all();
  const stats = await lifetime(env, user.id);
  // Cache XP on the user so friends see your level and gear.
  if (stats.xp !== user.xp) await env.DB.prepare("UPDATE users SET xp = ? WHERE id = ?").bind(stats.xp, user.id).run();
  return json({ user: { id: user.id, name: user.name, avatar: user.avatar, ident: publicIdent(user.ident), guest: isGuest(user.ident), gear: parseGear(user.gear), xp: stats.xp }, stats, lobbies });
}

async function updateMe(req, user, env) {
  const body = await req.json();
  const name = body.name != null ? clean(body.name, 24) : user.name;
  if (name.length < 2) fail(400, "Pick a name with at least 2 characters.");
  const avatar = body.avatar != null ? (AVATARS.includes(body.avatar) ? body.avatar : fail(400, "Pick an avatar from the list.")) : user.avatar;
  let gear = user.gear;
  if (body.gear != null) {
    const { lvl } = levelInfo((await lifetime(env, user.id)).xp);
    const picked = {};
    for (const [slot] of SLOTS) {
      const id = body.gear[slot];
      if (id == null) continue;
      const item = GEAR[slot].find((g) => g[0] === id);
      if (!item) fail(400, "Unknown gear.");
      if (item[2] > lvl) fail(403, `${item[1]} unlocks at level ${item[2]}.`);
      picked[slot] = id;
    }
    if (body.gear.race != null) {
      if (!RACES.some(([r]) => r === body.gear.race)) fail(400, "Unknown race.");
      picked.race = body.gear.race;
    }
    if (body.gear.tone != null) {
      if (![0, 1, 2, 3].includes(body.gear.tone)) fail(400, "Unknown look.");
      picked.tone = body.gear.tone;
    }
    gear = JSON.stringify(picked);
  }
  await env.DB.prepare("UPDATE users SET name = ?, avatar = ?, gear = ? WHERE id = ?").bind(name, avatar, gear, user.id).run();
  return json({ ok: true });
}

function parseGear(g) {
  try { return g ? JSON.parse(g) : null; } catch { return null; }
}

// ---------- lobbies ----------
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");

async function requireMember(env, lobbyId, userId) {
  const row = await env.DB.prepare("SELECT 1 FROM members WHERE lobby_id = ? AND user_id = ?").bind(lobbyId, userId).first();
  if (!row) fail(403, "You're not in that crew.");
}

async function createLobby(req, user, env) {
  const name = clean((await req.json()).name, 40);
  if (name.length < 2) fail(400, "Give your crew a name.");
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM lobbies WHERE owner_id = ?").bind(user.id).first();
  if (count.n >= 10) fail(400, "You can own up to 10 crews.");
  const lobby = { id: uid(), name, code: newCode() };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO lobbies (id, name, code, owner_id, created_at) VALUES (?, ?, ?, ?, ?)").bind(lobby.id, name, lobby.code, user.id, now()),
    env.DB.prepare("INSERT INTO members (lobby_id, user_id, joined_at) VALUES (?, ?, ?)").bind(lobby.id, user.id, now()),
  ]);
  return json({ lobby });
}

async function joinLobby(req, user, env) {
  const code = clean((await req.json()).code, 12).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const ip = req.headers.get("cf-connecting-ip") || "?";
  if (await tooManyAttempts(env, [[`join:${user.id}`, 20], [`joinip:${ip}`, 40]])) fail(429, "Too many tries. Wait a bit.");
  const lobby = await env.DB.prepare("SELECT id, name, code FROM lobbies WHERE code = ?").bind(code).first();
  if (!lobby) {
    await recordAttempt(env, [[`join:${user.id}`], [`joinip:${ip}`]]);
    fail(404, "No crew with that code.");
  }
  const size = await env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE lobby_id = ?").bind(lobby.id).first();
  if (size.n >= 100) fail(400, "That crew is full (100 max).");
  await env.DB.prepare("INSERT OR IGNORE INTO members (lobby_id, user_id, joined_at) VALUES (?, ?, ?)").bind(lobby.id, user.id, now()).run();
  return json({ lobby });
}

async function leaveLobby(lobbyId, user, env) {
  await env.DB.prepare("DELETE FROM members WHERE lobby_id = ? AND user_id = ?").bind(lobbyId, user.id).run();
  return json({ ok: true });
}

// ---------- feed ----------
const POST_COLS =
  "p.id, p.lobby_id, p.user_id, p.kind, p.scan_id, p.caption, p.item_name, p.thumb, p.paid_usd, p.value_usd, p.sold_usd, p.sold_at, p.rating, p.multiple, p.created_at, p.edited_at, u.name AS user_name, u.avatar AS user_avatar, u.gear AS user_gear, u.xp AS user_xp";

async function decoratePosts(env, posts, userId) {
  if (!posts.length) return posts;
  const ids = posts.map((p) => p.id);
  const marks = ids.map(() => "?").join(",");
  const [{ results: rx }, { results: cc }] = await Promise.all([
    env.DB.prepare(`SELECT post_id, emoji, COUNT(*) AS n, SUM(user_id = ?) AS mine FROM reactions WHERE post_id IN (${marks}) GROUP BY post_id, emoji`)
      .bind(userId, ...ids)
      .all(),
    env.DB.prepare(`SELECT post_id, COUNT(*) AS n FROM comments WHERE post_id IN (${marks}) GROUP BY post_id`).bind(...ids).all(),
  ]);
  for (const p of posts) {
    p.reactions = Object.fromEntries(rx.filter((r) => r.post_id === p.id).map((r) => [r.emoji, { n: r.n, mine: Boolean(r.mine) }]));
    p.comment_count = cc.find((c) => c.post_id === p.id)?.n || 0;
  }
  return posts;
}

async function feed(url, lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const before = num(url.searchParams.get("before")) || now() + DAY;
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLS} FROM posts p JOIN users u ON u.id = p.user_id WHERE p.lobby_id = ? AND p.created_at < ? ORDER BY p.created_at DESC LIMIT 20`,
  )
    .bind(lobbyId, before)
    .all();
  return json({ posts: await decoratePosts(env, results, user.id) });
}

async function createPost(req, lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const b = await req.json();
  const kind = ["pull", "photo", "text"].includes(b.kind) ? b.kind : "photo";
  // Chat messages and finds have separate hourly limits.
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND created_at > ? AND kind ${kind === "text" ? "=" : "<>"} 'text'`)
    .bind(user.id, now() - 3600000)
    .first();
  if (kind === "text" && recent.n >= 120) fail(429, "Slow down! Max 120 messages an hour.");
  if (kind !== "text" && recent.n >= 60) fail(429, "Slow down! Max 60 posts an hour.");
  const scanId = b.scan_id ? clean(b.scan_id, 64) : null;
  if (scanId) {
    const dup = await env.DB.prepare("SELECT id FROM posts WHERE lobby_id = ? AND user_id = ? AND scan_id = ?").bind(lobbyId, user.id, scanId).first();
    if (dup) fail(409, "Already posted to this crew.");
  }
  const post = {
    id: uid(),
    lobby_id: lobbyId,
    user_id: user.id,
    kind,
    scan_id: scanId,
    caption: clean(b.caption, 280) || null,
    item_name: clean(b.item_name, 120) || null,
    thumb: image(b.thumb, 120_000),
    image: image(b.image, 700_000),
    paid_usd: num(b.paid_usd),
    value_usd: num(b.value_usd),
    sold_usd: num(b.sold_usd),
    sold_at: num(b.sold_usd) != null ? num(b.sold_at) || now() : null,
    rating: num(b.rating),
    multiple: num(b.multiple),
    created_at: now(),
  };
  if (kind === "photo" && !post.image) fail(400, "Add a photo.");
  if (kind === "text") {
    if (!post.caption) fail(400, "Type a message.");
    Object.assign(post, { scan_id: null, item_name: null, thumb: null, image: null, paid_usd: null, value_usd: null, sold_usd: null, sold_at: null, rating: null, multiple: null });
  }
  const cols = Object.keys(post);
  await env.DB.prepare(`INSERT INTO posts (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
    .bind(...cols.map((c) => post[c]))
    .run();
  return json({ post: { ...post, image: undefined, user_name: user.name, user_avatar: user.avatar, user_gear: user.gear, user_xp: user.xp, reactions: {}, comment_count: 0 } });
}

async function ownPost(env, postId, userId) {
  const p = await env.DB.prepare("SELECT id, user_id, lobby_id, kind, sold_usd, sold_at FROM posts WHERE id = ?").bind(postId).first();
  if (!p) fail(404, "Post not found.");
  if (p.user_id !== userId) fail(403, "That's not your post.");
  return p;
}

async function updatePost(req, postId, user, env) {
  const p = await ownPost(env, postId, user.id);
  const b = await req.json();
  // Only the fields sent are changed: a caption edit leaves the sale alone, and vice versa.
  const sets = [];
  const vals = [];
  if ("sold_usd" in b) {
    const sold = num(b.sold_usd);
    sets.push("sold_usd = ?", "sold_at = ?");
    vals.push(sold, sold == null ? null : p.sold_usd != null ? p.sold_at : num(b.sold_at) || now());
  }
  if ("paid_usd" in b && num(b.paid_usd) != null) {
    sets.push("paid_usd = ?");
    vals.push(num(b.paid_usd));
  }
  let edited = false;
  if ("caption" in b) {
    sets.push("caption = ?");
    vals.push(clean(b.caption, 280) || null);
    if (p.kind === "text" && !clean(b.caption, 280)) fail(400, "A message can't be empty.");
    edited = true;
  }
  if ("item_name" in b && p.kind === "pull") {
    const name = clean(b.item_name, 120);
    if (!name) fail(400, "The item needs a name.");
    sets.push("item_name = ?");
    vals.push(name);
    edited = true;
  }
  if (edited) {
    sets.push("edited_at = ?");
    vals.push(now());
  }
  if (!sets.length) return json({ ok: true });
  await env.DB.prepare(`UPDATE posts SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, postId).run();
  return json({ ok: true, edited_at: edited ? vals[vals.length - 1] : undefined });
}

async function deletePost(postId, user, env) {
  await ownPost(env, postId, user.id);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reactions WHERE post_id = ?").bind(postId),
    env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(postId),
    env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(postId),
  ]);
  return json({ ok: true });
}

async function postLobby(env, postId, userId) {
  const p = await env.DB.prepare("SELECT lobby_id FROM posts WHERE id = ?").bind(postId).first();
  if (!p) fail(404, "Post not found.");
  await requireMember(env, p.lobby_id, userId);
  return p.lobby_id;
}

async function getPost(postId, user, env) {
  await postLobby(env, postId, user.id);
  const row = await env.DB.prepare(`SELECT ${POST_COLS}, p.image FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`).bind(postId).first();
  const [post] = await decoratePosts(env, [row], user.id);
  return json({ post, comments: await commentsFor(env, "post_id", postId) });
}

async function react(req, postId, user, env) {
  await postLobby(env, postId, user.id);
  const emoji = (await req.json()).emoji;
  if (!REACTIONS.includes(emoji)) fail(400, "Unknown reaction.");
  const had = await env.DB.prepare("SELECT 1 FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?").bind(postId, user.id, emoji).first();
  if (had) await env.DB.prepare("DELETE FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?").bind(postId, user.id, emoji).run();
  else await env.DB.prepare("INSERT INTO reactions (post_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)").bind(postId, user.id, emoji, now()).run();
  return json({ on: !had });
}

// ---------- comments (on posts and meetups) ----------
async function commentsFor(env, col, id) {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.user_id, c.body, c.created_at, c.edited_at, u.name AS user_name, u.avatar AS user_avatar, u.gear AS user_gear, u.xp AS user_xp
     FROM comments c JOIN users u ON u.id = c.user_id WHERE c.${col} = ? ORDER BY c.created_at LIMIT 300`,
  )
    .bind(id)
    .all();
  return results;
}

async function addComment(req, col, targetId, user, env) {
  const body = clean((await req.json()).body, 500);
  if (!body) fail(400, "Say something!");
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE user_id = ? AND created_at > ?").bind(user.id, now() - 60000).first();
  if (recent.n >= 15) fail(429, "Easy on the trash talk. Wait a minute.");
  const c = { id: uid(), user_id: user.id, body, created_at: now(), user_name: user.name, user_avatar: user.avatar, user_gear: user.gear, user_xp: user.xp };
  await env.DB.prepare(`INSERT INTO comments (id, ${col}, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)`).bind(c.id, targetId, user.id, body, c.created_at).run();
  return json({ comment: c });
}

async function editComment(req, commentId, user, env) {
  const body = clean((await req.json()).body, 500);
  if (!body) fail(400, "Say something!");
  const t = now();
  const r = await env.DB.prepare("UPDATE comments SET body = ?, edited_at = ? WHERE id = ? AND user_id = ?").bind(body, t, commentId, user.id).run();
  if (!r.meta.changes) fail(404, "Comment not found.");
  return json({ ok: true, body, edited_at: t });
}

async function deleteComment(commentId, user, env) {
  const r = await env.DB.prepare("DELETE FROM comments WHERE id = ? AND user_id = ?").bind(commentId, user.id).run();
  if (!r.meta.changes) fail(404, "Comment not found.");
  return json({ ok: true });
}

// ---------- stats (leaderboard + awards) ----------
async function stats(url, lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const since = num(url.searchParams.get("since")) ?? 0;
  const until = num(url.searchParams.get("until")) ?? now() + DAY;
  const all = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then((r) => r.results);
  const [members, posts, reactions, comments, rsvps] = await Promise.all([
    all("SELECT u.id, u.name, u.avatar, u.gear, u.xp FROM members m JOIN users u ON u.id = m.user_id WHERE m.lobby_id = ?", lobbyId),
    all(
      `SELECT ${POST_COLS} FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.lobby_id = ? AND ((p.created_at >= ? AND p.created_at < ?) OR (p.sold_at >= ? AND p.sold_at < ?))`,
      lobbyId, since, until, since, until,
    ),
    all(
      `SELECT x.post_id, x.user_id AS reactor, p.user_id AS owner FROM reactions x JOIN posts p ON p.id = x.post_id
       WHERE p.lobby_id = ? AND x.created_at >= ? AND x.created_at < ?`,
      lobbyId, since, until,
    ),
    all(
      `SELECT c.user_id FROM comments c LEFT JOIN posts p ON p.id = c.post_id LEFT JOIN meetups m ON m.id = c.meetup_id
       WHERE (p.lobby_id = ?1 OR m.lobby_id = ?1) AND c.created_at >= ?2 AND c.created_at < ?3`,
      lobbyId, since, until,
    ),
    all(
      `SELECT r.user_id FROM rsvps r JOIN meetups m ON m.id = r.meetup_id
       WHERE m.lobby_id = ? AND r.status = 'going' AND m.starts_at >= ? AND m.starts_at < ? AND m.starts_at < ?`,
      lobbyId, since, until, now(),
    ),
  ]);
  const inWin = (t) => t != null && t >= since && t < until;
  const rows = members.map((m) => {
    const mine = posts.filter((p) => p.user_id === m.id);
    const created = mine.filter((p) => inWin(p.created_at));
    const pulls = created.filter((p) => p.kind === "pull");
    const sold = mine.filter((p) => inWin(p.sold_at) && p.sold_usd != null);
    const profits = sold.map((p) => p.sold_usd - (p.paid_usd || 0));
    const s = {
      pulls: pulls.length,
      photos: created.filter((p) => p.kind === "photo").length,
      sales: sold.length,
      banked: profits.reduce((a, b) => a + b, 0),
      potential: pulls.filter((p) => p.sold_usd == null && p.value_usd != null).reduce((a, p) => a + p.value_usd - (p.paid_usd || 0), 0),
      reactions: reactions.filter((r) => r.owner === m.id && r.reactor !== m.id).length,
      comments: comments.filter((c) => c.user_id === m.id).length + created.filter((p) => p.kind === "text").length,
      meetups: rsvps.filter((r) => r.user_id === m.id).length,
      best_multiple: Math.max(0, ...pulls.map((p) => p.multiple || 0)) || null,
      best_rating: pulls.some((p) => p.rating != null) ? Math.max(...pulls.filter((p) => p.rating != null).map((p) => p.rating)) : null,
      worst: profits.length ? Math.min(...profits) : null,
    };
    return { user: m, ...s, xp: xpFrom(s) };
  });
  const pulls = posts.filter((p) => p.kind === "pull" && inWin(p.created_at));
  const profitOf = (p) => (p.sold_usd ?? p.value_usd ?? 0) - (p.paid_usd || 0);
  const best = pulls.filter((p) => p.paid_usd != null).sort((a, b) => profitOf(b) - profitOf(a))[0] || null;
  const hype = {};
  for (const r of reactions) hype[r.post_id] = (hype[r.post_id] || 0) + 1;
  const favId = Object.keys(hype).sort((a, b) => hype[b] - hype[a])[0];
  const fav = posts.find((p) => p.id === favId && inWin(p.created_at)) || null;
  return json({
    since,
    until,
    members: rows,
    best_pull: best ? { ...best, profit_usd: profitOf(best) } : null,
    crowd_favorite: fav ? { ...fav, reaction_count: hype[fav.id] } : null,
  });
}

/** The crew roster: everyone's character (avatar, gear, level). */
async function members(lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const { results } = await env.DB.prepare(
    "SELECT u.id, u.name, u.avatar, u.gear, u.xp, m.joined_at FROM members m JOIN users u ON u.id = m.user_id WHERE m.lobby_id = ? ORDER BY u.xp DESC",
  )
    .bind(lobbyId)
    .all();
  return json({ members: results.map((m) => ({ ...m, gear: parseGear(m.gear), title: levelInfo(m.xp).title })) });
}

/** Every pull's time in a window, for the "buys per week" chart. */
async function trend(url, lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const since = num(url.searchParams.get("since")) ?? now() - 56 * DAY;
  const { results } = await env.DB.prepare(
    "SELECT created_at FROM posts WHERE lobby_id = ? AND kind = 'pull' AND created_at >= ? ORDER BY created_at LIMIT 5000",
  )
    .bind(lobbyId, since)
    .all();
  return json({ buys: results.map((r) => r.created_at) });
}

// ---------- meetups ----------
async function listMeetups(lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const { results: meetups } = await env.DB.prepare(
    `SELECT m.*, u.name AS user_name, u.avatar AS user_avatar, u.gear AS user_gear, u.xp AS user_xp,
            (SELECT COUNT(*) FROM comments WHERE meetup_id = m.id) AS comment_count
     FROM meetups m JOIN users u ON u.id = m.user_id
     WHERE m.lobby_id = ? AND m.starts_at > ? ORDER BY m.starts_at LIMIT 50`,
  )
    .bind(lobbyId, now() - 2 * DAY)
    .all();
  if (meetups.length) {
    const ids = meetups.map((m) => m.id);
    const { results: rs } = await env.DB.prepare(
      `SELECT r.meetup_id, r.status, u.id, u.name, u.avatar, u.gear, u.xp FROM rsvps r JOIN users u ON u.id = r.user_id WHERE r.meetup_id IN (${ids.map(() => "?").join(",")})`,
    )
      .bind(...ids)
      .all();
    for (const m of meetups) {
      m.rsvps = rs.filter((r) => r.meetup_id === m.id).map(({ status, id, name, avatar, gear, xp }) => ({ status, id, name, avatar, gear, xp }));
    }
  }
  return json({ meetups });
}

async function createMeetup(req, lobbyId, user, env) {
  await requireMember(env, lobbyId, user.id);
  const b = await req.json();
  const title = clean(b.title, 80);
  if (title.length < 2) fail(400, "Give the hunt a title.");
  const startsAt = num(b.starts_at);
  if (!startsAt || startsAt < now() - DAY || startsAt > now() + 366 * DAY) fail(400, "Pick a date and time.");
  const m = {
    id: uid(),
    lobby_id: lobbyId,
    user_id: user.id,
    title,
    kind: MEETUP_KINDS.includes(b.kind) ? b.kind : "other",
    starts_at: startsAt,
    place: clean(b.place, 160) || null,
    notes: clean(b.notes, 600) || null,
    created_at: now(),
  };
  const cols = Object.keys(m);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO meetups (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).bind(...cols.map((c) => m[c])),
    env.DB.prepare("INSERT INTO rsvps (meetup_id, user_id, status, updated_at) VALUES (?, ?, 'going', ?)").bind(m.id, user.id, now()),
  ]);
  return json({ meetup: m });
}

async function meetupLobby(env, meetupId, userId) {
  const m = await env.DB.prepare("SELECT lobby_id, user_id FROM meetups WHERE id = ?").bind(meetupId).first();
  if (!m) fail(404, "Meetup not found.");
  await requireMember(env, m.lobby_id, userId);
  return m;
}

async function rsvp(req, meetupId, user, env) {
  await meetupLobby(env, meetupId, user.id);
  const status = (await req.json()).status;
  if (!["going", "maybe", "no"].includes(status)) fail(400, "Bad RSVP.");
  await env.DB.prepare(
    "INSERT INTO rsvps (meetup_id, user_id, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(meetup_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at",
  )
    .bind(meetupId, user.id, status, now())
    .run();
  return json({ ok: true });
}

async function deleteMeetup(meetupId, user, env) {
  const m = await meetupLobby(env, meetupId, user.id);
  if (m.user_id !== user.id) fail(403, "Only whoever planned it can cancel it.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rsvps WHERE meetup_id = ?").bind(meetupId),
    env.DB.prepare("DELETE FROM comments WHERE meetup_id = ?").bind(meetupId),
    env.DB.prepare("DELETE FROM meetups WHERE id = ?").bind(meetupId),
  ]);
  return json({ ok: true });
}

// ---------- scan sync (history + inventory on every device signed into the account) ----------
const SCAN_LIMIT = 10000; // per account
const PAGE = 100;

async function pullScans(url, user, env) {
  const since = Number(url.searchParams.get("since")) || 0;
  const { results } = await env.DB.prepare(
    "SELECT id, data, thumb, has_photo, deleted, updated_at, synced_at FROM scans WHERE user_id = ? AND synced_at >= ? ORDER BY synced_at, id LIMIT ?",
  )
    .bind(user.id, since, PAGE + 1)
    .all();
  const more = results.length > PAGE;
  const rows = results.slice(0, PAGE);
  return json({
    scans: rows.map((r) => ({
      id: r.id,
      data: r.deleted ? null : JSON.parse(r.data),
      thumb: r.thumb,
      has_photo: Boolean(r.has_photo),
      deleted: Boolean(r.deleted),
      updated_at: r.updated_at,
      synced_at: r.synced_at,
    })),
    more,
    cursor: rows.length ? rows[rows.length - 1].synced_at : since,
  });
}

async function pushScan(req, id, user, env) {
  if (!/^[\w-]{1,64}$/.test(id)) fail(400, "Bad scan id.");
  const body = await req.json();
  const updatedAt = Number(body.updated_at);
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) fail(400, "Bad timestamp.");
  const data = JSON.stringify(body.data ?? null);
  if (!body.data || typeof body.data !== "object") fail(400, "Missing scan.");
  if (data.length > 200_000) fail(413, "Scan too big.");
  const thumb = image(body.thumb, 120_000);
  const photo = image(body.photo, 1_500_000);
  const existing = await env.DB.prepare("SELECT updated_at, has_photo FROM scans WHERE user_id = ? AND id = ?").bind(user.id, id).first();
  if (!existing) {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM scans WHERE user_id = ?").bind(user.id).first();
    if (n.n >= SCAN_LIMIT) fail(429, "Your account is full. Delete some old scans.");
  }
  // Newest change wins; an older copy from another device is ignored.
  if (existing && existing.updated_at > updatedAt) return json({ ok: true, stale: true });
  const stmts = [
    env.DB.prepare(
      `INSERT INTO scans (user_id, id, data, thumb, has_photo, deleted, updated_at, synced_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT (user_id, id) DO UPDATE SET data = excluded.data, thumb = COALESCE(excluded.thumb, scans.thumb),
         has_photo = MAX(scans.has_photo, excluded.has_photo), deleted = 0, updated_at = excluded.updated_at, synced_at = excluded.synced_at`,
    ).bind(user.id, id, data, thumb, photo ? 1 : 0, updatedAt, now()),
  ];
  if (photo) {
    stmts.push(env.DB.prepare("INSERT INTO scan_photos (user_id, id, photo) VALUES (?, ?, ?) ON CONFLICT (user_id, id) DO UPDATE SET photo = excluded.photo").bind(user.id, id, photo));
  }
  await env.DB.batch(stmts);
  return json({ ok: true });
}

async function removeScan(url, id, user, env) {
  const updatedAt = Number(url.searchParams.get("updated_at")) || now();
  const existing = await env.DB.prepare("SELECT updated_at FROM scans WHERE user_id = ? AND id = ?").bind(user.id, id).first();
  if (existing && existing.updated_at > updatedAt) return json({ ok: true, stale: true });
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO scans (user_id, id, data, thumb, has_photo, deleted, updated_at, synced_at) VALUES (?, ?, '{}', NULL, 0, 1, ?, ?)
       ON CONFLICT (user_id, id) DO UPDATE SET data = '{}', thumb = NULL, has_photo = 0, deleted = 1, updated_at = excluded.updated_at, synced_at = excluded.synced_at`,
    ).bind(user.id, id, updatedAt, now()),
    env.DB.prepare("DELETE FROM scan_photos WHERE user_id = ? AND id = ?").bind(user.id, id),
  ]);
  return json({ ok: true });
}

async function scanPhoto(id, user, env) {
  const row = await env.DB.prepare("SELECT photo FROM scan_photos WHERE user_id = ? AND id = ?").bind(user.id, id).first();
  if (!row) fail(404, "No photo.");
  return json({ photo: row.photo });
}

// ---------- router ----------
export async function handleSocial(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\//, "").split("/").filter(Boolean);
  const method = request.method;
  const route = (m, pattern) => {
    if (m !== method || pattern.length !== path.length) return null;
    const params = [];
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i] === ":") params.push(decodeURIComponent(path[i]));
      else if (pattern[i] !== path[i]) return null;
    }
    return params;
  };
  try {
    if (!env.DB) fail(503, "Accounts aren't set up yet: the Worker needs its D1 database binding (DB).");
    await ensureSchema(env.DB);
    if (route("GET", ["auth", "config"])) return json({ invite_required: Boolean(env.APP_PASSCODE) });
    if (route("POST", ["auth", "signup"])) return await signup(request, env);
    if (route("POST", ["auth", "login"])) return await login(request, env);
    if (route("POST", ["auth", "guest"])) return await guest(request, env);

    const user = await currentUser(request, env);
    if (!user) fail(401, "Please sign in.");
    let p;
    if (route("POST", ["auth", "logout"])) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.tokenHash).run();
      return json({ ok: true });
    }
    if (route("POST", ["auth", "upgrade"])) return await upgrade(request, user, env);
    if (route("GET", ["me"])) return await me(user, env);
    if (route("GET", ["scans"])) return await pullScans(url, user, env);
    if ((p = route("PUT", ["scans", ":"]))) return await pushScan(request, p[0], user, env);
    if ((p = route("DELETE", ["scans", ":"]))) return await removeScan(url, p[0], user, env);
    if ((p = route("GET", ["scans", ":", "photo"]))) return await scanPhoto(p[0], user, env);
    if (route("PATCH", ["me"])) return await updateMe(request, user, env);
    if (route("POST", ["lobbies"])) return await createLobby(request, user, env);
    if (route("POST", ["lobbies", "join"])) return await joinLobby(request, user, env);
    if ((p = route("POST", ["lobbies", ":", "leave"]))) return await leaveLobby(p[0], user, env);
    if ((p = route("GET", ["lobbies", ":", "feed"]))) return await feed(url, p[0], user, env);
    if ((p = route("POST", ["lobbies", ":", "posts"]))) return await createPost(request, p[0], user, env);
    if ((p = route("GET", ["lobbies", ":", "stats"]))) return await stats(url, p[0], user, env);
    if ((p = route("GET", ["lobbies", ":", "members"]))) return await members(p[0], user, env);
    if ((p = route("GET", ["lobbies", ":", "trend"]))) return await trend(url, p[0], user, env);
    if ((p = route("GET", ["lobbies", ":", "meetups"]))) return await listMeetups(p[0], user, env);
    if ((p = route("POST", ["lobbies", ":", "meetups"]))) return await createMeetup(request, p[0], user, env);
    if ((p = route("GET", ["posts", ":"]))) return await getPost(p[0], user, env);
    if ((p = route("PATCH", ["posts", ":"]))) return await updatePost(request, p[0], user, env);
    if ((p = route("DELETE", ["posts", ":"]))) return await deletePost(p[0], user, env);
    if ((p = route("POST", ["posts", ":", "react"]))) return await react(request, p[0], user, env);
    if ((p = route("POST", ["posts", ":", "comments"]))) {
      await postLobby(env, p[0], user.id);
      return await addComment(request, "post_id", p[0], user, env);
    }
    if ((p = route("PATCH", ["comments", ":"]))) return await editComment(request, p[0], user, env);
    if ((p = route("DELETE", ["comments", ":"]))) return await deleteComment(p[0], user, env);
    if ((p = route("GET", ["meetups", ":", "comments"]))) {
      await meetupLobby(env, p[0], user.id);
      return json({ comments: await commentsFor(env, "meetup_id", p[0]) });
    }
    if ((p = route("POST", ["meetups", ":", "comments"]))) {
      await meetupLobby(env, p[0], user.id);
      return await addComment(request, "meetup_id", p[0], user, env);
    }
    if ((p = route("POST", ["meetups", ":", "rsvp"]))) return await rsvp(request, p[0], user, env);
    if ((p = route("DELETE", ["meetups", ":"]))) return await deleteMeetup(p[0], user, env);
    fail(404, "Not found.");
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    if (err instanceof SyntaxError) return json({ error: "Bad request." }, 400);
    console.error(err);
    return json({ error: "Server error. Try again." }, 500);
  }
}

export const SOCIAL_ROUTES = /^\/api\/(auth|me|lobbies|posts|comments|meetups|scans)(\/|$)/;
export { REACTIONS, AVATARS };
