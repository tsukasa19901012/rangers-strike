// host/glyphs.js: characters the font atlases lack are added before they are drawn (node --test, no browser).
//
// The atlases here are small ones in PocketJS's format; `core` reads them as the WASM core does (a binary search of the
// character table, an empty box for what is not there) and keeps what each text would look like.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMissingGlyphs, growAtlas, readAtlas } from "../host/glyphs.js";

const CELL_W = 4;
const CELL_H = 5;
const DENSITY = 2;
const CELL = CELL_W * CELL_H * DENSITY * DENSITY;
const TOFU = 0xfffd;

/** An atlas with a cell of one value per character: the glyph's number. */
function atlas(slot, chars, { bold = false } = {}) {
  const cps = [...new Set([...chars].map((c) => c.codePointAt(0)))].sort((a, b) => a - b);
  const entries = [...cps.map((cp, i) => [cp, i + 1]), [TOFU, 0]].sort((a, b) => a[0] - b[0]);
  const out = new Uint8Array(16 + entries.length * 8 + entries.length * CELL);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x41464344, true);
  dv.setUint16(4, 3, true);
  dv.setUint16(6, entries.length, true);
  out.set([CELL_W, CELL_H, 4, 5, slot, bold ? 1 : 0, DENSITY], 8);
  entries.forEach(([cp, gid], i) => {
    dv.setUint32(16 + i * 8, cp, true);
    dv.setUint16(20 + i * 8, gid, true);
    out[22 + i * 8] = CELL_W;
  });
  for (let g = 0; g < entries.length; g++) out.fill(g, 16 + entries.length * 8 + g * CELL, 16 + entries.length * 8 + (g + 1) * CELL);
  return out;
}

/** What the WASM core does with the atlases it is given. */
function core() {
  const slots = new Map();
  const texts = new Map();
  const log = { loads: 0 };
  const look = (slot, ch) => {
    const blob = slots.get(slot);
    const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    const n = dv.getUint16(6, true);
    let lo = 0;
    let hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cp = dv.getUint32(16 + mid * 8, true);
      if (cp === ch.codePointAt(0)) {
        const gid = dv.getUint16(20 + mid * 8, true);
        const from = 16 + n * 8 + gid * CELL;
        return { gid, advance: blob[22 + mid * 8], xoff: blob[23 + mid * 8], cell: blob.slice(from, from + CELL) };
      }
      if (cp < ch.codePointAt(0)) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  };
  const ops = {
    loadFontAtlas: (blob) => {
      log.loads++;
      slots.set(blob[12], blob);
    },
    setText: (id, text) => texts.set(id, text),
    replaceText: (id, text) => texts.set(id, text),
    measureText: (text, slot) => [...text].reduce((n, ch) => n + (look(slot, ch)?.advance ?? 99), 0),
    wrapText: (text, slot) => [...text].map((ch) => (look(slot, ch) ? 1 : 0)),
  };
  return { ops, log, look, text: (id) => texts.get(id), boxes: (id) => [...slots.keys()].flatMap((slot) => [...texts.get(id)].filter((ch) => !look(slot, ch))) };
}
/** A device font whose picture of a character is its code. */
const draws = [];
const device = (ch, a) => {
  draws.push([ch, a.slot, a.bold, a.px]);
  return { advance: 3, xoff: 1, coverage: new Uint8Array(CELL).fill((ch.codePointAt(0) % 200) + 50) };
};
function page(chars = "のデッキあいう。🟥") {
  const c = core();
  const glyphs = addMissingGlyphs(c.ops, device);
  c.ops.loadFontAtlas(atlas(0, chars));
  c.ops.loadFontAtlas(atlas(1, chars, { bold: true }));
  c.log.loads = 0;
  draws.length = 0;
  return { ...c, glyphs };
}

test("a typed character that was not baked is in every atlas before the frame is drawn", () => {
  const { ops, glyphs, look, boxes, log } = page();
  ops.setText(1, "緑のデッキ");
  assert.deepEqual([...new Set(boxes(1))], ["緑"], "the core alone would draw a box");
  glyphs.flush();
  assert.deepEqual(boxes(1), []);
  for (const slot of [0, 1]) assert.deepEqual([...look(slot, "緑").cell], Array(CELL).fill(("緑".codePointAt(0) % 200) + 50));
  assert.deepEqual(draws.map((d) => d.slice(0, 3)), [["緑", 0, false], ["緑", 1, true]]);
  assert.equal(log.loads, 2);
  assert.deepEqual(glyphs.missing("緑のデッキ"), []);
});

test("the baked characters keep their own glyphs", () => {
  const chars = "のデッキあいう。🟥";
  const before = core();
  before.ops.loadFontAtlas(atlas(0, chars));
  const { ops, glyphs, look } = page(chars);
  // Below, between and above the baked code points.
  ops.setText(1, "é紫ゐ緑𠮷🟢橙");
  glyphs.flush();
  for (const ch of `${chars}\u{fffd}`) assert.deepEqual(look(0, ch), before.look(0, ch), ch);
  for (const ch of "é紫ゐ緑𠮷🟢橙") assert.equal(look(0, ch).cell[0], (ch.codePointAt(0) % 200) + 50, ch);
});

test("every character of JIS X 0208 and of the emoji blocks can be added", () => {
  const all = [];
  const decoder = new TextDecoder("euc-jp");
  for (let row = 0xa1; row <= 0xf4; row++) {
    for (let col = 0xa1; col <= 0xfe; col++) {
      const ch = decoder.decode(new Uint8Array([row, col]));
      if ([...ch].length === 1 && ch !== "\u{fffd}") all.push(ch);
    }
  }
  assert.ok(all.length > 6800, `${all.length}`);
  for (let cp = 0x1f300; cp < 0x1f650; cp++) all.push(String.fromCodePoint(cp));
  const { ops, glyphs, boxes } = page();
  ops.setText(1, all.join(""));
  glyphs.flush();
  assert.deepEqual(boxes(1), []);
});

test("nothing is drawn or reloaded for baked characters, or for a character already added", () => {
  const { ops, glyphs, log } = page();
  ops.setText(1, "のデッキ ABC 123\n。");
  assert.equal(glyphs.flush(), 0);
  ops.setText(1, "緑緑緑");
  ops.replaceText(2, "緑");
  glyphs.flush();
  assert.equal(draws.length, 2);
  ops.setText(3, "緑の緑");
  assert.equal(glyphs.flush(), 0);
  assert.equal(log.loads, 2);
});

test("measuring and wrapping see the new character at once", () => {
  const { ops } = page();
  assert.equal(ops.measureText("緑の", 0), 3 + CELL_W);
  assert.deepEqual(ops.wrapText("橙の", 1, 100), [1, 1]);
});

test("marks that take no room are blank, and half a pair is left alone", () => {
  const { ops, glyphs, look, text } = page("のデッキあいう。が");
  ops.setText(1, "☀\u{fe0f}👨\u{200d}👩葛\u{e0100}");
  ops.setText(2, "か\u{3099}");
  ops.setText(3, "\ud83d");
  glyphs.flush();
  for (const ch of ["\u{fe0f}", "\u{200d}", "\u{e0100}"]) {
    assert.equal(look(0, ch).advance, 0);
    assert.ok(look(0, ch).cell.every((v) => v === 0));
  }
  assert.equal(text(2), "が");
  assert.deepEqual(draws.filter((d) => d[1] === 0).map((d) => d[0]), ["☀", "👨", "👩", "葛"]);
});

test("the size and weight to draw at come from the atlas", () => {
  const blob = atlas(4, "あい", { bold: true });
  const a = readAtlas(blob);
  assert.deepEqual([a.slot, a.bold, a.px, a.density, a.count], [4, true, CELL_W, DENSITY, 3]);
  const grown = growAtlas(a, [{ cp: 0x7dd1, advance: 3, xoff: 0, coverage: new Uint8Array(CELL).fill(9) }]);
  assert.equal(grown.blob.length, blob.length + 8 + CELL);
  assert.deepEqual([...grown.blob.subarray(0, 6), ...grown.blob.subarray(8, 16)], [...blob.subarray(0, 6), ...blob.subarray(8, 16)]);
  assert.equal(readAtlas(grown.blob).count, 4);
  // A view into a larger buffer reads the same.
  const shifted = new Uint8Array(blob.length + 3);
  shifted.set(blob, 3);
  assert.deepEqual([...readAtlas(shifted.subarray(3)).known], [...a.known]);
});
