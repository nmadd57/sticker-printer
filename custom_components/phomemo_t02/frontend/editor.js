// A full-screen picture editor: crop, draw, erase and remove backgrounds.

import * as fx from "./effects.js";
import { canvasOf } from "./render.js";

const MAX_SIDE = 1600;
const UNDO_STEPS = 20;
const TOOLS = {
  crop: "Crop",
  wand: "Remove colour",
  erase: "Erase",
  restore: "Restore",
  pen: "Pen",
  line: "Line",
  arrow: "Arrow",
  box: "Box",
  oval: "Oval",
};

export const EDITOR_STYLE = `
  .editor { position: fixed; inset: 0; z-index: 20; background: rgba(10,9,14,.94); display: flex;
    flex-direction: column; align-items: center; gap: 10px; padding: 12px; box-sizing: border-box; overflow: auto; }
  .editor .bar { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; align-items: center;
    background: #8fb2d8; color: #2b2a27; padding: 8px 12px; border-radius: 4px; max-width: 760px; }
  .editor button[aria-pressed=true] { background: #2b2a27; color: #fffbe0; }
  .editor input[type=range] { width: 110px; }
  .stage-edit { position: relative; line-height: 0; flex: none;
    background: repeating-conic-gradient(#d4d4d4 0 25%, #fff 0 50%) 0 0 / 20px 20px; }
  .stage-edit canvas { max-width: min(92vw, 900px); max-height: 60vh; width: auto; height: auto; mix-blend-mode: normal; }
  .stage-edit canvas + canvas { position: absolute; inset: 0; width: 100%; height: 100%;
    touch-action: none; cursor: crosshair; image-rendering: auto; }
  .editor .hint { color: #d9d6e6; font-size: 13px; text-align: center; }
`;

const copy = (source) => {
  const [canvas, ctx] = canvasOf(source.width, source.height);
  ctx.drawImage(source, 0, 0);
  return canvas;
};

// Copy an image into a canvas no larger than the editor works with.
export function toWorkingCanvas(image) {
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const [canvas, ctx] = canvasOf(image.width * scale, image.height * scale);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// The AI background removal. `prepare` asks the host where its runtime and
// model are: Home Assistant serves its own copies, the web app has none to name
// and keeps the defaults.
async function loadSegmenter(prepare) {
  const files = await prepare?.();
  if (files) {
    globalThis.BEN3_ORT_URL = files.ort;
    globalThis.BEN3_MODEL_URL = files.model;
  }
  return import("./segment.js");
}

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// Resolves to { source, base } when saved, or null when cancelled. `base` is
// the picture without drawings or erasing, used by the Restore brush.
export function openEditor(root, { source, base, original }, prepareAI) {
  return new Promise((resolve) => {
    let work = copy(source);
    let clean = copy(base);
    let tool = "crop";
    let colour = "#000000";
    let start = null;
    let last = null;
    let selection = null;
    const history = [];

    const view = el("canvas");
    const overlay = el("canvas", { ariaLabel: "Picture editing area" });
    const size = el("input", { type: "range", min: 2, max: 60, value: 12 });
    const tolerance = el("input", { type: "range", min: 2, max: 150, value: 40 });
    const hint = el("div", { className: "hint", role: "status" });

    const button = (text, onclick, props = {}) =>
      el("button", { type: "button", textContent: text, onclick, ...props });
    const toolButtons = Object.entries(TOOLS).map(([key, label]) =>
      button(label, () => choose(key), { value: key }));
    const colourButton = button("Ink: black", () => {
      colour = colour === "#000000" ? "#ffffff" : "#000000";
      colourButton.textContent = colour === "#000000" ? "Ink: black" : "Ink: white";
    });
    const cropButton = button("Apply crop", () => applyCrop(), { disabled: true });
    const undoButton = button("Undo", () => {
      const step = history.pop();
      if (step) ({ work, clean } = step);
      clearSelection();
      show();
    });

    function show() {
      view.width = overlay.width = work.width;
      view.height = overlay.height = work.height;
      view.getContext("2d").drawImage(work, 0, 0);
      undoButton.disabled = !history.length;
    }

    function remember() {
      history.push({ work: copy(work), clean: copy(clean) });
      if (history.length > UNDO_STEPS) history.shift();
    }

    function clearSelection() {
      selection = null;
      cropButton.disabled = true;
      overlay.getContext("2d").clearRect(0, 0, overlay.width, overlay.height);
    }

    function choose(key) {
      tool = key;
      clearSelection();
      for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.value === key));
      hint.textContent = {
        crop: "Drag a box around the part to keep, then Apply crop.",
        wand: "Click a colour to clear that connected area. Raise Tolerance to take more.",
        erase: "Paint to make areas transparent.",
        restore: "Paint to bring back the original picture.",
      }[key] || "Drag to draw.";
    }

    // Pointer position in picture pixels.
    function point(event) {
      const rect = overlay.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(work.width, ((event.clientX - rect.left) * work.width) / rect.width)),
        y: Math.max(0, Math.min(work.height, ((event.clientY - rect.top) * work.height) / rect.height)),
      };
    }

    // Brush size is chosen in screen pixels.
    const brush = () => (Number(size.value) * work.width) / (overlay.getBoundingClientRect().width || work.width);

    function stroke(a, b) {
      const ctx = work.getContext("2d");
      ctx.save();
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.lineWidth = brush();
      if (tool === "restore") {
        // Blend exactly towards the original under the brush: remove that much
        // of the current picture, then add that much of the original.
        const [mask, m] = canvasOf(work.width, work.height);
        m.lineCap = "round";
        m.lineWidth = brush();
        m.beginPath();
        m.moveTo(a.x, a.y);
        m.lineTo(b.x + 0.01, b.y);
        m.stroke();
        ctx.globalCompositeOperation = "destination-out";
        ctx.drawImage(mask, 0, 0);
        m.globalCompositeOperation = "source-in";
        m.drawImage(clean, 0, 0);
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(mask, 0, 0);
      } else {
        if (tool === "erase") ctx.globalCompositeOperation = "destination-out";
        ctx.strokeStyle = colour;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x + 0.01, b.y);
        ctx.stroke();
      }
      ctx.restore();
      view.getContext("2d").clearRect(0, 0, view.width, view.height);
      view.getContext("2d").drawImage(work, 0, 0);
    }

    function shape(ctx, a, b) {
      ctx.save();
      ctx.strokeStyle = colour;
      ctx.lineWidth = brush();
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.beginPath();
      if (tool === "box") ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
      else if (tool === "oval") {
        ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      } else {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        if (tool === "arrow") {
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          for (const side of [-0.5, 0.5]) {
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x - Math.cos(angle + side) * brush() * 4, b.y - Math.sin(angle + side) * brush() * 4);
          }
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    overlay.onpointerdown = (event) => {
      if (event.button > 0) return;
      overlay.setPointerCapture(event.pointerId);
      start = last = point(event);
      if (tool === "wand") {
        const x = Math.min(work.width - 1, Math.floor(start.x));
        const y = Math.min(work.height - 1, Math.floor(start.y));
        const ctx = work.getContext("2d");
        const img = ctx.getImageData(0, 0, work.width, work.height);
        const i = (y * work.width + x) * 4;
        if (img.data[i + 3] >= 128) {
          remember();
          fx.floodRemove(img, [[x, y]], [img.data[i], img.data[i + 1], img.data[i + 2]], Number(tolerance.value));
          ctx.putImageData(img, 0, 0);
          show();
        }
        start = null;
      } else if (["erase", "restore", "pen"].includes(tool)) {
        remember();
        stroke(start, start);
        undoButton.disabled = false;
      } else clearSelection();
    };
    overlay.onpointermove = (event) => {
      if (!start) return;
      const now = point(event);
      if (["erase", "restore", "pen"].includes(tool)) stroke(last, now);
      else {
        const ctx = overlay.getContext("2d");
        ctx.clearRect(0, 0, overlay.width, overlay.height);
        if (tool === "crop") {
          const x = Math.min(start.x, now.x), y = Math.min(start.y, now.y);
          const w = Math.abs(now.x - start.x), h = Math.abs(now.y - start.y);
          selection = { x, y, w, h };
          ctx.fillStyle = "rgba(0,0,0,.55)";
          ctx.fillRect(0, 0, overlay.width, overlay.height);
          ctx.clearRect(x, y, w, h);
          cropButton.disabled = w < 4 || h < 4;
        } else shape(ctx, start, now);
      }
      last = now;
    };
    overlay.onpointerup = (event) => {
      if (start && ["line", "arrow", "box", "oval"].includes(tool)) {
        const end = point(event);
        if (Math.hypot(end.x - start.x, end.y - start.y) > 2) {
          remember();
          shape(work.getContext("2d"), start, end);
        }
        clearSelection();
        show();
      }
      start = null;
    };
    overlay.onpointercancel = () => { start = null; };

    // Apply the same geometric change to the picture and its clean copy.
    function transform(change) {
      remember();
      work = change(work);
      clean = change(clean);
      clearSelection();
      show();
    }

    function applyCrop() {
      if (!selection) return;
      const x = Math.round(selection.x), y = Math.round(selection.y);
      const w = Math.max(1, Math.round(selection.w)), h = Math.max(1, Math.round(selection.h));
      transform((from) => {
        const [canvas, ctx] = canvasOf(w, h);
        ctx.drawImage(from, -x, -y);
        return canvas;
      });
    }

    const turn = () => transform((from) => {
      const [canvas, ctx] = canvasOf(from.height, from.width);
      ctx.translate(canvas.width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(from, 0, 0);
      return canvas;
    });
    const flip = () => transform((from) => {
      const [canvas, ctx] = canvasOf(from.width, from.height);
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(from, 0, 0);
      return canvas;
    });

    function removeBackground() {
      const ctx = work.getContext("2d");
      const img = ctx.getImageData(0, 0, work.width, work.height);
      remember();
      const removed = fx.removeBackground(img, Number(tolerance.value));
      ctx.putImageData(img, 0, 0);
      show();
      hint.textContent = removed
        ? "Background removed. Touch up with Erase, Restore or Remove colour."
        : "Nothing matched. Try a higher Tolerance, or Remove colour.";
    }

    // Remove the background with the BEN3 model. It is loaded on first use.
    async function removeBackgroundSmart() {
      const buttons = [...panel.querySelectorAll("button")];
      const was = buttons.map((b) => b.disabled);
      buttons.forEach((b) => { b.disabled = true; });
      remember();
      const undone = () => { history.pop(); };
      try {
        hint.textContent = "Loading the AI model…";
        const { removeBackgroundAI } = await loadSegmenter(prepareAI);
        const kept = await removeBackgroundAI(work, (stage, fraction) => {
          hint.textContent = stage === "download"
            ? `Downloading the AI model (first time only)… ${Math.round(fraction * 100)}%`
            : stage === "run" ? "Finding the subject… this can take a while on a phone." : "Preparing…";
        });
        show();
        hint.textContent = kept < 0.01
          ? "The AI found no subject. Try Remove colour instead."
          : "Background removed. Touch up with Erase or Restore.";
      } catch (error) {
        undone();
        hint.textContent = `The AI tool could not run (${error?.message || error}). Try Remove colour instead.`;
      } finally {
        buttons.forEach((b, i) => { b.disabled = was[i]; });
        undoButton.disabled = !history.length;
        cropButton.disabled = !selection;
      }
    }

    const finish = (result) => {
      panel.remove();
      resolve(result);
    };

    const panel = el("div", { className: "editor", role: "dialog", ariaLabel: "Edit picture", tabIndex: -1 },
      el("div", { className: "bar" }, ...toolButtons, colourButton,
        el("label", {}, "Brush", size)),
      el("div", { className: "bar" },
        button("Remove background (AI)", removeBackgroundSmart, { className: "primary" }),
        button("Remove background (colour)", removeBackground),
        el("label", {}, "Tolerance", tolerance),
        cropButton, button("Rotate", turn), button("Flip", flip), undoButton,
        button("Start over", () => transform(() => copy(original)))),
      el("div", { className: "stage-edit" }, view, overlay),
      hint,
      el("div", { className: "bar" },
        button("Cancel", () => finish(null)),
        button("Done", () => finish({ source: work, base: clean }), { className: "primary" })));
    panel.onkeydown = (event) => { if (event.key === "Escape") finish(null); };

    root.append(panel);
    choose(tool);
    show();
    panel.focus();
  });
}
