// Sticker Printer panel. The canvas is rendered at printer resolution and
// reduced to black and white here, so the preview is exactly what prints.

const WIDTH = 384;
const DOTS_PER_MM = 8;
const MAX_ROWS = 4000;
const MARGIN = 4;
const FONTS = ["sans-serif", "serif", "monospace", "cursive"];

const STYLE = `
  :host { display: block; background: var(--primary-background-color);
    color: var(--primary-text-color); min-height: 100vh; }
  header { display: flex; align-items: center; gap: 8px; height: 56px; padding: 0 12px;
    background: var(--app-header-background-color); color: var(--app-header-text-color); }
  header h1 { font-size: 20px; font-weight: 400; margin: 0; }
  main { display: flex; flex-wrap: wrap; gap: 16px; padding: 16px;
    align-items: flex-start; justify-content: center; }
  .column { flex: 1 1 320px; max-width: 520px; display: flex; flex-direction: column; gap: 12px; }
  .card { background: var(--card-background-color); border-radius: 12px; padding: 12px;
    border: 1px solid var(--divider-color); display: flex; flex-direction: column; gap: 8px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  label { display: flex; gap: 6px; align-items: center; font-size: 14px; }
  textarea, select, input[type=number] { font: inherit; color: inherit;
    background: var(--card-background-color); border: 1px solid var(--divider-color);
    border-radius: 6px; padding: 6px; }
  textarea { width: 100%; box-sizing: border-box; min-height: 64px; resize: vertical; }
  input[type=number] { width: 64px; }
  button { font: inherit; cursor: pointer; border-radius: 18px; padding: 6px 16px;
    border: 1px solid var(--primary-color); background: transparent; color: var(--primary-color); }
  button.primary { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  button:disabled { opacity: .5; cursor: default; }
  .spacer { flex: 1; }
  .paper { background: #fff; padding: 12px 20px; border-radius: 4px; align-self: center;
    box-shadow: 0 1px 6px rgba(0,0,0,.35); max-width: 100%; box-sizing: border-box; }
  canvas { display: block; width: 384px; max-width: 100%; image-rendering: pixelated; }
  .muted { color: var(--secondary-text-color); font-size: 13px; text-align: center; }
  .error { color: var(--error-color); }
  code { user-select: all; word-break: break-all; }
`;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// Floyd-Steinberg or plain threshold, in place, on an opaque canvas.
function toMonochrome(ctx, width, height, dither, brightness) {
  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    const v = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    grey[i] = v >= 255 ? 255 : v + brightness;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const out = grey[i] < 128 ? 0 : 255;
      if (dither) {
        const err = grey[i] - out;
        if (x + 1 < width) grey[i + 1] += (err * 7) / 16;
        if (y + 1 < height) {
          if (x > 0) grey[i + width - 1] += (err * 3) / 16;
          grey[i + width] += (err * 5) / 16;
          if (x + 1 < width) grey[i + width + 1] += err / 16;
        }
      }
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = out;
      px[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function wrap(ctx, text, width) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const char of word) { // iterates code points, so emoji stay whole
        if (line && ctx.measureText(line + char).width > width) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

function blankCanvas(height) {
  const canvas = el("canvas", { width: WIDTH, height: Math.max(1, height) });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, ctx];
}

function renderText(block) {
  const font = `${block.italic ? "italic " : ""}${block.bold ? "bold " : ""}${block.size}px ${block.font}`;
  const probe = blankCanvas(1)[1];
  probe.font = font;
  const lines = wrap(probe, block.text, WIDTH - 2 * MARGIN);
  const lineHeight = Math.ceil(block.size * 1.25);
  const [canvas, ctx] = blankCanvas(Math.min(MAX_ROWS, lines.length * lineHeight + 2 * MARGIN));
  ctx.font = font;
  ctx.fillStyle = "#000";
  ctx.textBaseline = "middle";
  ctx.textAlign = block.align;
  const x = { left: MARGIN, center: WIDTH / 2, right: WIDTH - MARGIN }[block.align];
  lines.forEach((line, i) => ctx.fillText(line, x, MARGIN + (i + 0.5) * lineHeight));
  // Colour emoji are mostly light shades, which a plain threshold would erase.
  const emoji = /\p{Extended_Pictographic}/u.test(block.text);
  toMonochrome(ctx, canvas.width, canvas.height, emoji, emoji ? -60 : 0);
  return canvas;
}

function renderImage(block) {
  const source = block.image;
  const turned = block.rotate % 180 !== 0;
  const srcW = turned ? source.height : source.width;
  const srcH = turned ? source.width : source.height;
  const width = Math.max(8, Math.round((WIDTH * block.scale) / 100));
  const height = Math.min(MAX_ROWS, Math.max(1, Math.round((srcH * width) / srcW)));
  const [canvas, ctx] = blankCanvas(height);
  ctx.imageSmoothingQuality = "high";
  ctx.translate(WIDTH / 2, height / 2);
  ctx.rotate((block.rotate * Math.PI) / 180);
  const [w, h] = turned ? [height, width] : [width, height];
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  toMonochrome(ctx, WIDTH, height, block.dither, block.brightness);
  return canvas;
}

class PhomemoT02Panel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._blocks = [this._textBlock("Hello!")];
    this._printers = [];
    this._busy = false;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (this._menu) this._menu.hass = hass;
    if (first) this._start();
  }

  set narrow(narrow) {
    this._narrow = narrow;
    if (this._menu) this._menu.narrow = narrow;
  }

  connectedCallback() {
    this._onPaste = (event) => this._addFiles(event.clipboardData?.files);
    window.addEventListener("paste", this._onPaste);
  }

  disconnectedCallback() {
    window.removeEventListener("paste", this._onPaste);
  }

  _textBlock(text = "") {
    return { type: "text", text, size: 48, font: FONTS[0], align: "center", bold: true, italic: false };
  }

  _start() {
    this._menu = el("ha-menu-button");
    this._menu.hass = this._hass;
    this._menu.narrow = this._narrow;

    this._editor = el("div", { className: "column" });
    this._canvas = el("canvas", { width: WIDTH, height: 1 });
    this._length = el("div", { className: "muted" });
    this._printerSelect = el("select", { onchange: () => this._showPrinter() });
    this._status = el("div", { className: "muted" });
    this._ipp = el("div", { className: "muted" });
    this._message = el("div", { className: "muted", role: "status" });
    this._copies = el("input", { type: "number", min: 1, max: 20, value: 1 });
    this._density = el("input", { type: "number", min: 1, max: 5, value: 4 });
    this._feed = el("input", { type: "number", min: 0, max: 50, value: 8 });
    this._printButton = el("button", { className: "primary", textContent: "Print", onclick: () => this._print() });
    this._refreshButton = el("button", { textContent: "Refresh status", onclick: () => this._refresh() });

    const output = el("div", { className: "column" },
      el("div", { className: "paper" }, this._canvas),
      this._length,
      el("div", { className: "card" },
        el("div", { className: "row" }, this._printerSelect, el("span", { className: "spacer" }), this._refreshButton),
        this._status,
        el("div", { className: "row" },
          el("label", {}, "Copies", this._copies),
          el("label", {}, "Density", this._density),
          el("label", {}, "Feed mm", this._feed),
          el("span", { className: "spacer" }),
          this._printButton),
        this._message),
      this._ipp);

    const main = el("main", {
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => { e.preventDefault(); this._addFiles(e.dataTransfer?.files); },
    }, this._editor, output);

    this.shadowRoot.append(
      el("style", { textContent: STYLE }),
      el("header", {}, this._menu, el("h1", { textContent: "Sticker Printer" })),
      main);

    this._renderEditor();
    this._draw();
    this._loadPrinters(true);
  }

  _renderEditor() {
    const cards = this._blocks.map((block, index) => this._card(block, index));
    const file = el("input", {
      type: "file", accept: "image/*", multiple: true, hidden: true,
      onchange: () => { this._addFiles(file.files); file.value = ""; },
    });
    this._editor.replaceChildren(...cards,
      el("div", { className: "row" },
        el("button", { textContent: "Add text", onclick: () => { this._blocks.push(this._textBlock("Text")); this._changed(); } }),
        el("button", { textContent: "Add image", onclick: () => file.click() }),
        file));
  }

  _card(block, index) {
    const update = (key, value) => { block[key] = value; this._draw(); };
    const number = (label, key, min, max) => el("label", {}, label, el("input", {
      type: "number", min, max, value: block[key],
      oninput: (e) => {
        const v = Number(e.target.value);
        if (e.target.value !== "" && v >= min && v <= max) update(key, v);
      },
    }));
    const check = (label, key) => el("label", {}, el("input", {
      type: "checkbox", checked: block[key], onchange: (e) => update(key, e.target.checked),
    }), label);
    const choice = (label, key, values) => {
      const select = el("select", { onchange: (e) => update(key, e.target.value) },
        ...values.map((v) => el("option", { value: v, textContent: v })));
      select.value = block[key];
      return el("label", {}, label, select);
    };
    const move = (delta) => {
      const [item] = this._blocks.splice(index, 1);
      this._blocks.splice(index + delta, 0, item);
      this._changed();
    };

    const controls = block.type === "text"
      ? [
        el("textarea", { value: block.text, ariaLabel: "Text", oninput: (e) => update("text", e.target.value) }),
        el("div", { className: "row" },
          number("Size", "size", 12, 200), choice("Font", "font", FONTS),
          choice("Align", "align", ["left", "center", "right"]),
          check("Bold", "bold"), check("Italic", "italic")),
      ]
      : [
        el("div", { className: "row" },
          number("Width %", "scale", 5, 100), number("Brightness", "brightness", -100, 100),
          check("Dither", "dither"),
          el("button", { textContent: "Rotate", onclick: () => update("rotate", (block.rotate + 90) % 360) })),
      ];

    return el("div", { className: "card" },
      el("div", { className: "row" },
        el("strong", { textContent: block.type === "text" ? "Text" : block.name }),
        el("span", { className: "spacer" }),
        el("button", { textContent: "↑", title: "Move up", disabled: index === 0, onclick: () => move(-1) }),
        el("button", { textContent: "↓", title: "Move down", disabled: index === this._blocks.length - 1, onclick: () => move(1) }),
        el("button", { textContent: "Remove", onclick: () => { this._blocks.splice(index, 1); this._changed(); } })),
      ...controls);
  }

  _changed() {
    this._renderEditor();
    this._draw();
  }

  async _addFiles(files) {
    for (const file of files || []) {
      if (!file.type.startsWith("image/")) continue;
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        if (!image.width || !image.height) throw new Error("empty image");
        this._blocks.push({ type: "image", name: file.name, image, scale: 100, brightness: 0, dither: true, rotate: 0 });
        this._changed();
      } catch {
        this._say(`Cannot read ${file.name}`, true);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  _draw() {
    const parts = this._blocks.map((b) => (b.type === "text" ? renderText(b) : renderImage(b)));
    const total = parts.reduce((sum, part) => sum + part.height, 0);
    this._rows = Math.min(MAX_ROWS, total);
    this._canvas.width = WIDTH;
    this._canvas.height = Math.max(1, this._rows);
    const ctx = this._canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, WIDTH, this._canvas.height);
    let y = 0;
    for (const part of parts) {
      ctx.drawImage(part, 0, y);
      y += part.height;
    }
    this._length.textContent = total > MAX_ROWS
      ? `Too long: cut off at ${MAX_ROWS / DOTS_PER_MM} mm`
      : `48 × ${Math.round(this._rows / DOTS_PER_MM)} mm`;
    this._enable();
  }

  _enable() {
    const ready = !this._busy && this._printers.length > 0;
    this._printButton.disabled = !ready || !this._rows;
    this._refreshButton.disabled = !ready;
  }

  _say(text, error = false) {
    this._message.textContent = text;
    this._message.className = error ? "muted error" : "muted";
  }

  async _loadPrinters(setDefaults = false) {
    try {
      this._printers = await this._hass.callWS({ type: "phomemo_t02/printers" });
    } catch (err) {
      this._say(err.message || "Cannot reach the integration", true);
      return;
    }
    const selected = this._printerSelect.value;
    this._printerSelect.replaceChildren(...this._printers.map((p) =>
      el("option", { value: p.entry_id, textContent: p.name })));
    if (this._printers.some((p) => p.entry_id === selected)) this._printerSelect.value = selected;
    this._printerSelect.hidden = this._printers.length < 2;
    this._showPrinter(setDefaults);
    this._enable();
  }

  _printer() {
    return this._printers.find((p) => p.entry_id === this._printerSelect.value);
  }

  _showPrinter(setDefaults = true) {
    const printer = this._printer();
    if (!printer) {
      this._status.textContent = "No printer is set up. Add one under Settings → Devices & services.";
      return;
    }
    if (setDefaults) {
      this._density.value = printer.density;
      this._feed.value = printer.feed_mm;
    }
    const s = printer.status;
    const parts = [printer.name];
    if (s.battery !== null) parts.push(`battery ${s.battery}%`);
    if (s.paper_out) parts.push("out of paper");
    if (s.lid_open) parts.push("lid open");
    if (s.overheated) parts.push("too hot");
    this._status.textContent = parts.join(" · ");
    this._ipp.replaceChildren(...(printer.ipp_url
      ? ["Network printer address: ", el("code", { textContent: printer.ipp_url })]
      : []));
  }

  async _run(label, done, action) {
    this._busy = true;
    this._enable();
    this._say(label);
    try {
      await action();
      this._say(done);
    } catch (err) {
      this._say(err.message || "Something went wrong", true);
    } finally {
      this._busy = false;
      await this._loadPrinters();
    }
  }

  _refresh() {
    const entry_id = this._printerSelect.value;
    this._run("Asking the printer…", "Status updated",
      () => this._hass.callWS({ type: "phomemo_t02/refresh", entry_id }));
  }

  _print() {
    const clamp = (input, low, high) => Math.min(high, Math.max(low, Math.round(Number(input.value) || low)));
    const message = {
      type: "phomemo_t02/print",
      entry_id: this._printerSelect.value,
      image: this._canvas.toDataURL("image/png").split(",")[1],
      copies: clamp(this._copies, 1, 20),
      density: clamp(this._density, 1, 5),
      feed_mm: clamp(this._feed, 0, 50),
    };
    this._run("Printing…", "Printed", () => this._hass.callWS(message));
  }
}

customElements.define("phomemo-t02-panel", PhomemoT02Panel);
