"""The panel's AI files come from Home Assistant itself."""

import base64
import hashlib
import io
import re
import tarfile
from pathlib import Path

import pytest

from custom_components.phomemo_t02 import ai

from .test_integration import DOMAIN, client, entry  # noqa: F401

ROOT = Path(__file__).parent.parent
FRONTEND = ROOT / "custom_components/phomemo_t02/frontend"


def test_panel_code_names_no_outside_host():
    for path in FRONTEND.glob("*.js"):
        if path.name != "segment.js":
            assert not re.search(r"https?://", path.read_text()), path.name


def test_segment_is_the_submodule_copy():
    """segment.js is shipped with the integration, as HACS skips submodules."""
    source = ROOT / "background-remove/segment.js"
    if not source.exists():
        pytest.skip("submodule not checked out")
    assert (FRONTEND / "segment.js").read_text() == source.read_text()


def test_versions_match():
    segment = (FRONTEND / "segment.js").read_text()
    assert f"onnxruntime-web@{ai.ORT_VERSION}/" in segment
    assert ai.MODEL_FILES[ai.MODEL_NAME] in segment
    assert "BEN3_ORT_URL" in segment


def runtime_archive():
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for name in ai.ORT_FILES:
            info = tarfile.TarInfo(f"package/dist/{name}")
            info.size = len(name)
            tar.addfile(info, io.BytesIO(name.encode()))
    return out.getvalue()


@pytest.fixture
def sources(monkeypatch, aioclient_mock):
    archive = runtime_archive()
    monkeypatch.setattr(
        ai, "ORT_SHA512", base64.b64encode(hashlib.sha512(archive).digest()).decode()
    )
    files = {ai.LICENCE_NAME: b"licence", ai.MODEL_NAME: b"model"}
    monkeypatch.setattr(
        ai, "MODEL_FILES", {n: hashlib.sha256(b).hexdigest() for n, b in files.items()}
    )
    aioclient_mock.get(ai.ORT_SOURCE, content=archive)
    for name, body in files.items():
        aioclient_mock.get(ai.MODEL_SOURCE + name, content=body)
    return aioclient_mock


async def test_downloads_once_and_serves(
    hass, tmp_path, entry, hass_ws_client, hass_client_no_auth, sources  # noqa: F811
):
    ws = await hass_ws_client(hass)
    for _ in range(2):
        await ws.send_json_auto_id({"type": f"{DOMAIN}/ai"})
        reply = await ws.receive_json()
        assert reply["success"], reply
    assert len(sources.mock_calls) == 3

    http = await hass_client_no_auth()
    model = await http.get(reply["result"]["model"])
    assert await model.read() == b"model"
    script = await http.get(reply["result"]["ort"])
    assert script.status == 200
    assert "javascript" in script.headers["Content-Type"]
    wasm = await http.get(reply["result"]["ort"].rsplit("/", 1)[0] + "/" + ai.ORT_FILES[2])
    assert wasm.headers["Content-Type"] == "application/wasm"


async def test_rejects_a_wrong_download(
    hass, entry, hass_ws_client, sources, monkeypatch  # noqa: F811
):
    monkeypatch.setitem(ai.MODEL_FILES, ai.MODEL_NAME, "0" * 64)
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/ai"})
    reply = await ws.receive_json()
    assert not reply["success"]
    assert "checksum" in reply["error"]["message"]
    folder = ai._folder(hass) / "models-v1"
    assert sorted(p.name for p in folder.iterdir()) == [ai.LICENCE_NAME]
