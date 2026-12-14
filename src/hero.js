// Draws a crew member as a barbarian: their emoji face with cape/aura behind, helm on top,
// weapon in the right hand and shield on the left. Pure SVG, so it's crisp at any size.
import { levelInfo, resolveGear } from "../shared/gear.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const C = {
  wood: "#a16207", woodDark: "#713f12", leather: "#92400e", leatherDark: "#5b2a0a",
  iron: "#cbd5e1", ironMid: "#94a3b8", ironDark: "#475569", bone: "#f5f5f4", boneDark: "#a8a29e",
  gold: "#facc15", goldDark: "#a16207", red: "#dc2626", redDark: "#7f1d1d", fur: "#a16207", furDark: "#713f12",
  wolf: "#9ca3af", wolfDark: "#4b5563", obsidian: "#1e1b4b", violet: "#a855f7", line: "#0f172a",
};
const L = `stroke="${C.line}" stroke-width="2" stroke-linejoin="round"`;

// ---- capes / auras (behind the face) ----
const CAPE = {
  none: "",
  fur: `<path d="M18 90 Q14 62 28 52 L72 52 Q86 62 82 90 L74 84 L66 92 L58 85 L50 93 L42 85 L34 92 L26 84 Z" fill="${C.fur}" ${L}/>
        <path d="M30 60 l4 6 M44 62 l3 6 M58 61 l3 6 M70 60 l3 6" stroke="${C.furDark}" stroke-width="2"/>`,
  wolf: `<path d="M24 38 L30 14 L42 32 Z M76 38 L70 14 L58 32 Z" fill="${C.wolf}" ${L}/>
         <path d="M28 30 L31 20 L37 30 Z M72 30 L69 20 L63 30 Z" fill="#fca5a5"/>
         <path d="M16 92 Q12 60 28 50 L72 50 Q88 60 84 92 L75 85 L67 93 L59 86 L50 94 L41 86 L33 93 L25 85 Z" fill="${C.wolf}" ${L}/>
         <path d="M28 62 l5 7 M46 64 l3 7 M60 63 l3 7 M72 62 l3 6" stroke="${C.wolfDark}" stroke-width="2"/>`,
  flame: `<g class="hero-flame"><path d="M50 4 C58 18 72 14 70 30 C80 24 88 34 84 46 C94 50 92 66 84 72 C90 84 78 94 66 90 L34 90 C22 94 10 84 16 72 C8 66 6 50 16 46 C12 34 20 24 30 30 C28 14 42 18 50 4 Z" fill="#f97316" opacity=".9"/>
          <path d="M50 16 C55 26 64 24 63 34 C71 32 76 42 72 50 C80 56 76 68 70 72 L30 72 C24 68 20 56 28 50 C24 42 29 32 37 34 C36 24 45 26 50 16 Z" fill="#facc15" opacity=".9"/></g>`,
  legend: `<circle cx="50" cy="54" r="48" fill="url(#hero-legend)"/>
           <g class="hero-spin"><path d="M50 2 L53 14 L47 14 Z M50 106 L53 94 L47 94 Z M2 54 L14 51 L14 57 Z M98 54 L86 51 L86 57 Z" fill="${C.gold}"/>
           <path d="M16 20 L25 27 L22 30 Z M84 20 L75 27 L78 30 Z M16 88 L25 81 L22 78 Z M84 88 L75 81 L78 78 Z" fill="${C.violet}"/></g>`,
};

// ---- helms (over the top of the head) ----
const horns = (fill, stroke = C.line) =>
  `<path d="M27 42 C14 40 8 28 10 14 C16 26 24 30 32 32 Z M73 42 C86 40 92 28 90 14 C84 26 76 30 68 32 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`;
const HELM = {
  none: "",
  cap: `<path d="M24 46 C24 24 76 24 76 46 Z" fill="${C.leather}" ${L}/><path d="M22 46 H78" stroke="${C.leatherDark}" stroke-width="5" stroke-linecap="round"/>
        <path d="M50 26 v18" stroke="${C.leatherDark}" stroke-width="2"/>`,
  horned: `${horns(C.bone)}<path d="M25 46 C25 22 75 22 75 46 Z" fill="${C.ironMid}" ${L}/><path d="M23 46 H77" stroke="${C.ironDark}" stroke-width="5" stroke-linecap="round"/>
           <circle cx="36" cy="40" r="1.8" fill="${C.ironDark}"/><circle cx="64" cy="40" r="1.8" fill="${C.ironDark}"/>`,
  ironhorn: `<path d="M27 42 C10 44 2 26 6 8 C12 24 22 28 32 30 Z M73 42 C90 44 98 26 94 8 C88 24 78 28 68 30 Z" fill="${C.bone}" ${L}/>
             <path d="M24 50 C24 18 76 18 76 50 Z" fill="${C.ironDark}" ${L}/><path d="M47 44 h6 v11 h-6 z" fill="${C.ironMid}" ${L}/>
             <path d="M22 50 H78" stroke="${C.ironMid}" stroke-width="6" stroke-linecap="round"/><path d="M50 20 v10" stroke="${C.ironMid}" stroke-width="3"/>`,
  crown: `${horns(C.gold, C.goldDark)}<path d="M25 46 C25 26 75 26 75 46 Z" fill="${C.goldDark}" ${L}/>
          <path d="M26 34 L32 16 L40 30 L50 10 L60 30 L68 16 L74 34 Z" fill="${C.gold}" ${L}/>
          <circle cx="50" cy="28" r="3.5" fill="${C.red}" ${L}/><path d="M23 46 H77" stroke="${C.gold}" stroke-width="5" stroke-linecap="round"/>`,
  skull: `<path d="M26 40 C8 40 0 22 6 6 C10 22 20 26 30 28 Z M74 40 C92 40 100 22 94 6 C90 22 80 26 70 28 Z" fill="#292524" ${L}/>
          <path d="M22 52 C18 18 82 18 78 52 L70 50 L66 56 L60 50 L54 56 L50 50 L46 56 L40 50 L34 56 L30 50 Z" fill="${C.bone}" ${L}/>
          <ellipse cx="38" cy="36" rx="6" ry="7" fill="#1c1917"/><ellipse cx="62" cy="36" rx="6" ry="7" fill="#1c1917"/>
          <circle cx="38" cy="37" r="1.6" fill="#ef4444"/><circle cx="62" cy="37" r="1.6" fill="#ef4444"/><path d="M47 44 L50 40 L53 44 Z" fill="#1c1917"/>`,
};

// ---- shields (lower left) ----
const SHIELD = {
  none: "",
  buckler: `<circle cx="20" cy="76" r="13" fill="${C.wood}" ${L}/><path d="M11 70 H29 M10 76 H30 M11 82 H29" stroke="${C.woodDark}" stroke-width="1.5"/>
            <circle cx="20" cy="76" r="13" fill="none" stroke="${C.ironMid}" stroke-width="3"/><circle cx="20" cy="76" r="3.5" fill="${C.ironMid}" ${L}/>`,
  round: `<circle cx="20" cy="75" r="15" fill="${C.red}" ${L}/><path d="M20 60 V90 M5 75 H35" stroke="${C.bone}" stroke-width="4"/>
          <circle cx="20" cy="75" r="15" fill="none" stroke="${C.ironDark}" stroke-width="3"/><circle cx="20" cy="75" r="5" fill="${C.iron}" ${L}/>`,
  spiked: `<path d="M20 56 L24 62 L33 59 L32 68 L40 72 L33 78 L37 87 L28 87 L24 96 L20 89 L16 96 L12 87 L3 87 L7 78 L0 72 L8 68 L7 59 L16 62 Z" fill="${C.iron}" ${L}/>
           <circle cx="20" cy="76" r="12" fill="${C.ironDark}" ${L}/><circle cx="20" cy="76" r="4" fill="${C.iron}"/>`,
  dragon: `<path d="M4 62 Q20 54 36 62 Q38 84 20 96 Q2 84 4 62 Z" fill="${C.redDark}" stroke="${C.gold}" stroke-width="3" stroke-linejoin="round"/>
           <path d="M12 66 q4 4 8 0 q4 4 8 0 M10 74 q5 4 10 0 q5 4 10 0 M13 82 q3.5 4 7 0 q3.5 4 7 0" stroke="${C.red}" stroke-width="2" fill="none"/>
           <circle cx="20" cy="72" r="3" fill="${C.gold}"/>`,
};

// ---- weapons (right hand) ----
const WEAPON = {
  club: `<path d="M70 96 L86 48" stroke="${C.woodDark}" stroke-width="7" stroke-linecap="round"/>
         <path d="M70 96 L86 48" stroke="${C.wood}" stroke-width="4" stroke-linecap="round"/>
         <ellipse cx="87" cy="42" rx="9" ry="12" transform="rotate(18 87 42)" fill="${C.wood}" ${L}/><path d="M83 36 l-4 -2 M90 46 l4 1 M88 34 l2 -4" stroke="${C.line}" stroke-width="2"/>`,
  handaxe: `<path d="M71 96 L86 46" stroke="${C.woodDark}" stroke-width="5" stroke-linecap="round"/>
            <path d="M82 48 C82 34 92 30 99 36 C96 44 96 52 99 60 C92 62 84 58 82 48 Z" fill="${C.iron}" ${L}/>`,
  battleaxe: `<path d="M70 98 L88 26" stroke="${C.woodDark}" stroke-width="5" stroke-linecap="round"/>
              <path d="M86 34 C96 22 104 34 100 48 C96 44 92 42 86 42 Z M86 34 C78 26 70 30 72 42 C76 40 80 40 86 42 Z" fill="${C.iron}" ${L}/>
              <circle cx="86" cy="38" r="2.5" fill="${C.ironDark}"/>`,
  warhammer: `<path d="M71 98 L87 32" stroke="${C.ironDark}" stroke-width="5" stroke-linecap="round"/>
              <rect x="74" y="18" width="28" height="18" rx="3" transform="rotate(14 88 27)" fill="${C.ironMid}" ${L}/>
              <path d="M79 21 l2 15 M95 25 l-3 14" transform="rotate(14 88 27)" stroke="${C.ironDark}" stroke-width="2"/>`,
  greatsword: `<path d="M74 92 L93 8 L98 12 L80 94 Z" fill="${C.iron}" ${L}/><path d="M77 92 L95 10" stroke="#fff" stroke-width="1" opacity=".7"/>
               <path d="M66 84 L90 92" stroke="${C.gold}" stroke-width="5" stroke-linecap="round"/>
               <path d="M76 90 L72 102" stroke="${C.leatherDark}" stroke-width="5" stroke-linecap="round"/>`,
  worldsplitter: `<path d="M70 100 L90 20" stroke="${C.violet}" stroke-width="9" stroke-linecap="round" opacity=".35"/>
                  <path d="M70 100 L90 20" stroke="${C.obsidian}" stroke-width="5" stroke-linecap="round"/>
                  <path d="M88 28 C100 12 112 28 104 46 C100 40 94 38 88 38 Z M88 28 C78 14 64 22 68 40 C74 36 80 36 88 38 Z" fill="${C.gold}" stroke="${C.violet}" stroke-width="2.5" stroke-linejoin="round"/>
                  <path d="M88 20 L91 10 L94 20" fill="${C.violet}"/><circle cx="88" cy="33" r="3.5" fill="${C.violet}"/>`,
};

/**
 * A crew member's character.
 * @param {{avatar:string, gear?:object|string, xp?:number}} u
 * @param {"sm"|"md"|"lg"|"xl"|"xxl"} size
 */
export function hero(u, size = "md", { badge = true } = {}) {
  const { lvl } = levelInfo(u.xp || 0);
  const g = resolveGear(u.gear, lvl);
  return `<span class="hero hero-${size}" title="Lv ${lvl}"><svg viewBox="-6 -6 112 112" aria-hidden="true">
    ${CAPE[g.cape]}
    <circle cx="50" cy="62" r="26" fill="#334155" stroke="${C.line}" stroke-width="2"/>
    <text x="50" y="75" text-anchor="middle" font-size="30">${esc(u.avatar || "🦝")}</text>
    ${HELM[g.helm]}${SHIELD[g.shield]}${WEAPON[g.weapon]}
  </svg>${badge ? `<b class="hero-lvl">${lvl}</b>` : ""}</span>`;
}

/** One item drawn alone, for the armory buttons. */
export function gearIcon(slot, id) {
  const art = { weapon: WEAPON, helm: HELM, shield: SHIELD, cape: CAPE }[slot][id] || "";
  const view = { weapon: "60 0 50 106", helm: "0 0 100 64", shield: "-4 52 48 48", cape: "0 0 100 100" }[slot];
  return art ? `<svg viewBox="${view}" class="gear-icon" aria-hidden="true">${art}</svg>` : `<span class="gear-none">∅</span>`;
}

/** Shared SVG defs (gradients) — added once to the page. */
export function installHeroDefs() {
  if (document.getElementById("hero-defs")) return;
  const d = document.createElement("div");
  d.innerHTML = `<svg id="hero-defs" width="0" height="0" style="position:absolute"><defs>
    <radialGradient id="hero-legend"><stop offset="0" stop-color="#facc15" stop-opacity=".9"/><stop offset=".55" stop-color="#a855f7" stop-opacity=".55"/><stop offset="1" stop-color="#a855f7" stop-opacity="0"/></radialGradient>
  </defs></svg>`;
  document.body.append(d.firstElementChild);
}
