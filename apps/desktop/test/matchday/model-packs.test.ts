// pack.json validation: defensive, Korean errors per slot/field, one broken slot never breaks others.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePack, packHasContent, characterFor, weaponFor, propFor, firstPersonFor, fpAnimFor, weaponAnimFor, parsePropKey, PACK_VERSION, PROP_SLOT_KEYS,
} from '../../src/renderer/screens/matchday/model-packs.ts';

test('an empty / absent pack is valid and has no content (→ fully procedural)', () => {
  for (const v of [undefined, null, {}, 42, 'x', []]) {
    const { pack } = validatePack(v);
    assert.equal(pack.local, true);
    assert.equal(packHasContent(pack), false);
    assert.equal(pack.version, PACK_VERSION);
  }
});

test('a valid pack normalises every slot with defaults', () => {
  const { pack, issues } = validatePack({
    name: 'My pack', author: 'me', version: 1,
    characters: { jett: { file: 'c/jett.glb', scale: 1.2, forwardAxis: '+x', originY: 0.01, bones: { hips: 'Hips', handR: 'mixamorig:RightHand', weaponSocket: 'WeaponR' }, clips: { idle: 'Idle', run: 'Run' }, tris: 24000 }, duelist: { file: 'c/role.glb' } },
    firstPerson: { default: { file: 'fp/arms.glb', camOffset: [0, -0.1, -0.3], fov: 68, weaponBone: 'Hand', clips: { fire: 'Fire' } } },
    weapons: { rifle: { file: 'w/rifle.glb', muzzle: { pos: [0.7, 0.04, 0] }, fpSocket: { pos: [0.1, -0.1, -0.3], rot: [0, 1.57, 0] }, clips: { fire: 'Shoot' } } },
    props: { spike: { file: 'p/spike.glb', scale: 1, originY: 0 } },
  });
  assert.equal(issues.filter((i) => i.fatal).length, 0);
  assert.equal(packHasContent(pack), true);
  const jett = pack.characters.jett!;
  assert.equal(jett.scale, 1.2); assert.equal(jett.forwardAxis, '+x'); assert.equal(jett.bones.handR, 'mixamorig:RightHand');
  assert.equal(jett.clips.idle, 'Idle');
  // defaults
  assert.equal(pack.characters.duelist!.scale, 1); assert.equal(pack.characters.duelist!.forwardAxis, '+z');
  assert.deepEqual(pack.weapons.rifle!.muzzle.pos, [0.7, 0.04, 0]);
  assert.equal(pack.firstPerson.default!.fov, 68);
});

test('a broken slot drops only itself; others load; errors are Korean and name the slot/field', () => {
  const { pack, issues } = validatePack({
    characters: {
      ok: { file: 'c/ok.glb' },
      noFile: { scale: 1 },                          // fatal: no file → dropped
      badAxis: { file: 'c/b.glb', forwardAxis: '+w' }, // non-fatal: axis defaults
      badBone: { file: 'c/c.glb', bones: { wrist: 'X' } }, // non-fatal: unknown bone slot
    },
    weapons: { rifle: { file: 'w/r.glb', muzzle: { pos: [1, 2] } } }, // non-fatal: bad vec3
  });
  assert.ok(pack.characters.ok, 'valid slot survives');
  assert.equal((pack.characters as Record<string, unknown>).noFile, undefined, 'fatal slot dropped');
  assert.ok(pack.characters.badAxis && pack.characters.badAxis.forwardAxis === '+z', 'bad axis falls back to default, slot kept');
  assert.ok(pack.characters.badBone, 'bad bone key kept (just warns)');
  // every message is Korean and names where
  for (const i of issues) { assert.ok(/[가-힣]/.test(i.message), i.message); assert.ok(i.where.length > 0); }
  assert.ok(issues.some((i) => i.where === 'characters.noFile.file' && i.fatal));
  assert.ok(issues.some((i) => i.where === 'characters.badAxis.forwardAxis' && !i.fatal));
  assert.ok(issues.some((i) => i.where.startsWith('weapons.rifle.muzzle')));
});

test('unknown prop slot keys are rejected with a Korean message; known ones pass', () => {
  const { pack, issues } = validatePack({ props: { spike: { file: 's.glb' }, banana: { file: 'b.glb' } } });
  assert.ok(pack.props.spike);
  assert.equal((pack.props as Record<string, unknown>).banana, undefined);
  assert.ok(issues.some((i) => i.where === 'props.banana' && /[가-힣]/.test(i.message)));
  for (const k of PROP_SLOT_KEYS) assert.ok(typeof k === 'string');
});

test('per-agent prop keys ("jett:smoke") parse and resolve; bare kind is the fallback', () => {
  assert.deepEqual(parsePropKey('smoke'), { agent: undefined, kind: 'smoke' });
  assert.deepEqual(parsePropKey('jett:smoke'), { agent: 'jett', kind: 'smoke' });
  assert.equal(parsePropKey('jett:banana'), null);   // unknown kind
  assert.equal(parsePropKey('banana'), null);
  const { pack, issues } = validatePack({ props: { 'jett:smoke': { file: 'a.glb' }, smoke: { file: 'b.glb' }, wall: { file: 'c.glb' } } });
  assert.equal(issues.filter((i) => i.fatal).length, 0);
  assert.equal(propFor(pack, 'smoke', 'jett')!.file, 'a.glb');   // per-agent wins
  assert.equal(propFor(pack, 'smoke', 'omen')!.file, 'b.glb');   // falls to bare kind
  assert.equal(propFor(pack, 'wall', 'jett')!.file, 'c.glb');    // only a bare kind exists
  assert.equal(propFor(pack, 'flash', 'jett'), null);            // neither → procedural
});

test('resolution: agent id first, then role / class, else null (procedural fallback)', () => {
  const { pack } = validatePack({
    characters: { jett: { file: 'c/jett.glb' }, duelist: { file: 'c/duelist.glb' } },
    weapons: { vandal: { file: 'w/vandal.glb' }, rifle: { file: 'w/rifle.glb' } },
  });
  assert.equal(characterFor(pack, 'jett', 'duelist')!.file, 'c/jett.glb');     // agent id wins
  assert.equal(characterFor(pack, 'phoenix', 'duelist')!.file, 'c/duelist.glb'); // falls to role
  assert.equal(characterFor(pack, 'sage', 'sentinel'), null);                   // neither → procedural
  assert.equal(weaponFor(pack, 'vandal', 'rifle')!.file, 'w/vandal.glb');       // weapon id wins
  assert.equal(weaponFor(pack, 'guardian', 'rifle')!.file, 'w/rifle.glb');      // falls to class
  assert.equal(weaponFor(pack, 'operator', 'sniper'), null);                    // neither → procedural
});

test('first-person arms resolve per agent, then "default", then the first entry, else null', () => {
  const { pack } = validatePack({
    firstPerson: { omen: { file: 'fp/omen.glb' }, default: { file: 'fp/default.glb' } },
  });
  assert.equal(firstPersonFor(pack, 'omen')!.file, 'fp/omen.glb');    // the followed agent's own arms
  assert.equal(firstPersonFor(pack, 'jett')!.file, 'fp/default.glb'); // no per-agent slot → 'default'
  assert.equal(firstPersonFor(pack, undefined)!.file, 'fp/default.glb');
  // legacy pack with only one, non-'default' entry: fall back to it so old packs keep working
  const { pack: legacy } = validatePack({ firstPerson: { reyna: { file: 'fp/reyna.glb' } } });
  assert.equal(firstPersonFor(legacy, 'omen')!.file, 'fp/reyna.glb');
  assert.equal(firstPersonFor(validatePack({}).pack, 'omen'), null);  // no FP slots → procedural arms
});

test('a future pack version warns but still loads supported fields', () => {
  const { pack, issues } = validatePack({ version: 99, characters: { r: { file: 'c/r.glb' } } });
  assert.ok(pack.characters.r);
  assert.ok(issues.some((i) => i.where === 'version' && !i.fatal && /[가-힣]/.test(i.message)));
});

test('animation library: validates fp/weapon weapon-keyed file maps; resolves id → class → sibling id', () => {
  const { pack, issues } = validatePack({
    version: 1,
    animations: {
      fp: { vandal: 'imp/FP_Vandal.glb', smg: 'imp/FP_Smg.glb', bad: 5, '한글': 'x.glb' },
      weapon: { vandal: 'imp/GN_Vandal.glb', bandit: 'imp/GN_Bandit.glb' },
    },
  });
  assert.equal(pack.animations.fp.vandal, 'imp/FP_Vandal.glb');
  assert.equal(pack.animations.weapon.vandal, 'imp/GN_Vandal.glb');
  assert.equal(pack.animations.fp.bad, undefined, 'non-string dropped');
  assert.ok(issues.some((i) => i.where === 'animations.fp.bad'), 'non-string flagged');
  assert.ok(issues.some((i) => i.where.startsWith('animations.fp.') && /무기 키/.test(i.message)), 'bad key flagged');
  // resolution mirrors weaponFor: exact id, then class, then any sibling id of that class
  assert.equal(fpAnimFor(pack, 'vandal', 'rifle'), 'imp/FP_Vandal.glb');     // exact id
  assert.equal(fpAnimFor(pack, 'spectre', 'smg'), 'imp/FP_Smg.glb');         // class key
  assert.equal(weaponAnimFor(pack, 'spectre', 'smg'), 'imp/GN_Bandit.glb');  // bandit is an smg → stands in
  assert.equal(fpAnimFor(pack, 'operator', 'sniper'), null);                 // nothing for sniper
});

test('animation library is absent-safe (no animations → empty maps, no issues)', () => {
  const { pack } = validatePack({ version: 1, characters: { jett: { file: 'c.glb' } } });
  assert.deepEqual(pack.animations, { fp: {}, weapon: {} });
  assert.equal(fpAnimFor(pack, 'vandal', 'rifle'), null);
});
