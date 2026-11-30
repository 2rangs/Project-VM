// Manifest parsing (total/defensive) and model resolution (external vs procedural fallback).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ModelRegistry, parseManifest, proceduralDetailFor, isAllowedLicence, ALLOWED_LICENCES,
  GRAPHICS_QUALITIES, PROP_KEYS, MANIFEST_VERSION, type GraphicsQuality,
} from '../../src/renderer/screens/matchday/models-registry.ts';

const GOOD_LIC = { licence: 'CC0-1.0', source: 'https://example.com/model', author: 'A', title: 'T' };

test('empty registry falls back to procedural for everything; detail follows quality', () => {
  const r = ModelRegistry.empty();
  assert.equal(r.hasAny, false);
  for (const q of GRAPHICS_QUALITIES) {
    assert.deepEqual(r.agent('Jett-like-id', q), { kind: 'procedural', detail: proceduralDetailFor(q) });
    assert.deepEqual(r.weapon('rifle', q), { kind: 'procedural', detail: proceduralDetailFor(q) });
    assert.deepEqual(r.prop('spike', q), { kind: 'procedural', detail: proceduralDetailFor(q) });
  }
  assert.equal(proceduralDetailFor('low'), 'medium');
  assert.equal(proceduralDetailFor('medium'), 'medium');
  assert.equal(proceduralDetailFor('high'), 'high');
});

test('a valid entry resolves to external at medium/high, procedural at low', () => {
  const r = ModelRegistry.from({
    version: 1,
    agents: { op7: { file: 'agents/op7.glb', licence: GOOD_LIC, skeleton: 'humanoid', lods: ['agents/op7.lod1.glb'], tris: 24000 } },
    weapons: { rifle: { file: 'weapons/rifle.glb', licence: GOOD_LIC, skeleton: 'static' } },
    props: { spike: { file: 'props/spike.glb', licence: GOOD_LIC } },
  });
  assert.equal(r.hasAny, true);
  // high → base file, medium → lods[0], low → procedural (3D off, never external)
  assert.deepEqual(r.agent('op7', 'high'), { kind: 'external', entry: r.manifest.agents!.op7, file: 'agents/op7.glb' });
  assert.equal((r.agent('op7', 'medium') as { file: string }).file, 'agents/op7.lod1.glb');
  assert.deepEqual(r.agent('op7', 'low'), { kind: 'procedural', detail: 'medium' });
  // weapon without lods uses the base file at both medium and high
  assert.equal((r.weapon('rifle', 'medium') as { file: string }).file, 'weapons/rifle.glb');
  assert.equal((r.weapon('rifle', 'high') as { file: string }).file, 'weapons/rifle.glb');
  assert.equal((r.prop('spike', 'high') as { kind: string }).kind, 'external');
  // an unknown agent id still falls back
  assert.equal(r.agent('nope', 'high').kind, 'procedural');
});

test('entries without a valid licence are dropped (fallback), so the app only carries licensed assets', () => {
  const r = ModelRegistry.from({
    agents: {
      noLic: { file: 'a.glb' },                                            // no licence
      badLic: { file: 'b.glb', licence: { licence: 'Proprietary', source: 'x' } }, // not allowed
      noSource: { file: 'c.glb', licence: { licence: 'CC0-1.0' } },        // no source
      ok: { file: 'd.glb', licence: GOOD_LIC },
    },
  });
  assert.equal(r.agent('noLic', 'high').kind, 'procedural');
  assert.equal(r.agent('badLic', 'high').kind, 'procedural');
  assert.equal(r.agent('noSource', 'high').kind, 'procedural');
  assert.equal(r.agent('ok', 'high').kind, 'external');
  assert.equal(Object.keys(r.manifest.agents!).length, 1);
});

test('parsing is total: garbage, wrong types, malformed fields never throw', () => {
  for (const junk of [null, undefined, 42, 'x', [], { agents: 5 }, { weapons: { rifle: 7 } }, { props: { spike: { file: 1 } } }]) {
    const m = parseManifest(junk);
    assert.equal(m.version, MANIFEST_VERSION);
    assert.equal(typeof m.agents, 'object');
  }
  // malformed sub-fields are pruned, not fatal
  const r = ModelRegistry.from({ agents: { x: { file: 'f.glb', licence: GOOD_LIC, lods: [1, 'ok.glb', null], retarget: { bones: { hips: 'H', bad: 3 }, scale: 'nope' } } } });
  const e = r.manifest.agents!.x!;
  assert.deepEqual(e.lods, ['ok.glb']);
  assert.deepEqual(e.retarget!.bones, { hips: 'H' });
  assert.equal(e.retarget!.scale, undefined);
});

test('unknown weapon classes and prop keys are ignored', () => {
  const r = ModelRegistry.from({
    weapons: { rifle: { file: 'r.glb', licence: GOOD_LIC }, bazooka: { file: 'z.glb', licence: GOOD_LIC } },
    props: { spike: { file: 's.glb', licence: GOOD_LIC }, banana: { file: 'b.glb', licence: GOOD_LIC } },
  });
  assert.ok(r.manifest.weapons!.rifle);
  assert.equal((r.manifest.weapons as Record<string, unknown>).bazooka, undefined);
  assert.ok(r.manifest.props!.spike);
  assert.equal((r.manifest.props as Record<string, unknown>).banana, undefined);
  for (const k of PROP_KEYS) assert.ok(typeof k === 'string');
});

test('licences() collects distinct provenance for the credits/audit', () => {
  const other = { licence: 'CC-BY-4.0', source: 'https://example.com/2', author: 'B' };
  const r = ModelRegistry.from({
    agents: { a: { file: 'a.glb', licence: GOOD_LIC } },
    weapons: { rifle: { file: 'r.glb', licence: GOOD_LIC } }, // same licence+source → de-duped
    props: { spike: { file: 's.glb', licence: other } },
  });
  const ls = r.licences();
  assert.equal(ls.length, 2);
  assert.ok(isAllowedLicence('CC0-1.0') && !isAllowedLicence('WTFPL') && ALLOWED_LICENCES.length > 0);
});
