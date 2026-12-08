"""Files for AI background removal, kept and served by Home Assistant.

The panel runs the model in the browser. So that it needs nothing but Home
Assistant, the runtime and the model are downloaded here on first use, checked
against fixed checksums, and served from this server. They are kept in the
cache folder, which backups leave out.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import tarfile
from pathlib import Path

from aiohttp import ClientError, ClientTimeout
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import DOMAIN

URL = f"/{DOMAIN}_ai"

# Must match the version frontend/segment.js was written for.
ORT_VERSION = "1.31.1"
ORT_SOURCE = (
    "https://registry.npmjs.org/onnxruntime-web/-/"
    f"onnxruntime-web-{ORT_VERSION}.tgz"
)
ORT_SHA512 = (
    "5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPX"
    "rQ73k82URw=="
)
ORT_FILES = (
    "ort.webgpu.min.mjs",
    "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm",
)

MODEL_SOURCE = (
    "https://github.com/nmadd57/background-remove/releases/download/models-v1/"
)
MODEL_NAME = "ben3-512-int8.onnx"
LICENCE_NAME = "DINOV3-LICENSE.txt"
MODEL_FILES = {
    # The licence first: the model is only to be kept together with it.
    LICENCE_NAME: "cd6ed5bb7a326be5b22799c57034da7080ac0f4dc20faf2f1aa5d0ccece2383c",
    MODEL_NAME: "9f49488e9309d83b9900262e6a3729eba871a8aba285acfdde58a08b016b4ef4",
}

_LOCK = f"{DOMAIN}_ai_lock"


def _folder(hass: HomeAssistant) -> Path:
    return Path(hass.config.path(".cache", DOMAIN))


async def async_register_static(hass: HomeAssistant) -> None:
    folder = _folder(hass)
    await hass.async_add_executor_job(
        lambda: folder.mkdir(parents=True, exist_ok=True)
    )
    # Public files, so no sign-in: scripts and the model cannot send a token.
    await hass.http.async_register_static_paths(
        [StaticPathConfig(URL, str(folder), True)]
    )


async def _download(hass: HomeAssistant, url: str, target: Path, sha256: str) -> None:
    """Save url as target, only if it has the expected checksum."""
    partial = target.with_name(f"{target.name}.part")
    digest = hashlib.sha256()
    session = async_get_clientsession(hass)
    try:
        async with session.get(url, timeout=ClientTimeout(total=3600)) as response:
            response.raise_for_status()
            file = await hass.async_add_executor_job(partial.open, "wb")
            try:
                async for chunk in response.content.iter_chunked(1 << 20):
                    digest.update(chunk)
                    await hass.async_add_executor_job(file.write, chunk)
            finally:
                await hass.async_add_executor_job(file.close)
        if digest.hexdigest() != sha256:
            raise HomeAssistantError(f"{target.name} does not match its checksum")
        await hass.async_add_executor_job(partial.replace, target)
    finally:
        await hass.async_add_executor_job(lambda: partial.unlink(missing_ok=True))


def _unpack_runtime(archive: bytes, folder: Path) -> None:
    if base64.b64encode(hashlib.sha512(archive).digest()).decode() != ORT_SHA512:
        raise HomeAssistantError("The AI runtime does not match its checksum")
    folder.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        # Only these names are read, so the archive cannot choose where to write.
        for name in ORT_FILES:
            partial = folder / f"{name}.part"
            partial.write_bytes(tar.extractfile(f"package/dist/{name}").read())
            partial.replace(folder / name)


async def async_prepare(hass: HomeAssistant) -> dict[str, str]:
    """Download anything missing and return the addresses for the panel."""
    root = _folder(hass)
    runtime = root / f"ort-{ORT_VERSION}"
    model = root / "models-v1"
    lock = hass.data.setdefault(_LOCK, asyncio.Lock())
    async with lock:
        try:
            if not await hass.async_add_executor_job(
                lambda: all((runtime / name).is_file() for name in ORT_FILES)
            ):
                session = async_get_clientsession(hass)
                async with session.get(
                    ORT_SOURCE, timeout=ClientTimeout(total=900)
                ) as response:
                    response.raise_for_status()
                    archive = await response.read()
                await hass.async_add_executor_job(_unpack_runtime, archive, runtime)
            await hass.async_add_executor_job(
                lambda: model.mkdir(parents=True, exist_ok=True)
            )
            for name, sha256 in MODEL_FILES.items():
                if not await hass.async_add_executor_job((model / name).is_file):
                    await _download(hass, MODEL_SOURCE + name, model / name, sha256)
        except (ClientError, TimeoutError, OSError, tarfile.TarError) as err:
            raise HomeAssistantError(f"Could not download the AI files: {err}") from err
    return {
        "ort": f"{URL}/{runtime.name}/{ORT_FILES[0]}",
        "model": f"{URL}/{model.name}/{MODEL_NAME}",
    }
