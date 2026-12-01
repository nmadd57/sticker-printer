"""The editor's pixel effects, run in Node.js."""

import shutil
import subprocess
from pathlib import Path

import pytest

MODULE = (
    Path(__file__).parent.parent
    / "custom_components/phomemo_t02/frontend/effects.js"
)

SCRIPT = """
const fx = await import('data:text/javascript;base64,' +
  require('fs').readFileSync(%r).toString('base64'));
const assert = require('assert');
// 20x20: white, with a black ring around a white 4x4 hole.
const make = () => {
  const data = new Uint8ClampedArray(20 * 20 * 4).fill(255);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) {
    if (x >= 8 && x < 12 && y >= 8 && y < 12) continue;
    data.set([0, 0, 0, 255], (y * 20 + x) * 4);
  }
  return { data, width: 20, height: 20 };
};
const alpha = (img, x, y) => img.data[(y * img.width + x) * 4 + 3];

const cut = make();
assert.strictEqual(fx.removeBackground(cut, 30), 300);
assert.deepStrictEqual(
  [alpha(cut, 0, 0), alpha(cut, 6, 6), alpha(cut, 10, 10)], [0, 255, 255]);

for (const name of ['threshold', 'dither', 'halftone', 'lines', 'sketch',
                    'pixelate', 'invert']) {
  const img = make();
  img.data[3] = 0;
  fx[name](img);
  assert.strictEqual(alpha(img, 0, 0), 0, name + ' keeps transparency');
  for (let i = 4; i < img.data.length; i += 4)
    assert.ok([0, 255].includes(img.data[i]), name + ' is black and white');
}
const grid = fx.asciiGrid(make(), 5, 5);
assert.strictEqual(grid.length, 4);
assert.strictEqual(grid[0], '    ');
assert.notStrictEqual(grid[1][1], ' ');
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")
def test_effects():
    script = "(async () => {%s})()" % (SCRIPT % str(MODULE))
    result = subprocess.run(["node", "-e", script], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
