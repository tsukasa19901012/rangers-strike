#!/usr/bin/env node
// Finds text that runs out of its box, on the real screens (scripts/serve.mjs + the built dist/):
//   npm run web:build   (once; web:build:app after UI-only changes)
//   npm run web:overflow-check [-- --secs=120] [-- --viewports=phone,se,se-safari,se1-safari,land,pc] [-- --shots=<dir>] [-- --seed=<n>]
// Each viewport (phone 390x844, se 375x667, se-safari 375x553, se1-safari 320x454, land 844x390, pc 1280x800) visits the title (and its 自動進行 panel),
// the CPU's deck picker and its ランダム (pressed for real: a match with a drawn recipe has to start, and its result has to show the recipe, turn its pages and
// save it as an own deck; with --shots these screens are always kept),
// the deck builder, 盤面を作る, the 対人戦 lobby, then plays a CPU match with random moves for --secs seconds. Along the way it
// checks the board, the every-action list (Tab), a card's popup, the log, a long replay toast, the settings panel and
// the result screen.
//
// How: PocketJS draws text from a baked font into a canvas, so there is no DOM to measure. The page's `ui` ops are
// wrapped to keep the node tree (parents and texts); the core's DevTools op `debugInspect(id)` then reports each
// <Text> element's drawn rectangle (its width is the text's real width) and its ancestors' rectangles. A text wider
// than one of its four nearest ancestors, or past the screen's edge, is reported (with --shots, with a screenshot).
// Exits 1 when anything was found.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const SECS = Number(arg("secs", "120"));
const SHOTS = arg("shots", null);
/** Same decks, shuffles and picks every run (CI), so a red check can be repeated: --seed=1. */
const SEED = arg("seed", null);
const VIEWPORTS = {
  phone: { width: 390, height: 844, mobile: true },
  se: { width: 375, height: 667, mobile: true },
  // Inside Safari's bars: iPhone SE 2nd/3rd and 1st.
  "se-safari": { width: 375, height: 553, mobile: true },
  "se1-safari": { width: 320, height: 454, mobile: true },
  land: { width: 844, height: 390, mobile: true },
  pc: { width: 1280, height: 800, mobile: false },
};
const tags = arg("viewports", Object.keys(VIEWPORTS).join(",")).split(",");
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const PORT = 8160 + Math.floor(Math.random() * 20);
const server = spawn(process.execPath, [join(HERE, "serve.mjs"), `--port=${PORT}`], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}).catch(() =>
  chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--headless", "--no-sandbox"] }),
);

/** Keeps the node tree the app builds through `globalThis.ui` (installed by host.js before the app starts). */
function trackTree() {
  const T = { parent: new Map(), text: new Map(), placed: new Set() };
  // The texts now on the screen, oldest first. Taking a window away unlinks only its top node, so the chain of
  // parents has to reach the root (the one node that was never put into another).
  T.shown = () =>
    [...T.text.entries()].filter(([id]) => {
      let top = id;
      while (T.parent.has(top)) top = T.parent.get(top);
      return top !== id && !T.placed.has(top);
    }).map(([, s]) => s);
  globalThis.__overflowTree = T;
  let real;
  Object.defineProperty(globalThis, "ui", {
    configurable: true,
    get: () => real,
    set: (ops) => {
      const w = { ...ops };
      Object.defineProperty(w, "__auxiliarySurface", { get: () => ops.__auxiliarySurface });
      w.destroyNode = (id) => (T.parent.delete(id), T.text.delete(id), ops.destroyNode(id));
      w.insertBefore = (p, c, a) => (T.parent.set(c, p), T.placed.add(c), ops.insertBefore(p, c, a));
      w.removeChild = (p, c) => (T.parent.get(c) === p && T.parent.delete(c), ops.removeChild(p, c));
      w.setText = (id, s) => (T.text.set(id, String(s)), ops.setText(id, s));
      w.replaceText = (id, s) => (T.text.set(id, String(s)), ops.replaceText(id, s));
      T.ops = ops;
      real = w;
    },
  });
}

/** The texts on screen that run past an ancestor (up to 4 levels) or the screen's edge. */
function findOverflow() {
  return (async () => {
    const T = globalThis.__overflowTree;
    const ops = T.ops;
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const texts = [...T.text.entries()].filter(([id, s]) => s.trim() && T.parent.has(id));
    const need = new Set();
    for (const [id] of texts) for (let p = T.parent.get(id), k = 0; p && k < 5; p = T.parent.get(p), k++) need.add(p);
    const rect = new Map();
    for (const id of need) {
      ops.debugInspect(id);
      await frame();
      const xy = ops.debugRectXY();
      const wh = ops.debugRectWH();
      if (xy !== -1 && wh !== -1) rect.set(id, { x: (xy << 16) >> 16, y: xy >> 16, w: wh & 0xffff, h: wh >> 16 });
    }
    ops.debugInspect(0);
    await frame();
    const screenW = ops.__viewport?.w ?? Infinity;
    const out = [];
    for (const [id, text] of texts) {
      const el = T.parent.get(id);
      const r = rect.get(el);
      if (!r) continue;
      let over = 0;
      for (let p = T.parent.get(el), k = 0; p && k < 4; p = T.parent.get(p), k++) {
        const a = rect.get(p);
        if (a && a.w >= 4) over = Math.max(over, r.x + r.w - (a.x + a.w), a.x - r.x);
      }
      over = Math.max(over, r.x + r.w - screenW, -r.x);
      if (over > 1) out.push({ text, over, rect: r });
    }
    return out;
  })();
}

async function checkViewport(tag) {
  const vp = VIEWPORTS[tag];
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, hasTouch: vp.mobile, isMobile: vp.mobile });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(trackTree);
  if (SEED !== null) {
    await page.addInitScript((seed) => {
      let a = seed;
      Math.random = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }, Number(SEED));
  }
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => globalThis.__rsApp?.controller, null, { timeout: 60000 });
  await page.waitForTimeout(800);
  const found = new Map();
  const ctl = (fn, a) => page.evaluate(fn, a);
  // The app redraws on input: a key press after a controller call shows its screen.
  const settle = async (ms = 600) => {
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(ms);
  };
  const tapAt = async (x, y) => {
    if (vp.mobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await page.waitForTimeout(500);
  };
  const tapBox = (b) => tapAt(b.x + b.w / 2, b.y + b.h / 2);
  const tapText = async (needle) => {
    const at = await page.evaluate(async (needle) => {
      const T = globalThis.__overflowTree;
      const hit = [...T.text.entries()].filter(([id, s]) => s.includes(needle) && T.parent.has(id)).pop();
      if (!hit) return null;
      T.ops.debugInspect(T.parent.get(hit[0]));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const xy = T.ops.debugRectXY();
      const wh = T.ops.debugRectWH();
      T.ops.debugInspect(0);
      if (xy === -1) return null;
      // A short page is drawn scaled down (host.js): logical px to page px.
      const canvas = document.querySelector("canvas").getBoundingClientRect();
      const scale = T.ops.__viewport?.w ? canvas.width / T.ops.__viewport.w : 1;
      return { x: canvas.left + (((xy << 16) >> 16) + (wh & 0xffff) / 2) * scale, y: canvas.top + ((xy >> 16) + (wh >> 16) / 2) * scale };
    }, needle);
    if (at) await tapAt(at.x, at.y);
    return !!at;
  };
  const check = async (name) => {
    // Hold the match still (no CPU move, no replay frame) while the rectangles are read.
    await ctl(() => {
      const c = globalThis.__rsApp.controller;
      c.__tick = c.tick;
      c.tick = () => false;
    });
    const hits = await page.evaluate(findOverflow);
    await ctl(() => {
      const c = globalThis.__rsApp.controller;
      c.tick = c.__tick;
    });
    const fresh = hits.filter((h) => !found.has(h.text));
    for (const h of fresh) found.set(h.text, { ...h, screen: name });
    if (fresh.length && SHOTS) await page.screenshot({ path: join(SHOTS, `${tag}-${name}.png`) });
  };

  /** CPU のデッキの「ランダム」: chosen by tapping, once from the recipes and once inside the starters; a match with it starts, its result shows the recipe, and the button saves it once. */
  const cpuRandomDecks = async () => {
    const need = (label, ok) => ok || errors.push(`CPU のデッキのランダム: ${label}`);
    const keep = async (name) => {
      await check(name);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `${tag}-${name}.png`) });
    };
    const chosen = () => ctl(() => globalThis.__rsApp.controller.matchSettings.cpuDeck);
    const before = await chosen();
    const openPicker = async (name) => need(`「${name}」の欄を押せる`, await tapText(name));
    await openPicker(await ctl(() => {
      const c = globalThis.__rsApp.controller;
      return c.deckChoices().find((d) => d.id === c.matchSettings.cpuDeck).name;
    }));
    await page.waitForFunction(() => globalThis.__rsApp.controller.recipeCount > 0, null, { timeout: 15000 }).catch(() => need("レシピを読み込める", false));
    await page.waitForTimeout(300);
    await keep("cpu-deck");
    need("スターターの一覧を開ける", await tapText("スターター"));
    await keep("cpu-starters");
    need("スターターの中のランダムを押せる", await tapText("ランダム（スターターから）"));
    need("スターターの中のランダムが選ばれる", (await chosen()) === "random:starter");
    await openPicker("ランダム（スターター）");
    need("レシピのランダムを押せる", await tapText("みんなのデッキからランダム"));
    need("レシピのランダムが選ばれる", (await chosen()) === "random:recipe");
    await keep("title-random");
    need("ゲーム開始を押せる", await tapText("ゲーム開始"));
    await page.waitForTimeout(1500);
    need("レシピのデッキで対戦が始まる", await ctl(() => !!globalThis.__rsApp.controller.session?.options.cpuDeck.startsWith("recipe:")));
    const end = async () => {
      await ctl(() => {
        const c = globalThis.__rsApp.controller;
        if (c.session) c.session.state = { ...c.session.state, winner: "player1" };
      });
      await settle(1000);
    };
    const shown = (text) => ctl((text) => globalThis.__overflowTree.shown().some((s) => s.includes(text)), text);
    const ownDecks = () => ctl(() => globalThis.__rsApp.controller.deckChoices().filter((d) => d.custom).length);
    const own = await ownDecks();
    await end();
    await keep("result-recipe");
    need("結果画面にデッキレシピが出る", await shown("CPUのデッキレシピ（"));
    need("「自作デッキに取り込む」を押せる", await tapText("自作デッキに取り込む"));
    need("自作デッキが1つ増える", (await ownDecks()) === own + 1);
    await keep("result-recipe-saved");
    need("取り込んだあとのボタンに変わる", await tapText("取り込み済み"));
    need("もう一度押しても増えない", (await ownDecks()) === own + 1);
    // The longest recipe (90 kinds): every card is on some page, and the buttons stay on the screen.
    await ctl(() => {
      const c = globalThis.__rsApp.controller;
      c.backToTitle();
      c.recipes = [[...c.recipes].sort((a, b) => b.entries.length - a.entries.length)[0]];
      c.startMatch();
    });
    await settle(1000);
    await end();
    const pages = await ctl(() => Number(globalThis.__overflowTree.shown().find((s) => /^1 \/ \d+$/.test(s))?.split(" / ")[1] ?? 0));
    need("長いレシピはページに分かれる", pages > 1);
    await keep("result-recipe-long");
    for (let n = 2; n <= pages; n++) {
      need(`${n}ページ目へめくれる`, (await tapText("次へ ›")) && (await shown(`${n} / ${pages}`)));
    }
    await check("result-recipe-last");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${tag}-result-recipe-last.png`) });
    need("長いレシピでも「タイトルへ戻る」を押せる", (await tapText("タイトルへ戻る")) && (await ctl(() => globalThis.__rsApp.controller.currentScreen)) === "title");
    // The rest of the walk plays the deck it always did.
    await ctl((id) => {
      const c = globalThis.__rsApp.controller;
      for (const d of c.settingsStore.customDecks()) c.settingsStore.deleteCustomDeck(d.id);
      c.recipes = null;
      c.backToTitle();
      c.refreshDeckIds();
      c.updateSettings({ cpuDeck: id });
    }, before);
    await settle();
    await keep("title-records");
  };

  await check("title");
  if (await tapText("自動進行の設定")) {
    await check("title-auto");
    await tapText("閉じる");
  }
  await cpuRandomDecks();
  await ctl(() => globalThis.__rsApp.controller.openDeckBuilder());
  await settle();
  await check("deck");
  await ctl(() => globalThis.__rsApp.controller.backToTitle());
  await settle();
  // 盤面を作る, and back (an undealt board's Esc leaves it).
  await ctl(() => globalThis.__rsApp.controller.openBoardEditor());
  await settle();
  await check("editor");
  await ctl(() => {
    const c = globalThis.__rsApp.controller;
    c.boardEditor?.back();
    c.editorChanged();
  });
  await settle();
  if (await tapText("対人戦（オンライン）")) await check("online");
  await ctl(() => globalThis.__rsApp.controller.backToTitle());
  await settle();

  await ctl(() => globalThis.__rsApp.controller.startMatch());
  await settle(1000);
  const end = Date.now() + SECS * 1000;
  for (let n = 1; Date.now() < end; n++) {
    const state = await ctl(() => {
      const c = globalThis.__rsApp.controller;
      const s = c.session;
      const r = c.replayView();
      if (!s || s.over) return "over";
      if (s.turnOwner() !== "human" || (r && r.event)) return "cpu";
      const options = s.humanOptions();
      if (options.length && Math.random() < 0.5) s.chooseHuman(Math.floor(Math.random() * options.length));
      return "human";
    });
    if (state === "over") {
      await settle();
      await check("result");
      await ctl(() => globalThis.__rsApp.controller.startMatch());
      await settle(1000);
      continue;
    }
    await page.waitForTimeout(150);
    if (n % 12 !== 0) continue;
    await settle(200);
    await check("board");
    if (n % 24 === 0) {
      // The pile column's zones (power, 除外, 常駐), tapped open as a phone does: the enlarged cards and their menu.
      for (const player of ["player1", "player2"]) {
        const spots = await ctl((player) => {
          const layout = globalThis.__rsApp.pile(player);
          const scale = document.querySelector("canvas").getBoundingClientRect().width / globalThis.__rsApp.controller.view().gui.geometry.width;
          return (layout?.sections ?? [])
            .filter((s) => s.count > 0)
            .map((s) => ({ x: (s.labelRect.x + s.labelRect.w / 2) * scale, y: (s.labelRect.y + s.labelRect.h / 2) * scale }));
        }, player);
        for (const spot of spots) {
          await tapAt(spot.x, spot.y);
          await check("pile-zone");
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
          await tapAt(4, 4);
        }
      }
    }
    if (state === "human") {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(400);
      await check("every-action");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const tile = await ctl(() => {
        const tiles = globalThis.__rsApp.controller.view().gui?.rows.flatMap((r) => r.tiles).filter((t) => t.actionable) ?? [];
        return tiles[Math.floor(Math.random() * tiles.length)]?.rect ?? null;
      });
      if (tile) {
        await tapBox(tile);
        await check("popup");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      }
    }
    if (n % 48 === 0) {
      await page.keyboard.press("KeyL");
      await page.waitForTimeout(400);
      await check("log");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
  }
  await ctl(() => {
    const c = globalThis.__rsApp.controller;
    c.replay?.clear();
    c.replay?.push([
      {
        kind: "effect",
        actor: "player2",
        cardId: "RS-001",
        title: "【アーマーアタック】超重甲ビーファイターカブト・ゴールデンアーマー の効果を発動した",
        detail: "【アーマーアタック】敵軍バトル・ラッシュエリアにいるユニット1体を選び、そのユニットを撃破する。あなたのコマンド「ビートルボーグ」をホールドした",
      },
    ]);
  });
  await settle(700);
  await check("toast");
  const buttons = await ctl(() => globalThis.__rsApp.buttons());
  if (buttons) {
    await tapBox(buttons.settings);
    await check("settings");
    await tapText("閉じる");
    await tapBox(buttons.leave);
    await tapBox(buttons.leave);
    await page.waitForTimeout(1000);
    await check("result");
  }
  await context.close();
  return { tag, found: [...found.values()], errors };
}

let failed = false;
try {
  const results = await Promise.all(tags.map(checkViewport));
  for (const { tag, found, errors } of results) {
    console.log(`${tag}: ${found.length ? `${found.length} text(s) run out of their box` : "no overflow"}`);
    for (const f of found) console.log(`  [${f.screen}] ${f.over}px: ${f.text}`);
    for (const e of errors) console.log(`  page error: ${e}`);
    if (found.length || errors.length) failed = true;
  }
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
