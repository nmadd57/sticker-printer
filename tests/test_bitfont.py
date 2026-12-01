"""The pixel font used for ASCII art, run in Node.js."""

import shutil
import subprocess
from pathlib import Path

import pytest

MODULE = (
    Path(__file__).parent.parent
    / "custom_components/phomemo_t02/frontend/bitfont.js"
)

SCRIPT = """
const f = await import('data:text/javascript;base64,' +
  require('fs').readFileSync(%r).toString('base64'));
const assert = require('assert');
assert.deepStrictEqual(f.toFont('Caf\\u00e9 \\u2019~'), ['C','A','F','E',' ',"'",'?']);
// The top row of "T" is full, and only its middle column reaches the bottom.
assert.deepStrictEqual([0,1,2,3,4].map((c) => f.isSet('T', c, 0)), Array(5).fill(true));
assert.deepStrictEqual([0,1,2,3,4].map((c) => f.isSet('T', c, 6)),
  [false,false,true,false,false]);
assert.deepStrictEqual(f.wrapCharacters('hi there abcdefgh', 5).map((l) => l.join('')),
  ['HI', 'THERE', 'ABCDE', 'FGH']);
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")
def test_bitfont():
    script = "(async () => {%s})()" % (SCRIPT % str(MODULE))
    result = subprocess.run(["node", "-e", script], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
