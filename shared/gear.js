// Barbarian gear: unlocked by level, shared by the app (src/) and the Worker (worker/), so both agree on what's allowed.

/** XP → level. Each level needs 20% more XP than the last (100, 120, 144, …). */
const LEVEL_TITLES = [
  [1, "Bin Rookie"],
  [3, "Pallet Picker"],
  [5, "Bargain Hunter"],
  [8, "Flip Hustler"],
  [12, "Resale Shark"],
  [16, "Liquidation Lord"],
  [20, "Bin Legend"],
];
export function levelInfo(xp = 0) {
  let lvl = 1;
  let need = 100;
  let acc = 0;
  while (xp >= acc + need) {
    acc += need;
    lvl++;
    need = Math.round(need * 1.2);
  }
  const title = [...LEVEL_TITLES].reverse().find(([l]) => lvl >= l)[1];
  return { lvl, into: xp - acc, need, title };
}

export const RACES = [
  ["human", "Human"],
  ["dwarf", "Dwarf"],
  ["skeleton", "Skeleton"],
];
// 4 looks per race: skin tones for the living, eye-fire colours for the skeleton.
export const TONES = {
  human: ["#f6cfa3", "#e0ac69", "#b97a4a", "#7a4a2a"],
  dwarf: ["#f2c09a", "#dca07a", "#a86b45", "#6e4128"],
  skeleton: ["#22d3ee", "#a3e635", "#f43f5e", "#c084fc"],
};

export const SLOTS = [
  ["weapon", "Weapon"],
  ["armor", "Armor"],
  ["helm", "Helm"],
  ["shield", "Shield"],
  ["cape", "Cape"],
];

// [id, name, level needed]. "none" means an empty slot.
export const GEAR = {
  weapon: [
    ["club", "Splintered Club", 1],
    ["handaxe", "Hand Axe", 3],
    ["battleaxe", "Battle Axe", 6],
    ["warhammer", "War Hammer", 9],
    ["greatsword", "Greatsword", 13],
    ["worldsplitter", "Worldsplitter", 20],
  ],
  armor: [
    ["tunic", "Traveler's Tunic", 1],
    ["leather", "Leather Jerkin", 3],
    ["chain", "Chainmail", 6],
    ["plate", "Steel Plate", 10],
    ["gilded", "Gilded Plate", 15],
    ["doom", "Doomforged Plate", 19],
  ],
  helm: [
    ["none", "Bare Head", 1],
    ["cap", "Leather Cap", 2],
    ["horned", "Horned Helm", 4],
    ["ironhorn", "Iron Warhelm", 7],
    ["crown", "Warlord Crown", 12],
    ["skull", "Beast Skull", 17],
  ],
  shield: [
    ["none", "No Shield", 1],
    ["buckler", "Pallet-Wood Buckler", 2],
    ["round", "Raider Shield", 5],
    ["spiked", "Spiked Bulwark", 10],
    ["dragon", "Dragonscale Aegis", 15],
  ],
  cape: [
    ["none", "No Cape", 1],
    ["fur", "Bear Pelt", 3],
    ["wolf", "Wolf Pelt", 8],
    ["flame", "Flame Aura", 14],
    ["legend", "Legend Aura", 20],
  ],
};

export const gearItem = (slot, id) => GEAR[slot]?.find((g) => g[0] === id) || null;

/** Best item in each slot the level allows (what you wear until you pick something). */
export function bestGear(lvl) {
  return Object.fromEntries(SLOTS.map(([slot]) => [slot, [...GEAR[slot]].reverse().find((g) => g[2] <= lvl)[0]]));
}

/** The gear actually shown: your picks where still unlocked, else the best you have. */
export function resolveGear(saved, lvl) {
  let picked = saved;
  if (typeof picked === "string") {
    try { picked = JSON.parse(picked); } catch { picked = null; }
  }
  const best = bestGear(lvl);
  const out = {
    race: RACES.some(([r]) => r === picked?.race) ? picked.race : "human",
    tone: Number.isInteger(picked?.tone) && picked.tone >= 0 && picked.tone < 4 ? picked.tone : 0,
  };
  for (const [slot] of SLOTS) {
    const item = gearItem(slot, picked?.[slot]);
    out[slot] = item && item[2] <= lvl ? item[0] : best[slot];
  }
  return out;
}

/** Items that became available going from level a to level b. */
export function unlockedBetween(a, b) {
  return SLOTS.flatMap(([slot]) => GEAR[slot].filter((g) => g[2] > a && g[2] <= b && g[0] !== "none").map((g) => g[1]));
}
