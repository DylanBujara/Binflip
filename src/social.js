// Accounts, crews, the crew channel (chat, pulls, photos, hunts), reactions, threads, leaderboards and awards.
// Talks to the Worker's /api routes (worker/social.js). Money goes to the server in USD and is shown in your currency.
import { convert, formatMoney } from "./currency.js";
import { levelInfo, SLOTS, GEAR, RACES, TONES, resolveGear, unlockedBetween } from "../shared/gear.js";
import { hero, gearIcon, installHeroDefs } from "./hero.js";
import { icon, REACTION_ICONS } from "./icons.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const DAY = 86400000;
export const REACTIONS = ["🔥", "🤑", "😂", "💀", "🗑️", "👑"]; // storage keys only; shown as icons (icons.js)
const TRASH_TALK = ["Overpaid", "Bin goblin behavior", "Teach me sensei", "Return it", "That's a W", "Paying retail?", "I saw it first", "Absolute steal"];
const ROASTS = ["is holding the bag", "needs a bigger bin", "is still paying retail", "got outflipped", "is scanning the floor"];
const POST_TAGS = ["Food find", "Today's haul", "Weirdest find", "Absolute steal", "Line at the door"];
const MEETUP_KINDS = [
  ["binstore", "store", "Bin store opening"],
  ["garage", "home", "Garage sale run"],
  ["thrift", "bag", "Thrift run"],
  ["pallet", "box", "Pallet / liquidation"],
  ["other", "target", "Hunt"],
];

// Set by main.js
let app = { cur: () => "USD", toast: () => {}, showView: () => {}, resize: null, loadImage: null, onSignedIn: () => {} };

const state = {
  token: localStorage.getItem("binflip.token") || "",
  me: null,
  lobbyId: localStorage.getItem("binflip.lobby") || "",
  crewTab: "feed",
  board: { period: "week", metric: "profit" },
  awards: "this",
  feed: [],
  feedDone: false,
};

export const authToken = () => state.token;
export const signedIn = () => Boolean(state.token);

// ---------- API ----------
async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`./api/${path}`, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(state.token ? { authorization: `Bearer ${state.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("No connection. Check your signal and try again.");
  }
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && state.token && !path.startsWith("auth/")) {
    signOut(true);
    throw new Error("Signed out. Please sign in again.");
  }
  if (!res.ok) {
    if (res.status === 404 && !data.error) throw new Error("Accounts only work on the deployed site.");
    throw new Error(data.error || `Something went wrong (${res.status}).`);
  }
  return data;
}

// ---------- money ----------
const toUsd = (v, code) => (v == null ? null : code === "USD" ? v : convert(v, code, "USD"));
const usd = (v) => {
  if (v == null) return "—";
  const c = app.cur();
  const x = convert(v, "USD", c);
  return x == null ? formatMoney(v, "USD") : formatMoney(x, c);
};
const signedUsd = (v) => (v == null ? "—" : `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const fmtX = (m) => (m == null ? "" : m >= 100 ? "100×+" : `${m < 10 ? m.toFixed(1) : Math.round(m)}×`);

// ---------- levels / XP ----------
export { levelInfo };

function renderMeChip() {
  const chip = $("me-chip");
  if (!state.me) {
    chip.hidden = true;
    return;
  }
  const { user, stats } = state.me;
  const L = levelInfo(stats.xp);
  chip.hidden = false;
  chip.innerHTML = `${hero({ ...user, xp: stats.xp }, "chip", { badge: false })}<span class="me-lvl">Lv ${L.lvl}</span><span class="xp-bar"><i style="width:${Math.round((L.into / L.need) * 100)}%"></i></span>`;
  const key = `binflip.level.${user.id}`;
  const prev = Number(localStorage.getItem(key) || 0);
  if (prev && L.lvl > prev) levelUp(L, unlockedBetween(prev, L.lvl));
  localStorage.setItem(key, String(L.lvl));
}

function xpPop(n) {
  if (!n) return;
  const el = document.createElement("div");
  el.className = "xp-pop";
  el.textContent = `+${n} XP`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1400);
}

const PAPER = ["#16a34a", "#23a55a", "#f0b232", "#eb459e", "#ffffff", "#00a8fc"];
export function confetti() {
  const box = document.createElement("div");
  box.className = "confetti";
  for (let i = 0; i < 70; i++) {
    const s = document.createElement("span");
    s.style.background = PAPER[i % PAPER.length];
    s.style.left = `${Math.random() * 100}%`;
    s.style.animationDelay = `${Math.random() * 0.6}s`;
    s.style.animationDuration = `${1.6 + Math.random() * 1.4}s`;
    s.style.width = `${6 + Math.random() * 6}px`;
    s.style.height = `${8 + Math.random() * 8}px`;
    box.append(s);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 3600);
}

function levelUp(L, unlocked = []) {
  confetti();
  const el = document.createElement("div");
  el.className = "level-up";
  el.innerHTML = `<div class="lu-small">LEVEL UP!</div><div class="lu-big">Lv ${L.lvl}</div><div class="lu-title">${esc(L.title)}</div>${unlocked.length ? `<div class="lu-loot">Unlocked: ${unlocked.map(esc).join(" · ")}</div>` : ""}`;
  document.body.append(el);
  if (unlocked.length) setTimeout(() => app.toast("New gear unlocked. Equip it in your Armory."), 2700);
  navigator.vibrate?.([60, 40, 120]);
  setTimeout(() => el.remove(), 2600);
}

// ---------- characters ----------
const postUser = (p) => ({ id: p.user_id, name: p.user_name, avatar: p.user_avatar, gear: p.user_gear, xp: p.user_xp });
/** A tappable character: opens their character card. */
const heroBtn = (u, size = "md") => `<button class="hero-btn" data-hero="${esc(u.id)}" type="button" aria-label="${esc(u.name || "Player")}">${hero(u, size)}</button>`;

async function roster(force = false) {
  const l = lobby();
  if (!l) return [];
  if (!force && state.roster?.lobby === l.id) return state.roster.members;
  const { members } = await api(`lobbies/${l.id}/members`);
  state.roster = { lobby: l.id, members };
  return members;
}

async function openCharacter(userId) {
  let u;
  try {
    u = (await roster()).find((m) => m.id === userId) || (await roster(true)).find((m) => m.id === userId);
  } catch (err) {
    return app.toast(err.message);
  }
  if (!u) return;
  const mine = u.id === state.me?.user.id;
  if (mine) u = { ...u, ...state.me.user, xp: state.me.stats.xp };
  const L = levelInfo(u.xp);
  const g = resolveGear(u.gear, L.lvl);
  openSheet(`<div class="char-card">
    ${hero(u, "xxl")}
    <h3>${esc(u.name)}</h3>
    <div class="char-title">Lv ${L.lvl} ${esc(RACES.find(([r]) => r === g.race)[1])} · ${esc(L.title)}</div>
    <div class="xp-bar big"><i style="width:${Math.round((L.into / L.need) * 100)}%"></i></div>
    <div class="muted small">${u.xp} XP · ${L.need - L.into} XP to Lv ${L.lvl + 1}</div>
    <div class="char-gear">${SLOTS.map(([slot, label]) => {
      const item = GEAR[slot].find((x) => x[0] === g[slot]);
      return `<div class="char-slot">${gearIcon(slot, g[slot])}<div><span class="muted small">${label}</span><b>${esc(item[1])}</b></div></div>`;
    }).join("")}</div>
    ${mine ? `<button class="primary full" data-act="armory" type="button">${icon("sword")} Open the Armory</button>` : ""}
  </div>`);
  $("sheet-body").querySelector('[data-act="armory"]')?.addEventListener("click", openArmory);
}

export function openArmory() {
  if (!state.me) return;
  const me = { ...state.me.user, xp: state.me.stats.xp };
  const L = levelInfo(me.xp);
  const pick = resolveGear(me.gear, L.lvl);
  const draw = () => {
    const scroller = $("sheet");
    const top = scroller.scrollTop;
    requestAnimationFrame(() => (scroller.scrollTop = top));
    $("sheet-body").innerHTML = `<div class="armory">
      <h3>Armory</h3>
      <div class="armory-preview">${hero({ ...me, gear: pick }, "xxl", { badge: false })}<div><b>${esc(me.name)}</b><div class="char-title">Lv ${L.lvl} · ${esc(L.title)}</div>
        <p class="muted small">Level up to unlock heavier weapons and legendary gear. Your crew sees your character everywhere in the Crew tab.</p></div></div>
      <h4>Race</h4>
      <div class="race-grid">${RACES.map(([id, name]) => `<button class="race-btn ${pick.race === id ? "active" : ""}" data-race="${id}" type="button">${hero({ ...me, gear: { ...pick, race: id, tone: pick.race === id ? pick.tone : 0 } }, "lg", { badge: false })}<span>${name}</span></button>`).join("")}</div>
      <h4>${pick.race === "skeleton" ? "Eye fire" : "Skin tone"}</h4>
      <div class="tone-row">${TONES[pick.race].map((c, i) => `<button class="tone ${pick.tone === i ? "active" : ""}" data-tone="${i}" style="background:${c}" type="button" aria-label="Look ${i + 1}"></button>`).join("")}</div>
      ${SLOTS.map(([slot, label]) => `<h4>${label}</h4><div class="gear-grid">${GEAR[slot].map(([id, name, need]) => {
        const locked = need > L.lvl;
        return `<button class="gear-btn ${pick[slot] === id ? "active" : ""} ${locked ? "locked" : ""}" data-slot="${slot}" data-id="${id}" type="button" ${locked ? "disabled" : ""}>
          ${gearIcon(slot, id)}<span>${esc(name)}</span>${locked ? `<em>Lv ${need}</em>` : ""}</button>`;
      }).join("")}</div>`).join("")}
      <button class="primary full" data-act="save-gear" type="button">Equip</button>
    </div>`;
    $("sheet-body").querySelectorAll("[data-race]").forEach((b) =>
      b.addEventListener("click", () => {
        if (pick.race !== b.dataset.race) pick.tone = 0;
        pick.race = b.dataset.race;
        draw();
      }),
    );
    $("sheet-body").querySelectorAll("[data-tone]").forEach((b) =>
      b.addEventListener("click", () => {
        pick.tone = Number(b.dataset.tone);
        draw();
      }),
    );
    $("sheet-body").querySelectorAll(".gear-btn:not(.locked)").forEach((b) =>
      b.addEventListener("click", () => {
        pick[b.dataset.slot] = b.dataset.id;
        navigator.vibrate?.(10);
        draw();
      }),
    );
    $("sheet-body").querySelector('[data-act="save-gear"]').addEventListener("click", async (e) => {
      e.target.disabled = true;
      try {
        await api("me", { method: "PATCH", body: { gear: pick } });
        state.me.user.gear = { ...pick };
        state.roster = null;
        closeSheet();
        app.toast("Gear equipped");
        renderMeChip();
        renderProfile();
        renderView(currentView);
      } catch (err) {
        app.toast(err.message);
        e.target.disabled = false;
      }
    });
  };
  openSheet("");
  draw();
}

// ---------- auth screen ----------
let authMode = "login";
async function setupAuth() {
  const form = $("auth-form");
  const setMode = (m) => {
    authMode = m;
    document.querySelectorAll("#auth .seg button").forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
    $("auth-name-row").hidden = m !== "signup";
    $("auth-submit").textContent = m === "signup" ? "Create account" : "Sign in";
    $("auth-password").autocomplete = m === "signup" ? "new-password" : "current-password";
    $("auth-error").hidden = true;
    $("auth-invite-row").hidden = m !== "signup" || !inviteRequired;
  };
  let inviteRequired = false;
  api("auth/config").then((c) => { inviteRequired = c.invite_required; setMode(authMode); }).catch(() => {});
  document.querySelectorAll("#auth .seg button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("auth-submit");
    btn.disabled = true;
    $("auth-error").hidden = true;
    try {
      const body = { ident: $("auth-ident").value, password: $("auth-password").value };
      if (authMode === "signup") Object.assign(body, { name: $("auth-name").value, invite: $("auth-invite").value });
      const data = await api(`auth/${authMode}`, { method: "POST", body });
      state.token = data.token;
      localStorage.setItem("binflip.token", data.token);
      $("auth-password").value = "";
      $("auth").hidden = true;
      if (authMode === "signup") confetti();
      await afterSignIn();
    } catch (err) {
      $("auth-error").textContent = err.message;
      $("auth-error").hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
  $("auth-guest").addEventListener("click", async (e) => {
    e.target.disabled = true;
    $("auth-error").hidden = true;
    try {
      const data = await api("auth/guest", { method: "POST", body: { invite: $("auth-invite").value } });
      state.token = data.token;
      localStorage.setItem("binflip.token", data.token);
      $("auth").hidden = true;
      await afterSignIn();
    } catch (err) {
      // An invite-only app needs the code for guests too.
      if (inviteRequired) setMode("signup");
      $("auth-error").textContent = err.message;
      $("auth-error").hidden = false;
    } finally {
      e.target.disabled = false;
    }
  });
  setMode("login");
}

export function signOut(expired = false) {
  if (state.token && !expired) api("auth/logout", { method: "POST" }).catch(() => {});
  state.token = "";
  state.me = null;
  localStorage.removeItem("binflip.token");
  app.onAccount?.(null, "");
  renderMeChip();
  $("auth").hidden = false;
  if (expired) {
    $("auth-error").textContent = "Your session ended. Sign in again.";
    $("auth-error").hidden = false;
  }
}

async function afterSignIn() {
  await refreshMe();
  const join = new URLSearchParams(location.search).get("join");
  if (join) {
    history.replaceState(null, "", location.pathname);
    try {
      const { lobby } = await api("lobbies/join", { method: "POST", body: { code: join } });
      setLobby(lobby.id);
      await refreshMe();
      app.toast(`Joined ${lobby.name}`);
      app.showView("crew");
    } catch (err) {
      app.toast(err.message);
    }
  }
  app.onSignedIn();
}

export async function refreshMe() {
  if (!state.token) return null;
  try {
    state.me = await api("me");
  } catch {
    return state.me;
  }
  app.onAccount?.(state.me.user, state.token);
  const ids = state.me.lobbies.map((l) => l.id);
  if (!ids.includes(state.lobbyId)) setLobby(ids[0] || "");
  renderMeChip();
  renderUnread();
  renderProfile();
  return state.me;
}

// ---------- lobbies ----------
const lobby = () => state.me?.lobbies.find((l) => l.id === state.lobbyId) || null;
function setLobby(id) {
  state.lobbyId = id;
  localStorage.setItem("binflip.lobby", id);
  state.feed = [];
  state.feedDone = false;
}
const seenKey = (id) => `binflip.seen.${id}`;
function renderUnread() {
  const unread = (state.me?.lobbies || []).some((l) => l.activity_at && l.activity_at > Number(localStorage.getItem(seenKey(l.id)) || 0));
  document.querySelector('.tab[data-view="crew"]')?.classList.toggle("unread", unread && currentView !== "crew");
}
let currentView = "";

function noLobby() {
  return `<div class="card empty-crew">
    <div class="welcome-icon">${icon("users")}</div>
    <h3>Start a crew</h3>
    <p class="muted small">Make a crew for your bin-store friends: share pulls, trash talk, fight for the weekly crown and plan Saturday hunts.</p>
    <form data-form="create-lobby" class="inline-form"><input name="name" placeholder="Crew name, e.g. Bin Bandits" maxlength="40" required /><button class="primary" type="submit">Create</button></form>
    <div class="or">or join one</div>
    <form data-form="join-lobby" class="inline-form"><input name="code" placeholder="Invite code" maxlength="12" autocapitalize="characters" required /><button class="secondary" type="submit">Join</button></form>
  </div>`;
}

function bindLobbyForms(root) {
  root.querySelector('[data-form="create-lobby"]')?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { lobby: l } = await api("lobbies", { method: "POST", body: { name: e.target.name.value } });
      setLobby(l.id);
      await refreshMe();
      closeSheet();
      confetti();
      renderView(currentView);
      openCrewMenu();
    } catch (err) {
      app.toast(err.message);
    }
  });
  root.querySelector('[data-form="join-lobby"]')?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { lobby: l } = await api("lobbies/join", { method: "POST", body: { code: e.target.code.value } });
      setLobby(l.id);
      await refreshMe();
      closeSheet();
      app.toast(`Joined ${l.name}`);
      renderView(currentView);
    } catch (err) {
      app.toast(err.message);
    }
  });
  root.querySelectorAll("[data-lobby-select]").forEach((sel) =>
    sel.addEventListener("change", () => {
      setLobby(sel.value);
      renderView(currentView);
    }),
  );
  root.querySelector('[data-act="crew-menu"]')?.addEventListener("click", openCrewMenu);
}

function inviteUrl(code) {
  return `${location.origin}${location.pathname}?join=${encodeURIComponent(code)}`;
}

async function shareInvite() {
  const l = lobby();
  if (!l) return;
  const url = inviteUrl(l.code);
  const text = `Join my BinFlip crew "${l.name}". Code: ${l.code}`;
  try {
    if (navigator.share) await navigator.share({ title: "BinFlip crew", text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      app.toast("Invite link copied");
    }
  } catch { /* cancelled */ }
}

/** Crew switcher, like Discord's server list: switch, invite, create, join, leave. */
function openCrewMenu() {
  const l = lobby();
  const ls = state.me?.lobbies || [];
  openSheet(`
    <h3>Your crews</h3>
    <div class="crew-list">${ls.map((x) => `<button class="crew-item ${x.id === state.lobbyId ? "active" : ""}" data-switch="${esc(x.id)}" type="button">
      <span class="crew-badge">${esc(x.name.trim().slice(0, 2).toUpperCase())}</span>
      <span class="crew-meta"><b>${esc(x.name)}</b><span class="muted small">${plural(x.member_count, "member")}</span></span>
      ${x.id === state.lobbyId ? icon("check", "crew-check") : ""}</button>`).join("")}</div>
    ${l ? `<div class="set-group-title">Invite to ${esc(l.name)}</div>
    <div class="invite-code">${esc(l.code)}</div>
    <button class="primary full" data-act="share-invite" type="button">${icon("invite")} Send invite link</button>` : ""}
    <div class="set-group-title">Create a crew</div>
    <form data-form="create-lobby" class="inline-form"><input name="name" placeholder="Crew name" maxlength="40" required /><button class="secondary" type="submit">Create</button></form>
    <div class="set-group-title">Join with a code</div>
    <form data-form="join-lobby" class="inline-form"><input name="code" placeholder="Invite code" maxlength="12" autocapitalize="characters" required /><button class="secondary" type="submit">Join</button></form>
    ${l ? `<button class="ghost small danger-text leave-crew" data-act="leave" type="button">Leave ${esc(l.name)}</button>` : ""}
  `);
  const sheet = $("sheet-body");
  bindLobbyForms(sheet);
  sheet.querySelectorAll("[data-switch]").forEach((b) =>
    b.addEventListener("click", () => {
      setLobby(b.dataset.switch);
      state.roster = null;
      closeSheet();
      renderView(currentView);
    }),
  );
  sheet.querySelector('[data-act="share-invite"]')?.addEventListener("click", shareInvite);
  sheet.querySelector('[data-act="leave"]')?.addEventListener("click", async () => {
    if (!confirm(`Leave ${l.name}? Your messages stay, but you won't see the crew.`)) return;
    await api(`lobbies/${l.id}/leave`, { method: "POST" }).catch((e) => app.toast(e.message));
    setLobby("");
    await refreshMe();
    closeSheet();
    renderView(currentView);
  });
}

// ---------- sheet (secondary modal) ----------
function openSheet(html) {
  $("sheet-body").innerHTML = html;
  $("sheet").hidden = false;
  document.body.classList.add("no-scroll");
}
function closeSheet() {
  $("sheet").hidden = true;
  $("sheet-body").innerHTML = "";
  if ($("modal").hidden) document.body.classList.remove("no-scroll");
}

// ---------- views ----------
export function renderView(name) {
  currentView = name;
  if (name === "crew") renderCrew();
  renderUnread();
}

function timeAgo(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function renderCrew() {
  const root = $("view-crew");
  if (!state.me) {
    root.innerHTML = `<p class="muted center-text">Loading…</p>`;
    refreshMe().then(() => currentView === "crew" && state.me && renderCrew());
    return;
  }
  if (!lobby()) {
    root.innerHTML = noLobby();
    bindLobbyForms(root);
    return;
  }
  const l = lobby();
  root.innerHTML = `<div class="crew-top">
      ${channelHead()}
      <button class="pinned-board" id="pinned-board" type="button" aria-label="Open leaderboard">
        <span class="pin-label">${icon("trophy")}<span>This week</span></span>
        <span class="pin-ranks" id="pin-ranks"><span class="muted small">Loading…</span></span>
        ${icon("chevronRight", "pin-go")}
      </button>
      <button class="next-hunt" id="next-hunt" type="button" hidden></button>
    </div>
    <div id="chat" class="chat"><p class="muted center-text">Loading…</p></div>
    <form class="composer" id="composer" autocomplete="off">
      <button class="composer-plus" data-act="attach" type="button" aria-label="Share a find or photo">${icon("plus")}</button>
      <input id="chat-input" name="body" maxlength="280" placeholder="Message #${esc(slug(l.name))}" enterkeyhint="send" />
      <button class="composer-send" type="submit" aria-label="Send">${icon("send")}</button>
    </form>`;
  bindChannelHead(root);
  $("pinned-board").addEventListener("click", openBoardSheet);
  root.querySelector('[data-act="attach"]').addEventListener("click", openAttachMenu);
  $("composer").addEventListener("submit", sendMessage);
  drawPinned();
  loadChat();
}

const slug = (name) => String(name).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "crew";

/** Discord-style channel header: # crew-name (switch crews), members, invite. */
function channelHead() {
  const l = lobby();
  return `<div class="channel-head">
    <button class="channel-name" data-act="crew-menu" type="button">${icon("hash")}<b>${esc(slug(l.name))}</b>${icon("chevronDown", "ic-sm")}</button>
    <div class="channel-tools">
      <button class="icon-btn" data-act="events" type="button" aria-label="Hunts">${icon("calendar")}<span id="event-count"></span></button>
      <button class="icon-btn" data-act="members" type="button" aria-label="Members">${icon("users")}<span>${l.member_count}</span></button>
      <button class="icon-btn" data-act="invite" type="button" aria-label="Invite">${icon("invite")}</button>
    </div>
  </div>`;
}
function bindChannelHead(root) {
  root.querySelector('.channel-head [data-act="crew-menu"]').addEventListener("click", openCrewMenu);
  root.querySelector('.channel-head [data-act="members"]').addEventListener("click", openMembers);
  root.querySelector('.channel-head [data-act="events"]').addEventListener("click", openEvents);
  root.querySelector('.channel-head [data-act="invite"]').addEventListener("click", shareInvite);
}

// ----- pinned leaderboard (always visible, one line) -----
async function drawPinned() {
  let s;
  try {
    s = await getStats(windowFor("week"));
  } catch {
    return;
  }
  const box = $("pin-ranks");
  if (!box) return;
  const meId = state.me.user.id;
  const rows = [...s.members].sort((a, b) => b.banked - a.banked || b.xp - a.xp).slice(0, 3);
  box.innerHTML = rows.map((m, i) => {
    const u = m.user.id === meId ? { ...m.user, ...state.me.user, xp: state.me.stats.xp } : m.user;
    return `<span class="pin-rank ${u.id === meId ? "me" : ""}"><i class="rank-n r${i + 1}">${i + 1}</i>${hero(u, "chip", { badge: false })}<b>${esc(u.name)}</b><em class="${m.banked < 0 ? "neg" : ""}">${m.banked ? signedUsd(m.banked) : `${m.xp} XP`}</em></span>`;
  }).join("");
}

function openBoardSheet(tab = "board") {
  if (typeof tab !== "string") tab = "board";
  state.crewTab = tab;
  openSheet(`<div class="board-sheet">
    <div class="seg board-seg">${[["board", "Leaderboard"], ["awards", "Awards"]].map(([k, l]) => `<button class="${tab === k ? "active" : ""}" data-crew-tab="${k}" type="button">${l}</button>`).join("")}</div>
    <div id="crew-body"></div></div>`);
  $("sheet-body").querySelectorAll("[data-crew-tab]").forEach((b) => b.addEventListener("click", () => openBoardSheet(b.dataset.crewTab)));
  if (tab === "board") renderBoard();
  else renderAwards();
}

// ----- members (Discord member list) -----
async function openMembers() {
  openSheet(`<p class="muted center-text">Loading…</p>`);
  let members;
  try {
    members = await roster(true);
  } catch (err) {
    $("sheet-body").innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
    return;
  }
  const meId = state.me.user.id;
  const list = members
    .map((m) => (m.id === meId ? { ...m, ...state.me.user, xp: state.me.stats.xp } : m))
    .sort((a, b) => b.xp - a.xp);
  $("sheet-body").innerHTML = `<h3>${esc(lobby().name)}</h3>
    <div class="member-group">Members — ${list.length}</div>
    <div class="member-list">${list.map((u) => {
      const L = levelInfo(u.xp);
      return `<button class="member-row" data-hero="${esc(u.id)}" type="button">${hero(u, "sm", { badge: false })}
        <span class="member-who"><b>${esc(u.name)}${u.id === meId ? ' <span class="you-tag">you</span>' : ""}</b><span class="muted small">Lv ${L.lvl} · ${esc(L.title)}</span></span></button>`;
    }).join("")}</div>
    <button class="primary full" data-act="invite" type="button">${icon("invite")} Invite friends</button>`;
  $("sheet-body").querySelector('[data-act="invite"]').addEventListener("click", shareInvite);
}

// ----- chat -----
let chatTimer = null;
async function loadChat({ older = false, quiet = false } = {}) {
  const l = lobby();
  if (!l) return;
  const chat = $("chat");
  try {
    const before = older && state.feed.length ? state.feed[state.feed.length - 1].created_at : "";
    const [{ posts }, hunts] = await Promise.all([
      api(`lobbies/${l.id}/feed${before ? `?before=${before}` : ""}`),
      older ? null : api(`lobbies/${l.id}/meetups`).catch(() => null),
    ]);
    if (lobby()?.id !== l.id || currentView !== "crew" || !$("chat")) return;
    const sig = JSON.stringify([state.feed, state.meetups]);
    if (hunts) state.meetups = hunts.meetups;
    if (older) {
      state.feed = [...state.feed, ...posts];
      state.feedDone = posts.length < 20;
    } else {
      // Newest page replaces what we had for that time range (picks up edits, deletes and reactions).
      const ids = new Set(posts.map((p) => p.id));
      const oldest = posts.length ? posts[posts.length - 1].created_at : Infinity;
      const kept = posts.length < 20 ? [] : state.feed.filter((p) => !ids.has(p.id) && p.created_at < oldest);
      if (!quiet || !state.feed.length) state.feedDone = posts.length < 20;
      state.feed = [...posts, ...kept];
    }
    localStorage.setItem(seenKey(l.id), String(Math.max(Date.now(), state.feed[0]?.created_at || 0)));
    renderUnread();
    if (quiet && sig === JSON.stringify([state.feed, state.meetups])) return;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
    const fromBottom = document.documentElement.scrollHeight - window.scrollY;
    drawChat();
    if (older) window.scrollTo(0, document.documentElement.scrollHeight - fromBottom);
    else if (!quiet || atBottom) scrollChatEnd();
  } catch (err) {
    if (!quiet && chat) chat.innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
  }
}

const scrollChatEnd = () => requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight));

function dayLabel(t) {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
function stamp(t) {
  const d = new Date(t);
  const today = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today at ${time}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday at ${time}`;
  const opts = { weekday: "short", month: "short", day: "numeric" };
  if (d.getFullYear() !== today.getFullYear()) opts.year = "numeric";
  return `${d.toLocaleDateString(undefined, opts)} at ${time}`;
}
const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const replies = (n) => `${n} ${n === 1 ? "reply" : "replies"}`;

function drawChat() {
  const chat = $("chat");
  if (!chat) return;
  const oldest = state.feedDone ? 0 : state.feed[state.feed.length - 1]?.created_at ?? 0;
  const hunts = (state.meetups || []).filter((m) => m.created_at >= oldest).map((m) => ({ ...m, kind: "hunt", hunt: m }));
  const msgs = [...state.feed].reverse().concat(hunts).sort((a, b) => a.created_at - b.created_at);
  drawNextHunt();
  if (!msgs.length) {
    chat.innerHTML = `<div class="chat-welcome">
      <div class="welcome-icon">${icon("hash")}</div>
      <h3>Welcome to #${esc(slug(lobby().name))}</h3>
      <p class="muted">This is the start of your crew's channel. Say hi, share a find from your inventory with <b>+</b>, or post a photo of today's haul.</p></div>`;
    return;
  }
  let html = state.feedDone ? `<div class="chat-start muted small">This is the start of #${esc(slug(lobby().name))}</div>` : `<button class="load-older" data-act="older" type="button">Load older messages</button>`;
  let prev = null;
  for (const p of msgs) {
    const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(p.created_at).toDateString();
    if (newDay) html += `<div class="day-sep"><span>${dayLabel(p.created_at)}</span></div>`;
    const grouped = !newDay && p.kind !== "hunt" && prev.kind !== "hunt" && prev.user_id === p.user_id && p.created_at - prev.created_at < 7 * 60000;
    html += p.kind === "hunt" ? huntMessage(p.hunt) : message(p, grouped);
    prev = p;
  }
  chat.innerHTML = html;
  chat.querySelector('[data-act="older"]')?.addEventListener("click", () => loadChat({ older: true }));
  bindPostCards(chat);
  bindEvents(chat, redrawHunts);
  chat.querySelectorAll(".msg:not(.hunt-msg)").forEach((m) =>
    m.addEventListener("click", (e) => {
      if (e.target.closest("button, a, input")) return;
      openMsgMenu(m.dataset.msg);
    }),
  );
}

/** A planned hunt, posted into the channel like a Discord event. */
function huntMessage(m) {
  return `<div class="msg hunt-msg" data-hunt="${esc(m.id)}">
    <div class="msg-gutter">${heroBtn(postUser(m), "sm")}</div>
    <div class="msg-main">
      <div class="msg-head"><button class="msg-author" data-hero="${esc(m.user_id)}" type="button">${esc(m.user_name)}</button><span class="msg-time">${stamp(m.created_at)}</span></div>
      <div class="msg-text muted">${icon("calendar", "ic-inline")} planned a hunt</div>
      ${eventCard(m)}
    </div>
  </div>`;
}

/** Slim "next hunt" line under the pinned leaderboard; tap to jump to its card. */
function drawNextHunt() {
  const bar = $("next-hunt");
  if (!bar) return;
  const next = (state.meetups || []).filter((m) => m.starts_at > Date.now() - 3 * 3600000).sort((a, b) => a.starts_at - b.starts_at)[0];
  const upcoming = (state.meetups || []).filter((m) => m.starts_at > Date.now() - 3 * 3600000).length;
  if ($("event-count")) $("event-count").textContent = upcoming || "";
  bar.hidden = !next;
  if (!next) return;
  const going = (next.rsvps || []).filter((r) => r.status === "going").length;
  const d = new Date(next.starts_at);
  bar.innerHTML = `${icon("calendar", "ic-inline")}<b>${esc(next.title)}</b><span>${d.toLocaleDateString(undefined, { weekday: "short" })} ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · ${going} going</span>${icon("chevronRight", "pin-go")}`;
  bar.onclick = () => {
    const card = document.querySelector(`#chat [data-hunt="${CSS.escape(next.id)}"]`);
    if (card) {
      const top = card.getBoundingClientRect().top + window.scrollY - (document.querySelector(".crew-top")?.getBoundingClientRect().bottom || 0) - 8;
      window.scrollTo({ top, behavior: "smooth" });
      card.classList.add("flash");
      setTimeout(() => card.classList.remove("flash"), 1200);
    } else openEvents();
  };
}

function message(p, grouped) {
  const u = postUser(p);
  const L = levelInfo(p.user_xp || 0);
  return `<div class="msg ${grouped ? "cont" : ""}" data-msg="${esc(p.id)}">
    <div class="msg-gutter">${grouped ? `<span class="msg-clock">${clock(p.created_at)}</span>` : heroBtn(u, "sm")}</div>
    <div class="msg-main">
      ${grouped ? "" : `<div class="msg-head"><button class="msg-author" data-hero="${esc(p.user_id)}" type="button">${esc(p.user_name)}</button><span class="lvl-tag">Lv ${L.lvl}</span><span class="msg-time">${stamp(p.created_at)}</span></div>`}
      ${p.caption ? `<div class="msg-text">${esc(p.caption)}${p.edited_at ? ' <span class="edited">(edited)</span>' : ""}</div>` : ""}
      ${p.kind === "photo" && p.thumb ? `<button class="msg-attach" data-open-post="${esc(p.id)}" type="button"><img src="${esc(p.thumb)}" alt="" loading="lazy"></button>` : ""}
      ${p.kind === "pull" ? embed(p) : ""}
      ${reactionBar(p)}
    </div>
  </div>`;
}

function rcls(r) {
  return r == null ? "none" : r >= 5 ? "good" : r >= 3 ? "ok" : "bad";
}

/** A scanned pull, shown like a Discord rich embed. */
function embed(p) {
  const sold = p.sold_usd != null;
  const worth = sold ? p.sold_usd : p.value_usd;
  const profit = worth == null ? null : worth - (p.paid_usd || 0);
  return `<div class="embed ${rcls(p.rating)}">
    <div class="embed-body">
      <div class="embed-kicker">${sold ? `${icon("check", "ic-inline")} Sold` : "Pulled a flip"}${p.rating != null ? ` · Flip rating <b>${p.rating}/10</b>` : ""}${p.multiple ? ` · ${fmtX(p.multiple)}` : ""}</div>
      <button class="embed-title" data-open-post="${esc(p.id)}" type="button">${esc(p.item_name || "A find")}</button>
      <div class="embed-fields">
        <div><span>Paid</span><b>${usd(p.paid_usd)}</b></div>
        <div><span>${sold ? "Sold for" : "Worth"}</span><b>${usd(worth)}</b></div>
        <div><span>${sold ? "Profit" : "Potential"}</span><b class="${profit == null ? "" : profit >= 0 ? "pos" : "neg"}">${signedUsd(profit)}</b></div>
      </div>
    </div>
    ${p.thumb ? `<button class="embed-thumb" data-open-post="${esc(p.id)}" type="button"><img src="${esc(p.thumb)}" alt="" loading="lazy"></button>` : ""}
  </div>`;
}

/** Reaction pills (only ones in use) and the thread link, like Discord. */
function reactionBar(p) {
  const used = REACTIONS.filter((e) => p.reactions?.[e]?.n);
  const pills = used.map((e) => {
    const r = p.reactions[e];
    const [ic, label] = REACTION_ICONS[e];
    return `<button class="react ${r.mine ? "mine" : ""} rx-${ic}" data-react="${e}" data-post="${esc(p.id)}" type="button" aria-label="${label}">${icon(ic)}<b>${r.n}</b></button>`;
  }).join("");
  const add = `<button class="react react-add" data-react-add="${esc(p.id)}" type="button" aria-label="Add reaction">${icon("smile")}</button>`;
  const thread = p.comment_count ? `<button class="thread-link" data-open-post="${esc(p.id)}" type="button">${icon("thread")}${replies(p.comment_count)}</button>` : "";
  return `<div class="reactions">${pills}${used.length ? add : ""}</div>${thread}`;
}

function bindPostCards(root) {
  root.querySelectorAll("[data-react]").forEach((b) => b.addEventListener("click", () => toggleReaction(b.dataset.post, b.dataset.react)));
  root.querySelectorAll("[data-react-add]").forEach((b) => b.addEventListener("click", () => openMsgMenu(b.dataset.reactAdd)));
  root.querySelectorAll("[data-open-post]").forEach((b) => b.addEventListener("click", () => openPost(b.dataset.openPost)));
}

// ----- message actions (tap a message) -----
const findPost = (id) => state.feed.find((x) => x.id === id) || (openPostData?.post.id === id ? openPostData.post : null);

function openMsgMenu(id) {
  const p = findPost(id);
  if (!p) return;
  const mine = p.user_id === state.me?.user.id;
  openSheet(`<div class="msg-menu">
    <div class="react-picker">${REACTIONS.map((e) => {
      const [ic, label] = REACTION_ICONS[e];
      return `<button class="react-pick rx-${ic} ${p.reactions?.[e]?.mine ? "mine" : ""}" data-pick="${e}" type="button" aria-label="${label}">${icon(ic)}<span>${label}</span></button>`;
    }).join("")}</div>
    <div class="menu-list">
      <button class="menu-item" data-act="reply" type="button">${icon("thread")}<span>Reply in thread</span></button>
      ${p.caption ? `<button class="menu-item" data-act="copy" type="button">${icon("check")}<span>Copy text</span></button>` : ""}
      ${mine ? `<button class="menu-item" data-act="edit" type="button">${icon("edit")}<span>Edit message</span></button>
      <button class="menu-item danger-text" data-act="delete" type="button">${icon("trash")}<span>Delete message</span></button>` : ""}
    </div></div>`);
  const sheet = $("sheet-body");
  sheet.querySelectorAll("[data-pick]").forEach((b) =>
    b.addEventListener("click", () => {
      closeSheet();
      toggleReaction(id, b.dataset.pick);
    }),
  );
  sheet.querySelector('[data-act="reply"]').addEventListener("click", () => openPost(id));
  sheet.querySelector('[data-act="copy"]')?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(p.caption); app.toast("Copied"); } catch { /* not allowed */ }
    closeSheet();
  });
  sheet.querySelector('[data-act="edit"]')?.addEventListener("click", () => editPost(id));
  sheet.querySelector('[data-act="delete"]')?.addEventListener("click", () => deletePost(id));
}

function editPost(id, { reopen = false } = {}) {
  const p = findPost(id);
  if (!p) return;
  openSheet(`<h3>Edit message</h3>
    ${p.thumb ? `<img class="edit-thumb" src="${esc(p.thumb)}" alt="">` : ""}
    <form id="edit-post">
      ${p.kind === "pull" ? `<label class="field"><span>Item</span><input name="item_name" maxlength="120" value="${esc(p.item_name || "")}" required /></label>` : ""}
      <label class="field"><span>${p.kind === "text" ? "Message" : "Caption"}</span><textarea name="caption" maxlength="280" rows="3" ${p.kind === "text" ? "required" : ""} placeholder="Say something…">${esc(p.caption || "")}</textarea></label>
      <button class="primary full" type="submit">Save</button>
    </form>`);
  const form = $("edit-post");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { caption: form.caption.value.trim() };
    if (p.kind === "pull") body.item_name = form.item_name.value.trim();
    form.querySelector("button").disabled = true;
    try {
      const r = await api(`posts/${id}`, { method: "PATCH", body });
      for (const target of [state.feed.find((x) => x.id === id), openPostData?.post.id === id ? openPostData.post : null]) {
        if (target) Object.assign(target, { caption: body.caption || null, item_name: body.item_name ?? target.item_name, edited_at: r.edited_at || Date.now() });
      }
      app.toast("Saved");
      if (reopen && openPostData?.post.id === id) {
        openSheet("");
        drawPost();
      } else closeSheet();
      if (currentView === "crew") drawChat();
    } catch (err) {
      app.toast(err.message);
      form.querySelector("button").disabled = false;
    }
  });
}

async function deletePost(id) {
  if (!confirm("Delete this message for everyone? Its reactions and replies go too.")) return;
  try {
    await api(`posts/${id}`, { method: "DELETE" });
    state.feed = state.feed.filter((x) => x.id !== id);
    closeSheet();
    app.toast("Message deleted");
    if (currentView === "crew") drawChat();
  } catch (err) {
    app.toast(err.message);
  }
}

async function toggleReaction(postId, emoji) {
  const p = findPost(postId);
  if (!p) return;
  const before = JSON.stringify(p.reactions || {});
  // optimistic update
  p.reactions ||= {};
  const r = p.reactions[emoji] || { n: 0, mine: false };
  r.mine = !r.mine;
  r.n += r.mine ? 1 : -1;
  if (r.n <= 0) delete p.reactions[emoji];
  else p.reactions[emoji] = r;
  if (r.mine) navigator.vibrate?.(15);
  redrawPost(p);
  try {
    await api(`posts/${postId}/react`, { method: "POST", body: { emoji } });
  } catch (err) {
    p.reactions = JSON.parse(before);
    redrawPost(p);
    app.toast(err.message);
  }
}

function redrawPost(p) {
  const inFeed = state.feed.find((x) => x.id === p.id);
  if (inFeed && inFeed !== p) inFeed.reactions = p.reactions;
  if (currentView === "crew") {
    const y = window.scrollY;
    drawChat();
    window.scrollTo(0, y);
  }
  if (!$("sheet").hidden && openPostData?.post.id === p.id && $("sheet-body").querySelector(".thread")) drawPost();
}

// ----- composer -----
async function sendMessage(e) {
  e.preventDefault();
  const input = $("chat-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  try {
    const { post } = await api(`lobbies/${lobby().id}/posts`, { method: "POST", body: { kind: "text", caption: text } });
    state.feed.unshift(post);
    drawChat();
    scrollChatEnd();
    setTimeout(refreshMe, 800);
  } catch (err) {
    input.value = text;
    app.toast(err.message);
  }
}

function openAttachMenu() {
  openSheet(`<h3>Share with #${esc(slug(lobby().name))}</h3>
    <div class="menu-list">
      <button class="menu-item" data-act="post-find" type="button">${icon("box")}<span><b>Share a find</b><small>Pick something from your Inventory</small></span></button>
      <label class="menu-item">${icon("image")}<span><b>Upload a photo</b><small>Food find, today's haul, the line at the door</small></span><input id="attach-photo" type="file" accept="image/*" hidden /></label>
      <button class="menu-item" data-act="hunt" type="button">${icon("calendar")}<span><b>Plan a hunt</b><small>Bin drop, garage sale crawl, thrift run. The crew can RSVP right here</small></span></button>
      <button class="menu-item" data-act="scan" type="button">${icon("camera")}<span><b>Scan something new</b><small>Rate it, then share it here</small></span></button>
    </div>`);
  const sheet = $("sheet-body");
  sheet.querySelector('[data-act="post-find"]').addEventListener("click", () => { closeSheet(); app.pickFind(lobby()); });
  sheet.querySelector('[data-act="scan"]').addEventListener("click", () => { closeSheet(); app.showView("scan"); });
  sheet.querySelector('[data-act="hunt"]').addEventListener("click", openMeetupForm);
  $("attach-photo").addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) openComposer(f);
  });
}

// ----- thread (a message and its replies) -----
let openPostData = null;
async function openPost(postId) {
  openSheet(`<p class="muted center-text">Loading…</p>`);
  try {
    openPostData = await api(`posts/${postId}`);
  } catch (err) {
    $("sheet-body").innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
    return;
  }
  drawPost();
}

function commentList(comments) {
  if (!comments.length) return `<p class="muted small center-text no-replies">No replies yet. Start the trash talk.</p>`;
  const meId = state.me?.user.id;
  return comments.map((c) => `<div class="msg reply">
    <div class="msg-gutter">${heroBtn(postUser(c), "sm")}</div>
    <div class="msg-main comment-body" data-comment="${esc(c.id)}">
      <div class="msg-head"><button class="msg-author" data-hero="${esc(c.user_id)}" type="button">${esc(c.user_name)}</button><span class="msg-time">${stamp(c.created_at)}</span></div>
      <div class="comment-text msg-text">${esc(c.body)}${c.edited_at ? ' <span class="edited">(edited)</span>' : ""}</div>
      ${c.user_id === meId ? `<div class="comment-actions"><button class="tiny-btn" data-edit-comment="${esc(c.id)}" type="button">Edit</button><button class="tiny-btn danger-text" data-del-comment="${esc(c.id)}" type="button">Delete</button></div>` : ""}
    </div></div>`).join("");
}

function commentBox(chips = TRASH_TALK, placeholder = "Reply in thread") {
  return `<div class="trash-chips">${chips.map((t) => `<button class="chip small" data-trash="${esc(t)}" type="button">${esc(t)}</button>`).join("")}</div>
    <form class="composer in-sheet" data-form="comment" autocomplete="off"><input name="body" maxlength="500" placeholder="${esc(placeholder)}" required /><button class="composer-send" type="submit" aria-label="Send">${icon("send")}</button></form>`;
}

function bindComments(root, postPath, list, redraw) {
  root.querySelectorAll("[data-trash]").forEach((b) =>
    b.addEventListener("click", () => {
      const input = root.querySelector('[data-form="comment"] input');
      input.value = input.value ? `${input.value} ${b.dataset.trash}` : b.dataset.trash;
      input.focus();
    }),
  );
  root.querySelector('[data-form="comment"]').addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = e.target.body;
    const body = input.value.trim();
    if (!body) return;
    input.disabled = true;
    try {
      const { comment } = await api(`${postPath}/comments`, { method: "POST", body: { body } });
      list.push(comment);
      xpPop(1);
      redraw();
      setTimeout(refreshMe, 500);
    } catch (err) {
      app.toast(err.message);
      input.disabled = false;
    }
  });
  root.querySelectorAll("[data-del-comment]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm("Delete this reply?")) return;
      try {
        await api(`comments/${b.dataset.delComment}`, { method: "DELETE" });
        const i = list.findIndex((c) => c.id === b.dataset.delComment);
        if (i >= 0) list.splice(i, 1);
        redraw();
      } catch (err) {
        app.toast(err.message);
      }
    }),
  );
  root.querySelectorAll("[data-edit-comment]").forEach((b) =>
    b.addEventListener("click", () => {
      const c = list.find((x) => x.id === b.dataset.editComment);
      const box = root.querySelector(`[data-comment="${CSS.escape(c.id)}"]`);
      box.querySelector(".comment-text").outerHTML = `<form class="inline-form comment-edit"><input name="body" maxlength="500" value="${esc(c.body)}" required /><button class="primary" type="submit">Save</button></form>`;
      box.querySelector(".comment-actions").innerHTML = `<button class="tiny-btn" data-cancel type="button">Cancel</button>`;
      box.querySelector("[data-cancel]").addEventListener("click", redraw);
      const input = box.querySelector("input");
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      box.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const r = await api(`comments/${c.id}`, { method: "PATCH", body: { body: input.value } });
          Object.assign(c, { body: r.body, edited_at: r.edited_at });
          redraw();
        } catch (err) {
          app.toast(err.message);
        }
      });
    }),
  );
}

function drawPost() {
  const { post: p, comments } = openPostData;
  const mine = p.user_id === state.me?.user.id;
  $("sheet-body").innerHTML = `<div class="thread post-detail">
    <div class="thread-head">${icon("thread")}<b>Thread</b></div>
    <div class="msg thread-root">
      <div class="msg-gutter">${heroBtn(postUser(p), "sm")}</div>
      <div class="msg-main">
        <div class="msg-head"><button class="msg-author" data-hero="${esc(p.user_id)}" type="button">${esc(p.user_name)}</button><span class="msg-time">${stamp(p.created_at)}</span></div>
        ${p.caption ? `<div class="msg-text">${esc(p.caption)}${p.edited_at ? ' <span class="edited">(edited)</span>' : ""}</div>` : ""}
        ${p.kind === "pull" ? embed(p.image ? { ...p, thumb: null } : p) : ""}
        ${p.image || (p.kind === "photo" && p.thumb) ? `<img class="modal-photo" src="${esc(p.image || p.thumb)}" alt="">` : ""}
        ${reactionBar({ ...p, comment_count: 0 })}
      </div>
    </div>
    <div class="thread-sep"><span>${replies(comments.length)}</span></div>
    <div class="comments">${commentList(comments)}</div>
    ${commentBox()}
    ${mine ? `<div class="modal-foot"><button class="ghost small" data-act="edit-post" type="button">${icon("edit")} Edit</button><button class="ghost small danger-text" data-act="del-post" type="button">${icon("trash")} Delete</button></div>` : ""}
  </div>`;
  const root = $("sheet-body").querySelector(".thread");
  bindPostCards(root.querySelector(".thread-root"));
  bindComments(root, `posts/${p.id}`, comments, () => {
    p.comment_count = comments.length;
    const f = state.feed.find((x) => x.id === p.id);
    if (f) f.comment_count = comments.length;
    drawPost();
    if (currentView === "crew") drawChat();
  });
  root.querySelector('[data-act="edit-post"]')?.addEventListener("click", () => editPost(p.id, { reopen: true }));
  root.querySelector('[data-act="del-post"]')?.addEventListener("click", () => deletePost(p.id));
}

// ----- photo post composer -----
export async function openComposer(file) {
  let img;
  try {
    img = await app.loadImage(file);
  } catch {
    app.toast("Couldn't read that photo.");
    return;
  }
  const image = app.resize(img, 1000, 0.78);
  const thumb = app.resize(img, 480, 0.7);
  openSheet(`<h3>Upload to #${esc(slug(lobby().name))}</h3>
    <img class="modal-photo" src="${image}" alt="">
    <div class="trash-chips">${POST_TAGS.map((t) => `<button class="chip small" data-tag="${esc(t)}" type="button">${esc(t)}</button>`).join("")}</div>
    <textarea id="compose-caption" maxlength="280" rows="3" placeholder="Add a comment (optional)"></textarea>
    <button class="primary full" id="compose-post" type="button">Upload</button>`);
  const cap = $("compose-caption");
  $("sheet-body").querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => { cap.value = cap.value ? `${b.dataset.tag}: ${cap.value}` : `${b.dataset.tag}: `; cap.focus(); }));
  $("compose-post").addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const { post } = await api(`lobbies/${lobby().id}/posts`, { method: "POST", body: { kind: "photo", caption: cap.value, image, thumb } });
      state.feed.unshift(post);
      closeSheet();
      xpPop(5);
      if (currentView === "crew") {
        drawChat();
        scrollChatEnd();
      }
      setTimeout(refreshMe, 400);
    } catch (err) {
      app.toast(err.message);
      e.target.disabled = false;
    }
  });
}

// ----- share a scanned pull -----
/**
 * @param scan the saved scan record
 * @param f flipOf(scan) (amounts in display currency)
 * @param amounts { paid, sold } in display currency
 * @returns updated posts map, or null if cancelled
 */
export function shareScan(scan, f, { paid, sold }) {
  return new Promise((resolve) => {
    const ls = state.me?.lobbies || [];
    if (!ls.length) {
      app.toast("Make or join a crew first");
      resolve(null);
      app.showView("crew");
      return;
    }
    const posted = scan.posts || {};
    const c = app.cur();
    openSheet(`<h3>Share with the crew</h3>
      <p class="muted small">${esc(scan.result.item_name)} · paid ${formatMoney(paid, c)}${f.payout != null ? ` · worth ~${formatMoney(f.payout, c)}` : ""}</p>
      <textarea id="brag-caption" maxlength="280" rows="2" placeholder="Add a message (optional)"></textarea>
      <div class="brag-lobbies">${ls.map((l) => `<label class="radio"><input type="checkbox" value="${esc(l.id)}" ${posted[l.id] ? "disabled checked" : l.id === state.lobbyId ? "checked" : ""}/> <div><b>${esc(l.name)}</b>${posted[l.id] ? ' <span class="muted small">already posted</span>' : ""}</div></label>`).join("")}</div>
      <button class="primary full" id="brag-go" type="button">Share</button>`);
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    sheetOnClose = () => finish(null);
    $("brag-go").addEventListener("click", async (e) => {
      const targets = [...$("sheet-body").querySelectorAll(".brag-lobbies input:checked:not(:disabled)")].map((i) => i.value);
      if (!targets.length) return app.toast("Pick a crew.");
      const body = {
        kind: "pull",
        scan_id: scan.id,
        caption: $("brag-caption").value,
        item_name: scan.result.item_name,
        thumb: scan.thumb,
        image: scan.photo ? await shrink(scan.photo) : undefined,
        paid_usd: toUsd(paid, c),
        value_usd: toUsd(f.payout, c),
        sold_usd: toUsd(sold, c),
        rating: f.rating,
        multiple: Number.isFinite(f.multiple) ? Math.round(f.multiple * 100) / 100 : null,
      };
      if (c !== "USD" && (paid != null && body.paid_usd == null)) return app.toast("Exchange rates not loaded yet. Try again in a sec.");
      e.target.disabled = true;
      const out = { ...posted };
      for (const id of targets) {
        try {
          const { post } = await api(`lobbies/${id}/posts`, { method: "POST", body });
          out[id] = post.id;
          if (id === state.lobbyId) state.feed.unshift(post);
        } catch (err) {
          app.toast(err.message);
        }
      }
      sheetOnClose = null;
      closeSheet();
      if (Object.keys(out).length > Object.keys(posted).length) {
        xpPop(10 + (sold != null ? 25 : 0));
        if ((f.rating ?? 0) >= 8) confetti();
        app.toast("Shared with the crew");
        setTimeout(refreshMe, 400);
      }
      finish(out);
    });
  });
}

async function shrink(dataUrl) {
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    return app.resize(img, 1000, 0.78);
  } catch {
    return undefined;
  }
}

/** After you mark an item sold (or change the price), update its crew posts so the leaderboard counts it. */
export async function syncSold(scan, { paid, sold }) {
  const ids = Object.values(scan.posts || {});
  if (!ids.length || !state.token) return;
  const c = app.cur();
  const body = { sold_usd: toUsd(sold, c), paid_usd: toUsd(paid, c) };
  await Promise.all(ids.map((id) => api(`posts/${id}`, { method: "PATCH", body }).catch(() => null)));
  if (sold != null) xpPop(25);
  setTimeout(refreshMe, 400);
}

// ----- leaderboard -----
function windowFor(period, offset = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  let start;
  let end;
  if (period === "week") {
    start = new Date(d);
    start.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * offset); // Monday
    end = new Date(start);
    end.setDate(start.getDate() + 7);
  } else if (period === "month") {
    start = new Date(d.getFullYear(), d.getMonth() + offset, 1);
    end = new Date(d.getFullYear(), d.getMonth() + offset + 1, 1);
  } else if (period === "weekend") {
    // Friday–Sunday of that week
    start = new Date(d);
    start.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * offset + 4);
    end = new Date(start);
    end.setDate(start.getDate() + 3);
  } else {
    start = new Date(d.getFullYear() + offset, 0, 1);
    end = new Date(d.getFullYear() + offset + 1, 0, 1);
  }
  return { since: start.getTime(), until: end.getTime() };
}

async function getStats(win) {
  return api(`lobbies/${lobby().id}/stats?since=${win.since}&until=${win.until}`);
}

async function renderBoard() {
  const body = $("crew-body");
  const { period, metric } = state.board;
  body.innerHTML = `
    <div class="chips">${[["week", "This week"], ["month", "This month"], ["year", "This year"]].map(([k, l]) => `<button class="chip ${period === k ? "active" : ""}" data-period="${k}" type="button">${l}</button>`).join("")}</div>
    <div class="chips">${[["profit", "Profit banked"], ["xp", "XP"], ["pulls", "Pulls"]].map(([k, l]) => `<button class="chip small ${metric === k ? "active" : ""}" data-metric="${k}" type="button">${l}</button>`).join("")}</div>
    <div id="board"><p class="muted center-text">Loading…</p></div>`;
  body.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => { state.board.period = b.dataset.period; renderBoard(); }));
  body.querySelectorAll("[data-metric]").forEach((b) => b.addEventListener("click", () => { state.board.metric = b.dataset.metric; renderBoard(); }));
  let s;
  try {
    s = await getStats(windowFor(period));
  } catch (err) {
    $("board").innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
    return;
  }
  if (!$("board")) return;
  const val = (m) => (metric === "profit" ? m.banked : metric === "xp" ? m.xp : m.pulls);
  const show = (m) => (metric === "profit" ? signedUsd(m.banked) : metric === "xp" ? `${m.xp} XP` : `${m.pulls}`);
  const rows = [...s.members].sort((a, b) => val(b) - val(a) || b.xp - a.xp || b.potential - a.potential);
  const rankBadge = (i) => `<i class="rank-n r${i + 1}">${i + 1}</i>`;
  const meId = state.me.user.id;
  const podium = rows.slice(0, 3);
  const order = [1, 0, 2].filter((i) => podium[i]);
  const last = rows.length > 2 && val(rows[rows.length - 1]) < val(rows[0]) ? rows[rows.length - 1] : null;
  const chartsSection = () => `<section class="charts">
      <h4>Crew charts</h4>
      <div class="chart-card"><div class="chart-title">Buys per week <span class="muted small">last 8 weeks, whole crew</span></div><div id="chart-buys" class="chart-loading muted small">Loading…</div></div>
      <div class="chart-card"><div class="chart-title">Best flip rating <span class="muted small">${periodLabel(period)}</span></div>${hbars(rows, (m) => m.best_rating, (v) => `${v}/10`, 10)}</div>
      <div class="chart-card"><div class="chart-title">Profit potential on the shelf <span class="muted small">${periodLabel(period)}, unsold pulls</span></div>${hbars(rows, (m) => (m.potential > 0 ? m.potential : null), usd)}</div>
    </section>`;
  $("board").innerHTML = `
    <div class="podium">${order.map((i) => `<div class="pod p${i + 1} ${podium[i].user.id === meId ? "me" : ""}">
      <div class="pod-medal">${rankBadge(i)}</div>${heroBtn(podium[i].user, "lg")}
      <div class="pod-name">${esc(podium[i].user.name)}</div><div class="pod-val">${show(podium[i])}</div><div class="pod-block">${i + 1}</div></div>`).join("")}</div>
    <div class="board-list">${rows.map((m, i) => `<div class="board-row ${m.user.id === meId ? "me" : ""}">
      <span class="rank">${rankBadge(i)}</span>${heroBtn(m.user, "sm")}
      <div class="board-who"><b>${esc(m.user.name)}</b><div class="muted small">${m.sales} sold · ${plural(m.pulls, "pull")}${m.potential > 0 ? ` · ~${usd(m.potential)} on the shelf` : ""}</div></div>
      <span class="board-val">${show(m)}</span></div>`).join("")}</div>
    ${last ? `<p class="roast">${icon("skull", "ic-inline")} <b>${esc(last.user.name)}</b> ${ROASTS[Math.floor(Date.now() / DAY) % ROASTS.length]}</p>` : ""}
    ${chartsSection()}
    <p class="muted small center-text">Profit counts when you mark an item <b>Sold</b> in Inventory after sharing it. Weeks start Monday.</p>`;
  bindChartTips($("board"));
  drawBuysChart();
}

// ----- charts -----
const periodLabel = (p) => ({ week: "this week", month: "this month", year: "this year" })[p];

/** Horizontal bars, one per member, sorted high to low. Members with no value are listed as "—". */
function hbars(rows, get, fmt, max) {
  const items = rows.map((m) => ({ m, v: get(m) })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
  const top = max || Math.max(0, ...items.map((i) => i.v ?? 0));
  if (!items.some((i) => i.v != null)) return `<p class="muted small">Nothing yet. Share some pulls.</p>`;
  return `<div class="hbars">${items.map(({ m, v }) => `<div class="hbar-row" data-tip="${esc(`${m.user.name}: ${v == null ? "no pulls" : fmt(v)}`)}">
    <span class="hbar-name">${esc(m.user.name)}</span>
    <span class="hbar-track">${v != null && top > 0 ? `<i style="width:${Math.max(2, (v / top) * 100)}%"></i>` : ""}</span>
    <span class="hbar-val">${v == null ? "—" : fmt(v)}</span></div>`).join("")}</div>`;
}

async function drawBuysChart() {
  const box = $("chart-buys");
  if (!box) return;
  const weeks = [...Array(8)].map((_, i) => windowFor("week", i - 7));
  let buys;
  try {
    ({ buys } = await api(`lobbies/${lobby().id}/trend?since=${weeks[0].since}`));
  } catch (err) {
    box.textContent = err.message;
    return;
  }
  if (!$("chart-buys")) return;
  const counts = weeks.map((w) => buys.filter((t) => t >= w.since && t < w.until).length);
  const top = Math.max(1, ...counts);
  const label = (w) => new Date(w.since).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  box.className = "vbars";
  box.innerHTML = `<div class="vbars-plot">${counts.map((c, i) => `<div class="vbar-col" data-tip="${esc(`Week of ${label(weeks[i])}: ${plural(c, "buy")}`)}">
      ${i === 7 || c === top ? `<span class="vbar-num">${c}</span>` : ""}<i style="height:${c ? Math.max(3, (c / top) * 100) : 0}%" class="${i === 7 ? "now" : ""}"></i></div>`).join("")}</div>
    <div class="vbars-axis">${weeks.map((w, i) => `<span>${i === 7 ? "This wk" : i % 2 ? "" : label(w)}</span>`).join("")}</div>`;
  bindChartTips(box);
}

/** Tap or hover any [data-tip] in a chart to see its exact value. */
function bindChartTips(root) {
  let tip = document.getElementById("chart-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "chart-tip";
    tip.className = "chart-tip";
    tip.hidden = true;
    document.body.append(tip);
    document.addEventListener("pointerdown", (e) => { if (!e.target.closest("[data-tip]")) tip.hidden = true; });
  }
  root.querySelectorAll("[data-tip]").forEach((el) => {
    const show = () => {
      tip.textContent = el.dataset.tip;
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      const t = tip.getBoundingClientRect();
      tip.style.left = `${Math.min(window.innerWidth - t.width - 8, Math.max(8, r.left + r.width / 2 - t.width / 2))}px`;
      tip.style.top = `${Math.max(8, r.top - t.height - 6)}px`;
    };
    el.addEventListener("pointerenter", show);
    el.addEventListener("click", show);
    el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") tip.hidden = true; });
  });
}

// ----- awards -----
const AWARD_DEFS = [
  ["crown", "Flip Royalty", "Most profit banked", (m) => m.banked, (m) => signedUsd(m.banked), (v) => v > 0],
  ["rocket", "Moonshot", "Highest return on one pull", (m) => m.best_multiple || 0, (m) => fmtX(m.best_multiple), (v) => v >= 1],
  ["cart", "Bin Goblin", "Most pulls posted", (m) => m.pulls, (m) => plural(m.pulls, "pull"), (v) => v > 0],
  ["fire", "Hype Magnet", "Most reactions received", (m) => m.reactions, (m) => plural(m.reactions, "reaction"), (v) => v > 0],
  ["chat", "Trash Talker", "Most comments", (m) => m.comments, (m) => plural(m.comments, "comment"), (v) => v > 0],
  ["users", "Squad Leader", "Most hunts attended", (m) => m.meetups, (m) => plural(m.meetups, "hunt"), (v) => v > 0],
  ["star", "XP Grinder", "Most XP earned", (m) => m.xp, (m) => `${m.xp} XP`, (v) => v > 0],
  ["skull", "Biggest L", "Worst loss on a sale", (m) => (m.worst == null ? 0 : -m.worst), (m) => signedUsd(m.worst), (v) => v > 0],
];

function pullFeature(p, label, extra) {
  if (!p) return `<div class="card feature empty"><div class="feature-label">${label}</div><p class="muted small">Up for grabs. Go find something good.</p></div>`;
  return `<button class="card feature" data-open-post="${esc(p.id)}" type="button">
    <div class="feature-label">${label}</div>
    <div class="feature-row">${p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : ""}<div>
      <b>${esc(p.item_name || p.caption || "A find")}</b>
      <div class="muted small feature-who">${hero(postUser(p), "sm", { badge: false })} ${esc(p.user_name)}</div>
      <div class="feature-val">${extra}</div></div></div></button>`;
}

async function renderAwards() {
  const body = $("crew-body");
  const off = state.awards === "this" ? 0 : -1;
  body.innerHTML = `<div class="chips">${[["this", "This week"], ["last", "Last week"]].map(([k, l]) => `<button class="chip ${state.awards === k ? "active" : ""}" data-aw="${k}" type="button">${l}</button>`).join("")}</div>
    <div id="awards"><p class="muted center-text">Loading…</p></div>`;
  body.querySelectorAll("[data-aw]").forEach((b) => b.addEventListener("click", () => { state.awards = b.dataset.aw; renderAwards(); }));
  let week;
  let weekend;
  try {
    [week, weekend] = await Promise.all([getStats(windowFor("week", off)), getStats(windowFor("weekend", off))]);
    const w = windowFor("weekend", off);
    const f = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    weekend.label = `${f(w.since)} – ${f(w.until - DAY)}`;
  } catch (err) {
    $("awards").innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
    return;
  }
  if (!$("awards")) return;
  const bp = weekend.best_pull;
  const fav = week.crowd_favorite;
  const cards = AWARD_DEFS.map(([emoji, title, desc, score, show, ok]) => {
    const best = [...week.members].sort((a, b) => score(b) - score(a))[0];
    const won = best && ok(score(best));
    return `<div class="award ${won ? "won" : ""} ${won && best.user.id === state.me.user.id ? "mine" : ""}">
      <div class="award-emoji">${icon(emoji)}</div><div class="award-title">${title}</div><div class="muted small">${desc}</div>
      ${won ? `<div class="award-winner">${heroBtn(best.user, "md")}<span>${esc(best.user.name)}</span></div><div class="award-val">${show(best)}</div>` : `<div class="muted small award-open">Up for grabs</div>`}
    </div>`;
  }).join("");
  $("awards").innerHTML = `
    ${pullFeature(bp, `Best pull of the weekend <span class="muted small">${weekend.label}</span>`, bp ? `${signedUsd(bp.profit_usd)} ${bp.sold_usd != null ? "banked" : "potential"}` : "")}
    ${pullFeature(fav, "Crowd favorite", fav ? plural(fav.reaction_count, "reaction") : "")}
    <h4>${off ? "Last week's" : "This week's"} trophies</h4>
    <div class="awards-grid">${cards}</div>`;
  bindPostCards($("awards"));
}

// ---------- hunts (crew events) ----------
/** All upcoming hunts for the crew, like Discord's server Events list. */
async function openEvents() {
  openSheet(`<div class="events-head"><div><h3>Hunts</h3><span class="muted small">Bin drops, garage sale crawls and thrift runs</span></div>
      <button class="primary small" data-act="new-meetup" type="button">${icon("plus")} Plan a hunt</button></div>
    <div id="meetup-list" class="event-list"><p class="muted center-text">Loading…</p></div>`);
  $("sheet-body").querySelector('[data-act="new-meetup"]').addEventListener("click", openMeetupForm);
  if (state.meetups) drawMeetups();
  try {
    ({ meetups: state.meetups } = await api(`lobbies/${lobby().id}/meetups`));
  } catch (err) {
    if ($("meetup-list")) $("meetup-list").innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
    return;
  }
  drawMeetups();
}

function when(t) {
  const d = new Date(t);
  const diff = t - Date.now();
  const rel = diff < -3 * 3600000 ? "done" : diff < 0 ? "happening now" : diff < 3600000 ? `in ${Math.max(1, Math.round(diff / 60000))} min` : diff < DAY ? `in ${Math.round(diff / 3600000)} h` : `in ${Math.round(diff / DAY)} days`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · <b>${rel}</b>`;
}

function drawMeetups() {
  const list = $("meetup-list");
  if (!list) return;
  const ms = state.meetups || [];
  if (!ms.length) {
    list.innerHTML = `<div class="chat-welcome"><div class="welcome-icon">${icon("calendar")}</div><p class="muted">No hunts planned. Saturday bin drop? Garage sale crawl? Plan one and the crew can RSVP right in the chat.</p></div>`;
    return;
  }
  list.innerHTML = ms.map(eventCard).join("");
  bindEvents(list, redrawHunts);
}

/** A hunt as a Discord-style event card (Hunts tab and crew chat). */
function eventCard(m) {
  const meId = state.me.user.id;
  const [, kindIcon, label] = MEETUP_KINDS.find(([k]) => k === m.kind) || MEETUP_KINDS[4];
  const mine = (m.rsvps || []).find((r) => r.id === meId)?.status;
  const going = (m.rsvps || []).filter((r) => r.status === "going");
  const maybe = (m.rsvps || []).filter((r) => r.status === "maybe");
  const past = m.starts_at < Date.now() - 3 * 3600000;
  const live = !past && m.starts_at < Date.now();
  return `<article class="event ${past ? "past" : ""}" data-event="${esc(m.id)}">
    <div class="event-when ${live ? "live" : ""}">${icon("calendar", "ic-inline")} ${when(m.starts_at)}</div>
    <div class="event-title"><span class="event-kind">${icon(kindIcon)}</span><div><h3>${esc(m.title)}</h3><div class="muted small">${esc(label)} · by ${esc(m.user_name)}</div></div></div>
    ${m.place ? `<a class="event-place" href="https://maps.google.com/?q=${encodeURIComponent(m.place)}" target="_blank" rel="noopener">${icon("pin", "ic-inline")} ${esc(m.place)}</a>` : ""}
    ${m.notes ? `<p class="event-notes">${esc(m.notes)}</p>` : ""}
    <div class="going">${going.map((r) => heroBtn(r, "sm")).join("")}<span class="muted small">${going.length} going${maybe.length ? ` · ${maybe.length} maybe` : ""}</span></div>
    ${past ? "" : `<div class="rsvp">${[["going", "Going"], ["maybe", "Maybe"], ["no", "Can't go"]].map(([st, l]) => `<button class="rsvp-btn ${mine === st ? "active" : ""} rs-${st}" data-rsvp="${st}" data-m="${esc(m.id)}" type="button">${mine === st ? icon("check", "ic-inline") : ""}${l}</button>`).join("")}</div>`}
    <div class="event-actions">
      <button class="icon-text" data-mchat="${esc(m.id)}" type="button">${icon("thread")} Chat${m.comment_count ? ` · ${m.comment_count}` : ""}</button>
      <button class="icon-text" data-ics="${esc(m.id)}" type="button">${icon("calendar")} Calendar</button>
      ${m.user_id === meId ? `<button class="icon-text danger-text" data-mdel="${esc(m.id)}" type="button">${icon("trash")} Cancel</button>` : ""}
    </div>
  </article>`;
}

function bindEvents(root, redraw) {
  const meId = state.me.user.id;
  root.querySelectorAll("[data-rsvp]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await api(`meetups/${b.dataset.m}/rsvp`, { method: "POST", body: { status: b.dataset.rsvp } });
        const m = state.meetups.find((x) => x.id === b.dataset.m);
        m.rsvps = (m.rsvps || []).filter((r) => r.id !== meId);
        m.rsvps.push({ ...state.me.user, xp: state.me.stats.xp, status: b.dataset.rsvp });
        if (b.dataset.rsvp === "going") navigator.vibrate?.(30);
        redraw();
      } catch (err) {
        app.toast(err.message);
      }
    }),
  );
  root.querySelectorAll("[data-mchat]").forEach((b) => b.addEventListener("click", () => openMeetupChat(b.dataset.mchat)));
  root.querySelectorAll("[data-ics]").forEach((b) => b.addEventListener("click", () => downloadIcs(state.meetups.find((x) => x.id === b.dataset.ics))));
  root.querySelectorAll("[data-mdel]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm("Cancel this hunt for everyone?")) return;
      try {
        await api(`meetups/${b.dataset.mdel}`, { method: "DELETE" });
        state.meetups = state.meetups.filter((x) => x.id !== b.dataset.mdel);
        redraw();
      } catch (err) {
        app.toast(err.message);
      }
    }),
  );
}

/** Redraw whichever screen is showing hunts. */
function redrawHunts() {
  if (currentView === "crew") {
    const y = window.scrollY;
    drawChat();
    window.scrollTo(0, y);
  }
  if ($("meetup-list")) drawMeetups();
}

function nextSaturday8() {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  d.setHours(8, 0, 0, 0);
  return d;
}
const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function openMeetupForm() {
  openSheet(`<h3>Plan a hunt</h3>
    <div class="chips kind-chips">${MEETUP_KINDS.map(([k, e, l], i) => `<button class="chip small ${i === 0 ? "active" : ""}" data-kind="${k}" data-label="${esc(l)}" type="button">${icon(e, "ic-inline")} ${esc(l)}</button>`).join("")}</div>
    <form id="meetup-form">
      <label class="field"><span>What</span><input name="title" maxlength="80" value="Saturday bin store opening" required /></label>
      <label class="field"><span>When</span><input name="when" type="datetime-local" value="${localInput(nextSaturday8())}" required /></label>
      <label class="field"><span>Where</span><input name="place" maxlength="160" placeholder="Store name or address" /></label>
      <label class="field"><span>Notes</span><textarea name="notes" maxlength="600" rows="2" placeholder="Line up early, bring cash, $10 day…"></textarea></label>
      <button class="primary full" type="submit">Create event</button>
    </form>`);
  let kind = "binstore";
  const form = $("meetup-form");
  const titles = { binstore: "Saturday bin store opening", garage: "Garage sale crawl", thrift: "Thrift run", pallet: "Pallet pickup", other: "Bargain hunt" };
  $("sheet-body").querySelectorAll("[data-kind]").forEach((b) =>
    b.addEventListener("click", () => {
      $("sheet-body").querySelectorAll("[data-kind]").forEach((x) => x.classList.toggle("active", x === b));
      if (Object.values(titles).includes(form.title.value) || !form.title.value) form.title.value = titles[b.dataset.kind];
      kind = b.dataset.kind;
    }),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const startsAt = new Date(form.when.value).getTime();
    try {
      await api(`lobbies/${lobby().id}/meetups`, {
        method: "POST",
        body: { title: form.title.value, kind, starts_at: startsAt, place: form.place.value, notes: form.notes.value },
      });
      closeSheet();
      confetti();
      if (currentView === "crew") loadChat();
    } catch (err) {
      app.toast(err.message);
    }
  });
}

async function openMeetupChat(id) {
  const m = state.meetups.find((x) => x.id === id);
  openSheet(`<p class="muted center-text">Loading…</p>`);
  let comments;
  try {
    ({ comments } = await api(`meetups/${id}/comments`));
  } catch (err) {
    $("sheet-body").innerHTML = `<p class="muted center-text">${esc(err.message)}</p>`;
    return;
  }
  const draw = () => {
    $("sheet-body").innerHTML = `<div class="post-detail"><h3>${esc(m.title)}</h3><div class="muted small">${when(m.starts_at)}</div>
      <div class="comments">${commentList(comments)}</div>
      <div class="trash-chips">${["On my way", "Saving you a spot", "Running late", "Who's bringing coffee?", "Line is huge"].map((t) => `<button class="chip small" data-trash="${esc(t)}" type="button">${esc(t)}</button>`).join("")}</div>
      <form class="composer in-sheet" data-form="comment" autocomplete="off"><input name="body" maxlength="500" placeholder="Plan it out" required /><button class="composer-send" type="submit" aria-label="Send">${icon("send")}</button></form></div>`;
    bindComments($("sheet-body"), `meetups/${id}`, comments, () => {
      m.comment_count = comments.length;
      draw();
      redrawHunts();
    });
  };
  draw();
}

function downloadIcs(m) {
  const fmt = (t) => new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const escIcs = (s) => String(s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BinFlip//EN", "BEGIN:VEVENT",
    `UID:${m.id}@binflip`, `DTSTAMP:${fmt(Date.now())}`, `DTSTART:${fmt(m.starts_at)}`, `DTEND:${fmt(m.starts_at + 2 * 3600000)}`,
    `SUMMARY:${escIcs(m.title)}`, m.place ? `LOCATION:${escIcs(m.place)}` : "", m.notes ? `DESCRIPTION:${escIcs(m.notes)}` : "",
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = "binflip-hunt.ics";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- profile (in Settings) ----------
function renderProfile() {
  const box = $("profile");
  if (!box || !state.me) return;
  const { user, stats } = state.me;
  const L = levelInfo(stats.xp);
  box.innerHTML = `
    <div class="profile-head">
      <button class="hero-btn" data-act="armory" type="button" title="Armory">${hero({ ...user, xp: stats.xp }, "xl")}</button>
      <div class="profile-who">
        <input id="profile-name" value="${esc(user.name)}" maxlength="24" aria-label="Display name" />
        <div class="muted small">${user.guest ? "Guest account" : esc(user.ident)}</div>
      </div>
    </div>
    <div class="level-card">
      <div class="level-top"><b>Lv ${L.lvl} · ${esc(L.title)}</b><span class="muted small">${L.into}/${L.need} XP</span></div>
      <div class="xp-bar big"><i style="width:${Math.round((L.into / L.need) * 100)}%"></i></div>
      <div class="muted small">${stats.xp} XP total</div>
    </div>
    <div class="stats">
      <div class="stat"><b>${stats.pulls}</b><span>Pulls bragged</span></div>
      <div class="stat"><b>${stats.sales}</b><span>Flips sold</span></div>
      <div class="stat"><b>${signedUsd(stats.banked)}</b><span>Profit banked</span></div>
      <div class="stat"><b>${stats.reactions}</b><span>Reactions got</span></div>
    </div>
    <div class="profile-actions">
      <button class="primary" data-act="armory" type="button">${icon("sword")} Armory</button>
    </div>
    <details class="rating-why"><summary>How to earn XP</summary>
      <p class="small">Brag a pull +10 · post a find +5 · mark a bragged item sold +25 and +1 per $1 profit · each reaction you get +2 · each comment +1 · each hunt you show up to +15</p></details>
    ${user.guest ? `
    <form class="guest-save" id="guest-save">
      <b>Save your account</b>
      <p class="muted small">You're signed in as a guest. Add an email or phone and a password to keep your XP, gear and crews, and to sign in on another phone.</p>
      <label class="field"><span>Email or phone number</span><input name="ident" type="text" inputmode="email" autocomplete="username" autocapitalize="off" spellcheck="false" required /></label>
      <label class="field"><span>Password</span><input name="password" type="password" autocomplete="new-password" minlength="8" placeholder="8+ characters" required /></label>
      <button class="primary full" type="submit">Save account</button>
    </form>` : ""}
    <button class="ghost small danger-text" data-act="logout" type="button">Sign out</button>`;
  box.querySelector('[data-act="logout"]').addEventListener("click", () => {
    const msg = user.guest
      ? "Sign out of this guest account? Without saving it first, you can't get back into it (your scans, XP, gear and crews)."
      : "Sign out? Your scans are saved to your account and come back when you sign in.";
    if (confirm(msg)) signOut();
  });
  $("guest-save")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    f.querySelector("button").disabled = true;
    try {
      await api("auth/upgrade", { method: "POST", body: { ident: f.ident.value, password: f.password.value, name: $("profile-name").value } });
      app.toast("Account saved");
      confetti();
      await refreshMe();
    } catch (err) {
      app.toast(err.message);
      f.querySelector("button").disabled = false;
    }
  });
  $("profile-name").addEventListener("change", async (e) => {
    try {
      await api("me", { method: "PATCH", body: { name: e.target.value } });
      app.toast("Name saved");
      refreshMe();
    } catch (err) {
      app.toast(err.message);
    }
  });
  box.querySelectorAll('[data-act="armory"]').forEach((b) => b.addEventListener("click", openArmory));
}

// ---------- start ----------
let sheetOnClose = null;
export function initSocial(deps) {
  app = { ...app, ...deps };
  installHeroDefs();
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-hero]");
    if (b) {
      e.stopPropagation();
      openCharacter(b.dataset.hero);
    }
  }, true);
  $("sheet-close").addEventListener("click", () => { sheetOnClose?.(); sheetOnClose = null; closeSheet(); });
  $("sheet").addEventListener("click", (e) => {
    if (e.target.id === "sheet") { sheetOnClose?.(); sheetOnClose = null; closeSheet(); }
  });
  $("me-chip").addEventListener("click", () => app.showView("settings"));
  setupAuth();
  if (state.token) {
    $("auth").hidden = true;
    afterSignIn();
  } else {
    $("auth").hidden = false;
  }
  // Keep the unread dot and XP fresh while the app is open.
  setInterval(() => { if (!document.hidden && state.token) refreshMe(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && state.token) refreshMe(); });
}
