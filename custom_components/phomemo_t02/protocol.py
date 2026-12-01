"""Wire protocol of the Phomemo T02. No Home Assistant or Bluetooth imports.

The command bytes were reverse engineered by the community (see README).
"""

from __future__ import annotations

from dataclasses import dataclass, replace

WIDTH = 384  # printhead dots (48 mm)
BYTES_PER_ROW = WIDTH // 8
DOTS_PER_MM = 8
MAX_BLOCK_ROWS = 255

SERVICE_UUID = "0000ff00-0000-1000-8000-00805f9b34fb"
WRITE_UUID = "0000ff02-0000-1000-8000-00805f9b34fb"

QUERY_LID = b"\x1f\x11\x05"
QUERY_FIRMWARE = b"\x1f\x11\x07"
QUERY_BATTERY = b"\x1f\x11\x08"
QUERY_SERIAL = b"\x1f\x11\x09"
QUERY_PAPER = b"\x1f\x11\x11"
STATUS_QUERIES = (
    QUERY_BATTERY,
    QUERY_PAPER,
    QUERY_LID,
    QUERY_FIRMWARE,
    QUERY_SERIAL,
)

# Very low charge levels are reported as codes rather than percentages.
_LOW_BATTERY_CODES = {0xA1: 10, 0xA2: 5, 0xA3: 3, 0xA4: 0}


@dataclass(frozen=True)
class PrinterStatus:
    """What the printer has told us. None means it has not said."""

    battery: int | None = None
    paper_out: bool | None = None
    lid_open: bool | None = None
    overheated: bool | None = None
    firmware: str | None = None
    serial: str | None = None


def forget_faults(status: PrinterStatus) -> PrinterStatus:
    """Drop old fault reports before asking again.

    The printer only mentions the lid when it is open, and an old "no paper"
    answer must not block printing after the roll has been replaced.
    """
    return replace(status, lid_open=False, paper_out=None, overheated=None)


def apply_notification(status: PrinterStatus, data: bytes) -> PrinterStatus:
    """Return the status updated with one notification from the printer."""
    if len(data) < 3 or data[0] != 0x1A:
        return status
    kind, value = data[1], data[2]
    if kind == 0x03:
        return replace(status, overheated=value == 0xA9)
    if kind == 0x04:
        level = _LOW_BATTERY_CODES.get(value, value)
        return replace(status, battery=level) if level <= 100 else status
    if kind == 0x05:
        return replace(status, lid_open=value == 0x99)
    if kind == 0x06:
        return replace(status, paper_out=value == 0x88)
    if kind == 0x07 and len(data) >= 5:
        return replace(status, firmware=".".join(str(b) for b in data[2:5]))
    if kind == 0x08:
        serial = data[2:].decode("ascii", errors="ignore").strip("\x00 ")
        return replace(status, serial=serial or None)
    return status


def is_print_complete(data: bytes) -> bool:
    """True for the notification some firmware sends when printing finishes."""
    return data[:2] == b"\x1a\x0f"


def build_job(rows: bytes, density: int) -> bytes:
    """Encode packed 1-bit rows (MSB first, 1 = black) as one print job."""
    if not rows or len(rows) % BYTES_PER_ROW:
        raise ValueError(f"raster must be a multiple of {BYTES_PER_ROW} bytes")
    density = max(1, min(5, density))
    out = bytearray(b"\x1b\x40\x1b\x61\x01\x1f\x11\x02")
    out.append(density)
    block = MAX_BLOCK_ROWS * BYTES_PER_ROW
    for start in range(0, len(rows), block):
        chunk = rows[start : start + block]
        out += b"\x1d\x76\x30\x00"
        out += BYTES_PER_ROW.to_bytes(2, "little")
        out += (len(chunk) // BYTES_PER_ROW).to_bytes(2, "little")
        out += chunk
    out += b"\x1b\x64\x02\x1b\x64\x02"
    return bytes(out)
