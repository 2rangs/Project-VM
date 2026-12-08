// [game-assets] The one in-game art catalogue: pure build from raw valorant-api rows (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_SCHEME, CATALOG_URL, EMPTY_CATALOG, assetKey, buildGameCatalog, mediaRemoteUrl, toCachedMediaUrl, type RawCatalogs,
} from '../../src/shared/game-assets.ts';
import { abilityIconUrl, agentIconUrl, gearIconUrl, mapArt, roleIconUrl, weaponIconUrl } from '../../src/renderer/game-assets/catalog.ts';
import { AGENT_KITS } from '../../src/renderer/matchday/agent-kits.ts';

const M = 'https://media.valorant-api.com/';
const raw: RawCatalogs = {
  agents: { data: [
    {
      uuid: 'a1', displayName: 'KAY/O', isPlayableCharacter: true,
      displayIcon: `${M}agents/a1/displayicon.png`, displayIconSmall: `${M}agents/a1/displayiconsmall.png`,
      killfeedPortrait: `${M}agents/a1/killfeedportrait.png`, minimapPortrait: `${M}agents/a1/minimapportrait.png`,
      backgroundGradientColors: ['aabbccff'],
      role: { displayName: 'Initiator', displayIcon: `${M}agents/roles/r1/displayicon.png` },
      abilities: [{ slot: 'Grenade', displayName: 'FRAG/ment', displayIcon: `${M}agents/a1/abilities/grenade/displayicon.png` }, { slot: 'Passive', displayName: 'x', displayIcon: null }],
    },
    { uuid: 'a2', displayName: 'Omen', isPlayableCharacter: true, displayIcon: `${M}agents/a2/displayicon.png`, role: { displayName: 'Controller', displayIcon: `${M}agents/roles/r2/displayicon.png` }, abilities: [] },
    { uuid: 'npc', displayName: 'Sova', isPlayableCharacter: false, displayIcon: `${M}agents/npc/displayicon.png`, role: null },
  ] },
  weapons: { data: [{ uuid: 'w1', displayName: 'Vandal', category: 'EEquippableCategory::Rifle', killStreamIcon: `${M}weapons/w1/killstreamicon.png`, displayIcon: `${M}weapons/w1/displayicon.png` }] },
  maps: { data: [
    { uuid: 'm1', displayName: 'The Range', splash: `${M}maps/m1/splash.png`, displayIcon: `${M}maps/m1/displayicon.png` },
    { uuid: 'm2', displayName: 'The Range', splash: `${M}maps/m2/splash.png`, displayIcon: null },
    { uuid: 'm3', displayName: 'Ascent', splash: `${M}maps/m3/splash.png`, listViewIcon: `${M}maps/m3/listviewicon.png`, displayIcon: `${M}maps/m3/displayicon.png` },
  ] },
  gear: { data: [{ displayName: 'Heavy Armor', displayIcon: `${M}gear/g1/displayicon.png` }, { displayName: 'Light Armor', displayIcon: `${M}gear/g2/displayicon.png` }] },
  competitivetiers: { data: [
    { uuid: 'old', tiers: [{ tier: 3, tierName: 'OLD', smallIcon: `${M}x.png` }] },
    { uuid: 'new', tiers: [{ tier: 0, tierName: 'UNRANKED', smallIcon: `${M}t0.png` }, { tier: 1, tierName: 'Unused1', smallIcon: null }, { tier: 27, tierName: 'RADIANT', smallIcon: `${M}t27.png`, color: 'ffffaaff' }] },
  ] },
};

test('assetKey matches game-data slugs to display names', () => {
  assert.equal(assetKey('KAY/O'), 'kayo');
  assert.equal(assetKey('kay-o'), 'kayo');
  assert.equal(assetKey('Killjoy'), 'killjoy');
});

test('agents carry the square head icon, kill-feed + minimap heads, real role and ability icons', () => {
  const c = buildGameCatalog(raw, (u) => u, 5);
  const k = c.agents.kayo!;
  assert.equal(k.icon, `${M}agents/a1/displayicon.png`); // the head portrait (displayIcon), never a full-body image
  assert.equal(k.killfeed, `${M}agents/a1/killfeedportrait.png`);
  assert.equal(k.role, 'Initiator');
  assert.deepEqual(Object.keys(k.abilities), ['Grenade']); // icon-less abilities are skipped
  assert.equal(c.agents.sova, undefined, 'non-playable rows are dropped');
  assert.equal(c.roles.Initiator!.icon, `${M}agents/roles/r1/displayicon.png`);
  assert.equal(c.roles.Controller!.icon, `${M}agents/roles/r2/displayicon.png`);
  assert.equal(c.builtAt, 5);
  for (const v of Object.values(c.agents)) for (const u of [v.icon, v.iconSmall, v.killfeed, v.minimap]) assert.ok(!u || !/portrait\.png$/.test(u) || /(killfeed|minimap)portrait/.test(u), 'no full/bust portrait');
});

test('weapons, maps (first with a minimap wins), gear and the latest tier set', () => {
  const c = buildGameCatalog(raw);
  assert.equal(c.weapons.vandal!.killfeed, `${M}weapons/w1/killstreamicon.png`);
  assert.equal(c.weapons.vandal!.category, 'Rifle');
  assert.equal(c.maps.therange!.uuid, 'm1');
  assert.equal(c.maps.ascent!.listIcon, `${M}maps/m3/listviewicon.png`);
  assert.equal(c.maps.ascent!.minimap, `${M}maps/m3/displayicon.png`);
  assert.equal(c.gear.heavy!.icon, `${M}gear/g1/displayicon.png`);
  assert.equal(c.gear.light!.icon, `${M}gear/g2/displayicon.png`);
  assert.deepEqual(c.tiers.map((t) => t.name), ['UNRANKED', 'RADIANT']);
});

test('every image URL is rewritten to the cached pvart:// form', () => {
  const c = buildGameCatalog(raw, toCachedMediaUrl);
  assert.equal(c.agents.kayo!.icon, `${ASSET_SCHEME}://media/agents/a1/displayicon.png`);
  const urls = JSON.stringify(c).match(/https?:\/\/[^"]+/g) ?? [];
  assert.deepEqual(urls, [], 'no remote URL left in the catalogue');
  assert.ok(CATALOG_URL.startsWith(`${ASSET_SCHEME}://catalog/`));
});

test('the media cache only accepts relative image paths (no traversal)', () => {
  assert.equal(mediaRemoteUrl('agents/a1/displayicon.png'), `${M}agents/a1/displayicon.png`);
  assert.equal(mediaRemoteUrl('/agents/a1/displayicon.png'), `${M}agents/a1/displayicon.png`);
  assert.equal(mediaRemoteUrl('agents/../../etc/passwd.png'), null);
  assert.equal(mediaRemoteUrl('agents//x.png'), null);
  assert.equal(mediaRemoteUrl('agents/a1/data.json'), null);
});

test('renderer lookups: any-case roles, slugs, kill-feed silhouettes; empty catalogue → null (text fallback)', () => {
  const c = buildGameCatalog(raw);
  assert.equal(roleIconUrl(c, 'initiator'), `${M}agents/roles/r1/displayicon.png`);
  assert.equal(roleIconUrl(c, 'Initiator'), `${M}agents/roles/r1/displayicon.png`);
  assert.equal(agentIconUrl(c, 'kay-o'), `${M}agents/a1/displayicon.png`);
  assert.equal(abilityIconUrl(c, 'kayo', 'Grenade'), `${M}agents/a1/abilities/grenade/displayicon.png`);
  assert.equal(weaponIconUrl(c, 'Vandal'), `${M}weapons/w1/killstreamicon.png`);
  assert.equal(gearIconUrl(c, 'heavy'), `${M}gear/g1/displayicon.png`);
  assert.equal(mapArt(c, 'ascent')!.splash, `${M}maps/m3/splash.png`);
  assert.equal(roleIconUrl(EMPTY_CATALOG, 'duelist'), null);
  assert.equal(agentIconUrl(EMPTY_CATALOG, 'jett'), null);
  assert.equal(weaponIconUrl(EMPTY_CATALOG, 'Vandal'), null);
});

test('every agent kit key is an assetKey (so the catalogue finds each agent the engine can field)', () => {
  for (const [k, kit] of Object.entries(AGENT_KITS)) assert.equal(assetKey(kit.name), k, kit.name);
});
