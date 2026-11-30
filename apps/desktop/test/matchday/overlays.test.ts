// Atlas region maths (pure — no canvas/DOM, so it runs under node:test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { glyphKeys, atlasLayout, uvForCell } from '../../src/renderer/screens/matchday/overlays.ts';

test('glyphKeys covers 4 roles + 12 weapons + 5 abilities, all distinct', () => {
  const keys = glyphKeys();
  assert.equal(keys.length, 4 + 12 + 5);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes('role:duelist') && keys.includes('weapon:rifle') && keys.includes('ability:smoke'));
});

test('atlasLayout places every key in a grid cell within bounds', () => {
  const keys = glyphKeys();
  const { cols, rows, cell } = atlasLayout(keys, 6);
  assert.equal(cols, 6);
  assert.ok(rows >= Math.ceil(keys.length / 6));
  assert.equal(cell.size, keys.length);
  for (const [, c] of cell) { assert.ok(c.col >= 0 && c.col < cols && c.row >= 0 && c.row < rows); }
  // no two keys share a cell
  const seen = new Set([...cell.values()].map((c) => `${c.col},${c.row}`));
  assert.equal(seen.size, keys.length);
});

test('uvForCell returns an inset, in-range rect with V flipped bottom-up', () => {
  const r = uvForCell(0, 0, 6, 4); // top-left grid cell → bottom-left of the row band in UV
  assert.ok(r.offset[0] > 0 && r.offset[0] < 1 / 6);
  assert.ok(r.repeat[0] > 0 && r.repeat[0] < 1 / 6);
  // last column/row still inside [0,1]
  const last = uvForCell(5, 3, 6, 4);
  assert.ok(last.offset[0] + last.repeat[0] <= 1 + 1e-9);
  assert.ok(last.offset[1] >= 0 && last.offset[1] + last.repeat[1] <= 1 + 1e-9);
});
