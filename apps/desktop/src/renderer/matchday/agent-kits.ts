// Every agent's kit for the player cards: name, role, ultimate cost and the three non-ultimate
// abilities in card order (Ability1 / Ability2 / Grenade). GENERATED from @pv/game-data agents.json
// (names, roles, slots) and @pv/game-rules ultimate.ts ULTIMATE_COSTS (points, release-13.10); the
// charges are presentational defaults (the engine grants every ability one charge — abilities.ts
// defaultCharges). Inline (no JSON import) so cards.ts runs under `node --test`. Keys are the slug
// with non-letters dropped ("kay-o" -> "kayo").
export type KitSlot = 'Ability1' | 'Ability2' | 'Grenade';
export interface KitRow {
  readonly name: string;
  readonly role: 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel';
  readonly ult: number;
  readonly abilities: ReadonlyArray<{ readonly slot: KitSlot; readonly name: string; readonly charges: number }>;
}

export const AGENT_KITS: Readonly<Record<string, KitRow>> = {
  gekko: { name: "Gekko", role: 'Initiator', ult: 8, abilities: [{ slot: 'Ability1', name: "Wingman", charges: 1 }, { slot: 'Ability2', name: "Dizzy", charges: 1 }, { slot: 'Grenade', name: "Mosh Pit", charges: 1 }] },
  breach: { name: "Breach", role: 'Initiator', ult: 8, abilities: [{ slot: 'Ability1', name: "Flashpoint", charges: 2 }, { slot: 'Ability2', name: "Fault Line", charges: 1 }, { slot: 'Grenade', name: "Aftershock", charges: 1 }] },
  kayo: { name: "KAY/O", role: 'Initiator', ult: 8, abilities: [{ slot: 'Ability1', name: "FLASH/drive", charges: 2 }, { slot: 'Ability2', name: "ZERO/point", charges: 1 }, { slot: 'Grenade', name: "FRAG/ment", charges: 1 }] },
  cypher: { name: "Cypher", role: 'Sentinel', ult: 7, abilities: [{ slot: 'Ability1', name: "Cyber Cage", charges: 2 }, { slot: 'Ability2', name: "Spycam", charges: 1 }, { slot: 'Grenade', name: "Trapwire", charges: 2 }] },
  sova: { name: "Sova", role: 'Initiator', ult: 8, abilities: [{ slot: 'Ability1', name: "Shock Bolt", charges: 2 }, { slot: 'Ability2', name: "Recon Bolt", charges: 1 }, { slot: 'Grenade', name: "Owl Drone", charges: 1 }] },
  killjoy: { name: "Killjoy", role: 'Sentinel', ult: 9, abilities: [{ slot: 'Ability1', name: "ALARMBOT", charges: 1 }, { slot: 'Ability2', name: "TURRET", charges: 1 }, { slot: 'Grenade', name: "Nanoswarm", charges: 2 }] },
  viper: { name: "Viper", role: 'Controller', ult: 9, abilities: [{ slot: 'Ability1', name: "Poison Cloud", charges: 1 }, { slot: 'Ability2', name: "Toxic Screen", charges: 1 }, { slot: 'Grenade', name: "Snake Bite", charges: 1 }] },
  astra: { name: "Astra", role: 'Controller', ult: 7, abilities: [{ slot: 'Ability1', name: "Nova Pulse", charges: 1 }, { slot: 'Ability2', name: "Nebula", charges: 4 }, { slot: 'Grenade', name: "Gravity Well", charges: 1 }] },
  omen: { name: "Omen", role: 'Controller', ult: 7, abilities: [{ slot: 'Ability1', name: "Paranoia", charges: 1 }, { slot: 'Ability2', name: "Dark Cover", charges: 2 }, { slot: 'Grenade', name: "Shrouded Step", charges: 2 }] },
  jett: { name: "Jett", role: 'Duelist', ult: 8, abilities: [{ slot: 'Ability1', name: "Updraft", charges: 2 }, { slot: 'Ability2', name: "Tailwind", charges: 1 }, { slot: 'Grenade', name: "Cloudburst", charges: 2 }] },
  fade: { name: "Fade", role: 'Initiator', ult: 8, abilities: [{ slot: 'Ability1', name: "Seize", charges: 1 }, { slot: 'Ability2', name: "Haunt", charges: 1 }, { slot: 'Grenade', name: "Prowler", charges: 2 }] },
  chamber: { name: "Chamber", role: 'Sentinel', ult: 8, abilities: [{ slot: 'Ability1', name: "Headhunter", charges: 1 }, { slot: 'Ability2', name: "Rendezvous", charges: 1 }, { slot: 'Grenade', name: "Trademark", charges: 1 }] },
  sage: { name: "Sage", role: 'Sentinel', ult: 7, abilities: [{ slot: 'Ability1', name: "Slow Orb", charges: 2 }, { slot: 'Ability2', name: "Healing Orb", charges: 1 }, { slot: 'Grenade', name: "Barrier Orb", charges: 1 }] },
  skye: { name: "Skye", role: 'Initiator', ult: 8, abilities: [{ slot: 'Ability1', name: "Trailblazer", charges: 1 }, { slot: 'Ability2', name: "Guiding Light", charges: 2 }, { slot: 'Grenade', name: "Regrowth", charges: 1 }] },
  yoru: { name: "Yoru", role: 'Duelist', ult: 8, abilities: [{ slot: 'Ability1', name: "BLINDSIDE", charges: 2 }, { slot: 'Ability2', name: "GATECRASH", charges: 1 }, { slot: 'Grenade', name: "FAKEOUT", charges: 1 }] },
  phoenix: { name: "Phoenix", role: 'Duelist', ult: 7, abilities: [{ slot: 'Ability1', name: "Hot Hands", charges: 1 }, { slot: 'Ability2', name: "Curveball", charges: 2 }, { slot: 'Grenade', name: "Blaze", charges: 1 }] },
  vyse: { name: "Vyse", role: 'Sentinel', ult: 8, abilities: [{ slot: 'Ability1', name: "Shear", charges: 1 }, { slot: 'Ability2', name: "Arc Rose", charges: 2 }, { slot: 'Grenade', name: "Razorvine", charges: 1 }] },
  raze: { name: "Raze", role: 'Duelist', ult: 8, abilities: [{ slot: 'Ability1', name: "Blast Pack", charges: 2 }, { slot: 'Ability2', name: "Paint Shells", charges: 1 }, { slot: 'Grenade', name: "Boom Bot", charges: 1 }] },
  neon: { name: "Neon", role: 'Duelist', ult: 8, abilities: [{ slot: 'Ability1', name: "Relay Bolt", charges: 1 }, { slot: 'Ability2', name: "High Gear", charges: 1 }, { slot: 'Grenade', name: "Fast Lane", charges: 1 }] },
  reyna: { name: "Reyna", role: 'Duelist', ult: 7, abilities: [{ slot: 'Ability1', name: "Devour", charges: 2 }, { slot: 'Ability2', name: "Dismiss", charges: 2 }, { slot: 'Grenade', name: "Leer", charges: 2 }] },
  deadlock: { name: "Deadlock", role: 'Sentinel', ult: 7, abilities: [{ slot: 'Ability1', name: "Sonic Sensor", charges: 1 }, { slot: 'Ability2', name: "GravNet", charges: 1 }, { slot: 'Grenade', name: "Barrier Mesh", charges: 1 }] },
  waylay: { name: "Waylay", role: 'Duelist', ult: 8, abilities: [{ slot: 'Ability1', name: "Lightspeed", charges: 1 }, { slot: 'Ability2', name: "Refract", charges: 1 }, { slot: 'Grenade', name: "Saturate", charges: 2 }] },
  harbor: { name: "Harbor", role: 'Controller', ult: 7, abilities: [{ slot: 'Ability1', name: "High Tide", charges: 1 }, { slot: 'Ability2', name: "Cove", charges: 1 }, { slot: 'Grenade', name: "Storm Surge", charges: 1 }] },
  tejo: { name: "Tejo", role: 'Initiator', ult: 9, abilities: [{ slot: 'Ability1', name: "Special Delivery", charges: 1 }, { slot: 'Ability2', name: "Guided Salvo", charges: 2 }, { slot: 'Grenade', name: "Stealth Drone", charges: 1 }] },
  brimstone: { name: "Brimstone", role: 'Controller', ult: 8, abilities: [{ slot: 'Ability1', name: "Incendiary", charges: 1 }, { slot: 'Ability2', name: "Sky Smoke", charges: 3 }, { slot: 'Grenade', name: "Stim Beacon", charges: 1 }] },
  clove: { name: "Clove", role: 'Controller', ult: 8, abilities: [{ slot: 'Ability1', name: "Meddle", charges: 1 }, { slot: 'Ability2', name: "Ruse", charges: 2 }, { slot: 'Grenade', name: "Pick-me-up", charges: 1 }] },
  miks: { name: "Miks", role: 'Controller', ult: 8, abilities: [{ slot: 'Ability1', name: "Harmonize", charges: 1 }, { slot: 'Ability2', name: "Waveform", charges: 1 }, { slot: 'Grenade', name: "M-pulse", charges: 1 }] },
  hush: { name: "Hush", role: 'Duelist', ult: 8, abilities: [{ slot: 'Ability1', name: "Flashbulb", charges: 1 }, { slot: 'Ability2', name: "Displacement", charges: 1 }, { slot: 'Grenade', name: "Flow", charges: 1 }] },
  veto: { name: "Veto", role: 'Sentinel', ult: 7, abilities: [{ slot: 'Ability1', name: "Chokehold", charges: 1 }, { slot: 'Ability2', name: "Interceptor", charges: 1 }, { slot: 'Grenade', name: "Crosscut", charges: 1 }] },
  iso: { name: "Iso", role: 'Duelist', ult: 7, abilities: [{ slot: 'Ability1', name: "Undercut", charges: 1 }, { slot: 'Ability2', name: "Double Tap", charges: 1 }, { slot: 'Grenade', name: "Contingency", charges: 1 }] },
};
