// Runs the Home Assistant panel on its own, answering its requests over
// Web Bluetooth instead of a Home Assistant server.
import "./panel.js";
import { T02, WIDTH, toRows } from "./t02.js";

const printer = new T02();

async function pngRows(base64) {
  const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(WIDTH, bitmap.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  return toRows(ctx.getImageData(0, 0, WIDTH, bitmap.height).data, bitmap.height);
}

const backend = {
  async callWS(message) {
    switch (message.type) {
      case "phomemo_t02/printers":
        return [{
          entry_id: "bluetooth",
          name: printer.device?.name || "Press Print to choose your printer",
          status: printer.status,
          density: 4,
          feed_mm: 1,
          pre_feed_mm: 1,
          ipp_url: null,
        }];
      case "phomemo_t02/ai":
        return null; // use the model and runtime that segment.js names
      case "phomemo_t02/refresh":
        return printer.refresh();
      case "phomemo_t02/print": {
        // Open the device chooser while the click still counts as a user gesture.
        await printer.choose();
        return printer.print(await pngRows(message.image), {
          copies: message.copies,
          density: message.density,
          feedMm: message.feed_mm,
          preFeedMm: message.pre_feed_mm,
        });
      }
      default:
        throw new Error(`Unknown request ${message.type}`);
    }
  },
};

const panel = document.createElement("phomemo-t02-panel");
panel.hass = backend;
document.body.append(panel);

if (!navigator.bluetooth) {
  const notice = document.getElementById("unsupported");
  if (navigator.brave) {
    notice.textContent = "Brave has Web Bluetooth turned off. Open brave://flags, "
      + "search for Web Bluetooth, enable it and relaunch Brave. "
      + "You can still design a sticker here.";
  }
  notice.hidden = false;
}
