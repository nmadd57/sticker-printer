// A 5 × 7 pixel font, drawn dot for dot so that small characters stay crisp on
// thermal paper. Each glyph is five columns; bit 0 of a column is its top row.

const SOURCE = {
  A: "7C1211127C", B: "7F49494936", C: "3E41414122", D: "7F4141413E", E: "7F49494941",
  F: "7F09090901", G: "3E41415173", H: "7F0808087F", I: "00417F4100", J: "2040413F01",
  K: "7F08142241", L: "7F40404040", M: "7F021C027F", N: "7F0408107F", O: "3E4141413E",
  P: "7F09090906", Q: "3E4151215E", R: "7F09192946", S: "2649494932", T: "03017F0103",
  U: "3F4040403F", V: "1F2040201F", W: "3F4038403F", X: "6314081463", Y: "0304780403",
  Z: "6159494D43",
  0: "3E5149453E", 1: "00427F4000", 2: "7249494946", 3: "2141494D33", 4: "1814127F10",
  5: "2745454539", 6: "3C4A494931", 7: "4121110907", 8: "3649494936", 9: "464949291E",
  " ": "0000000000", "!": "00005F0000", "?": "0201590906", ".": "0060600000", ",": "0050300000",
  ":": "0036360000", ";": "0056360000", "-": "0808080808", "+": "08083E0808", "=": "1414141414",
  "*": "14083E0814", "#": "147F147F14", "%": "2313086462", "@": "3E415D594E", "&": "3649562050",
  "/": "2010080402", "\\": "0204081020", "|": "00007F0000", _: "4040404040", "'": "0005030000",
  '"': "0007000700", "(": "001C224100", ")": "0041221C00", $: "242A7F2A12", "<": "0814224100",
  ">": "0041221408",
};

const GLYPHS = new Map(Object.entries(SOURCE).map(([char, hex]) =>
  [char, hex.match(/../g).map((byte) => parseInt(byte, 16))]));

// Accents are dropped and letters are capitals. Anything else is "?".
export function toFont(text) {
  return [...text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')]
    .map((char) => {
      const upper = char.toUpperCase();
      return GLYPHS.has(upper) ? upper : "?";
    });
}

export const isSet = (char, column, row) => Boolean((GLYPHS.get(char)?.[column] >> row) & 1);

// Draw one character with its top-left corner at (x, y), `scale` dots a pixel.
export function drawGlyph(ctx, char, x, y, scale = 1) {
  for (let column = 0; column < 5; column++) {
    for (let row = 0; row < 7; row++) {
      if (isSet(char, column, row)) ctx.fillRect(x + column * scale, y + row * scale, scale, scale);
    }
  }
}

// Break text into lines of at most `limit` characters, at spaces if possible.
export function wrapCharacters(text, limit) {
  const out = [];
  for (const paragraph of text.split("\n")) {
    let line = [];
    for (const word of paragraph.split(" ")) {
      let rest = toFont(word);
      if (line.length && line.length + 1 + rest.length <= limit) {
        line.push(" ", ...rest);
        continue;
      }
      if (line.length) out.push(line);
      while (rest.length > limit) {
        out.push(rest.slice(0, limit));
        rest = rest.slice(limit);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}
