"""Protocol, imaging, raster and IPP tests."""

import struct

import pytest
from PIL import Image

from custom_components.phomemo_t02 import imaging, ipp, protocol, raster


def test_job_splits_into_blocks():
    rows = bytes([0xAA]) * 48 * 300
    job = protocol.build_job(rows, 9)
    assert job.startswith(b"\x1b\x40\x1b\x61\x01\x1f\x11\x02\x05")
    first = job.index(b"\x1d\x76\x30\x00")
    assert job[first + 4 : first + 8] == bytes([48, 0, 255, 0])
    second = first + 8 + 255 * 48
    assert job[second : second + 8] == b"\x1d\x76\x30\x00" + bytes([48, 0, 45, 0])
    assert job.endswith(b"\x1b\x64\x02\x1b\x64\x02")
    with pytest.raises(ValueError):
        protocol.build_job(b"\x00" * 47, 4)


def test_status_notifications():
    status = protocol.PrinterStatus()
    for data in (
        b"\x1a\x04\x5a",
        b"\x1a\x06\x88",
        b"\x1a\x05\x99",
        b"\x1a\x07\x01\x00\x02",
        b"junk",
    ):
        status = protocol.apply_notification(status, data)
    assert (status.battery, status.paper_out, status.lid_open) == (90, True, True)
    assert status.firmware == "1.0.2"
    assert protocol.apply_notification(status, b"\x1a\x04\xa2").battery == 5


def test_black_pixels_become_set_bits():
    image = Image.new("L", (384, 2), 255)
    image.putpixel((0, 0), 0)
    rows = imaging.to_rows(imaging.prepare(image, dither=False), feed_mm=1)
    assert len(rows) == 48 * 10
    assert rows[0] == 0x80 and not any(rows[1:])


def test_feeds_surround_the_image():
    image = imaging.prepare(Image.new("L", (384, 1), 0), dither=False)
    rows = imaging.to_rows(image, feed_mm=2, pre_feed_mm=1)
    assert rows == bytes(48 * 8) + b"\xff" * 48 + bytes(48 * 16)


def test_prepare_scales_rotates_and_flattens():
    transparent = Image.new("RGBA", (200, 100), (0, 0, 0, 0))
    out = imaging.prepare(transparent, rotate="auto", dither=False)
    assert out.size == (384, 768) and out.getextrema() == (255, 255)
    with pytest.raises(ValueError):
        imaging.prepare(Image.new("L", (10, 10000)))


def test_text_wraps_long_words():
    image = imaging.render_text("x" * 200 + "\nsecond", size=40)
    assert image.width == 384 and image.height > 200


def pwg_header(width, height, bits=8, space=18):
    header = bytearray(1796)
    struct.pack_into(">II", header, 372, width, height)
    struct.pack_into(
        ">IIIII", header, 384, min(bits, 8), bits, (width * bits + 7) // 8, 0, space
    )
    return bytes(header)


def test_pwg_runs_literals_and_line_repeat():
    # two identical lines: 2x black then 2 literals; then one white line
    body = bytes([1, 1, 0, 255, 10, 20, 0, 3, 255])
    [page] = raster.decode_pwg(b"RaS2" + pwg_header(4, 3) + body)
    assert list(page.tobytes()) == [0, 0, 10, 20] * 2 + [255] * 4


@pytest.mark.parametrize(
    "data",
    [
        b"RaS2",
        b"RaS2" + bytes(100),
        b"RaS2" + pwg_header(4, 3),
        b"RaS2" + pwg_header(100000, 3),
        b"RaS2" + pwg_header(4, 1) + bytes([0, 9, 0]),
    ],
)
def test_bad_raster_is_rejected(data):
    with pytest.raises(raster.RasterError):
        raster.decode_pwg(data)


def test_ipp_round_trip():
    data = ipp.encode_message(
        (2, 0),
        ipp.Op.PRINT_JOB,
        7,
        [
            (
                ipp.Tag.OPERATION,
                [
                    ipp.attr(ipp.Tag.KEYWORD, "requested-attributes", "a", "b"),
                    ipp.attr(
                        ipp.Tag.BEGIN_COLLECTION,
                        "media-col",
                        [ipp.attr(ipp.Tag.INTEGER, "x-dimension", 1)],
                    ),
                    ipp.attr(ipp.Tag.INTEGER, "copies", 3),
                ],
            )
        ],
    )
    request = ipp.parse_request(data + b"DOC")
    assert request.attributes["requested-attributes"] == ["a", "b"]
    assert request.first("copies") == 3
    assert request.document == b"DOC"
    for end in range(len(data) - 1):
        with pytest.raises(ValueError):
            ipp.parse_request(data[:end])
