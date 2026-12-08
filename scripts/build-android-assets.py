#!/usr/bin/env python3
"""Put the web app inside the Android project.

Builds the same static site as sticker.build, adds the Android bridge and a
pinned, checksum-verified copy of the AI runtime, and moves inline scripts into
files so the app can forbid inline code.
"""

import base64
import hashlib
import io
import re
import shutil
import subprocess
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAIN = ROOT / "android/app/src/main"
ASSETS = MAIN / "assets"

ORT_VERSION = "1.31.1"
ORT_URL = f"https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-{ORT_VERSION}.tgz"
# "integrity" of that release in the npm registry.
ORT_SHA512 = "5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw=="
ORT_FILES = [
    "ort.webgpu.min.mjs",
    "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm",
]
ORT_LICENCE = f"https://raw.githubusercontent.com/microsoft/onnxruntime/v{ORT_VERSION}/LICENSE"


def fetch(url):
    with urllib.request.urlopen(url, timeout=300) as response:
        return response.read()


def main():
    shutil.rmtree(ASSETS, ignore_errors=True)
    www = ASSETS / "www"
    subprocess.run([str(ROOT / "scripts/build-web.sh"), str(www)], check=True)

    segment = (www / "segment.js").read_text()
    if f"onnxruntime-web@{ORT_VERSION}/" not in segment:
        raise SystemExit("segment.js uses another onnxruntime-web version; update ORT_VERSION and ORT_SHA512")
    if "BEN3_ORT_URL" not in segment:
        raise SystemExit("segment.js cannot be pointed at the bundled runtime")

    for page in www.glob("*.html"):
        scripts = []

        def externalise(match):
            name = f"{page.stem}.inline{len(scripts)}.js"
            scripts.append(name)
            (www / name).write_text(match.group(1))
            return f'<script type="module" src="{name}"></script>'

        page.write_text(re.sub(r'<script type="module">(.*?)</script>', externalise, page.read_text(), flags=re.S))
        if re.search(r"<script(?![^>]*\bsrc=)", page.read_text()):
            raise SystemExit(f"{page.name} still has an inline script")

    archive = fetch(ORT_URL)
    if base64.b64encode(hashlib.sha512(archive).digest()).decode() != ORT_SHA512:
        raise SystemExit("The onnxruntime-web download does not match its checksum")
    ort = www / "ort"
    ort.mkdir()
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        for name in ORT_FILES:
            (ort / name).write_bytes(tar.extractfile(f"package/dist/{name}").read())
    (ort / "LICENSE.txt").write_bytes(fetch(ORT_LICENCE))

    shutil.copy(MAIN / "bridge/bridge.js", ASSETS / "bridge.js")
    total = sum(f.stat().st_size for f in ASSETS.rglob("*") if f.is_file())
    print(f"Android assets ready: {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
