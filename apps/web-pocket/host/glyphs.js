// Characters the build did not bake.
//
// PocketJS draws text from font atlases that hold only the characters found in
// the card data and the UI sources (scripts/build.mjs, about 1,270). What a
// person types (a deck name, or the name in a shared deck's URL) can hold any
// other character, and the core draws those as an empty box (「緑」 and about
// 60 % of the everyday kanji, 2027-01-02). So the host looks at every text on
// its way to the core: a character that is in no atlas is drawn with the
// device's own font, in the atlas's cell format, and added to the atlases
// before the frame is drawn. Nothing more is downloaded, and a page that only
// shows baked characters does no extra work.
//
// Atlas format (@pocketjs/framework contracts/spec "FONT ATLAS", little endian):
//   0 u32 magic, 4 u16 version, 6 u16 glyphs, 8 u8 cellW, 9 u8 cellH,
//   10 u8 baseline, 11 u8 lineHeight, 12 u8 slot, 13 u8 flags (1 = bold), 14 u8 density
//   16 cmap: glyphs × { u32 code point, u16 glyph, u8 advance, u8 left shift }, ascending
//   then glyphs × (cellH × density) × (cellW × density) coverage bytes.
const HEADER = 16;
const ENTRY = 8;
const FLAG_BOLD = 1;
const FONT = '"Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic UI", "Meiryo", system-ui, sans-serif';

/** Marks and controls that take no room of their own (variation selectors, joiners, emoji skin tones). */
const NO_ROOM = /[\p{M}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u{1f3fb}-\u{1f3ff}]/u;
const BEYOND_ASCII = /[^\n\x20-\x7e]/;

export function readAtlas(blob) {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const count = dv.getUint16(6, true);
  const density = blob[14] || 1;
  const atlas = { blob, count, cellW: blob[8], cellH: blob[9], baseline: blob[10], slot: blob[12], bold: (blob[13] & FLAG_BOLD) !== 0, density, px: 0, known: new Set() };
  for (let i = 0; i < count; i++) {
    const at = HEADER + i * ENTRY;
    const cp = dv.getUint32(at, true);
    atlas.known.add(cp);
    if (cp === 0x3042) atlas.px = blob[at + 6]; // あ is one em wide
  }
  // Noto Sans JP's ascent is 1.16 em.
  if (!atlas.px) atlas.px = Math.max(1, Math.round(atlas.baseline / 1.16));
  return atlas;
}

/** A copy of the atlas with more glyphs: `added` is { cp, advance, xoff, coverage }[], none of them in the atlas yet. */
export function growAtlas(atlas, added) {
  const { blob, count } = atlas;
  const total = count + added.length;
  const oldCells = HEADER + count * ENTRY;
  const cells = HEADER + total * ENTRY;
  const cell = atlas.cellW * atlas.cellH * atlas.density * atlas.density;
  const out = new Uint8Array(cells + total * cell);
  out.set(blob.subarray(0, HEADER));
  const dv = new DataView(out.buffer);
  dv.setUint16(6, total, true);
  // Both lists ascend by code point: merge them.
  const old = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const fresh = added.map((g, i) => ({ ...g, gid: count + i })).sort((a, b) => a.cp - b.cp);
  let i = 0;
  let j = 0;
  for (let at = HEADER; at < cells; at += ENTRY) {
    const from = HEADER + i * ENTRY;
    if (j >= fresh.length || (i < count && old.getUint32(from, true) < fresh[j].cp)) {
      out.set(blob.subarray(from, from + ENTRY), at);
      i++;
    } else {
      const g = fresh[j++];
      dv.setUint32(at, g.cp, true);
      dv.setUint16(at + 4, g.gid, true);
      out[at + 6] = g.advance;
      out[at + 7] = g.xoff;
    }
  }
  out.set(blob.subarray(oldCells, oldCells + count * cell), cells);
  added.forEach((g, n) => out.set(g.coverage, cells + (count + n) * cell));
  const known = new Set(atlas.known);
  for (const g of added) known.add(g.cp);
  return { ...atlas, blob: out, count: total, known };
}

/** Draws one character with the device's font into an atlas cell. */
export function createRasterizer(doc = document) {
  const canvas = doc.createElement("canvas");
  canvas.lang = "ja"; // Japanese shapes for the kanji that Chinese fonts draw differently
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return (ch, atlas) => {
    const { cellW, cellH, baseline, density, px } = atlas;
    const w = cellW * density;
    const h = cellH * density;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if ("lang" in ctx) ctx.lang = "ja";
    ctx.font = `${atlas.bold ? 700 : 400} ${px * density}px ${FONT}`;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ffffff";
    const m = ctx.measureText(ch);
    const left = Math.max(0, m.actualBoundingBoxLeft || 0);
    const right = Math.max(m.width, m.actualBoundingBoxRight || 0);
    // At most one em wide, as the texts are measured, and inside the cell (emoji are wider than that).
    const room = Math.min(px, cellW) * density;
    const scale = Math.min(1, room / Math.max(1, left + right));
    const xoff = Math.min(cellW, Math.ceil((left * scale) / density));
    ctx.setTransform(scale, 0, 0, scale, xoff * density, baseline * density);
    ctx.fillText(ch, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const coverage = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < coverage.length; i++, p += 4) {
      const a = rgba[p + 3];
      if (!a) continue;
      // The core paints the cell in the text's color, so a color emoji becomes light and shade.
      const light = (rgba[p] * 0.3 + rgba[p + 1] * 0.59 + rgba[p + 2] * 0.11) / 255;
      coverage[i] = Math.round(a * (0.3 + 0.7 * Math.min(1, light)));
    }
    return { advance: Math.max(1, Math.min(255, Math.round((m.width * scale) / density))), xoff, coverage };
  };
}

/**
 * Wraps the core's text operations (`ops`, changed in place). Call flush()
 * between the guest's frame and the core's, so that a new character is in the
 * atlases before the text that holds it is laid out.
 */
export function addMissingGlyphs(ops, rasterize = createRasterizer()) {
  const atlases = new Map(); // slot -> atlas
  let asked = new Set(); // every character looked up since the last atlas came in
  let pending = new Set();
  const { loadFontAtlas, setText, replaceText, measureText, wrapText } = ops;

  const look = (text) => {
    let str = String(text);
    if (!BEYOND_ASCII.test(str)) return str;
    // が typed as か + a combining mark (file names from a Mac): one glyph.
    if (/\p{M}/u.test(str)) str = str.normalize("NFC");
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      if (cp <= 0x7e || asked.has(cp)) continue;
      asked.add(cp);
      if (cp >= 0xd800 && cp <= 0xdfff) continue; // half a pair: not a character
      for (const atlas of atlases.values()) {
        if (!atlas.known.has(cp)) {
          pending.add(cp);
          break;
        }
      }
    }
    return str;
  };
  const flush = () => {
    if (!pending.size) return 0;
    const cps = [...pending];
    pending = new Set();
    for (const [slot, atlas] of atlases) {
      const size = atlas.cellW * atlas.cellH * atlas.density * atlas.density;
      const added = cps
        .filter((cp) => !atlas.known.has(cp))
        .map((cp) => {
          const ch = String.fromCodePoint(cp);
          return { cp, ...(NO_ROOM.test(ch) ? { advance: 0, xoff: 0, coverage: new Uint8Array(size) } : rasterize(ch, atlas)) };
        });
      if (!added.length) continue;
      const grown = growAtlas(atlas, added);
      atlases.set(slot, grown);
      loadFontAtlas(grown.blob);
    }
    return cps.length;
  };

  ops.loadFontAtlas = (blob) => {
    const atlas = readAtlas(blob);
    atlases.set(atlas.slot, atlas);
    asked = new Set();
    loadFontAtlas(blob);
  };
  ops.setText = (id, text) => setText(id, look(text));
  if (replaceText) ops.replaceText = (id, text) => replaceText(id, look(text));
  // These two answer at once, so the character is needed now.
  ops.measureText = (text, slot) => {
    const str = look(text);
    flush();
    return measureText(str, slot);
  };
  if (wrapText) {
    ops.wrapText = (text, slot, width) => {
      look(text);
      flush();
      return wrapText(text, slot, width);
    };
  }

  return {
    flush,
    /** For the tests: the characters of a text that some atlas would draw as an empty box. */
    missing: (text) => [...text].filter((ch) => ch !== "\n" && [...atlases.values()].some((a) => !a.known.has(ch.codePointAt(0)))),
    /** For the tests: every atlas's cell for a character (null = not there). */
    cells: (ch) =>
      [...atlases.values()].map((a) => {
        const dv = new DataView(a.blob.buffer, a.blob.byteOffset, a.blob.byteLength);
        const size = a.cellW * a.cellH * a.density * a.density;
        for (let i = 0; i < a.count; i++) {
          const at = HEADER + i * ENTRY;
          if (dv.getUint32(at, true) !== ch.codePointAt(0)) continue;
          const from = HEADER + a.count * ENTRY + dv.getUint16(at + 4, true) * size;
          return { slot: a.slot, px: a.px, advance: a.blob[at + 6], coverage: a.blob.slice(from, from + size) };
        }
        return null;
      }),
    atlasBytes: () => [...atlases.values()].reduce((n, a) => n + a.blob.length, 0),
  };
}
