"""Decoders for PWG Raster and Apple Raster (URF). No Home Assistant imports."""

from __future__ import annotations

import struct

from PIL import Image

PWG_MAGIC = b"RaS2"
URF_MAGIC = b"UNIRAST\x00"

MAX_PAGES = 20
MAX_DIMENSION = 20_000
MAX_TOTAL_PIXELS = 40_000_000

# CUPS colour space numbers used by PWG Raster.
_CS_BLACK = 3
_CS_SGRAY = 18
_CS_SRGB = 19


class RasterError(ValueError):
    """The raster stream is malformed or unsupported."""


def _decode_page(
    data: bytes, pos: int, height: int, row_bytes: int, unit: int, white: int
) -> tuple[bytes, int]:
    """Decompress one page. `unit` is the number of bytes per repeated item."""
    out = bytearray()
    rows = 0
    try:
        while rows < height:
            repeat = data[pos] + 1
            pos += 1
            line = bytearray()
            while len(line) < row_bytes:
                code = data[pos]
                pos += 1
                if code < 128:
                    pixel = data[pos : pos + unit]
                    if len(pixel) != unit:
                        raise RasterError("truncated raster")
                    pos += unit
                    line += pixel * (code + 1)
                elif code == 128:  # blank to the end of the line
                    line += bytes([white]) * (row_bytes - len(line))
                else:
                    length = (257 - code) * unit
                    literal = data[pos : pos + length]
                    if len(literal) != length:
                        raise RasterError("truncated raster")
                    pos += length
                    line += literal
            if len(line) != row_bytes:
                raise RasterError("raster line overflows the page width")
            repeat = min(repeat, height - rows)
            out += line * repeat
            rows += repeat
    except IndexError as err:
        raise RasterError("truncated raster") from err
    return bytes(out), pos


def _check_size(width: int, height: int, total: int) -> int:
    if not 0 < width <= MAX_DIMENSION or not 0 < height <= MAX_DIMENSION:
        raise RasterError(f"unsupported page size {width}x{height}")
    total += width * height
    if total > MAX_TOTAL_PIXELS:
        raise RasterError("document is too large")
    return total


def _image(pixels: bytes, width: int, height: int, bits: int, black: bool):
    if bits == 24:
        return Image.frombytes("RGB", (width, height), pixels).convert("L")
    if bits == 8:
        image = Image.frombytes("L", (width, height), pixels)
        return image.point(lambda v: 255 - v) if black else image
    # 1 bit per pixel. For black ink a set bit means ink.
    return Image.frombytes(
        "1", (width, height), pixels, "raw", "1;I" if black else "1"
    ).convert("L")


def decode_pwg(data: bytes) -> list[Image.Image]:
    """Decode a PWG Raster document into greyscale pages."""
    if data[:4] != PWG_MAGIC:
        raise RasterError("not PWG Raster")
    pos, total, pages = 4, 0, []
    while pos < len(data):
        header = data[pos : pos + 1796]
        if len(header) != 1796:
            raise RasterError("truncated page header")
        if len(pages) >= MAX_PAGES:
            raise RasterError("too many pages")
        width, height = struct.unpack_from(">II", header, 372)
        _, bits, row_bytes, order, space = struct.unpack_from(">IIIII", header, 384)
        supported = {(_CS_SGRAY, 8), (_CS_BLACK, 8), (_CS_BLACK, 1), (_CS_SRGB, 24)}
        supported.add((_CS_SGRAY, 1))
        if order != 0 or (space, bits) not in supported:
            raise RasterError(f"unsupported colour space {space} at {bits} bits")
        total = _check_size(width, height, total)
        if row_bytes != (width * bits + 7) // 8:
            raise RasterError("inconsistent line length")
        black = space == _CS_BLACK
        pixels, pos = _decode_page(
            data,
            pos + 1796,
            height,
            row_bytes,
            max(1, bits // 8),
            0x00 if black else 0xFF,
        )
        pages.append(_image(pixels, width, height, bits, black))
    if not pages:
        raise RasterError("document has no pages")
    return pages


def decode_urf(data: bytes) -> list[Image.Image]:
    """Decode an Apple Raster (URF) document into greyscale pages."""
    if data[:8] != URF_MAGIC or len(data) < 12:
        raise RasterError("not Apple Raster")
    count = struct.unpack_from(">I", data, 8)[0]
    pos, total, pages = 12, 0, []
    # A count of zero means "until the end of the stream".
    while pos < len(data) and (count == 0 or len(pages) < count):
        if len(pages) >= MAX_PAGES:
            raise RasterError("too many pages")
        header = data[pos : pos + 32]
        if len(header) != 32:
            raise RasterError("truncated page header")
        bits = header[0]
        width, height = struct.unpack_from(">II", header, 12)
        if bits not in (8, 24):
            raise RasterError(f"unsupported depth {bits}")
        total = _check_size(width, height, total)
        unit = bits // 8
        pixels, pos = _decode_page(data, pos + 32, height, width * unit, unit, 0xFF)
        pages.append(_image(pixels, width, height, bits, False))
    if not pages or (count and len(pages) != count):
        raise RasterError("document is missing pages")
    return pages
