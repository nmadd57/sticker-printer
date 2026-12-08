// Runs before the web app inside the Android app. It provides the small part of
// Web Bluetooth that t02.js uses, and saving of downloads, over a message
// channel to the native code.
(() => {
  const native = globalThis.stickerNative;
  if (!native) return;

  // The AI runtime is bundled with the app, not fetched from a CDN.
  globalThis.BEN3_ORT_URL = `${location.origin}/ort/ort.webgpu.min.mjs`;

  const waiting = new Map();
  const characteristics = new Map();
  let next = 0;

  const toBase64 = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };
  const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

  native.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.event === "notify") {
      const char = characteristics.get(message.uuid);
      if (!char) return;
      char.value = new DataView(fromBase64(message.data).buffer);
      char.oncharacteristicvaluechanged?.({ target: char });
      return;
    }
    const request = waiting.get(message.id);
    if (!request) return;
    waiting.delete(message.id);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(message.error));
  };

  const call = (op, details = {}) => new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    native.postMessage(JSON.stringify({ id, op, ...details }));
  });

  const characteristic = (port) => {
    const send = async (data, response) => {
      const bytes = new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength);
      await call("write", { uuid: port.uuid, data: toBase64(bytes), response });
    };
    const char = {
      uuid: port.uuid,
      properties: port,
      value: null,
      oncharacteristicvaluechanged: null,
      startNotifications: async () => { await call("notify", { uuid: port.uuid }); return char; },
      writeValueWithResponse: (data) => send(data, true),
      writeValueWithoutResponse: (data) => send(data, false),
    };
    characteristics.set(port.uuid, char);
    return char;
  };

  // 0xff02 and friends, written as full UUIDs.
  const fullUuid = (id) => (typeof id === "number"
    ? `${id.toString(16).padStart(8, "0")}-0000-1000-8000-00805f9b34fb`
    : id);

  const server = {
    async getPrimaryService() {
      const chars = server.ports.map(characteristic);
      return {
        getCharacteristics: async () => chars,
        getCharacteristic: async (id) => {
          const found = chars.find((c) => c.uuid === fullUuid(id));
          if (!found) throw new Error("The printer has no such characteristic");
          return found;
        },
      };
    },
    disconnect() {
      characteristics.clear();
      call("disconnect").catch(() => {});
    },
    ports: [],
  };

  Object.defineProperty(navigator, "bluetooth", {
    configurable: true,
    value: {
      async requestDevice() {
        const name = await call("choose");
        return {
          name,
          gatt: {
            async connect() {
              server.ports = await call("connect");
              return server;
            },
            disconnect: () => server.disconnect(),
          },
        };
      },
    },
  });

  // A WebView cannot download blob links, so save them through the app.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickOrSave() {
    if (!this.download || !this.href.startsWith("blob:")) return click.call(this);
    const name = this.download;
    return fetch(this.href)
      .then((response) => response.arrayBuffer())
      .then((buffer) => call("save", { name, data: toBase64(new Uint8Array(buffer)) }))
      .catch((error) => alert(`Could not save the picture: ${error.message}`));
  };
})();
