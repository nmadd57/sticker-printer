// Pixel effects on ImageData-like objects ({ data, width, height }). No DOM.
// Pixels with alpha below 128 count as empty and are left transparent.

const opaque = (data, i) => data[i * 4 + 3] >= 128;

function greyMap(img) {
  const { data, width, height } = img;
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = opaque(data, i)
      ? 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
      : 255;
  }
  return grey;
}

function put(img, i, value) {
  const p = i * 4;
  const solid = opaque(img.data, i);
  img.data[p] = img.data[p + 1] = img.data[p + 2] = value;
  img.data[p + 3] = solid ? 255 : 0;
}

// Brightness and contrast, both -100 to 100. Pure white stays white so that
// brightening or darkening a picture never tints the blank paper.
export function adjust(img, brightness = 0, contrast = 0) {
  const factor = (259 * (contrast * 1.28 + 255)) / (255 * (259 - contrast * 1.28));
  const grey = greyMap(img);
  for (let i = 0; i < grey.length; i++) {
    const v = grey[i] >= 254.5 ? 255 : factor * (grey[i] - 128) + 128 + brightness;
    put(img, i, Math.max(0, Math.min(255, v)));
  }
}

export function threshold(img) {
  const grey = greyMap(img);
  for (let i = 0; i < grey.length; i++) put(img, i, grey[i] < 128 ? 0 : 255);
}

// Floyd-Steinberg.
export function dither(img) {
  const { width, height } = img;
  const grey = greyMap(img);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const out = grey[i] < 128 ? 0 : 255;
      const error = opaque(img.data, i) ? grey[i] - out : 0;
      if (x + 1 < width) grey[i + 1] += (error * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) grey[i + width - 1] += (error * 3) / 16;
        grey[i + width] += (error * 5) / 16;
        if (x + 1 < width) grey[i + width + 1] += error / 16;
      }
      put(img, i, out);
    }
  }
}

// Average grey of the block starting at (x, y).
function average(grey, width, height, x, y, w, h) {
  let sum = 0;
  let count = 0;
  for (let j = y; j < Math.min(height, y + h); j++) {
    for (let i = x; i < Math.min(width, x + w); i++) {
      sum += grey[j * width + i];
      count++;
    }
  }
  return count ? sum / count : 255;
}

// Newspaper dots: darker areas get bigger dots.
export function halftone(img, cell = 8) {
  const { width, height } = img;
  const grey = greyMap(img);
  for (let top = 0; top < height; top += cell) {
    for (let left = 0; left < width; left += cell) {
      const dark = 1 - average(grey, width, height, left, top, cell, cell) / 255;
      const radius = Math.sqrt(dark / Math.PI) * cell * 1.08;
      for (let y = top; y < Math.min(height, top + cell); y++) {
        for (let x = left; x < Math.min(width, left + cell); x++) {
          const distance = Math.hypot(x - left - (cell - 1) / 2, y - top - (cell - 1) / 2);
          put(img, y * width + x, distance < radius ? 0 : 255);
        }
      }
    }
  }
}

// Engraving: horizontal lines that thicken in darker areas.
export function lines(img, period = 6) {
  const { width, height } = img;
  const grey = greyMap(img);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      put(img, i, (y % period) + 0.5 < (1 - grey[i] / 255) * period ? 0 : 255);
    }
  }
}

// Pencil sketch from the edges (Sobel).
export function sketch(img, level = 90) {
  const { width, height } = img;
  const grey = greyMap(img);
  const at = (x, y) =>
    grey[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)
        - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)
        - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      put(img, y * width + x, Math.hypot(gx, gy) > level ? 0 : 255);
    }
  }
}

// Darkness of each shade in a 2 x 2 pattern: the dots that print, in order.
const ORDER = [0, 2, 3, 1];
const SHADES = [4, 2, 1, 0]; // black, dark, light, white

// Big square pixels in four shades. Each block is filled with a fine pattern,
// so shapes turn blocky while their tones survive.
export function pixelate(img, cell = 6) {
  const { width, height } = img;
  autoLevels(img);
  const grey = greyMap(img);
  for (let top = 0; top < height; top += cell) {
    for (let left = 0; left < width; left += cell) {
      const value = average(grey, width, height, left, top, cell, cell);
      const dots = SHADES[Math.min(3, Math.floor(value / 64))];
      for (let y = top; y < Math.min(height, top + cell); y++) {
        for (let x = left; x < Math.min(width, left + cell); x++) {
          put(img, y * width + x, ORDER[(y % 2) * 2 + (x % 2)] < dots ? 0 : 255);
        }
      }
    }
  }
}

export function invert(img) {
  for (let i = 0; i < img.width * img.height; i++) {
    if (opaque(img.data, i)) put(img, i, 255 - img.data[i * 4]);
  }
}

// Spread the greys over the full range, ignoring the extreme 2 percent.
export function autoLevels(img) {
  const grey = greyMap(img);
  const sorted = grey.filter((_, i) => opaque(img.data, i)).sort();
  if (!sorted.length) return;
  const low = sorted[Math.floor(sorted.length * 0.02)];
  const high = sorted[Math.ceil((sorted.length - 1) * 0.98)];
  if (high - low < 8) return; // a flat picture has nothing to spread
  for (let i = 0; i < grey.length; i++) {
    put(img, i, Math.max(0, Math.min(255, ((grey[i] - low) * 255) / (high - low))));
  }
}

// Darkest first. A few clearly different weights read better than many.
const RAMP = "@#*+-. ";
const EDGE = 55; // average gradient that counts as an outline

// One string per row of cells. A cell that is crossed by a clear outline gets
// a stroke pointing along it; other cells get a character by darkness.
export function asciiGrid(img, cellWidth, cellHeight, ramp = RAMP) {
  const { width, height } = img;
  const grey = greyMap(img);
  const at = (x, y) =>
    grey[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))];
  const rows = [];
  for (let top = 0; top < height; top += cellHeight) {
    let row = "";
    for (let left = 0; left < width; left += cellWidth) {
      let xx = 0, yy = 0, xy = 0, count = 0, darkest = 255, lightest = 0;
      for (let y = top; y < Math.min(height, top + cellHeight); y++) {
        for (let x = left; x < Math.min(width, left + cellWidth); x++) {
          const gx = (at(x + 1, y) - at(x - 1, y)) / 2;
          const gy = (at(x, y + 1) - at(x, y - 1)) / 2;
          xx += gx * gx;
          yy += gy * gy;
          xy += gx * gy;
          count++;
          darkest = Math.min(darkest, grey[y * width + x]);
          lightest = Math.max(lightest, grey[y * width + x]);
        }
      }
      // How strong the gradient is, and how much it agrees on one direction.
      const strength = Math.sqrt((xx + yy) / count);
      const agreement = Math.hypot(xx - yy, 2 * xy) / (xx + yy || 1);
      // The outline has to cross this cell, not just border it.
      if (lightest - darkest > EDGE && strength > EDGE / 2.5 && agreement > 0.45) {
        const angle = (Math.atan2(2 * xy, xx - yy) * 90) / Math.PI; // -90 to 90
        row += Math.abs(angle) < 22.5 ? "|" : Math.abs(angle) > 67.5 ? "-" : angle > 0 ? "/" : "\\";
        continue;
      }
      const value = average(grey, width, height, left, top, cellWidth, cellHeight);
      row += ramp[Math.min(ramp.length - 1, Math.floor((value / 256) * ramp.length))];
    }
    rows.push(row);
  }
  return rows;
}

// The median colour around the edge of the picture.
export function borderColour(img) {
  const { data, width, height } = img;
  const channels = [[], [], []];
  const add = (x, y) => {
    const i = y * width + x;
    if (opaque(data, i)) channels.forEach((list, c) => list.push(data[i * 4 + c]));
  };
  for (let x = 0; x < width; x++) { add(x, 0); add(x, height - 1); }
  for (let y = 0; y < height; y++) { add(0, y); add(width - 1, y); }
  return channels.map((list) => list.sort((a, b) => a - b)[list.length >> 1] ?? 255);
}

// Make transparent every pixel that is close to `colour` and connected to one
// of the seed points through other such pixels. Returns how many were removed.
export function floodRemove(img, seeds, colour, tolerance) {
  const { data, width, height } = img;
  const limit = tolerance * tolerance * 3;
  const seen = new Uint8Array(width * height);
  const stack = [];
  const visit = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (seen[i]) return;
    seen[i] = 1;
    if (!opaque(data, i)) return;
    const distance = (data[i * 4] - colour[0]) ** 2 + (data[i * 4 + 1] - colour[1]) ** 2
      + (data[i * 4 + 2] - colour[2]) ** 2;
    if (distance <= limit) stack.push(i);
  };
  for (const [x, y] of seeds) visit(x, y);
  let removed = 0;
  while (stack.length) {
    const i = stack.pop();
    data[i * 4 + 3] = 0;
    removed++;
    const x = i % width;
    const y = (i - x) / width;
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  return removed;
}

// Remove a fairly even background, working inwards from every edge.
export function removeBackground(img, tolerance = 40) {
  const { width, height } = img;
  const seeds = [];
  for (let x = 0; x < width; x++) seeds.push([x, 0], [x, height - 1]);
  for (let y = 0; y < height; y++) seeds.push([0, y], [width - 1, y]);
  return floodRemove(img, seeds, borderColour(img), tolerance);
}
