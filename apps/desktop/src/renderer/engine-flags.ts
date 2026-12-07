// Engine flags every match path sends (Match Day, series, career series, the career's background
// fixtures), read from this machine's developer toggles (localStorage), so the sandbox and the
// career play with the same engine:
//   pv-comp-select       per-map comp choice (MatchConfig.compSelection)     off ('1' turns it on; follows the engine default)
//   pv-demo-abilities    simulate agent abilities (enableAbilities)           off ('1' turns it on)
//   pv-ability-mechanics lineups / info-device reveals (abilityMechanics)     off ('1', needs abilities)
//   pv-igl-utility       the IGL's utility call (iglUtility; engine default)  ON  ('0' turns it off)
//   pv-drawn-weapon      knife / gun in hand sets run speed (drawnWeapon)     ON  ('0' turns it off)
// Per-map comps follow the engine default (opt-in until compSelection passes the validation gate on both
// seed ranges, docs/handoff/recalibrate.md); a manager's own comp per map is always used. Only
// non-default values are sent.
import type { EngineMatchFlags } from '../shared/career.ts';

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };

/** The flags as the toggles stand (every field set). */
export function engineFlagPrefs(): Required<EngineMatchFlags> {
  const enableAbilities = read('pv-demo-abilities') === '1';
  return {
    compSelection: read('pv-comp-select') === '1',
    enableAbilities,
    abilityMechanics: enableAbilities && read('pv-ability-mechanics') === '1',
    iglUtility: read('pv-igl-utility') !== '0',
    drawnWeapon: read('pv-drawn-weapon') !== '0',
  };
}

/** Only what differs from the engine's own defaults (an empty object = the engine default match). */
export function engineFlags(): EngineMatchFlags {
  const f = engineFlagPrefs();
  return {
    ...(f.compSelection ? { compSelection: true } : {}),
    ...(f.enableAbilities ? { enableAbilities: true } : {}),
    ...(f.abilityMechanics ? { abilityMechanics: true } : {}),
    ...(f.iglUtility ? {} : { iglUtility: false }),
    ...(f.drawnWeapon ? {} : { drawnWeapon: false }),
  };
}
