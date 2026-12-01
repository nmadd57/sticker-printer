"""The web app must send the same bytes as the integration."""

import shutil
import subprocess
from pathlib import Path

import pytest

from custom_components.phomemo_t02 import protocol

MODULE = Path(__file__).parent.parent / "web" / "t02.js"


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")
def test_javascript_job_matches_python():
    rows = bytes(i % 251 for i in range(48 * 300))
    script = (
        f"const m = await import('data:text/javascript;base64,' + Buffer.from("
        f"require('fs').readFileSync({str(MODULE)!r})).toString('base64'));"
        "const input = require('fs').readFileSync(0);"
        "process.stdout.write(m.buildJob(new Uint8Array(input), 3));"
    )
    output = subprocess.run(
        ["node", "-e", f"(async () => {{ {script} }})()"],
        input=rows,
        capture_output=True,
        check=True,
    ).stdout
    assert output == protocol.build_job(rows, 3)
