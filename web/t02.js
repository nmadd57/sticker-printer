// Web Bluetooth transport for the Phomemo T02. The byte protocol mirrors
// custom_components/phomemo_t02/protocol.py.

export const WIDTH = 384;
const BYTES_PER_ROW = WIDTH / 8;
const DOTS_PER_MM = 8;
const MAX_BLOCK_ROWS = 255;
const SERVICE = 0xff00;
const WRITE = 0xff02;
const CHUNK = 128;
const COPY_GAP_MM = 2;
const CONNECT_ATTEMPTS = 3;
// How long to wait for the "finished" reply. Dense prints are slow: a T02 took
// about 36 rows a second, so allow for less.
const SLOWEST_ROWS_PER_SECOND = 25;
const FINISH_MARGIN_MS = 5000;

const QUERIES = [0x08, 0x11, 0x05, 0x07, 0x09].map((q) => new Uint8Array([0x1f, 0x11, q]));
const LOW_BATTERY = { 0xa1: 10, 0xa2: 5, 0xa3: 3, 0xa4: 0 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function emptyStatus() {
  return { battery: null, paper_out: null, lid_open: null, overheated: null };
}

export function applyNotification(status, data) {
  if (data.length < 3 || data[0] !== 0x1a) return status;
  const [, kind, value] = data;
  if (kind === 0x03) return { ...status, overheated: value === 0xa9 };
  if (kind === 0x04) {
    const level = LOW_BATTERY[value] ?? value;
    return level <= 100 ? { ...status, battery: level } : status;
  }
  if (kind === 0x05) return { ...status, lid_open: value === 0x99 };
  if (kind === 0x06) return { ...status, paper_out: value === 0x88 };
  return status;
}

// RGBA pixels, WIDTH wide, to packed rows (MSB first, 1 = black).
export function toRows(rgba, height) {
  const rows = new Uint8Array(height * BYTES_PER_ROW);
  for (let i = 0; i < WIDTH * height; i++) {
    const p = i * 4;
    const alpha = rgba[p + 3] / 255;
    const grey = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) * alpha
      + 255 * (1 - alpha);
    if (grey < 128) rows[i >> 3] |= 0x80 >> (i % 8);
  }
  return rows;
}

// Repeat the image for each copy, with a small gap between and a feed at the end.
export function layOut(rows, copies, feedMm) {
  const gap = COPY_GAP_MM * DOTS_PER_MM * BYTES_PER_ROW;
  const feed = feedMm * DOTS_PER_MM * BYTES_PER_ROW;
  const out = new Uint8Array(copies * rows.length + (copies - 1) * gap + feed);
  for (let i = 0; i < copies; i++) out.set(rows, i * (rows.length + gap));
  return out;
}

export function buildJob(rows, density) {
  if (!rows.length || rows.length % BYTES_PER_ROW) throw new Error("Bad raster size");
  const out = [0x1b, 0x40, 0x1b, 0x61, 0x01, 0x1f, 0x11, 0x02, Math.min(5, Math.max(1, density))];
  const block = MAX_BLOCK_ROWS * BYTES_PER_ROW;
  for (let start = 0; start < rows.length; start += block) {
    const chunk = rows.subarray(start, start + block);
    const count = chunk.length / BYTES_PER_ROW;
    out.push(0x1d, 0x76, 0x30, 0x00, BYTES_PER_ROW, 0, count & 0xff, count >> 8);
    for (const byte of chunk) out.push(byte);
  }
  out.push(0x1b, 0x64, 0x02, 0x1b, 0x64, 0x02);
  return new Uint8Array(out);
}

export class T02 {
  constructor() {
    this.device = null;
    this.status = emptyStatus();
    this._complete = () => {};
    this._queue = Promise.resolve();
  }

  // Must first be called from a click: the browser shows its device chooser.
  async choose() {
    if (!navigator.bluetooth) {
      throw new Error("Web Bluetooth is not available in this browser.");
    }
    this.device ??= await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: "T02" }, { namePrefix: "Mr.in" }, { services: [SERVICE] }],
      optionalServices: [SERVICE],
    });
  }

  // The first connection attempt often fails with a GATT error, so retry it.
  // Only connecting is retried: repeating a print could print it twice.
  async _connect() {
    for (let attempt = 1; ; attempt++) {
      try {
        const server = await this.device.gatt.connect();
        const service = await server.getPrimaryService(SERVICE);
        for (const char of await service.getCharacteristics()) {
          if (!char.properties.notify && !char.properties.indicate) continue;
          char.oncharacteristicvaluechanged = (event) => {
            const view = event.target.value;
            const data = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
            if (data[0] === 0x1a && data[1] === 0x0f) this._complete();
            this.status = applyNotification(this.status, data);
          };
          await char.startNotifications();
        }
        return [server, await service.getCharacteristic(WRITE)];
      } catch (error) {
        this.device.gatt.disconnect?.();
        if (attempt >= CONNECT_ATTEMPTS) throw error;
        await sleep(attempt * 500);
      }
    }
  }

  // The printer takes one connection at a time, so connect only while needed.
  _session(action) {
    const chosen = this.choose();
    const run = this._queue.then(async () => {
      await chosen;
      const [server, char] = await this._connect();
      try {
        return await action(char);
      } finally {
        server.disconnect();
      }
    });
    this._queue = run.catch(() => {});
    return run;
  }

  async _write(char, data) {
    for (let start = 0; start < data.length; start += CHUNK) {
      const chunk = data.slice(start, start + CHUNK);
      if (char.properties.writeWithoutResponse) await char.writeValueWithoutResponse(chunk);
      else await char.writeValueWithResponse(chunk);
      await sleep(20);
    }
  }

  async _query(char) {
    // Old faults must not linger: the lid is only reported when open.
    this.status = { ...this.status, lid_open: false, paper_out: null, overheated: null };
    for (const query of QUERIES) {
      await this._write(char, query);
      await sleep(50);
    }
    await sleep(1000);
  }

  refresh() {
    return this._session(async (char) => {
      await this._query(char);
      return this.status;
    });
  }

  print(rows, { copies = 1, density = 4, feedMm = 8 } = {}) {
    const all = layOut(rows, copies, feedMm);
    const job = buildJob(all, density);
    return this._session(async (char) => {
      await this._query(char);
      if (this.status.paper_out) throw new Error("The printer is out of paper");
      if (this.status.lid_open) throw new Error("The printer lid is open");
      const done = new Promise((resolve) => { this._complete = resolve; });
      await this._write(char, job);
      // The printer is still printing, and dropping the link cuts it short.
      const longest = (all.length / BYTES_PER_ROW / SLOWEST_ROWS_PER_SECOND) * 1000;
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(resolve, longest + FINISH_MARGIN_MS);
      });
      await Promise.race([done, timeout]);
      clearTimeout(timer);
    });
  }
}
