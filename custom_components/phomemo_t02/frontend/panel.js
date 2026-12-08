// Sticker Printer panel. The page is drawn at printer resolution in black and
// white (see render.js), so the preview is exactly what prints.

import {
  BORDERS, DOTS_PER_MM, FONTS, IMAGE_EFFECTS, MAX_ROWS, TEXT_EFFECTS, WIDTH,
  composePage, contentArea,
} from "./render.js";
import { EDITOR_STYLE, openEditor, toWorkingCanvas } from "./editor.js";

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
  main { display: grid; grid-template-columns: repeat(2, minmax(0, 520px));
    grid-template-areas: "editor preview" "editor controls"; grid-template-rows: auto 1fr;
    gap: 28px; padding: 28px 16px; align-items: start; justify-content: center; }
  main > .editor-column { grid-area: editor; }
  main > .controls { grid-area: controls; }
  .column { flex: 1 1 320px; max-width: 520px; min-width: 0; display: flex;
    flex-direction: column; gap: 24px; }
  .card { --note: #8fb2d8; position: relative; padding: 20px 14px 14px;
    display: flex; flex-direction: column; gap: 10px; border-radius: 2px 2px 18px 2px;
    background: linear-gradient(168deg, rgba(255,255,255,.35), transparent 35%, rgba(0,0,0,.05)), var(--note);
    box-shadow: 0 1px 2px rgba(0,0,0,.4), 4px 12px 20px -6px rgba(0,0,0,.8);
    transform: rotate(-.5deg); }
  .card::before { content: ""; position: absolute; top: -10px; left: 50%; width: 86px; height: 22px;
    transform: translateX(-50%) rotate(2deg); background: rgba(255,255,255,.5);
    box-shadow: 0 1px 2px rgba(0,0,0,.15); pointer-events: none; }
  .card:nth-of-type(even) { transform: rotate(.5deg); }
  .card.print { transform: rotate(.4deg); }
  .card.paper-settings { transform: rotate(-.5deg); }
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
  .stage { position: relative; line-height: 0; }
  .stage > canvas { touch-action: pan-y; cursor: pointer; }
  .selection { position: absolute; box-sizing: border-box; border: 2px dashed #3d7edb; cursor: move;
    touch-action: none; }
  .selection:focus-visible { border-style: solid; }
  .handle { position: absolute; right: -11px; bottom: -11px; width: 20px; height: 20px; border-radius: 50%;
    background: #3d7edb; border: 2px solid #fff; box-sizing: border-box; cursor: nwse-resize; }
  .guide { position: absolute; border: 1px dotted rgba(61,126,219,.7); pointer-events: none; box-sizing: border-box; }
  .card.item:not(.selected) { cursor: pointer; }
  .card.selected { outline: 3px solid #3d7edb; outline-offset: 2px; }
  .preview { grid-area: preview; display: flex; flex-direction: column; gap: 18px; min-width: 0; }
  /* Phones: one column, with the preview staying at the top while you edit. */
  @media (max-width: 720px) {
    main { display: flex; flex-direction: column; align-items: stretch; gap: 22px; padding-top: 0; }
    main > .column { flex: none; width: 100%; max-width: 520px; align-self: center; }
    .preview { order: -1; position: sticky; top: 0; z-index: 10; gap: 18px; margin: 0 -16px;
      padding: 10px 16px 8px; background: #17161d; box-shadow: 0 8px 12px -6px rgba(0,0,0,.8); }
    .paper { max-width: 100%; max-height: 38vh; max-height: 38dvh; overflow: auto; padding: 8px 12px; }
    /* Shrink tall pages to fit, but never so narrow that they cannot be used. */
    .stage { width: min(calc(100vw - 56px), 384px, max(150px, calc((38vh - 16px) * var(--ratio, 1)))); }
    .stage canvas { width: 100%; }
    .card { scroll-margin-top: calc(38vh + 80px); }
  }
  input[type=range] { width: 120px; accent-color: #2b2a27; }
  .muted { color: #4a473f; font-size: 13px; text-align: center; }
  .tag { align-self: center; background: #2a2834; border-radius: 12px; padding: 3px 12px;
    margin-top: -12px; }
  .muted.tag { color: #d9d6e6; }
  .tag:empty { display: none; }
  .error { color: #a4000f; font-weight: 700; }
  /* Darker small text keeps its contrast on the blue notes. */
  .card .muted { color: #1c2733; }
  .card .muted.error { color: #6e000a; }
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

const PAGE_KEY = "phomemo_t02_page";
const PAGE_LIMITS = {
  top: [0, 40], right: [0, 20], bottom: [0, 40], left: [0, 20], length: [0, MAX_ROWS / DOTS_PER_MM],
};

function loadPage() {
  const page = { top: 1, right: 0, bottom: 1, left: 0, length: 0, border: "none" };
  try {
    const saved = JSON.parse(localStorage.getItem(PAGE_KEY));
    for (const [key, [low, high]] of Object.entries(PAGE_LIMITS)) {
      const value = saved?.[key];
      if (typeof value === "number" && value >= low && value <= high) page[key] = value;
    }
    if (Object.hasOwn(BORDERS, saved?.border)) page.border = saved.border;
  } catch { /* keep the defaults */ }
  return page;
}

class PhomemoT02Panel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._items = [this._textItem("Hello!")];
    this._selected = this._items[0];
    this._page = loadPage();
    this._boxes = [];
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

  _textItem(text) {
    return {
      type: "text", text, size: 48, font: "sans-serif", align: "center", bold: true, italic: false,
      effect: "plain", width: 100, angle: 0, x: null, y: null,
    };
  }

  _start() {
    this._menu = el("ha-menu-button");
    this._menu.hass = this._hass;
    this._menu.narrow = this._narrow;

    this._editor = el("div", { className: "column editor-column" });
    this._canvas = el("canvas", { width: WIDTH, height: 1 });
    this._length = el("div", { className: "muted tag" });
    this._printerSelect = el("select", { onchange: () => this._showPrinter() });
    this._status = el("div", { className: "muted" });
    this._ipp = el("div", { className: "muted tag" });
    this._message = el("div", { className: "muted", role: "status" });
    this._copies = el("input", { type: "number", min: 1, max: 20, value: 1 });
    this._density = el("input", { type: "number", min: 1, max: 5, value: 4 });
    this._feed = el("input", { type: "number", min: 0, max: 50, value: 1 });
    this._preFeed = el("input", { type: "number", min: 0, max: 50, value: 1 });
    this._printButton = el("button", { className: "primary", textContent: "Print", onclick: () => this._print() });
    this._refreshButton = el("button", { textContent: "Refresh status", onclick: () => this._refresh() });

    this._guide = el("div", { className: "guide" });
    this._handle = el("div", { className: "handle", title: "Drag to resize" });
    this._frame = el("div", {
      className: "selection", tabIndex: 0, ariaLabel: "Selected item: drag or use the arrow keys to move",
    }, this._handle);
    this._stage = el("div", { className: "stage" }, this._canvas, this._guide, this._frame);
    this._sheet = el("div", { className: "paper" }, this._stage);
    this._pageControls = el("div", { className: "card page-settings" });
    this._bindStage();
    this._paperControls = el("div", { className: "card paper-settings" });

    const preview = el("div", { className: "preview" }, this._sheet, this._length);
    const controls = el("div", { className: "column controls" },
      el("div", { className: "card print" },
        el("div", { className: "row" }, this._printerSelect, el("span", { className: "spacer" }), this._refreshButton),
        this._status,
        el("div", { className: "row" },
          el("label", {}, "Copies", this._copies),
          el("label", {}, "Density", this._density),
          el("label", {}, "Pre-feed mm", this._preFeed),
          el("label", {}, "Post-feed mm", this._feed),
          el("span", { className: "spacer" }),
          this._printButton),
        this._message),
      this._paperControls,
      this._ipp);

    const main = el("main", {
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => { e.preventDefault(); this._addFiles(e.dataTransfer?.files); },
    }, preview, this._editor, controls);

    this.shadowRoot.append(
      el("style", { textContent: STYLE + EDITOR_STYLE }),
      el("header", {}, this._menu, el("h1", { textContent: "Sticker Printer" })),
      main);

    this._renderEditor();
    this._renderPage();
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
    const cards = this._items.map((item, index) => this._card(item, index));
    const file = el("input", {
      type: "file", accept: "image/*", multiple: true, hidden: true,
      onchange: () => { this._addFiles(file.files); file.value = ""; },
    });
    this._editor.replaceChildren(...cards,
      el("div", { className: "row add" },
        el("button", {
          textContent: "Add text",
          onclick: () => this._add(this._textItem("Text")),
        }),
        el("button", { textContent: "Add image", onclick: () => file.click() }),
        file),
      this._pageControls);
  }

  // A number box that applies values only while they are within range.
  _number(label, target, key, low, high, changed, step = 1) {
    return el("label", {}, label, el("input", {
      type: "number", min: low, max: high, step, value: target[key],
      oninput: (e) => {
        const value = Number(e.target.value);
        if (e.target.value !== "" && value >= low && value <= high) {
          target[key] = value;
          changed();
        }
      },
    }));
  }

  _choice(label, target, key, options, changed) {
    const select = el("select", { onchange: (e) => { target[key] = e.target.value; changed(); } },
      ...Object.entries(options).map(([value, text]) => el("option", { value, textContent: text })));
    select.value = target[key];
    return el("label", {}, label, select);
  }

  _card(item, index) {
    const selected = item === this._selected;
    const draw = () => this._draw();
    const number = (label, key, low, high) => this._number(label, item, key, low, high, draw);
    const slider = (label, key, low, high) => el("label", {}, label, el("input", {
      type: "range", min: low, max: high, value: item[key],
      oninput: (e) => { item[key] = Number(e.target.value); draw(); },
    }));
    const check = (label, key) => el("label", {}, el("input", {
      type: "checkbox", checked: item[key],
      onchange: (e) => { item[key] = e.target.checked; draw(); },
    }), label);
    const button = (text, onclick, props = {}) => el("button", { textContent: text, onclick, ...props });
    const move = (delta) => {
      this._items.splice(index, 1);
      this._items.splice(index + delta, 0, item);
      this._changed();
    };
    const row = (...children) => el("div", { className: "row" }, ...children);

    const head = row(
      el("span", { className: "title", textContent: item.type === "text" ? "Text" : item.name }),
      el("span", { className: "spacer" }),
      button("↑", () => move(-1), { title: "Move up", disabled: index === 0 }),
      button("↓", () => move(1), { title: "Move down", disabled: index === this._items.length - 1 }),
      button("Remove", () => {
        this._items.splice(index, 1);
        if (selected) this._selected = this._items[Math.min(index, this._items.length - 1)];
        this._changed();
      }));
    const card = el("div", { className: `card item${selected ? " selected" : ""}` }, head);
    if (!selected) {
      card.onclick = (e) => { if (!e.target.closest("button")) this._select(item); };
      card.append(button("Edit", () => this._select(item)));
      return card;
    }

    const place = row(
      number("Width %", "width", 5, 200), number("Angle °", "angle", -180, 180),
      button("Centre", () => {
        const box = this._boxes.find((b) => b.item === item);
        item.x = Math.round((contentArea(this._page).width - box.width) / 2);
        draw();
      }),
      button("Auto position", () => { item.x = item.y = null; draw(); }));

    if (item.type === "text") {
      const fonts = Object.fromEntries(Object.keys(FONTS).map((f) => [f, f]));
      card.append(
        el("textarea", { value: item.text, ariaLabel: "Text", oninput: (e) => { item.text = e.target.value; draw(); } }),
        row(this._choice("Effect", item, "effect", TEXT_EFFECTS, draw), number("Size", "size", 12, 200)),
        row(this._choice("Font", item, "font", fonts, draw),
          this._choice("Align", item, "align", { left: "left", center: "center", right: "right" },
            () => { item.x = null; draw(); }),
          check("Bold", "bold"), check("Italic", "italic")),
        place);
    } else {
      card.append(
        row(this._choice("Effect", item, "effect", IMAGE_EFFECTS, draw),
          slider("Grain size", "detail", 3, 16)),
        row(slider("Brightness", "brightness", -100, 100), slider("Contrast", "contrast", -100, 100),
          check("Invert", "invert")),
        place,
        row(button("Crop, draw, remove background…", () => this._editImage(item), { className: "primary" })));
    }
    return card;
  }

  async _editImage(item) {
    const result = await openEditor(this.shadowRoot, item,
      () => this._hass.callWS({ type: "phomemo_t02/ai" }));
    if (!result) return;
    Object.assign(item, result);
    this._draw();
  }

  _add(item) {
    this._items.push(item);
    this._selected = item;
    this._changed();
  }

  _select(item) {
    if (item === this._selected) return;
    this._selected = item;
    this._renderEditor();
    this._showSelection();
  }

  _renderPage() {
    const changed = () => {
      try {
        localStorage.setItem(PAGE_KEY, JSON.stringify(this._page));
      } catch { /* the choice just will not be remembered */ }
      this._draw();
    };
    const margin = (label, key) => this._number(label, this._page, key, ...PAGE_LIMITS[key], changed, 0.5);
    this._pageControls.replaceChildren(
      el("span", { className: "title", textContent: "Page" }),
      el("div", { className: "row" }, el("span", { textContent: "Margins (mm)" }),
        margin("Top", "top"), margin("Bottom", "bottom"), margin("Left", "left"), margin("Right", "right")),
      el("div", { className: "row" }, margin("Length mm", "length"),
        this._choice("Border", this._page, "border", BORDERS, changed)),
      el("div", { className: "muted", textContent: "Length 0 fits the page to its contents." }));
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
        const original = toWorkingCanvas(image);
        this._add({
          type: "image", name: file.name, original, source: original, base: original, effect: "dither",
          width: 100, angle: 0, brightness: 0, contrast: 0, detail: 7, invert: false, x: null, y: null,
        });
      } catch {
        this._say(`Cannot read ${file.name}`, true);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  _draw() {
    const { boxes, rows, cut } = composePage(this._canvas, this._items, this._page);
    this._boxes = boxes;
    this._rows = rows;
    this._stage.style.setProperty("--ratio", WIDTH / this._canvas.height);
    const mm = Math.round(this._canvas.height / DOTS_PER_MM);
    this._length.textContent = cut ? `48 × ${mm} mm — some content is cut off` : `48 × ${mm} mm`;
    this._showSelection();
    this._enable();
  }

  // Position the selection frame and margin guide over the preview.
  _showSelection() {
    const height = this._canvas.height;
    const place = (node, x, y, w, h) => Object.assign(node.style, {
      left: `${(x / WIDTH) * 100}%`, top: `${(y / height) * 100}%`,
      width: `${(w / WIDTH) * 100}%`, height: `${(h / height) * 100}%`,
    });
    const box = this._boxes.find((b) => b.item === this._selected);
    this._frame.hidden = this._guide.hidden = !box;
    if (!box) return;
    place(this._frame, box.x, box.y, box.width, box.height);
    const area = contentArea(this._page);
    const bottom = Math.round(this._page.bottom * DOTS_PER_MM);
    place(this._guide, area.left, area.top, area.width, Math.max(0, height - area.top - bottom));
  }

  // Give every item a fixed position, so moving one leaves the others alone.
  _pin() {
    const area = contentArea(this._page);
    for (const box of this._boxes) {
      box.item.x = box.x - area.left;
      box.item.y = box.y - area.top;
    }
  }

  // Keep at least a corner of the item on the page.
  _moveTo(item, x, y) {
    const area = contentArea(this._page);
    const box = this._boxes.find((b) => b.item === item);
    item.x = Math.round(Math.max(16 - box.width - area.left, Math.min(WIDTH - 16 - area.left, x)));
    item.y = Math.round(Math.max(16 - box.height - area.top, Math.min(MAX_ROWS - 16, y)));
    this._draw();
  }

  _bindStage() {
    let drag = null;
    const dots = () => WIDTH / this._canvas.getBoundingClientRect().width;
    const begin = (event, resize) => {
      const item = this._selected;
      const box = this._boxes.find((b) => b.item === item);
      if (!box) return;
      event.preventDefault();
      event.stopPropagation();
      this._stage.setPointerCapture(event.pointerId);
      drag = {
        item, resize, moved: false, scale: dots(), clientX: event.clientX, clientY: event.clientY,
        x: box.x - contentArea(this._page).left, y: box.y - contentArea(this._page).top,
        boxWidth: box.width, width: item.width, size: item.size,
      };
    };
    this._handle.onpointerdown = (e) => begin(e, true);
    this._frame.onpointerdown = (e) => begin(e, false);
    this._canvas.onpointerdown = (e) => {
      const rect = this._canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * dots();
      const y = (e.clientY - rect.top) * dots();
      const hit = [...this._boxes].reverse().find((b) =>
        x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height);
      if (!hit) return;
      this._select(hit.item);
      this._editor.querySelector(".selected")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      // A finger on an unselected item may be scrolling, so only select it.
      if (e.pointerType === "mouse") begin(e, false);
    };
    this._stage.onpointermove = (event) => {
      if (!drag) return;
      const dx = (event.clientX - drag.clientX) * drag.scale;
      const dy = (event.clientY - drag.clientY) * drag.scale;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      if (!drag.moved) this._pin();
      drag.moved = true;
      if (!drag.resize) {
        this._moveTo(drag.item, drag.x + dx, drag.y + dy);
        return;
      }
      const factor = Math.max(0.05, (drag.boxWidth + dx) / drag.boxWidth);
      const clamp = (value, low, high) => Math.round(Math.max(low, Math.min(high, value)));
      if (drag.item.type === "text") drag.item.size = clamp(drag.size * factor, 12, 200);
      else drag.item.width = clamp(drag.width * factor, 5, 200);
      this._draw();
    };
    const end = () => {
      if (drag?.moved) this._renderEditor();
      drag = null;
    };
    this._stage.onpointerup = end;
    this._stage.onpointercancel = end;
    this._frame.onkeydown = (event) => {
      const step = event.shiftKey ? DOTS_PER_MM : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!delta) return;
      event.preventDefault();
      this._pin();
      const item = this._selected;
      this._moveTo(item, item.x + delta[0], item.y + delta[1]);
    };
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
      this._preFeed.value = printer.pre_feed_mm;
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
      pre_feed_mm: clamp(this._preFeed, 0, 50),
    };
    this._run("Printing…", "Printed", () => this._hass.callWS(message));
  }
}

customElements.define("phomemo-t02-panel", PhomemoT02Panel);
