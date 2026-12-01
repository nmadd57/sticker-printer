"""Turn images and text into 1-bit rasters for the printhead."""

from __future__ import annotations

import io

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

from .protocol import DOTS_PER_MM, WIDTH

MAX_SOURCE_PIXELS = 40_000_000
MAX_ROWS = 8000  # one metre of paper
ROTATIONS = ("none", "auto", "90", "180", "270")


def load_image(data: bytes) -> Image.Image:
    """Decode an image file, refusing absurdly large ones."""
    try:
        image = Image.open(io.BytesIO(data))
        if image.width * image.height > MAX_SOURCE_PIXELS:
            raise ValueError("image is too large")
        image.load()
    except (OSError, SyntaxError, Image.DecompressionBombError) as err:
        raise ValueError(f"not a readable image: {err}") from err
    return ImageOps.exif_transpose(image)


def flatten(image: Image.Image) -> Image.Image:
    """Greyscale on a white background."""
    if image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info:
        rgba = image.convert("RGBA")
        white = Image.new("RGBA", rgba.size, "white")
        image = Image.alpha_composite(white, rgba)
    return image.convert("L")


def trim_rows(image: Image.Image) -> Image.Image:
    """Cut blank space from the top and bottom of a greyscale image."""
    ink = ImageChops.invert(image).point(lambda v: 255 if v > 8 else 0)
    box = ink.getbbox()
    if box is None:
        return image.crop((0, 0, image.width, 1))
    return image.crop((0, box[1], image.width, box[3]))


def prepare(
    image: Image.Image,
    *,
    dither: bool = True,
    rotate: str = "none",
    trim: bool = False,
) -> Image.Image:
    """Return a mode "1" image exactly as wide as the printhead."""
    image = flatten(image)
    if rotate == "auto":
        rotate = "90" if image.width > image.height else "none"
    if rotate != "none":
        # PIL rotates counter-clockwise; the option is clockwise.
        image = image.rotate(-int(rotate), expand=True, fillcolor=255)
    if trim:
        image = trim_rows(image)
    if image.width != WIDTH:
        height = max(1, round(image.height * WIDTH / image.width))
        if height > MAX_ROWS:
            raise ValueError("image would be more than a metre long")
        image = image.resize((WIDTH, height), Image.Resampling.LANCZOS)
    if image.height > MAX_ROWS:
        raise ValueError("image would be more than a metre long")
    if dither:
        return image.convert("1", dither=Image.Dither.FLOYDSTEINBERG)
    return image.point(lambda v: 255 if v >= 128 else 0).convert(
        "1", dither=Image.Dither.NONE
    )


def to_rows(image: Image.Image, feed_mm: int = 0, pre_feed_mm: int = 0) -> bytes:
    """Pack a prepared image as printer rows (1 = black), between blank feeds."""
    if image.mode != "1" or image.width != WIDTH:
        raise ValueError("image has not been prepared")
    inverted = ImageChops.invert(image.convert("L")).convert(
        "1", dither=Image.Dither.NONE
    )
    def blank(mm: int) -> bytes:
        return bytes(max(0, mm) * DOTS_PER_MM * WIDTH // 8)

    return blank(pre_feed_mm) + inverted.tobytes() + blank(feed_mm)


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, width: int) -> list[str]:
    lines: list[str] = []
    for paragraph in text.splitlines() or [""]:
        line = ""
        for word in paragraph.split(" "):
            candidate = f"{line} {word}" if line else word
            if draw.textlength(candidate, font=font) <= width:
                line = candidate
                continue
            if line:
                lines.append(line)
            line = ""
            # Break words that cannot fit on a line of their own.
            for char in word:
                if line and draw.textlength(line + char, font=font) > width:
                    lines.append(line)
                    line = ""
                line += char
        lines.append(line)
    return lines


def render_text(text: str, *, size: int = 32, align: str = "left") -> Image.Image:
    """Render wrapped text with Pillow's built-in font."""
    if len(text) > 10_000:
        raise ValueError("text is too long")
    font = ImageFont.load_default(size=size)
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    margin = 4
    lines = _wrap(probe, text, font, WIDTH - 2 * margin)
    ascent, descent = font.getmetrics()
    line_height = ascent + descent + max(2, size // 8)
    height = line_height * len(lines) + 2 * margin
    if height > MAX_ROWS:
        raise ValueError("text would be more than a metre long")
    image = Image.new("L", (WIDTH, height), 255)
    draw = ImageDraw.Draw(image)
    for index, line in enumerate(lines):
        free = WIDTH - 2 * margin - draw.textlength(line, font=font)
        offset = {"left": 0, "center": free / 2, "right": free}[align]
        draw.text(
            (margin + offset, margin + index * line_height), line, font=font, fill=0
        )
    return image
