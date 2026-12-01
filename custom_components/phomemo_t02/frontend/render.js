// Draws items onto a page at printer resolution (8 dots per mm). Everything is
// reduced to black, white or empty here, so the preview is exactly what prints.

import { drawGlyph, isSet, wrapCharacters } from "./bitfont.js";
import * as fx from "./effects.js";

export const WIDTH = 384;
export const DOTS_PER_MM = 8;
export const MAX_ROWS = 4000;
const GAP = 8;

export const FONTS = {
  "sans-serif": "sans-serif",
  serif: "serif",
  monospace: "monospace",
  rounded: '"Arial Rounded MT Bold", "Nunito", "Comfortaa", "Varela Round", sans-serif',
  handwriting: '"Comic Neue", "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive',
  heavy: '"Arial Black", "Archivo Black", Impact, sans-serif',
};

export const TEXT_EFFECTS = {
  plain: "Plain",
  bubble: "Bubble letters",
  outline: "Outline",
  shadow: "Drop shadow",
  block: "3D block",
  inverted: "White on black",
  striped: "Striped",
  dotted: "Polka dot",
  arch: "Arched",
  wave: "Wavy",
  ascii: "ASCII banner",
};

export const IMAGE_EFFECTS = {
  dither: "Photo (dithered)",
  threshold: "Solid black and white",
  halftone: "Halftone dots",
  lines: "Engraved lines",
  sketch: "Sketch",
  pixelate: "Pixel art",
  ascii: "ASCII art",
};

export const BORDERS = { none: "None", solid: "Solid", double: "Double", dashed: "Dashed", dotted: "Dotted", rounded: "Rounded" };

export function canvasOf(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })];
}

function wrap(ctx, text, width) {
  const out = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      line = "";
      for (const char of word) { // iterates code points, so emoji stay whole
        if (line && ctx.measureText(line + char).width > width) {
          out.push(line);
          line = "";
        }
        line += char;
      }
    }
    out.push(line);
  }
  return out;
}

const characters = (text) => (Intl.Segmenter
  ? [...new Intl.Segmenter().segment(text)].map((s) => s.segment)
  : [...text]);

function pattern(ctx, kind, size) {
  const step = Math.max(6, Math.round(size / 7));
  const [tile, t] = canvasOf(step, step);
  t.fillStyle = "#fff";
  t.fillRect(0, 0, step, step);
  t.fillStyle = "#000";
  if (kind === "striped") {
    t.strokeStyle = "#000";
    t.lineWidth = step * 0.42;
    for (const offset of [-step, 0, step]) {
      t.beginPath();
      t.moveTo(offset, step);
      t.lineTo(offset + step, 0);
      t.stroke();
    }
  } else {
    t.beginPath();
    t.arc(step / 2, step / 2, step * 0.3, 0, 7);
    t.fill();
  }
  return ctx.createPattern(tile, "repeat");
}

// Draw one line of text, centred on y, in the chosen effect.
function drawLine(ctx, effect, line, x, y, size) {
  const outline = (width, colour) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.strokeText(line, x, y);
  };
  const fill = (colour, dx = 0, dy = 0) => {
    ctx.fillStyle = colour;
    ctx.fillText(line, x + dx, y + dy);
  };
  if (effect === "outline") {
    outline(Math.max(3, size * 0.1), "#000");
    fill("#fff");
  } else if (effect === "shadow") {
    fill("#808080", size * 0.1, size * 0.1);
    outline(Math.max(3, size * 0.09), "#fff");
    fill("#000");
  } else if (effect === "block") {
    for (let d = Math.max(3, Math.round(size * 0.12)); d > 0; d--) fill("#000", d, d);
    outline(Math.max(3, size * 0.07), "#000");
    fill("#fff");
  } else if (effect === "inverted") {
    const width = ctx.measureText(line).width;
    const left = x - { left: 0, center: width / 2, right: width }[ctx.textAlign];
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.roundRect(left - size * 0.2, y - size * 0.64, width + size * 0.4, size * 1.28, size * 0.2);
    ctx.fill();
    fill("#fff");
  } else if (effect === "striped" || effect === "dotted") {
    outline(Math.max(3, size * 0.08), "#000");
    fill(pattern(ctx, effect, size));
  } else {
    fill("#000");
  }
}

// Effects that place every character separately.
function drawCharacters(ctx, effect, line, x, y, size) {
  const chars = characters(line);
  const spacing = effect === "bubble" ? size * 0.16 : 0;
  const widths = chars.map((c) => ctx.measureText(c).width + spacing);
  const total = widths.reduce((a, b) => a + b, 0);
  let left = x - { left: 0, center: total / 2, right: total }[ctx.textAlign];
  ctx.save();
  ctx.textAlign = "center";
  ctx.lineJoin = ctx.lineCap = "round";
  chars.forEach((char, i) => {
    const centre = left + widths[i] / 2;
    left += widths[i];
    const t = total ? (widths.slice(0, i).reduce((a, b) => a + b, 0) + widths[i] / 2) / total : 0.5;
    let dy = 0;
    let angle = 0;
    if (effect === "arch") {
      dy = size * 0.7 * (2 * t - 1) ** 2;
      angle = Math.atan((size * 2.8 * (2 * t - 1)) / Math.max(1, total));
    } else if (effect === "wave") {
      dy = Math.sin(i * 0.9) * size * 0.2;
      angle = Math.cos(i * 0.9) * 0.18;
    } else {
      dy = (i % 2 ? 1 : -1) * size * 0.04;
      angle = (i % 2 ? 1 : -1) * 0.07;
    }
    ctx.save();
    ctx.translate(centre, y + dy);
    ctx.rotate(angle);
    if (effect === "bubble") {
      // A fat black shape with a slightly smaller white one inside.
      ctx.strokeStyle = "#000";
      ctx.lineWidth = size * 0.27;
      ctx.strokeText(char, 0, 0);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = size * 0.17;
      ctx.strokeText(char, 0, 0);
      ctx.fillStyle = "#fff";
      ctx.fillText(char, 0, 0);
      // A fine line along the letter keeps it readable inside the bubble.
      ctx.strokeStyle = "#000";
      ctx.lineWidth = Math.max(1.5, size * 0.035);
      ctx.strokeText(char, 0, 0);
    } else {
      ctx.fillStyle = "#000";
      ctx.fillText(char, 0, 0);
    }
    ctx.restore();
  });
  ctx.restore();
}

// Turn a canvas by any angle, growing it so nothing is cut off.
function rotated(source, degrees) {
  if (!degrees) return source;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const [canvas, ctx] = canvasOf(
    Math.ceil(source.width * cos + source.height * sin - 0.001),
    Math.ceil(source.width * sin + source.height * cos - 0.001));
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

// Cut away empty space around the drawing.
export function trimmed(source) {
  const { width, height } = source;
  const { data } = source.getContext("2d").getImageData(0, 0, width, height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return canvasOf(1, 1)[0];
  const [canvas, ctx] = canvasOf(right - left + 1, bottom - top + 1);
  ctx.drawImage(source, -left, -top);
  return canvas;
}

// ASCII art in the pixel font: every character is 5 x 7 dots times `scale`.
function asciiCanvas(img, scale) {
  const cellWidth = 6 * scale;
  const cellHeight = 8 * scale;
  const grid = fx.asciiGrid(img, cellWidth, cellHeight);
  const [canvas, ctx] = canvasOf(img.width, grid.length * cellHeight);
  ctx.fillStyle = "#000";
  grid.forEach((row, y) => [...row].forEach((char, x) =>
    drawGlyph(ctx, char, x * cellWidth, y * cellHeight, scale)));
  return canvas;
}

// Large letters built out of small characters, in the style of a text banner.
function renderBanner(item, contentWidth) {
  const scale = Math.max(1, Math.round(item.size / 48));
  const cellWidth = 6 * scale;
  const cellHeight = 8 * scale;
  const advance = 6 * cellWidth; // five cells of letter and one of space
  const width = Math.max(advance, (contentWidth * item.width) / 100);
  const rows = wrapCharacters(item.text, Math.max(1, Math.floor((width + cellWidth) / advance)));
  const lineHeight = 9 * cellHeight;
  const [canvas, ctx] = canvasOf(width, Math.min(MAX_ROWS, rows.length * lineHeight));
  ctx.fillStyle = "#000";
  rows.forEach((line, i) => {
    const used = line.length * advance - cellWidth;
    const start = Math.round({ left: 0, center: (width - used) / 2, right: width - used }[item.align]);
    line.forEach((char, n) => {
      for (let column = 0; column < 5; column++) {
        for (let row = 0; row < 7; row++) {
          if (!isSet(char, column, row)) continue;
          drawGlyph(ctx, "#", start + n * advance + column * cellWidth,
            i * lineHeight + row * cellHeight, scale);
        }
      }
    });
  });
  const turned = rotated(canvas, item.angle);
  const out = turned.getContext("2d");
  const img = out.getImageData(0, 0, turned.width, turned.height);
  fx.threshold(img);
  out.putImageData(img, 0, 0);
  return trimmed(turned);
}

function renderText(item, contentWidth) {
  const { size, effect } = item;
  if (effect === "ascii") return renderBanner(item, contentWidth);
  const font = `${item.italic ? "italic " : ""}${item.bold ? "bold " : ""}${size}px ${FONTS[item.font] || "sans-serif"}`;
  const pad = Math.ceil(size * (effect === "arch" ? 0.9 : 0.4));
  const width = Math.max(size, (contentWidth * item.width) / 100);
  const [, probe] = canvasOf(1, 1);
  probe.font = font;
  const extra = effect === "bubble" ? 0.7 : 1; // wider letters need earlier wrapping
  const rows = wrap(probe, item.text, Math.max(1, (width - size * 0.25) * extra));
  const lineHeight = Math.ceil(size * ({ bubble: 1.45, inverted: 1.4, arch: 1.35, wave: 1.55 }[effect] || 1.25));
  const [canvas, ctx] = canvasOf(width + 2 * pad, Math.min(MAX_ROWS, rows.length * lineHeight + 2 * pad));
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.textAlign = item.align;
  ctx.lineJoin = "round";
  const x = pad + { left: size * 0.12, center: width / 2, right: width - size * 0.12 }[item.align];
  const perCharacter = ["bubble", "arch", "wave"].includes(effect);
  rows.forEach((line, i) => {
    const y = pad + (i + 0.5) * lineHeight;
    if (perCharacter) drawCharacters(ctx, effect, line, x, y, size);
    else drawLine(ctx, effect, line, x, y, size);
  });

  const turned = rotated(canvas, item.angle);
  const out = turned.getContext("2d");
  const img = out.getImageData(0, 0, turned.width, turned.height);
  // Colour emoji and the grey shadow need shading; plain text stays crisp.
  const emoji = /\p{Extended_Pictographic}/u.test(item.text);
  if (emoji) fx.adjust(img, -60, 0);
  if (emoji || effect === "shadow") fx.dither(img);
  else fx.threshold(img);
  out.putImageData(img, 0, 0);
  return trimmed(turned);
}

function renderImage(item, contentWidth) {
  const source = item.source;
  let width = Math.max(8, (contentWidth * item.width) / 100);
  let height = (source.height * width) / source.width;
  if (height > MAX_ROWS) {
    width *= MAX_ROWS / height;
    height = MAX_ROWS;
  }
  const [scaled, ctx] = canvasOf(width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, scaled.width, scaled.height);
  let canvas = rotated(scaled, item.angle);
  const out = canvas.getContext("2d", { willReadFrequently: true });
  const img = out.getImageData(0, 0, canvas.width, canvas.height);
  fx.adjust(img, item.brightness, item.contrast);
  const cell = item.detail;
  if (item.effect === "ascii") {
    fx.autoLevels(img);
    if (item.invert) fx.invert(img);
    return asciiCanvas(img, cell > 8 ? 2 : 1);
  }
  ({
    dither: () => fx.dither(img),
    threshold: () => fx.threshold(img),
    halftone: () => fx.halftone(img, cell),
    lines: () => fx.lines(img, cell),
    sketch: () => fx.sketch(img),
    pixelate: () => fx.pixelate(img, cell),
  }[item.effect] || (() => fx.dither(img)))();
  if (item.invert) fx.invert(img);
  out.putImageData(img, 0, 0);
  return canvas;
}

// Rendering is slow enough to cache while items are only being moved.
function rendered(item, contentWidth) {
  const { x, y, source, cache, ...settings } = item;
  const key = JSON.stringify([contentWidth, settings]);
  if (cache?.key !== key || cache.source !== source) {
    const canvas = item.type === "text" ? renderText(item, contentWidth) : renderImage(item, contentWidth);
    item.cache = { key, source, canvas };
  }
  return item.cache.canvas;
}

function drawBorder(ctx, style, height) {
  if (style === "none") return;
  ctx.save();
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 3;
  const box = (inset, radius = 0) => {
    ctx.beginPath();
    ctx.roundRect(inset, inset, WIDTH - 2 * inset, Math.max(1, height - 2 * inset), radius);
    ctx.stroke();
  };
  if (style === "dashed") ctx.setLineDash([14, 9]);
  if (style === "dotted") {
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.setLineDash([0, 12]);
  }
  box(3, style === "rounded" ? 28 : 0);
  if (style === "double") box(10);
  ctx.restore();
  const img = ctx.getImageData(0, 0, WIDTH, height);
  fx.threshold(img);
  ctx.putImageData(img, 0, 0);
}

export function contentArea(page) {
  const left = Math.round(page.left * DOTS_PER_MM);
  const top = Math.round(page.top * DOTS_PER_MM);
  const width = Math.max(40, WIDTH - left - Math.round(page.right * DOTS_PER_MM));
  return { left, top, width };
}

// Draw the page onto `canvas`. Item positions are measured from the top-left
// margin; a null position means "centred or aligned, below what came before".
// Returns each item's box in page dots.
export function composePage(canvas, items, page) {
  const area = contentArea(page);
  let bottom = 0;
  const boxes = items.map((item) => {
    const image = rendered(item, area.width);
    const align = item.type === "text" ? item.align : "center";
    const x = item.x ?? Math.round({ left: 0, center: (area.width - image.width) / 2, right: area.width - image.width }[align]);
    const y = item.y ?? (bottom ? bottom + GAP : 0);
    bottom = Math.max(bottom, y + image.height);
    return { item, image, x: area.left + x, y: area.top + y, width: image.width, height: image.height };
  });
  const automatic = area.top + bottom + Math.round(page.bottom * DOTS_PER_MM);
  const wanted = page.length ? Math.round(page.length * DOTS_PER_MM) : automatic;
  const height = Math.max(1, Math.min(MAX_ROWS, wanted));
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, height);
  for (const box of boxes) ctx.drawImage(box.image, box.x, box.y);
  drawBorder(ctx, page.border, height);
  const cut = wanted > MAX_ROWS || boxes.some((b) => b.y + b.height > height);
  return { boxes, rows: items.length || page.length || page.border !== "none" ? height : 0, cut };
}
