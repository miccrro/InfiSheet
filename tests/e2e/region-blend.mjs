import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const context = { window: {} };
vm.runInNewContext(fs.readFileSync('static/regions.js', 'utf8'), context);
const { harmonize } = context.window.RegionConditions;
const w = 160, h = 120;
const base = new Uint8ClampedArray(w * h * 4), patch = new Uint8ClampedArray(base.length);
const mask = new Uint8ClampedArray(base.length);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const p = (y * w + x) * 4;
  const subject = x > 65 && x < 95 && y > 40 && y < 80;
  for (let c = 0; c < 3; c++) {
    base[p + c] = 130 + Math.round(x / 8) + c * 5;
    patch[p + c] = base[p + c] - 35 + (subject ? 50 : 0);
  }
  base[p + 3] = patch[p + 3] = 255;
  mask[p + 3] = x >= 10 && x < 150 && y >= 10 && y < 110 ? 255 : 0;
}
const before = patch.slice();
harmonize(base, patch, mask, w, h);
let error = 0;
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const p = (y * w + x) * 4;
  if (!mask[p + 3]) assert.deepEqual(patch.slice(p,p + 4), before.slice(p,p + 4));
  else if (!(x > 65 && x < 95 && y > 40 && y < 80)) error = Math.max(error, Math.abs(patch[p] - base[p]));
}
assert.ok(error <= 2, `background color mismatch: ${error}`);
const center = (60 * w + 80) * 4;
assert.ok(patch[center] - base[center] >= 48, 'generated subject detail must remain');
console.log('PASS region blend: removes broad color shift, preserves subject detail and outside pixels');
