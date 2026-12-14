// Crew characters: chunky cartoon fantasy heroes (Human, Dwarf, Skeleton) drawn in SVG,
// wearing the gear they've unlocked — weapon in hand, shield on the arm, armor on the body,
// helm on the head, cape on the back. Idle animations (breathing, blinking, weapon sway,
// cape flutter, eye-fire) give each one some life; every character gets its own rhythm.
import { levelInfo, resolveGear, TONES } from "../shared/gear.js";

const C = {
  line: "#1a1423",
  wood: "#a16207", woodDark: "#6b3d0f", leather: "#9a4a14", leatherDark: "#5b2a0a",
  iron: "#d5dde7", ironMid: "#9aa8b8", ironDark: "#4b5768",
  gold: "#fbbf24", goldDark: "#a16207", red: "#dc2626", redDark: "#7f1d1d",
  bone: "#ece6da", boneDark: "#b3a998", obsidian: "#231c46", violet: "#a855f7",
  fur: "#8a5a2b", furDark: "#5c3a19", wolf: "#9aa3ad", wolfDark: "#5b636d",
};
const ST = `stroke="${C.line}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"`;

// ---------- body layout per race ----------
const RACE = {
  human: {
    head: { y: 37, r: 17 }, torso: { x: 43, y: 55, w: 34, h: 32 },
    sL: [45, 60], sR: [75, 60], legs: { top: 84, x: [53, 67], w: 10 },
    tunic: "#2f6fd6", tunicDark: "#1d4c9e", pants: "#3f4656", boots: "#4a2f1d",
  },
  dwarf: {
    head: { y: 46, r: 17 }, torso: { x: 38, y: 62, w: 44, h: 29 },
    sL: [40, 67], sR: [80, 67], legs: { top: 88, x: [51, 69], w: 13 },
    tunic: "#b4531a", tunicDark: "#7c3510", pants: "#57534e", boots: "#2b2320", beard: "#c2410c", beardDark: "#8a2c07",
  },
  skeleton: {
    head: { y: 37, r: 15 }, torso: { x: 46, y: 55, w: 28, h: 30 },
    sL: [47, 59], sR: [73, 59], legs: { top: 84, x: [54, 66], w: 4 },
    tunic: "#4c1d95", tunicDark: "#2e1065",
  },
};

// ---------- weapons (drawn at the hand, pointing up) ----------
const WEAPON = {
  club: `<path d="M0 8 V-24" stroke="${C.woodDark}" stroke-width="6.5" stroke-linecap="round"/><path d="M0 8 V-24" stroke="${C.wood}" stroke-width="3.5" stroke-linecap="round"/>
    <ellipse cx="0" cy="-32" rx="7.5" ry="11" fill="${C.wood}" ${ST}/><path d="M-7 -36 l-4 -2 M7 -28 l4 1 M2 -42 l1 -4 M-4 -27 l-3 2" stroke="${C.line}" stroke-width="2.2" stroke-linecap="round"/>`,
  handaxe: `<path d="M0 9 V-30" stroke="${C.woodDark}" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M-1 -31 C9 -38 19 -33 19 -22 C13 -23 6 -21 -1 -18 Z" fill="${C.iron}" ${ST}/><path d="M17 -31 Q19 -27 18 -23" stroke="#fff" stroke-width="1.2" fill="none"/>`,
  battleaxe: `<path d="M0 13 V-44" stroke="${C.woodDark}" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M0 -42 C12 -52 25 -42 23 -26 C15 -28 7 -28 0 -30 Z M0 -42 C-12 -52 -25 -42 -23 -26 C-15 -28 -7 -28 0 -30 Z" fill="${C.iron}" ${ST}/>
    <circle cx="0" cy="-36" r="2.6" fill="${C.ironDark}"/><path d="M0 -44 L0 -50" stroke="${C.ironMid}" stroke-width="3" stroke-linecap="round"/>`,
  warhammer: `<path d="M0 13 V-34" stroke="${C.ironDark}" stroke-width="4.5" stroke-linecap="round"/>
    <rect x="-15" y="-47" width="30" height="15" rx="3" fill="${C.ironMid}" ${ST}/><rect x="-15" y="-47" width="6" height="15" rx="2" fill="${C.ironDark}"/><rect x="9" y="-47" width="6" height="15" rx="2" fill="${C.ironDark}"/>
    <path d="M-6 -44 h12" stroke="#fff" stroke-width="1.2" opacity=".7"/>`,
  greatsword: `<path d="M0 9 V-4" stroke="${C.leatherDark}" stroke-width="4.5" stroke-linecap="round"/><circle cx="0" cy="11" r="3" fill="${C.gold}" ${ST}/>
    <path d="M-3.8 -8 L3.8 -8 L3.2 -58 L0 -65 L-3.2 -58 Z" fill="${C.iron}" ${ST}/><path d="M0 -10 V-57" stroke="${C.ironMid}" stroke-width="1.3"/>
    <path d="M-11 -6 H11" stroke="${C.gold}" stroke-width="4.5" stroke-linecap="round"/><path d="M-11 -6 H11" stroke="${C.line}" stroke-width="1" opacity=".5"/>`,
  worldsplitter: `<g class="h-pulse"><path d="M0 14 V-50" stroke="${C.violet}" stroke-width="10" stroke-linecap="round" opacity=".35"/></g>
    <path d="M0 14 V-50" stroke="${C.obsidian}" stroke-width="5" stroke-linecap="round"/>
    <path d="M0 -44 C14 -58 30 -44 26 -24 C17 -27 8 -27 0 -29 Z M0 -44 C-14 -58 -30 -44 -26 -24 C-17 -27 -8 -27 0 -29 Z" fill="${C.gold}" stroke="${C.violet}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M-3 -50 L0 -60 L3 -50 Z" fill="${C.violet}"/><circle cx="0" cy="-37" r="3.6" fill="${C.violet}" ${ST}/>`,
};

// ---------- shields (centred on the hand) ----------
const SHIELD = {
  none: "",
  buckler: `<circle r="11.5" fill="${C.wood}" ${ST}/><path d="M-9 -5 H9 M-11 1 H11 M-9 7 H9" stroke="${C.woodDark}" stroke-width="1.3"/>
    <circle r="11.5" fill="none" stroke="${C.ironMid}" stroke-width="2.6"/><circle r="3.4" fill="${C.ironMid}" ${ST}/>`,
  round: `<circle r="13.5" fill="${C.red}" ${ST}/><path d="M0 -13 V13 M-13 0 H13" stroke="${C.bone}" stroke-width="3.6"/>
    <circle r="13.5" fill="none" stroke="${C.ironDark}" stroke-width="2.8"/><circle r="4.2" fill="${C.iron}" ${ST}/>`,
  spiked: `<path d="M0 -17 L4 -11 L12 -13 L11 -5 L17 0 L11 5 L12 13 L4 11 L0 17 L-4 11 L-12 13 L-11 5 L-17 0 L-11 -5 L-12 -13 L-4 -11 Z" fill="${C.iron}" ${ST}/>
    <circle r="10.5" fill="${C.ironDark}" ${ST}/><circle r="3.5" fill="${C.iron}"/>`,
  dragon: `<path d="M-13 -12 Q0 -19 13 -12 Q14 8 0 20 Q-14 8 -13 -12 Z" fill="${C.redDark}" stroke="${C.gold}" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M-8 -7 q4 4 8 0 q4 4 8 0 M-9 1 q4.5 4 9 0 q4.5 4 9 0 M-6 9 q3 4 6 0 q3 4 6 0" stroke="${C.red}" stroke-width="1.8" fill="none"/>
    <circle cx="0" cy="-4" r="2.6" fill="${C.gold}"/>`,
};

// ---------- helms (head-local, head radius 17) ----------
const horns = (fill, stroke = C.line, big = 1) =>
  `<path d="M-14 -8 C-${26 * big} -8 -${32 * big} -20 -${30 * big} -${34 * big} C-${24 * big} -22 -18 -18 -10 -16 Z M14 -8 C${26 * big} -8 ${32 * big} -20 ${30 * big} -${34 * big} C${24 * big} -22 18 -18 10 -16 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`;
const HELM = {
  none: "",
  cap: `<path d="M-18 -3 C-18 -26 18 -26 18 -3 Z" fill="${C.leather}" ${ST}/><path d="M-19.5 -3 H19.5" stroke="${C.leatherDark}" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M0 -22 V-5" stroke="${C.leatherDark}" stroke-width="1.6"/>`,
  horned: `${horns(C.bone)}<path d="M-18.5 -1 C-18.5 -27 18.5 -27 18.5 -1 Z" fill="${C.ironMid}" ${ST}/><path d="M-19.5 -1 H19.5" stroke="${C.ironDark}" stroke-width="4.5" stroke-linecap="round"/>
    <circle cx="-9" cy="-7" r="1.5" fill="${C.ironDark}"/><circle cx="9" cy="-7" r="1.5" fill="${C.ironDark}"/><path d="M-6 -20 Q0 -23 6 -20" stroke="#fff" stroke-width="1.2" fill="none" opacity=".6"/>`,
  ironhorn: `${horns(C.bone, C.line, 1.15)}<path d="M-19.5 3 C-19.5 -28 19.5 -28 19.5 3 Z" fill="${C.ironDark}" ${ST}/>
    <path d="M-19.5 -3 L-19 10 L-13 9 L-13 -2 Z M19.5 -3 L19 10 L13 9 L13 -2 Z" fill="${C.ironMid}" ${ST}/>
    <rect x="-2" y="-4" width="4" height="12" rx="1.5" fill="${C.ironMid}" ${ST}/><path d="M-20 -3 H20" stroke="${C.ironMid}" stroke-width="5" stroke-linecap="round"/><path d="M0 -27 V-19" stroke="${C.ironMid}" stroke-width="3"/>`,
  crown: `${horns(C.gold, C.goldDark)}<path d="M-18.5 -1 C-18.5 -25 18.5 -25 18.5 -1 Z" fill="${C.goldDark}" ${ST}/>
    <path d="M-17 -12 L-12 -30 L-6 -17 L0 -35 L6 -17 L12 -30 L17 -12 Z" fill="${C.gold}" ${ST}/><circle cx="0" cy="-20" r="3.2" fill="${C.red}" ${ST}/>
    <path d="M-19.5 -1 H19.5" stroke="${C.gold}" stroke-width="4.5" stroke-linecap="round"/>`,
  skull: `<path d="M-14 -10 C-30 -10 -38 -26 -32 -42 C-28 -28 -20 -24 -10 -20 Z M14 -10 C30 -10 38 -26 32 -42 C28 -28 20 -24 10 -20 Z" fill="#2b2420" ${ST}/>
    <path d="M-20 1 C-22 -30 22 -30 20 1 L14 -1 L11 5 L7 -1 L3 5 L0 -1 L-3 5 L-7 -1 L-11 5 L-14 -1 Z" fill="${C.bone}" ${ST}/>
    <ellipse cx="-7" cy="-11" rx="4.5" ry="5" fill="#1c1917"/><ellipse cx="7" cy="-11" rx="4.5" ry="5" fill="#1c1917"/>
    <circle cx="-7" cy="-10" r="1.5" fill="#ef4444"/><circle cx="7" cy="-10" r="1.5" fill="#ef4444"/><path d="M-2 -4 L0 -8 L2 -4 Z" fill="#1c1917"/>`,
};

// ---------- armor (on the torso) + shoulder pieces ----------
const torsoPath = ({ x, y, w, h }) => `M${x} ${y + 5} Q${x} ${y} ${x + 5} ${y} H${x + w - 5} Q${x + w} ${y} ${x + w} ${y + 5} L${x + w - 3} ${y + h} H${x + 3} Z`;
const belt = (t, color = C.leatherDark, buckle = C.gold) =>
  `<rect x="${t.x + 2}" y="${t.y + t.h - 7}" width="${t.w - 4}" height="5.5" rx="1.5" fill="${color}" ${ST}/><rect x="${t.x + t.w / 2 - 3.5}" y="${t.y + t.h - 7.5}" width="7" height="6.5" rx="1.5" fill="${buckle}" ${ST}/>`;
const dome = ([sx, sy], fill, extra = "") => `<path d="M${sx - 9} ${sy + 3} C${sx - 10} ${sy - 9} ${sx + 10} ${sy - 9} ${sx + 9} ${sy + 3} Z" fill="${fill}" ${ST}/>${extra}`;
const SLEEVE = { leather: C.leather, chain: C.ironMid, plate: C.iron, gilded: C.gold, doom: C.obsidian };

function armor(id, t, b) {
  const cx = t.x + t.w / 2;
  switch (id) {
    case "leather":
      return {
        body: `<path d="${torsoPath(t)}" fill="${C.leather}" ${ST}/><path d="M${cx} ${t.y + 2} V${t.y + t.h - 8}" stroke="${C.leatherDark}" stroke-width="2"/>
          <path d="M${t.x + 6} ${t.y + 6} V${t.y + t.h - 9} M${t.x + t.w - 6} ${t.y + 6} V${t.y + t.h - 9}" stroke="#d6a16a" stroke-width="1" stroke-dasharray="2 2"/>${belt(t)}`,
        shoulders: `<ellipse cx="${b.sL[0]}" cy="${b.sL[1] - 1}" rx="7" ry="4.5" fill="${C.leatherDark}" ${ST}/><ellipse cx="${b.sR[0]}" cy="${b.sR[1] - 1}" rx="7" ry="4.5" fill="${C.leatherDark}" ${ST}/>`,
      };
    case "chain":
      return {
        body: `<path d="${torsoPath(t)}" fill="url(#hero-chain)" ${ST}/>${belt(t)}`,
        shoulders: dome(b.sL, C.ironMid) + dome(b.sR, C.ironMid),
      };
    case "plate":
      return {
        body: `<path d="${torsoPath(t)}" fill="${C.iron}" ${ST}/><path d="M${cx} ${t.y + 3} V${t.y + t.h - 8}" stroke="${C.ironMid}" stroke-width="2"/>
          <path d="M${t.x + 5} ${t.y + 12} Q${cx} ${t.y + 18} ${t.x + t.w - 5} ${t.y + 12}" stroke="${C.ironMid}" stroke-width="1.6" fill="none"/>${belt(t, C.ironDark, C.iron)}`,
        shoulders: dome(b.sL, C.iron, `<path d="M${b.sL[0] - 6} ${b.sL[1]} h12" stroke="${C.ironMid}" stroke-width="1.4"/>`) + dome(b.sR, C.iron, `<path d="M${b.sR[0] - 6} ${b.sR[1]} h12" stroke="${C.ironMid}" stroke-width="1.4"/>`),
      };
    case "gilded":
      return {
        body: `<path d="${torsoPath(t)}" fill="${C.gold}" ${ST}/><path d="M${cx} ${t.y + 3} V${t.y + t.h - 8}" stroke="${C.goldDark}" stroke-width="2"/>
          <path d="M${t.x + 5} ${t.y + 12} Q${cx} ${t.y + 19} ${t.x + t.w - 5} ${t.y + 12}" stroke="${C.goldDark}" stroke-width="1.8" fill="none"/>
          <circle cx="${cx}" cy="${t.y + 9}" r="3" fill="${C.red}" ${ST}/>${belt(t, C.redDark, C.gold)}`,
        shoulders: dome(b.sL, C.gold, `<circle cx="${b.sL[0]}" cy="${b.sL[1] - 2}" r="1.8" fill="${C.red}"/>`) + dome(b.sR, C.gold, `<circle cx="${b.sR[0]}" cy="${b.sR[1] - 2}" r="1.8" fill="${C.red}"/>`),
      };
    case "doom": {
      const spikes = ([sx, sy]) => `<path d="M${sx - 6} ${sy - 4} L${sx - 9} ${sy - 14} L${sx - 2} ${sy - 6} M${sx + 6} ${sy - 4} L${sx + 9} ${sy - 14} L${sx + 2} ${sy - 6} M${sx} ${sy - 6} L${sx} ${sy - 16}" fill="${C.obsidian}" stroke="${C.line}" stroke-width="2.4" stroke-linecap="round"/>`;
      return {
        body: `<path d="${torsoPath(t)}" fill="${C.obsidian}" ${ST}/>
          <g class="h-pulse"><path d="M${cx} ${t.y + 5} V${t.y + t.h - 9} M${cx - 7} ${t.y + 10} L${cx} ${t.y + 15} L${cx + 7} ${t.y + 10}" stroke="${C.violet}" stroke-width="2" fill="none"/></g>${belt(t, "#111", C.violet)}`,
        shoulders: spikes(b.sL) + dome(b.sL, C.obsidian) + spikes(b.sR) + dome(b.sR, C.obsidian),
      };
    }
    default:
      return { body: "", shoulders: "" };
  }
}

// ---------- capes / auras ----------
function cape(id, t) {
  const L = t.x;
  const R = t.x + t.w;
  const jag = (c1, c2) => `M${L + 3} ${t.y + 3} H${R - 3} L${R + 11} 109 L${R + 4} 105 L${R - 3} 111 L${(L + R) / 2 + 4} 106 L${(L + R) / 2 - 4} 111 L${L + 3} 105 L${L - 4} 111 L${L - 11} 109 Z`;
  const collar = (fill, dark, ears = false) =>
    `${ears ? `<path d="M${L + 2} ${t.y + 1} L${L + 5} ${t.y - 9} L${L + 10} ${t.y} Z M${R - 2} ${t.y + 1} L${R - 5} ${t.y - 9} L${R - 10} ${t.y} Z" fill="${fill}" ${ST}/>` : ""}
     <path d="M${L - 2} ${t.y + 4} Q${L} ${t.y - 4} ${L + 8} ${t.y - 2} Q${(L + R) / 2} ${t.y + 6} ${R - 8} ${t.y - 2} Q${R} ${t.y - 4} ${R + 2} ${t.y + 4} Q${(L + R) / 2} ${t.y + 12} ${L - 2} ${t.y + 4} Z" fill="${fill}" ${ST}/>
     <path d="M${L + 4} ${t.y + 3} l2 3 M${L + 12} ${t.y + 5} l1 3 M${R - 4} ${t.y + 3} l-2 3 M${R - 12} ${t.y + 5} l-1 3" stroke="${dark}" stroke-width="1.4"/>`;
  switch (id) {
    case "fur":
      return { back: `<g class="h-cape"><path d="${jag()}" fill="${C.fur}" ${ST}/><path d="M${L + 2} 90 l3 6 M${R - 2} 92 l-3 6 M${(L + R) / 2} 95 l0 6" stroke="${C.furDark}" stroke-width="1.6"/></g>`, front: collar(C.fur, C.furDark) };
    case "wolf":
      return { back: `<g class="h-cape"><path d="${jag()}" fill="${C.wolf}" ${ST}/><path d="M${L + 2} 90 l3 6 M${R - 2} 92 l-3 6 M${(L + R) / 2} 95 l0 6" stroke="${C.wolfDark}" stroke-width="1.6"/></g>`, front: collar(C.wolf, C.wolfDark, true) };
    case "flame":
      return {
        back: `<g class="h-flame"><path d="M60 4 C68 18 80 12 79 28 C90 22 100 34 95 48 C106 54 104 72 95 78 C102 92 88 112 74 108 L46 108 C32 112 18 92 25 78 C16 72 14 54 25 48 C20 34 30 22 41 28 C40 12 52 18 60 4 Z" fill="#f97316" opacity=".85"/>
          <path d="M60 18 C65 28 74 26 73 37 C81 35 87 46 82 54 C90 60 86 74 80 78 L40 78 C34 74 30 60 38 54 C33 46 39 35 47 37 C46 26 55 28 60 18 Z" fill="#facc15" opacity=".8"/></g>`,
        front: "",
      };
    case "legend":
      return {
        back: `<circle cx="60" cy="66" r="56" fill="url(#hero-legend)"/>
          <g class="h-spin"><path d="M60 2 L63 14 L57 14 Z M60 130 L63 118 L57 118 Z M4 66 L16 63 L16 69 Z M116 66 L104 63 L104 69 Z" fill="${C.gold}"/>
          <path d="M20 26 L29 33 L26 36 Z M100 26 L91 33 L94 36 Z M20 106 L29 99 L26 96 Z M100 106 L91 99 L94 96 Z" fill="${C.violet}"/></g>`,
        front: "",
      };
    default:
      return { back: "", front: "" };
  }
}

// ---------- heads ----------
function head(race, tone, b) {
  const eyes = (dy = 1, size = 1) => `<g class="h-blink">
    <ellipse cx="-6" cy="${dy}" rx="${3.6 * size}" ry="${4.2 * size}" fill="#fff" ${ST}/><ellipse cx="6" cy="${dy}" rx="${3.6 * size}" ry="${4.2 * size}" fill="#fff" ${ST}/>
    <circle cx="-5.2" cy="${dy + 0.8}" r="${2.1 * size}" fill="#1f2937"/><circle cx="6.8" cy="${dy + 0.8}" r="${2.1 * size}" fill="#1f2937"/>
    <circle cx="-4.4" cy="${dy - 0.2}" r=".8" fill="#fff"/><circle cx="7.6" cy="${dy - 0.2}" r=".8" fill="#fff"/></g>`;
  if (race === "skeleton") {
    return `<circle cx="0" cy="-2" r="15" fill="${C.bone}" ${ST}/>
      <g class="h-jaw"><rect x="-9" y="8" width="18" height="8" rx="3" fill="${C.bone}" ${ST}/><path d="M-5 8 V13 M-1.5 8 V14 M2 8 V14 M5.5 8 V13" stroke="${C.boneDark}" stroke-width="1.2"/></g>
      <ellipse cx="-6" cy="0" rx="4.6" ry="5.2" fill="#1c1917"/><ellipse cx="6" cy="0" rx="4.6" ry="5.2" fill="#1c1917"/>
      <g class="h-glow"><circle cx="-6" cy="0.5" r="4" fill="${tone}" opacity=".35"/><circle cx="6" cy="0.5" r="4" fill="${tone}" opacity=".35"/>
      <circle cx="-6" cy="0.5" r="1.9" fill="${tone}"/><circle cx="6" cy="0.5" r="1.9" fill="${tone}"/></g>
      <path d="M-1.8 6 L0 3 L1.8 6 Z" fill="#1c1917"/><path d="M-11 -10 Q-6 -14 -1 -12" stroke="${C.boneDark}" stroke-width="1.2" fill="none"/>`;
  }
  const ears = `<circle cx="-17" cy="2" r="4" fill="${tone}" ${ST}/><circle cx="17" cy="2" r="4" fill="${tone}" ${ST}/>`;
  if (race === "dwarf") {
    return `${ears}<circle r="17" fill="${tone}" ${ST}/>
      <path d="M-18 -2 C-19 -20 19 -20 18 -2 C14 -9 8 -12 0 -12 C-8 -12 -14 -9 -18 -2 Z" fill="${b.beard}" ${ST}/>
      ${eyes(-1, 0.9)}
      <path d="M-11 -7 L-2 -5 M11 -7 L2 -5" stroke="${b.beardDark}" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M-17 2 C-19 20 -10 33 0 37 C10 33 19 20 17 2 C11 11 -11 11 -17 2 Z" fill="${b.beard}" ${ST}/>
      <path d="M-8 16 Q-6 26 -4 33 M8 16 Q6 26 4 33 M0 14 V34" stroke="${b.beardDark}" stroke-width="1.3" fill="none"/>
      <rect x="-7" y="33" width="4" height="5" rx="1.5" fill="${C.gold}" ${ST}/><rect x="3" y="33" width="4" height="5" rx="1.5" fill="${C.gold}" ${ST}/>
      <path d="M-11 10 C-5 6 5 6 11 10 C6 14 -6 14 -11 10 Z" fill="${b.beardDark}" ${ST}/>
      <ellipse cx="0" cy="5" rx="5" ry="4.5" fill="${tone}" ${ST}/><ellipse cx="-1.4" cy="3.6" rx="1.6" ry="1.1" fill="#fff" opacity=".5"/>`;
  }
  // human
  return `${ears}<circle r="17" fill="${tone}" ${ST}/>
    <path d="M-18 -1 C-20 -23 20 -25 18 -2 C14 -11 6 -14 -2 -12 C-8 -10 -14 -8 -18 -1 Z" fill="#5a3418" ${ST}/>
    ${eyes(1)}
    <path d="M-10 -5 Q-6 -7 -2 -5.5 M2 -5.5 Q6 -7 10 -5" stroke="#5a3418" stroke-width="2" fill="none" stroke-linecap="round"/>
    <path d="M0 4 q2.2 4 -1 5" stroke="${C.line}" stroke-width="1.3" fill="none" opacity=".6"/>
    <path d="M-5 11 Q0 15 5 11" stroke="${C.line}" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <circle cx="-10" cy="8" r="2.6" fill="#f87171" opacity=".3"/><circle cx="10" cy="8" r="2.6" fill="#f87171" opacity=".3"/>`;
}

// ---------- limbs ----------
function arm(race, b, [sx, sy], [hx, hy], sleeve, tone, cls, held) {
  const skin = race === "skeleton" ? C.bone : tone;
  const limb =
    race === "skeleton"
      ? `<path d="M0 0 L${hx * 0.5} ${hy * 0.5} L${hx} ${hy}" stroke="${C.line}" stroke-width="5.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
         <path d="M0 0 L${hx * 0.5} ${hy * 0.5} L${hx} ${hy}" stroke="${C.bone}" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
         <circle cx="${hx * 0.5}" cy="${hy * 0.5}" r="2.6" fill="${C.bone}" ${ST}/>`
      : `<path d="M0 0 L${hx * 0.55} ${hy * 0.55}" stroke="${C.line}" stroke-width="11" stroke-linecap="round"/><path d="M0 0 L${hx * 0.55} ${hy * 0.55}" stroke="${sleeve}" stroke-width="8" stroke-linecap="round"/>
         <path d="M${hx * 0.55} ${hy * 0.55} L${hx} ${hy}" stroke="${C.line}" stroke-width="8.5" stroke-linecap="round"/><path d="M${hx * 0.55} ${hy * 0.55} L${hx} ${hy}" stroke="${skin}" stroke-width="5.8" stroke-linecap="round"/>`;
  return `<g transform="translate(${sx} ${sy})"><g class="${cls}">${limb}${held.under}<circle cx="${hx}" cy="${hy}" r="${race === "skeleton" ? 3.4 : 4.6}" fill="${skin}" ${ST}/>${held.over}</g></g>`;
}

function legs(race, b) {
  const { top, x, w } = b.legs;
  if (race === "skeleton") {
    return `${x.map((lx) => `<path d="M${lx} ${top} L${lx} 110" stroke="${C.line}" stroke-width="6" stroke-linecap="round"/><path d="M${lx} ${top} L${lx} 110" stroke="${C.bone}" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="${lx}" cy="${(top + 110) / 2}" r="2.6" fill="${C.bone}" ${ST}/><path d="M${lx - 2} 111 h${lx < 60 ? -6 : 6}" stroke="${C.bone}" stroke-width="3.4" stroke-linecap="round"/>`).join("")}
      <path d="M50 ${top - 3} H70 L67 ${top + 12} L63 ${top + 7} L60 ${top + 14} L57 ${top + 7} L53 ${top + 12} Z" fill="${b.tunic}" ${ST}/>`;
  }
  return x.map((lx) => `<rect x="${lx - w / 2}" y="${top}" width="${w}" height="${104 - top}" rx="3" fill="${b.pants}" ${ST}/>
    <path d="M${lx - w / 2 - 1} 102 H${lx + w / 2 + 1} L${lx + w / 2 + (lx < 60 ? 0 : 4)} 112 H${lx - w / 2 - (lx < 60 ? 4 : 0)} Z" fill="${b.boots}" ${ST}/>`).join("");
}

function torso(race, b, tone, arm_) {
  const t = b.torso;
  if (race === "skeleton") {
    const cx = t.x + t.w / 2;
    const ribs = [0, 1, 2, 3].map((i) => `<path d="M${t.x + 3 + i} ${t.y + 6 + i * 6} Q${cx} ${t.y + 11 + i * 6} ${t.x + t.w - 3 - i} ${t.y + 6 + i * 6}" stroke="${C.line}" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M${t.x + 3 + i} ${t.y + 6 + i * 6} Q${cx} ${t.y + 11 + i * 6} ${t.x + t.w - 3 - i} ${t.y + 6 + i * 6}" stroke="${C.bone}" stroke-width="2.8" fill="none" stroke-linecap="round"/>`).join("");
    return `<path d="M${cx} ${t.y - 6} V${t.y + t.h}" stroke="${C.line}" stroke-width="6.5" stroke-linecap="round"/><path d="M${cx} ${t.y - 6} V${t.y + t.h}" stroke="${C.bone}" stroke-width="4" stroke-linecap="round"/>
      ${ribs}<path d="M${t.x + 2} ${t.y + 2} H${t.x + t.w - 2}" stroke="${C.line}" stroke-width="5.5" stroke-linecap="round"/><path d="M${t.x + 2} ${t.y + 2} H${t.x + t.w - 2}" stroke="${C.bone}" stroke-width="3" stroke-linecap="round"/>
      ${arm_.body}`;
  }
  return `<rect x="${t.x + t.w / 2 - 5}" y="${t.y - 6}" width="10" height="9" fill="${tone}" ${ST}/>
    <path d="${torsoPath(t)}" fill="${b.tunic}" ${ST}/><path d="M${t.x + t.w / 2 - 6} ${t.y + 1} L${t.x + t.w / 2} ${t.y + 8} L${t.x + t.w / 2 + 6} ${t.y + 1}" stroke="${b.tunicDark}" stroke-width="2" fill="none"/>
    ${arm_.body || belt(t)}`;
}

// A stable per-player number so each character breathes/blinks on its own rhythm.
const phase = (s) => {
  let h = 0;
  for (const c of String(s || "x")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (h % 997) / 997;
};

/** Just the figure as SVG markup (no wrapper). */
function figure(g) {
  const b = RACE[g.race] || RACE.human;
  const tone = (TONES[g.race] || TONES.human)[g.tone] ?? TONES.human[0];
  const skin = g.race === "skeleton" ? C.bone : tone;
  const a = armor(g.armor, b.torso, b);
  const c = cape(g.cape, b.torso);
  const sleeve = SLEEVE[g.armor] || b.tunic;
  const hs = b.head.r / 17;
  const shieldArm = arm(g.race, b, b.sL, [-7, 22], sleeve, skin, "h-arm-s", {
    under: "",
    over: SHIELD[g.shield] ? `<g transform="translate(-8 23)">${SHIELD[g.shield]}</g>` : "",
  });
  const weaponArm = arm(g.race, b, b.sR, [8, 20], sleeve, skin, "h-arm-w", {
    under: `<g transform="translate(8 20) rotate(14)">${WEAPON[g.weapon] || ""}</g>`,
    over: "",
  });
  return `${c.back}
    <g class="h-legs">${legs(g.race, b)}</g>
    <g class="h-body">
      ${torso(g.race, b, skin, a)}
      ${c.front}
      <g transform="translate(60 ${b.head.y})"><g class="h-head">${head(g.race, skin === C.bone ? tone : skin, b)}<g transform="scale(${hs})">${HELM[g.helm] || ""}</g></g></g>
      ${a.shoulders}
      ${shieldArm}
      ${weaponArm}
    </g>`;
}

// Small sizes show head and shoulders so faces and gear stay readable.
const BUST = ["chip", "sm", "md"];

/**
 * A crew member's character.
 * @param {{id?:string, gear?:object|string, xp?:number}} u
 * @param {"chip"|"sm"|"md"|"lg"|"xl"|"xxl"} size
 */
export function hero(u, size = "md", { badge = true } = {}) {
  const { lvl } = levelInfo(u.xp || 0);
  const g = resolveGear(u.gear, lvl);
  const p = phase(u.id || u.name);
  return `<span class="hero hero-${size} race-${g.race}" title="Lv ${lvl}" style="--ph:${(-p * 6).toFixed(2)}s;--sp:${(0.9 + p * 0.3).toFixed(2)}">
    <svg viewBox="${BUST.includes(size) ? "16 2 88 88" : "0 -6 120 124"}" aria-hidden="true">${figure(g)}</svg>${badge ? `<b class="hero-lvl">${lvl}</b>` : ""}</span>`;
}

/** One item drawn alone, for the armory buttons. */
export function gearIcon(slot, id) {
  const b = RACE.human;
  let art = "";
  let view = "";
  if (slot === "weapon" && WEAPON[id]) [art, view] = [WEAPON[id], "-30 -68 60 84"];
  if (slot === "helm" && HELM[id]) [art, view] = [`<circle r="17" fill="#334155"/>${HELM[id]}`, "-36 -44 72 60"];
  if (slot === "shield" && SHIELD[id]) [art, view] = [SHIELD[id], "-19 -21 38 43"];
  if (slot === "cape") {
    const c = cape(id, b.torso);
    if (c.back) [art, view] = [`${c.back}<path d="${torsoPath(b.torso)}" fill="#334155"/>${c.front}`, id === "flame" || id === "legend" ? "0 0 120 120" : "26 44 68 70"];
  }
  if (slot === "armor") {
    const a = armor(id, b.torso, b);
    [art, view] = [`<path d="${torsoPath(b.torso)}" fill="${b.tunic}" ${ST}/>${a.body || belt(b.torso)}${a.shoulders}`, "30 40 60 52"];
  }
  return art ? `<svg viewBox="${view}" class="gear-icon" aria-hidden="true">${art}</svg>` : `<span class="gear-none">∅</span>`;
}

/** Shared SVG defs (gradients, chainmail pattern) — added once to the page. */
export function installHeroDefs() {
  if (document.getElementById("hero-defs")) return;
  const d = document.createElement("div");
  d.innerHTML = `<svg id="hero-defs" width="0" height="0" style="position:absolute"><defs>
    <radialGradient id="hero-legend"><stop offset="0" stop-color="#facc15" stop-opacity=".9"/><stop offset=".55" stop-color="#a855f7" stop-opacity=".5"/><stop offset="1" stop-color="#a855f7" stop-opacity="0"/></radialGradient>
    <pattern id="hero-chain" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#9aa8b8"/><circle cx="2" cy="2" r="1.3" fill="none" stroke="#4b5768" stroke-width=".8"/></pattern>
  </defs></svg>`;
  document.body.append(d.firstElementChild);
}
