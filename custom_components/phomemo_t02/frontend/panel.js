// Sticker Printer panel. The canvas is rendered at printer resolution and
// reduced to black and white here, so the preview is exactly what prints.

const WIDTH = 384;
const DOTS_PER_MM = 8;
const MAX_ROWS = 4000;
const MARGIN = 4;
const FONTS = ["sans-serif", "serif", "monospace", "cursive"];

const STYLE = `
  :host { display: block; min-height: 100vh; color: #2b2a27;
    font-family: var(--paper-font-body1_-_font-family, system-ui, sans-serif);
    background-color: #17161d;
    background-image: radial-gradient(rgba(255,255,255,.07) 1px, transparent 1.6px);
    background-size: 18px 18px; }
  header { display: flex; align-items: center; gap: 8px; height: 56px; padding: 0 12px;
    background: #211f29; color: #fff1ad; box-shadow: 0 2px 10px rgba(0,0,0,.5); }
  h1, .title, button { font-family: "Comic Neue", "Segoe Print", "Bradley Hand", "Comic Sans MS", "Comic Relief", cursive; }
  header h1 { font-size: 24px; font-weight: 700; margin: 0; }
  main { display: flex; flex-wrap: wrap; gap: 28px; padding: 28px 16px;
    align-items: flex-start; justify-content: center; }
  .column { flex: 1 1 320px; max-width: 520px; min-width: 0; display: flex;
    flex-direction: column; gap: 24px; }
  .card { --note: #fff1ad; position: relative; padding: 20px 14px 14px;
    display: flex; flex-direction: column; gap: 10px; border-radius: 2px 2px 18px 2px;
    background: linear-gradient(168deg, rgba(255,255,255,.35), transparent 35%, rgba(0,0,0,.05)), var(--note);
    box-shadow: 0 1px 2px rgba(0,0,0,.4), 4px 12px 20px -6px rgba(0,0,0,.8);
    transform: rotate(-.5deg); }
  .card::before { content: ""; position: absolute; top: -10px; left: 50%; width: 86px; height: 22px;
    transform: translateX(-50%) rotate(2deg); background: rgba(255,255,255,.5);
    box-shadow: 0 1px 2px rgba(0,0,0,.15); pointer-events: none; }
  .card:nth-of-type(4n+2) { --note: #ffd0e2; transform: rotate(.6deg); }
  .card:nth-of-type(4n+3) { --note: #c7e6fb; transform: rotate(-.3deg); }
  .card:nth-of-type(4n) { --note: #d5f1c6; transform: rotate(.4deg); }
  .card.print { --note: #8fb2d8; transform: rotate(.4deg); }
  .card.paper-settings { --note: #8fb2d8; transform: rotate(-.5deg); }
  .title { font-size: 18px; font-weight: 700; overflow-wrap: anywhere; min-width: 0; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  label { display: flex; gap: 6px; align-items: center; font-size: 14px; }
  textarea, select, input[type=number] { font: inherit; color: #2b2a27; background: rgba(255,255,255,.65);
    border: 1px solid rgba(0,0,0,.25); border-radius: 4px; padding: 6px; }
  textarea { width: 100%; box-sizing: border-box; min-height: 64px; resize: vertical; }
  input[type=number] { width: 64px; }
  input[type=checkbox] { accent-color: #2b2a27; }
  input[type=color] { width: 44px; height: 32px; padding: 0; border: none; background: none; cursor: pointer; }
  button { font-size: 15px; font-weight: 700; cursor: pointer; padding: 5px 14px; color: #2b2a27;
    background: rgba(255,255,255,.45); border: 2px solid #2b2a27;
    border-radius: 255px 14px 225px 14px / 14px 225px 14px 255px; }
  button:hover:not(:disabled) { background: rgba(255,255,255,.85); }
  button.primary { background: #2b2a27; color: #fffbe0; }
  button.primary:hover:not(:disabled) { background: #000; }
  button:disabled { opacity: .4; cursor: default; }
  .add button { background: #fff1ad; box-shadow: 2px 5px 10px -2px rgba(0,0,0,.7); }
  .add button:hover:not(:disabled) { background: #fff8d2; }
  button.swatch { width: 28px; height: 28px; padding: 0; border-width: 1px; border-radius: 50%; }
  button.swatch:hover:not(:disabled) { transform: scale(1.12); }
  button.swatch[aria-pressed=true] { outline: 3px solid #2b2a27; outline-offset: 1px; }
  .spacer { flex: 1; }
  .paper { isolation: isolate; background: #fff; padding: 14px 20px; border-radius: 3px; align-self: center;
    box-shadow: 0 2px 3px rgba(0,0,0,.4), 0 16px 28px -10px rgba(0,0,0,.85);
    max-width: 100%; box-sizing: border-box; }
  /* Multiply lets the paper show through white while ink stays black. */
  canvas { display: block; width: 384px; max-width: 100%; image-rendering: pixelated;
    mix-blend-mode: multiply; }
  .muted { color: #4a473f; font-size: 13px; text-align: center; }
  .tag { align-self: center; background: #2a2834; border-radius: 12px; padding: 3px 12px;
    margin-top: -12px; }
  .muted.tag { color: #d9d6e6; }
  .tag:empty { display: none; }
  .error { color: #a4000f; font-weight: 700; }
  /* Darker small text keeps its contrast on the blue notes. */
  .card.print .muted, .card.paper-settings .muted { color: #1c2733; }
  .card.print .muted.error { color: #6e000a; }
  code { user-select: all; word-break: break-all; }
`;

// Paper types for the preview. They change nothing about what is printed.
const PAPERS = {
  solid: { label: "Solid colour", colors: ["#ffffff", "#fff176", "#ffb3d1", "#a8dcff", "#c5eda0", "#ffc58a"] },
  clear: { label: "Clear", colors: [] },
  tinted: { label: "Clear coloured", colors: ["#ff5c8a", "#ffb300", "#ffee33", "#4caf50", "#29b6f6", "#9c6bff"] },
  metallic: { label: "Metallic", colors: ["#c9ced3", "#e6c35c", "#e8ab9a", "#7fa8e0", "#7fcfa0", "#d77fb8"] },
};
const PAPER_KEY = "phomemo_t02_paper";
const CHECKS = "repeating-conic-gradient(#d4d4d4 0 25%, #fff 0 50%) 0 0 / 20px 20px";

function paperBackground(type, color) {
  if (type === "clear") return CHECKS;
  if (type === "tinted") return `linear-gradient(${color}80, ${color}80), ${CHECKS}`;
  if (type === "metallic") {
    return "linear-gradient(115deg, rgba(0,0,0,.22), rgba(255,255,255,.8) 22%, rgba(0,0,0,.06) 40%, "
      + `rgba(255,255,255,.55) 58%, rgba(0,0,0,.18) 76%, rgba(255,255,255,.5)), ${color}`;
  }
  return color;
}

// Saved choices, ignoring anything missing, malformed or blocked by the browser.
function loadPaper() {
  const paper = { type: "solid", colors: {} };
  for (const [type, { colors }] of Object.entries(PAPERS)) paper.colors[type] = colors[0] || "#ffffff";
  try {
    const saved = JSON.parse(localStorage.getItem(PAPER_KEY));
    if (Object.hasOwn(PAPERS, saved?.type)) paper.type = saved.type;
    for (const type of Object.keys(PAPERS)) {
      const color = saved?.colors?.[type];
      if (/^#[0-9a-f]{6}$/i.test(color)) paper.colors[type] = color;
    }
  } catch { /* keep the defaults */ }
  return paper;
}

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
    this._paper = loadPaper();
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
    this._length = el("div", { className: "muted tag" });
    this._printerSelect = el("select", { onchange: () => this._showPrinter() });
    this._status = el("div", { className: "muted" });
    this._ipp = el("div", { className: "muted tag" });
    this._message = el("div", { className: "muted", role: "status" });
    this._copies = el("input", { type: "number", min: 1, max: 20, value: 1 });
    this._density = el("input", { type: "number", min: 1, max: 5, value: 4 });
    this._feed = el("input", { type: "number", min: 0, max: 50, value: 8 });
    this._printButton = el("button", { className: "primary", textContent: "Print", onclick: () => this._print() });
    this._refreshButton = el("button", { textContent: "Refresh status", onclick: () => this._refresh() });

    this._sheet = el("div", { className: "paper" }, this._canvas);
    this._paperControls = el("div", { className: "card paper-settings" });

    const output = el("div", { className: "column" },
      this._sheet,
      this._length,
      el("div", { className: "card print" },
        el("div", { className: "row" }, this._printerSelect, el("span", { className: "spacer" }), this._refreshButton),
        this._status,
        el("div", { className: "row" },
          el("label", {}, "Copies", this._copies),
          el("label", {}, "Density", this._density),
          el("label", {}, "Feed mm", this._feed),
          el("span", { className: "spacer" }),
          this._printButton),
        this._message),
      this._paperControls,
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
    this._renderPaper();
    this._draw();
    this._loadPrinters(true);
  }

  _renderPaper() {
    const { type, colors } = this._paper;
    const color = colors[type];
    const choose = (changes) => {
      Object.assign(this._paper, changes);
      try {
        localStorage.setItem(PAPER_KEY, JSON.stringify(this._paper));
      } catch { /* the choice just will not be remembered */ }
    };
    const setColor = (value) => choose({ colors: { ...this._paper.colors, [type]: value } });

    const select = el("select", { onchange: (e) => { choose({ type: e.target.value }); this._renderPaper(); } },
      ...Object.entries(PAPERS).map(([value, p]) => el("option", { value, textContent: p.label })));
    select.value = type;

    const rows = [el("div", { className: "row" },
      el("span", { className: "title", textContent: "Paper" }),
      el("span", { className: "spacer" }),
      el("label", {}, "Type", select))];
    if (type !== "clear") {
      const swatches = PAPERS[type].colors.map((value) => {
        const swatch = el("button", {
          className: "swatch", title: value, ariaLabel: `Paper colour ${value}`,
          onclick: () => { setColor(value); this._renderPaper(); },
        });
        swatch.style.background = paperBackground(type === "metallic" ? type : "solid", value);
        swatch.setAttribute("aria-pressed", String(value === color));
        return swatch;
      });
      // Repaint only the sheet while dragging, so the colour picker stays open.
      const custom = el("input", {
        type: "color", value: color, ariaLabel: "Custom paper colour",
        oninput: (e) => { setColor(e.target.value); this._sheet.style.background = paperBackground(type, e.target.value); },
        onchange: () => this._renderPaper(),
      });
      rows.push(el("div", { className: "row" }, ...swatches, custom));
    }
    rows.push(el("div", { className: "muted", textContent: "Preview only: match it to the roll in your printer." }));
    this._paperControls.replaceChildren(...rows);
    this._sheet.style.background = paperBackground(type, color);
  }

  _renderEditor() {
    const cards = this._blocks.map((block, index) => this._card(block, index));
    const file = el("input", {
      type: "file", accept: "image/*", multiple: true, hidden: true,
      onchange: () => { this._addFiles(file.files); file.value = ""; },
    });
    this._editor.replaceChildren(...cards,
      el("div", { className: "row add" },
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
        el("span", { className: "title", textContent: block.type === "text" ? "Text" : block.name }),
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
