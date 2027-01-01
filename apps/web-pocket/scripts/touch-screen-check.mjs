#!/usr/bin/env node
// Browser check of screen bugs that only show where the page is drawn (no unit test can see them):
//   npm run web:build   (once; web:build:app after UI-only changes)
//   npm run web:touch-check
//   #28  a command that was held and then released is drawn upright again
//   #33  the enlarged zone cards stay while the pointer goes from the zone to them, and a tapped zone stays under its menu
//   #39  iPhone: focusing a text field does not zoom (viewport, touch-action, 16 px), and the page goes back when it is left
//   #40  phone: a tap on empty space does not open the log; only the ログ button does
//   a deck name with characters no card has (「緑」, symbols, emoji) is drawn, not shown as empty boxes (host/glyphs.js)
//   D in the deck builder (PC) shows the whole text of the card in the detail panel, and the keys and the mouse leave that card alone
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = 8140 + Math.floor(Math.random() * 20);
const HUMAN = "player1";
let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "✓" : "✗"} ${label}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures++;
};

const server = spawn(process.execPath, [join(HERE, "serve.mjs"), `--port=${PORT}`], { stdio: "ignore" });
const base = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 50; i++) {
  try {
    if ((await fetch(base)).ok) break;
  } catch {
    await new Promise((r) => setTimeout(r, 200));
  }
}
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", args: ["--headless", "--no-sandbox"] }));

async function open(viewport, touch, { path = "", init } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (init) await page.addInitScript(init);
  await page.goto(base + path);
  await page.waitForFunction(() => globalThis.__rsApp?.controller, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}
const scaleOf = (page) =>
  page.evaluate(() => {
    const r = document.querySelector("canvas").getBoundingClientRect();
    return { left: r.left, top: r.top, scale: r.width / globalThis.__rsApp.controller.view().gui.geometry.width };
  });
const point = (s, r, fx = 0.5, fy = 0.5) => ({ x: s.left + (r.x + r.w * fx) * s.scale, y: s.top + (r.y + r.h * fy) * s.scale });
/** The page reads the match again (as after a CPU move), without moving the focus. */
const redraw = async (page) => {
  await page.evaluate(() => {
    const c = globalThis.__rsApp.controller;
    c.session.version++; // the rows are built once per move
    c.touch(); // drops the kept view
    c.tick = () => {
      c.tick = () => false;
      return true;
    };
  });
  await page.waitForTimeout(700);
};
/** The share of the picture that differs between two shots (0–1). */
const changed = (page, a, b) =>
  page.evaluate(async (shots) => {
    const [x, y] = await Promise.all(
      shots.map(async (b64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      }),
    );
    let n = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 60) n++;
    return n / (x.length / 4);
  }, [a.toString("base64"), b.toString("base64")]);
/** A picture of the place once it has stopped changing and `ok` holds, or the last one after 20 seconds (card images arrive one by one, and CI draws slowly). */
async function shot(page, clip, ok = async () => true) {
  let last = await page.screenshot({ clip });
  let same = 0;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const next = await page.screenshot({ clip });
    same = next.equals(last) ? same + 1 : 0;
    last = next;
    if (same >= 3 && (await ok(next))) return next;
  }
  return last;
}

/** A match stopped at the person's rush phase, with cards to look at: 2 commands, 3 power cards. */
async function startBoard(page) {
  await page.evaluate(() => globalThis.__rsApp.controller.startMatch());
  await page.waitForFunction(() => globalThis.__rsApp.controller.session, null, { timeout: 30000 });
  await page.evaluate((h) => {
    const c = globalThis.__rsApp.controller;
    c.tick = () => false;
    const state = c.session.state;
    const p = state.players[h];
    state.phase = "rush";
    state.activePlayer = h;
    p.rush = [];
    p.battle = [];
    p.command = p.deck.splice(0, 2).map((x) => ({ ...x, commandHeld: false }));
    p.power = p.deck.splice(0, 3).map((x) => ({ ...x, faceDown: false }));
  }, HUMAN);
  await redraw(page);
}

try {
  for (const [name, viewport, touch] of [["PC", { width: 1280, height: 800 }, false], ["スマホ", { width: 390, height: 844 }, true]]) {
    const { ctx, page, errors } = await open(viewport, touch);
    await startBoard(page);
    const s = await scaleOf(page);

    // #28
    const row = await page.evaluate((h) => globalThis.__rsApp.controller.view().gui.rows.find((r) => r.key === `${h}:command`).rect, HUMAN);
    const clip = { x: s.left + row.x * s.scale, y: s.top + row.y * s.scale, width: row.w * s.scale, height: row.h * s.scale };
    const hold = (held) => page.evaluate(([h, v]) => {
      const p = globalThis.__rsApp.controller.session.state.players[h];
      p.command = p.command.map((c) => ({ ...c, commandHeld: v }));
    }, [HUMAN, held]);
    if (!touch) await page.mouse.move(2, 2);
    const upright = await shot(page, clip);
    await hold(true);
    await redraw(page);
    const sideways = await shot(page, clip, async (x) => (await changed(page, upright, x)) > 0.05);
    await hold(false);
    await redraw(page);
    const released = await shot(page, clip, async (x) => (await changed(page, upright, x)) < 0.02);
    const [turned, back] = [await changed(page, upright, sideways), await changed(page, upright, released)];
    check(`${name}: ホールドしたコマンドは横向きに描かれる`, turned > 0.05, `変わった割合 ${turned}`);
    check(`${name}: リリースしたコマンドは元の縦向きに戻る`, back < 0.02, `残った割合 ${back}`);

    // #33
    const pile = await page.evaluate((h) => globalThis.__rsApp.pile(h).sections.map((x) => ({ label: x.label, rect: x.labelRect })), HUMAN);
    const power = pile.find((x) => x.label.startsWith("パワー"));
    const from = point(s, power.rect);
    const peekTitle = () => page.evaluate(() => globalThis.__rsApp.peek()?.title ?? null);
    const target = () => page.evaluate(() => globalThis.__rsApp.peekCards()?.at(-1)?.rect ?? null);
    if (touch) {
      await page.touchscreen.tap(from.x, from.y);
      await page.waitForTimeout(600);
      check(`${name}: パワーゾーンをタップすると拡大表示が開いたまま残る`, (await peekTitle()) !== null);
      await page.keyboard.press("Escape");
    } else {
      await page.mouse.move(from.x, from.y);
      await page.waitForTimeout(400);
      const card = await target();
      check(`${name}: パワーゾーンに乗せると拡大表示が開く`, card !== null);
      if (card) {
        const to = point(s, card);
        let kept = true;
        for (let i = 1; i <= 20; i++) {
          await page.mouse.move(from.x + ((to.x - from.x) * i) / 20, from.y + ((to.y - from.y) * i) / 20);
          await page.waitForTimeout(40);
          if ((await peekTitle()) === null) kept = false;
        }
        check(`${name}: 拡大したカードまで動かしても閉じない`, kept);
        await page.mouse.move(s.left + 20, s.top + 20);
        await page.waitForTimeout(400);
        check(`${name}: ほかの所に動かすと閉じる`, (await peekTitle()) === null);
      }
    }

    // #40
    if (touch) {
      await page.touchscreen.tap(s.left + 4, s.top + viewport.height / 2);
      await page.waitForTimeout(300);
      const logShown = () => page.evaluate(() => !!globalThis.__rsApp.controller.view().gui.logShown);
      const spots = await page.evaluate((h) => {
        const g = globalThis.__rsApp.controller.view().gui;
        return [{ name: "上のバー", rect: g.geometry.topBar }, ...g.rows.filter((r) => r.key === `${h}:rush` || r.key === `${h}:battle`).map((r) => ({ name: r.key, rect: r.rect }))];
      }, HUMAN);
      for (const spot of spots) {
        const p = point(s, spot.rect, 0.4, 0.5);
        await page.touchscreen.tap(p.x, p.y);
        await page.waitForTimeout(400);
        check(`${name}: 空いた所（${spot.name}）をタップしてもログは開かない`, !(await logShown()));
      }
      const log = point(s, await page.evaluate(() => globalThis.__rsApp.buttons().log));
      await page.touchscreen.tap(log.x, log.y);
      await page.waitForTimeout(400);
      check(`${name}: ログボタンでログが開く`, await logShown());
    }
    check(`${name}: ページのエラーなし`, errors.length === 0, errors.join(" / "));
    await ctx.close();
  }

  // #39
  for (const [name, viewport] of [["iPhone SE", { width: 320, height: 568 }], ["iPhone 13", { width: 390, height: 844 }]]) {
    const { ctx, page, errors } = await open(viewport, true);
    const meta = await page.evaluate(() => document.querySelector('meta[name="viewport"]')?.content ?? "");
    check(`${name}: 触れたときに自動で拡大しない指定（maximum-scale=1）`, /maximum-scale=1(\D|$)/.test(meta), meta);
    await page.evaluate(() => globalThis.__rsApp.controller.openDeckBuilder());
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const c = globalThis.__rsApp.controller;
      if (c.view().deck?.menu) c.dispatch({ type: "confirm" });
    });
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(800);
    const fields = await page.evaluate(() =>
      [...document.querySelectorAll("input.field, textarea.field")].filter((x) => x.style.display !== "none").map((x) => ({ id: x.dataset.field, px: parseFloat(getComputedStyle(x).fontSize), touch: getComputedStyle(x).touchAction })),
    );
    check(`${name}: デッキ構築に入力欄がある`, fields.length >= 1, JSON.stringify(fields));
    for (const f of fields) {
      check(`${name}: 入力欄「${f.id}」の文字は16px以上`, f.px >= 16, String(f.px));
      check(`${name}: 入力欄「${f.id}」は2回タップで拡大しない`, f.touch === "manipulation", f.touch);
    }
    const back = await page.evaluate(() => {
      const el = [...document.querySelectorAll("input.field, textarea.field")].find((x) => x.style.display !== "none");
      let called = false;
      const real = window.scrollTo;
      window.scrollTo = (...a) => { called = true; real.apply(window, a); };
      el.focus();
      el.blur();
      window.scrollTo = real;
      return called;
    });
    check(`${name}: 入力欄を離れるとページの位置が戻る`, back);
    check(`${name}: ページのエラーなし`, errors.length === 0, errors.join(" / "));
    await ctx.close();
  }
  // Typed characters: a shared deck's name, then a name typed in the deck builder, then the list of saved decks
  for (const [name, viewport, touch] of [["PC の文字", { width: 1280, height: 800 }, false], ["スマホの文字", { width: 390, height: 844 }, true]]) {
    const shared = "緑と紫の桃橙デッキ髙﨑ゐ℃♪🟢";
    const typed = "雨の日の緑茶☆茜";
    const code = `RD1.${gzipSync(JSON.stringify({ v: 1, name: shared, cards: "RS-057*3,RS-148*2" })).toString("base64url")}`;
    const { ctx, page, errors } = await open(viewport, touch, {
      path: `#d=${code}`,
      // Every text the app hands to the core.
      init: () => {
        const texts = (globalThis.__texts = new Set());
        let real;
        Object.defineProperty(globalThis, "ui", {
          configurable: true,
          get: () => real,
          set: (ops) => {
            for (const op of ["setText", "replaceText"]) {
              const call = ops[op];
              ops[op] = (id, text) => (texts.add(String(text)), call(id, text));
            }
            real = ops;
          },
        });
      },
    });
    const drawn = (text) => page.waitForFunction((t) => [...globalThis.__texts].some((x) => x.includes(t)), text, { timeout: 10000 }).then(() => true, () => false);
    // Long names end in "…" on a narrow screen: the start is enough.
    check(`${name}: 共有されたデッキの名前が出る`, await drawn(shared.slice(0, 6)));
    await page.keyboard.press("Escape");
    await page.evaluate((n) => {
      const c = globalThis.__rsApp.controller;
      c.editSavedDeck(c.saveSharedDeck(n, [{ cardId: "RS-057", count: 3 }]).id);
    }, shared);
    await page.keyboard.press("ArrowRight");
    const field = page.locator('input.field[data-field="name"]');
    await field.waitFor({ state: "visible", timeout: 10000 });
    await field.fill(typed);
    await page.waitForFunction((t) => globalThis.__rsApp.controller.builderDeck()?.name === t, typed, { timeout: 10000 });
    // On with the keys, as a person would: the page shows the next screen by itself.
    const press = async (...keys) => {
      for (const key of keys) {
        await page.keyboard.press(key);
        await page.waitForTimeout(250);
      }
    };
    await press("Enter", "Escape"); // out of the field, 保存・メニュー
    check(`${name}: 入力したデッキ名がメニューの題に出る`, await drawn(typed.slice(0, 6)));
    const forget = () => page.evaluate(() => {
      globalThis.__seen = [...(globalThis.__seen ?? []), ...globalThis.__texts];
      globalThis.__texts.clear();
    });
    await forget();
    await press("ArrowDown", "ArrowDown", "ArrowDown", "Enter"); // 閉じる, 続ける, 保存して戻る
    check(`${name}: 入力したデッキ名が対戦設定に出る`, (await drawn(typed.slice(0, 6))) && (await page.evaluate(() => globalThis.__rsApp.controller.currentScreen)) === "title");
    await press("ArrowUp", "ArrowUp", "Enter"); // 対人戦, デッキを作る
    await forget();
    await press("ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "Enter"); // 閉じる, 空, テキスト, スターター, 自作デッキを元にする
    check(`${name}: 入力したデッキ名が自作デッキの一覧に出る`, await drawn(typed.slice(0, 6)));
    const boxes = await page.evaluate(() => [...new Set(globalThis.__rsGlyphs.missing([...globalThis.__seen, ...globalThis.__texts].join("")))]);
    check(`${name}: 描いた文字に、空の四角になるものがない`, boxes.length === 0, boxes.join(""));
    // Each has a picture of its own in every size and weight.
    const same = await page.evaluate(
      (chars) => {
        const pictures = ["\u{fffd}", ...chars].map((ch) => globalThis.__rsGlyphs.cells(ch).map((c) => (c && c.coverage.some((v) => v > 100) ? c.coverage.join() : null)));
        return chars.filter((ch, i) => pictures[i + 1].some((p, slot) => p === null || pictures.some((other, k) => k !== i + 1 && other[slot] === p)));
      },
      [..."緑紫桃橙髙﨑ゐ℃♪茶茜"],
    );
    check(`${name}: 足した文字はどの大きさでも別々の絵になっている`, same.length === 0, same.join(""));
    const cost = await page.evaluate(() => {
      const ms = [..."鬱薔薇檸檬麒麟"].map((ch) => {
        const t = performance.now();
        globalThis.ui.measureText(ch, 0);
        return performance.now() - t;
      });
      return { ms: ms.reduce((a, b) => a + b, 0) / ms.length, mib: globalThis.__rsGlyphs.atlasBytes() / 1024 / 1024 };
    });
    console.log(`  新しい文字を1つ足す時間 ${cost.ms.toFixed(1)}ms（アトラス ${cost.mib.toFixed(1)} MiB）`);
    check(`${name}: ページのエラーなし`, errors.length === 0, errors.join(" / "));
    await ctx.close();
  }
  // D: the whole text of the card in the deck builder's detail panel
  {
    const name = "PC のデッキ構築";
    const { ctx, page, errors } = await open({ width: 1280, height: 800 }, false);
    await page.evaluate(() => globalThis.__rsApp.controller.openDeckBuilder());
    await page.waitForTimeout(500);
    await page.evaluate(() => globalThis.__rsApp.controller.dispatch({ type: "confirm" })); // 空のデッキから作る
    await page.waitForFunction(() => globalThis.__rsApp.controller.view().deck?.textFields.length > 0, null, { timeout: 10000 });
    await page.waitForTimeout(500);
    const deck = () =>
      page.evaluate(() => {
        const a = globalThis.__rsApp;
        const d = a.controller.view().deck;
        return { card: d.detailArt?.cardId, open: a.fullText(), menu: !!a.controller.builderMenu(), copies: d.tiles.reduce((n, t) => n + t.count, 0), full: d.detailFull?.text.length ?? 0 };
      });
    const spots = await page.evaluate(() => {
      const r = document.querySelector("canvas").getBoundingClientRect();
      const d = globalThis.__rsApp.controller.view().deck;
      const scale = r.width / d.geometry.width;
      return d.tiles.map((t) => ({ x: r.left + (t.rect.x + t.rect.w / 2) * scale, y: r.top + (t.rect.y + t.rect.h / 2) * scale }));
    });
    const press = async (key) => {
      await page.keyboard.press(key);
      await page.waitForTimeout(300);
    };
    await page.mouse.move(spots[3].x, spots[3].y);
    await page.waitForTimeout(300);
    const before = await deck();
    await press("d");
    const opened = await deck();
    check(`${name}: D で、詳細に出ているカードの全文が開く`, !before.open && opened.open && opened.full > 0 && opened.card === before.card, JSON.stringify([before, opened]));
    await page.mouse.move(spots[0].x, spots[0].y, { steps: 10 });
    await page.waitForTimeout(300);
    for (const key of ["ArrowRight", "Enter", "Delete", "Space"]) await press(key);
    const kept = await deck();
    check(`${name}: 開いている間はマウスやほかのキーでカードが変わらない・増えない`, kept.open && kept.card === before.card && kept.copies === before.copies, JSON.stringify(kept));
    await press("d");
    check(`${name}: もう一度 D で閉じる`, !(await deck()).open);
    await press("d");
    await press("Escape");
    const escaped = await deck();
    check(`${name}: Esc は全文だけを閉じる`, !escaped.open && !escaped.menu, JSON.stringify(escaped));
    // Held down: the browser repeats the keydown, the panel opens once.
    for (let i = 0; i < 5; i++) {
      await page.keyboard.down("d");
      await page.waitForTimeout(100);
    }
    await page.keyboard.up("d");
    await page.waitForTimeout(200);
    check(`${name}: D を押し続けても開いたまま`, (await deck()).open);
    await press("d");
    await page.keyboard.press("/");
    await page.keyboard.type("d");
    await page.waitForTimeout(300);
    const typed = await page.evaluate(() => document.querySelector('input.field[data-field="search"]')?.value);
    check(`${name}: 検索欄では d の文字が入り、全文は開かない`, typed === "d" && !(await deck()).open, String(typed));
    check(`${name}: ページのエラーなし`, errors.length === 0, errors.join(" / "));
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(failures ? `\n${failures} 件失敗` : "\nすべて通過");
process.exit(failures ? 1 : 0);
