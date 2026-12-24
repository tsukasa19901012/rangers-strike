import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { hitTestGui } from "../input/devices";
import { testEngine, testPlatform } from "../testing/engine";
import { measureText } from "../text/wrap";
import { dropCardName, dropSharedEnd, popupCardInfo, variantLabels, type GuiView } from "./guiMatch";
import { parseSharePayload } from "./share";
import { computeWebDeckGeometry, computeWebGuiGeometry } from "../view/webGui";
import { cardTile } from "../view/gui";

const VITA = { width: 480, height: 272 };

/** Moves the selection window's cursor to the button whose text contains `text`, then presses it. */
function pressDialogButton(app: AppController, text: string): void {
  const dialog = app.view().gui!.dialog!;
  const index = dialog.buttons.findIndex((b) => b.text.includes(text));
  if (index < 0) throw new Error(`no dialog button 「${text}」`);
  app.dispatch(input.select(dialog.cards.length + dialog.buttonOffset + index, true));
}

function startGui(seed: number, humanDeck?: string): AppController {
  const app = new AppController({
    platform: testPlatform(),
    viewport: VITA,
    cpuDelayFrames: 0,
    seed: () => seed,
    gui: true,
    defaults: humanDeck ? { humanDeck } : undefined,
  });
  app.dispatch(input.select(3, true));
  return app;
}

function humanTurn(app: AppController): boolean {
  return app.currentScreen === "match" && app.session!.turnOwner() === "human";
}

/** Drives one human decision the way a player would: pick a card, ○ through popup / targeting / list, R now and then. */
function playOneStep(app: AppController, step: number): void {
  const before = app.session!.version;
  const gui = app.view().gui!;
  if (step % 5 === 4 && !gui.dialog) app.dispatch(input.menu);
  if (app.session!.version !== before) return;
  if (!gui.dialog) {
    const actionable = gui.rows.flatMap((r, row) => r.tiles.map((t, slot) => ({ t, row, slot }))).filter((x) => x.t.actionable);
    const pick = actionable[(step * 7) % Math.max(1, actionable.length)];
    if (pick) app.dispatch(input.focusTile(pick.row, pick.slot));
  }
  app.dispatch(input.confirm);
  for (let n = 0; n < step % 3; n++) app.dispatch(input.next);
  for (let i = 0; i < 4 && app.session!.version === before; i++) app.dispatch(input.confirm);
  if (app.session!.version === before) {
    // Nothing applied through the card popup: fall back to the full list.
    app.dispatch(input.cancel);
    app.dispatch(input.cancel);
    app.dispatch(input.allActions);
    app.dispatch(input.confirm);
  }
}

describe("GUI match (commercial-style controls)", () => {
  it("plays whole matches with GUI input only", () => {
    for (const seed of [5, 17]) {
      const app = startGui(seed);
      let humanSteps = 0;
      for (let frame = 0; frame < 40000 && app.currentScreen === "match"; frame++) {
        if (!humanTurn(app)) {
          app.tick();
          continue;
        }
        playOneStep(app, humanSteps++);
      }
      expect(app.currentScreen).toBe("result");
      expect(humanSteps).toBeGreaterThan(10);
    }
  });

  it("lists every legal human action in the △ list", () => {
    const app = startGui(9);
    let checked = 0;
    for (let i = 0; i < 400 && app.currentScreen === "match"; i++) {
      if (!humanTurn(app)) {
        app.tick();
        continue;
      }
      const options = app.session!.humanOptions();
      app.dispatch(input.allActions);
      const view = app.view().gui!;
      expect(view.list?.title).toContain(`/${options.length}`);
      checked++;
      app.dispatch(input.confirm);
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("enters targeting for an attack and applies it on the chosen defender", () => {
    let found = false;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const app = startGui(seed);
      for (let i = 0; i < 6000 && app.currentScreen === "match" && !found; i++) {
        if (!humanTurn(app)) {
          app.tick();
          continue;
        }
        const options = app.session!.humanOptions();
        const battles = options.filter((o) => o.action.type === "battle");
        const attackers = new Set(battles.map((o) => (o.action as { attackerInstanceId: string }).attackerInstanceId));
        const attacker = [...attackers].find(
          (id) => battles.filter((o) => (o.action as { attackerInstanceId: string }).attackerInstanceId === id).length > 1,
        );
        if (!attacker) {
          playOneStep(app, i);
          continue;
        }
        // Tap the attacker, choose the attack verb, then the second target.
        const gui = app.view().gui!;
        const row = gui.rows.findIndex((r) => r.tiles.some((t) => t.instanceId === attacker));
        const slot = gui.rows[row]!.tiles.findIndex((t) => t.instanceId === attacker);
        app.dispatch(input.focusTile(row, slot, true));
        const popup = app.view().gui!.popup!;
        const attackRow = popup.rows.findIndex((r) => r.text.startsWith("アタック"));
        expect(attackRow).toBeGreaterThanOrEqual(0);
        app.dispatch(input.select(attackRow, true));
        const targeting = app.view().gui!;
        expect(targeting.footer).toContain("アタックする相手");
        const targets = targeting.rows.flatMap((r) => r.tiles.filter((t) => t.targetable));
        expect(targets.length).toBeGreaterThan(1);
        expect(targeting.rows.flatMap((r) => r.tiles).some((t) => t.dimmed)).toBe(true);
        const version = app.session!.version;
        app.dispatch(input.next);
        app.dispatch(input.confirm);
        if (app.view().gui?.list) app.dispatch(input.confirm);
        expect(app.session!.version).toBeGreaterThan(version);
        found = true;
      }
      if (found) break;
    }
    expect(found).toBe(true);
  });

  it("asks a unit that entered the battle area in a popup, and a tap on a lit enemy attacks it", () => {
    let attacked = false;
    let passed = false;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const app = startGui(seed);
      for (let i = 0; i < 6000 && app.currentScreen === "match" && !(attacked && passed); i++) {
        if (!humanTurn(app)) {
          app.tick();
          continue;
        }
        const state = app.session!.state;
        const options = app.session!.humanOptions();
        const entering = state.pendingBattleEntry?.playerId === "player1" ? state.pendingBattleEntry.instanceId : null;
        const battles = options.filter((o) => o.action.type === "battle");
        if (!entering || battles.length === 0) {
          playOneStep(app, i);
          continue;
        }
        const gui = app.view().gui!;
        expect(gui.battleEntry).toBe(true);
        const rows = gui.popup!.rows.map((r) => r.text);
        expect(rows[0]).toMatch(/^アタック/);
        expect(rows[rows.length - 1]).toBe("何もしない");
        if (options.some((o) => o.action.type === "strike")) expect(rows).toContain("ストライク");
        const version = app.session!.version;
        if (!attacked) {
          const defender = (battles[0]!.action as { defenderInstanceId: string }).defenderInstanceId;
          const row = gui.rows.findIndex((r) => r.tiles.some((t) => t.instanceId === defender));
          const slot = gui.rows[row]!.tiles.findIndex((t) => t.instanceId === defender);
          // Hovering the defender shows it and keeps the popup open.
          app.dispatch(input.focusTile(row, slot, false));
          expect(app.view().gui!.battleEntry).toBe(true);
          expect(app.view().gui!.detailLines.some((l) => l.text.includes(app.session!.state.definitions[gui.rows[row]!.tiles[slot]!.cardId]!.name))).toBe(true);
          const session = app.session!;
          const chosen: string[] = [];
          const choose = session.chooseHuman.bind(session);
          session.chooseHuman = (index) => {
            const action = session.humanOptions()[index]!.action as { type: string; defenderInstanceId?: string };
            chosen.push(`${action.type}:${action.defenderInstanceId}`);
            return choose(index);
          };
          app.dispatch(input.focusTile(row, slot, true));
          if (app.view().gui?.list) app.dispatch(input.confirm);
          session.chooseHuman = choose;
          expect(session.version).toBeGreaterThan(version);
          expect(chosen).toEqual([`battle:${defender}`]);
          attacked = true;
        } else {
          app.dispatch(input.select(rows.length - 1, true));
          expect(app.session!.version).toBeGreaterThan(version);
          expect(app.session!.state.pendingBattleEntry?.instanceId).not.toBe(entering);
          passed = true;
        }
      }
      if (attacked && passed) break;
    }
    expect(attacked && passed).toBe(true);
  });

  it("asks the start phase's steps in a popup when assist leaves them to the player", () => {
    const app = startGui(3);
    app.updateSettings({ autoStart: false });
    let steps = 0;
    for (let i = 0; i < 6000 && app.currentScreen === "match" && steps < 3; i++) {
      const state = app.session!.state;
      if (!humanTurn(app) || state.phase !== "start" || state.activePlayer !== "player1" || app.view().gui!.dialog) {
        if (humanTurn(app)) playOneStep(app, i);
        else app.tick();
        continue;
      }
      const gui = app.view().gui!;
      expect(gui.startPhase).toBe(true);
      expect(gui.popup!.title).toBe("スタートフェイズ");
      const labels = app.session!.humanOptions().filter((o) => o.action.type !== "end_phase").map((o) => o.label);
      expect(gui.popup!.rows.map((r) => r.text).slice(0, labels.length).sort()).toEqual([...labels].sort());
      const version = app.session!.version;
      app.dispatch(input.select(0, true));
      expect(app.session!.version).toBeGreaterThan(version);
      steps++;
    }
    expect(steps).toBeGreaterThanOrEqual(3);
  });

  // 2026-11-16「スタートフェイズで選択肢がある時にウインドウが開かないことがある」: 前のターンを「ターン終了」で終えると、
  // そのターンの印（endTurnOn）が次の自分のターンまで残り、スタートフェイズのポップアップが開かなかった。
  it("opens the start-phase popup on the turn after one ended with the end-turn button", () => {
    const app = startGui(3);
    app.updateSettings({ autoStart: false });
    let checked = 0;
    let ended = false;
    for (let i = 0; i < 8000 && app.currentScreen === "match" && checked < 3; i++) {
      const state = app.session!.state;
      if (!humanTurn(app)) {
        app.tick();
        continue;
      }
      if (state.phase === "start" && state.activePlayer === "player1" && !app.view().gui!.dialog) {
        if (ended) {
          const gui = app.view().gui!;
          expect(gui.popup?.title).toBe("スタートフェイズ");
          checked++;
          ended = false;
        }
        playOneStep(app, i);
        continue;
      }
      if (state.phase === "rush" && state.activePlayer === "player1" && !app.view().gui!.dialog) {
        app.endTurn();
        ended = true;
        for (let n = 0; n < 200 && humanTurn(app) && app.endingTurn; n++) app.tick();
        if (humanTurn(app) && app.session!.state.activePlayer === "player1") ended = false; // stopped on a choice
        if (humanTurn(app)) playOneStep(app, i);
        continue;
      }
      playOneStep(app, i);
    }
    expect(checked).toBeGreaterThanOrEqual(3);
  });

  it("scrolls the open log back to older lines and back to the newest", () => {
    const app = startGui(5);
    // Play until the log no longer fits the panel.
    for (let i = 0; i < 4000 && app.currentScreen === "match" && app.session!.log.length < 80; i++) {
      if (!humanTurn(app)) app.tick();
      else playOneStep(app, i);
    }
    expect(app.session!.log.length).toBeGreaterThanOrEqual(80);
    while (app.view().gui!.dialog) app.dispatch(input.toggleLog); // peek past a pending window
    if (!app.view().gui!.logShown) app.dispatch(input.toggleLog);
    const gui = () => app.view().gui!;
    expect(gui().logShown).toBe(true);
    const newest = gui().detailLines.map((l) => l.text);
    expect(newest[0]).toMatch(/^── ログ ▲\d+行 ──$/);
    expect(app.scrollLog(-1)).toBe(false); // already at the newest
    expect(app.scrollLog(5)).toBe(true);
    const older = gui().detailLines.map((l) => l.text);
    expect(older[0]).toMatch(/▼5行/);
    // The lines move down by 5: the old top lines now sit 5 lines lower.
    expect(older.slice(6)).toEqual(newest.slice(1, newest.length - 5));
    // Far back stops at the first line; reopening the log starts at the newest again.
    app.scrollLog(100000);
    expect(gui().detailLines[0]!.text).not.toMatch(/▲/);
    app.dispatch(input.toggleLog);
    app.dispatch(input.toggleLog);
    expect(gui().detailLines.map((l) => l.text)).toEqual(newest);
  });

  it("opens a selection window for pending decisions and resolves it", () => {
    let seen = 0;
    for (const seed of [3, 11, 21]) {
      const app = startGui(seed);
      for (let i = 0; i < 8000 && app.currentScreen === "match" && seen < 3; i++) {
        if (!humanTurn(app)) {
          app.tick();
          continue;
        }
        const gui = app.view().gui!;
        if (gui.dialog) {
          seen++;
          expect(gui.dialog.titleLines.length).toBeGreaterThan(0);
          expect(gui.dialog.cards.length + gui.dialog.buttons.length).toBeGreaterThan(0);
          // L peeks at the board, × returns to the window.
          app.dispatch(input.toggleLog);
          expect(app.view().gui!.dialog).toBeUndefined();
          app.dispatch(input.cancel);
          expect(app.view().gui!.dialog).toBeDefined();
        }
        playOneStep(app, i);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("keeps everything inside the 480x272 screen", () => {
    const app = startGui(11);
    const within = (view: GuiView, r: { x: number; y: number; w: number; h: number }) => {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(-4);
      expect(r.x + r.w).toBeLessThanOrEqual(view.geometry.width);
      expect(r.y + r.h).toBeLessThanOrEqual(view.geometry.height);
    };
    for (let i = 0; i < 600 && app.currentScreen === "match"; i++) {
      if (!humanTurn(app)) {
        app.tick();
        continue;
      }
      app.dispatch(input.confirm);
      const gui = app.view().gui!;
      const g = gui.geometry;
      for (const row of gui.rows) {
        expect(row.tiles.length).toBeLessThanOrEqual(g.tilesPerRow);
        for (const tile of row.tiles) {
          within(gui, tile.rect);
          expect(tile.rect.x + tile.rect.w).toBeLessThanOrEqual(g.side.x);
          expect(measureText(tile.name, g.fontPx)).toBeLessThanOrEqual(tile.rect.w - 4);
        }
      }
      for (const line of gui.detailLines) {
        expect(line.rect.y + line.rect.h).toBeLessThanOrEqual(g.footer.y + 1);
        expect(measureText(line.text, g.fontPx)).toBeLessThanOrEqual(g.detailTextWidth);
      }
      for (const box of [gui.popup, gui.list]) if (box) [box.rect, ...box.rows.map((r) => r.rect)].forEach((r) => within(gui, r));
      if (gui.dialog) [gui.dialog.rect, ...gui.dialog.cards.map((c) => c.rect)].forEach((r) => within(gui, r));
      playOneStep(app, i);
    }
  });

  it("maps taps to tiles, popup rows and the end button", () => {
    const app = startGui(3);
    for (let i = 0; i < 200 && !(humanTurn(app) && !app.view().gui!.dialog); i++) {
      if (humanTurn(app)) playOneStep(app, i);
      else app.tick();
    }
    const gui = app.view().gui!;
    const handRow = gui.rows.length - 1;
    const tile = gui.rows[handRow]!.tiles[1]!;
    const event = hitTestGui(gui, { x: tile.rect.x + 2, y: tile.rect.y + 4 });
    expect(event).toEqual({ type: "focusTile", row: handRow, slot: 1, open: true });
    expect(hitTestGui(gui, { x: gui.endButton.rect.x + 2, y: gui.endButton.rect.y + 2 })).toEqual({ type: "menu" });
    app.dispatch(event!);
    const after = app.view().gui!;
    if (after.popup) {
      const r = after.popup.rows[0]!.rect;
      expect(hitTestGui(after, { x: r.x + 2, y: r.y + 2 })).toEqual({ type: "select", row: 0, confirm: true });
      expect(hitTestGui(after, { x: 1, y: 1 })).toEqual({ type: "cancel" });
    }
  });
});

describe("GuiMatch card art", () => {
  it("leaves room for the card image above the detail text", () => {
    const app = new AppController({ platform: testPlatform(), viewport: VITA, cpuDelayFrames: 0, seed: () => 3, gui: true, cardArt: true });
    app.dispatch(input.select(3, true));
    const gui = app.view().gui!;
    const art = gui.detailArt!;
    expect(art.cardId).not.toBe("");
    const d = gui.geometry.detail;
    expect(art.rect.x).toBeGreaterThanOrEqual(d.x);
    expect(art.rect.x + art.rect.w).toBeLessThanOrEqual(d.x + d.w);
    expect(art.rect.y + art.rect.h).toBeLessThanOrEqual(d.y + d.h);
    for (const line of gui.detailLines) {
      const beside = line.rect.x >= art.rect.x + art.rect.w;
      const below = line.rect.y >= art.rect.y + art.rect.h;
      expect(beside || below).toBe(true);
      expect(line.rect.y + line.rect.h).toBeLessThanOrEqual(d.y + d.h);
    }
  });
});

describe("GuiMatch card kind", () => {
  // 2026-12-13: the detail panel shows the kind as printed (Sユニット, SCユニット, Mビークル, オペレーション),
  // just above the categories, and first in the phone's whole-card view.
  const open = (viewport: { width: number; height: number }, cardId: string) => {
    const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 3, gui: true, cardArt: true, layouts: { match: computeWebGuiGeometry } });
    app.dispatch(input.select(3, true));
    app.inspectCard(cardId);
    return app.view().gui!;
  };
  for (const [cardId, kind] of [["RS-031", "Sユニット"], ["RS-045", "Mユニット"], ["RS-619", "SCユニット"], ["RM-024", "Mビークル"], ["BK-001", "オペレーション"], ["RS-076", "XLユニット"]] as const) {
    it(`${cardId}: ${kind}`, () => {
      const pc = open({ width: 1280, height: 720 }, cardId).detailLines.map((l) => l.text);
      const kindAt = pc.indexOf(`種類：${kind}`);
      expect(kindAt).toBeGreaterThan(0);
      expect(pc[kindAt + 1]).toMatch(/^カテゴリ：/);
      expect(pc).not.toContain(kind);
      expect(pc.some((t) => t.startsWith("サイズ："))).toBe(false);
      const phone = open({ width: 402, height: 874 }, cardId);
      const phoneLines = phone.detailLines.map((l) => l.text);
      expect(phoneLines[phoneLines.indexOf(`種類：${kind}`) + 1]).toMatch(/^カテゴリ：/);
      expect(phone.detailFull!.fields[0]).toBe(`種類：${kind}`);
    });
  }
});

describe("variantLabels", () => {
  it("drops the start the variants share so the differing part stays visible", () => {
    expect(
      variantLabels([
        "コマンドを支払って使う: ロボタックSM / ロボタック（種類:カテゴリ・捨札）",
        "コマンドを支払って使う: ロボタックSM / ロボタック（種類:カテゴリ・コマンド）",
      ]),
    ).toEqual(["（種類:カテゴリ・捨札）", "（種類:カテゴリ・コマンド）"]);
  });

  it("keeps full labels when nothing sensible is shared", () => {
    expect(variantLabels(["ドロー", "フェイズ終了"])).toEqual(["ドロー", "フェイズ終了"]);
  });
});

describe("dropCardName", () => {
  it("drops the card's own name", () => {
    expect(dropCardName("アタック: アバレッド → アバレッド", "アバレッド")).toBe("アタック → アバレッド");
    expect(dropCardName("コマンドを支払って使う: 芋長の芋ヨーカン（種類:カテゴリ）", "芋長の芋ヨーカン")).toBe("コマンドを支払って使う（種類:カテゴリ）");
  });

  it("keeps a longer name that starts with it", () => {
    expect(dropCardName("ラッシュ: アバレッドAM / アバレッド", "アバレッド")).toBe("ラッシュ: アバレッドAM / アバレッド");
  });
});

describe("morph order", () => {
  // A shared board (RK-146 デネブ rushed; two CPU morph units can react). The turn player orders them
  // (wiki p1827), so the human picks a CPU unit. Without a selection window the board looked frozen.
  it("asks the rusher which of the opponent's morph units goes first in the selection window", () => {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk146-morph-order.json", import.meta.url), "utf8")))!;
    app.startSharedMatch(payload);
    for (let i = 0; i < 5; i++) app.tick();
    const dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines[0]!.text).toContain("モーフの順番");
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(["XG5-052-41", "XG2-045-59"]);
    app.dispatch(input.confirm);
    for (let i = 0; i < 50; i++) app.tick();
    const session = app.session!;
    expect(session.state.pendingMorph).toBeUndefined();
    expect(session.humanOptions().some((o) => o.action.type === "end_phase")).toBe(true);
  });
});

describe("morph swap source", () => {
  // The same board with the seats swapped: the CPU rushes デネブ and the human's 電王CF morphs. While the human picks
  // the card to swap in, the board and the window show which field unit it replaces (2026-11-30 request).
  it("marks the unit the morph swaps out on the board (the window lists only the cards to pick)", () => {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-morph-swap-source.json", import.meta.url), "utf8")))!;
    app.startSharedMatch(payload);
    for (let i = 0; i < 30; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("morph_replacement");
    const gui = app.view().gui!;
    const marked = gui.rows.flatMap((r) => r.tiles.filter((t) => t.swapFrom).map((t) => `${r.zone}:${t.instanceId}`));
    expect(marked).toEqual(["battle:XG5-052-41"]);
    const dialog = gui.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("バトルエリアの「仮面ライダー電王CF」");
    // 2026-11-30: the window does not repeat the swap source (the board marks it); it lists only the cards to pick.
    expect(dialog.cards.map((c) => c.instanceId)).not.toContain("XG5-052-41");
    expect(dialog.cards[0]!.rect.x).toBe(dialog.rect.x + 4);
    // Picking still swaps: the first card goes in, the morph unit leaves the battle area.
    app.dispatch(input.confirm);
    for (let i = 0; i < 30; i++) app.tick();
    const battle = app.session!.state.players.player1.battle.map((c) => c.instanceId);
    expect(battle).not.toContain("XG5-052-41");
    // The next morph unit (W・LT) may react now; the mark follows it and never stays on the unit that left.
    const after = app.view().gui!.rows.flatMap((r) => r.tiles.filter((t) => t.swapFrom).map((t) => t.instanceId));
    expect(after).not.toContain("XG5-052-41");
    expect(after.length).toBeLessThanOrEqual(1);
  });
});

describe("rush with an extra command hold", () => {
  // A shared board: XG7-037 (ET, 「追加で自軍コマンドを1つホールドする」) in hand, power 3, and only unit cards
  // in the command zone. Commands are any cards there (atwiki/page-151), but only operations used to count as
  // the extra hold, so the rush was never offered.
  it("offers XG7-037's rush when the only spare commands are unit cards", () => {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg7-037-rush.json", import.meta.url), "utf8")))!;
    app.startSharedMatch(payload);
    const rushes = app.session!.humanOptions().filter((o) => o.action.type === "initiate_command_payment" && o.action.sourceInstanceId === "XG7-037-1");
    expect(rushes.length).toBeGreaterThan(0);
  });
});

describe("forced choice whose every target is behind Mirror World", () => {
  // User report 2026-12-08 (share awbi4unh) 「CPUエラー」: XG2-071 ディエンド's forced destroy could only pick RK-119 ギガゼール, stacked
  // on the enemy's RK-016 ミラーワールド, and the CPU had no released command to hold. The only legal move was skip_effect_choice,
  // which the engine refused as not_optional, so the CPU showed 「CPUエラー: CPU が行動できません」 and the match froze.
  it("lets the CPU end the choice without picking and play on", () => {
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg2-071-mirror-world.json", import.meta.url), "utf8")))!);
    const session = app.session!;
    expect(session.state.pendingEffectChoice?.effectId).toBe("xg2_071_destroy");
    const first = session.cpuStep();
    expect(first).toMatchObject({ ok: true });
    expect(session.state.pendingEffectChoice).toBeUndefined();
    expect(session.state.players.player1.battle.map((c) => c.instanceId)).toContain("RK-119-4");
    for (let i = 0; i < 40 && session.turnOwner() === "cpu" && !session.over; i++) expect(session.cpuStep()).toMatchObject({ ok: true });
  });
});

describe("battle phase that cannot end yet", () => {
  // RS-022 アースの力「すべてのユニットは可能なら毎ターンバトルエリアに出る」: ホールドして出せるなら出す義務がある（公式 FAQ1 RS-022）。
  // エンジンは出すまで end_phase を出さないので、以前は終了ボタンが効かず、理由も出ず止まって見えた。
  // CPU 同士（Lv1）で アバレンジャー 対 青のナイン B を seed 1 で進めると、472 手目でこの局面になる。
  function earthForceBoard() {
    let state = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "blue-nine-b", seed: 1 });
    for (let step = 0; step < 472; step++) {
      const actor = testEngine.isCpuTurn(state, "player2") ? "player2" : testEngine.getActionPlayerId(state);
      const action = testEngine.pickCpuAction(state, actor, 1) ?? testEngine.pickCpuFallbackAction(state, actor)!;
      const result = testEngine.applyAction(state, action);
      state = (result.ok ? result : testEngine.applyAction(state, testEngine.pickCpuFallbackAction(state, actor)!)).state!;
    }
    return state;
  }

  it("says which units must enter, and R offers their entry instead of the full menu", () => {
    const app = startGui(5);
    const session = app.session!;
    session.state = earthForceBoard();
    session.version++;
    const types = session.humanOptions().map((o) => o.action.type);
    expect(session.state.phase).toBe("battle");
    expect(types).not.toContain("end_phase");
    expect(types).toContain("initiate_command_payment");
    const gui = app.view().gui!;
    expect(gui.footer).toContain("出すまで終われません");
    expect(gui.footer).toContain("爆竜ティラノサウルス");
    expect(gui.endButton.enabled).toBe(true);
    app.dispatch(input.menu);
    const popup = app.view().gui!.popup!;
    expect(popup.title).toContain("バトルエリアに出す");
    expect(app.view().gui!.toast).toContain("可能ならバトルエリアに出る");
  });
});

describe("cards an effect shows", () => {
  it("opens a reveal window for a new lastReveal and holds the CPU until it is closed", () => {
    const app = startGui(5);
    const session = app.session!;
    const card = session.state.players.player2.deck[0]!;
    session.state = {
      ...session.state,
      lastReveal: { seq: 1, playerId: "player2", ownerId: "player2", effectLabel: "潜行捜索", from: "deck_top", cards: [{ instanceId: card.instanceId, cardId: card.cardId, destination: "hand" }] },
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines[0]!.text).toContain("CPUが山札の上から1枚オモテにした");
    expect(dialog.cards.map((c) => c.caption)).toEqual(["手札へ"]);
    expect(dialog.cards[0]!.kind).not.toBe("hidden");
    const version = session.version;
    for (let i = 0; i < 20; i++) app.tick();
    expect(session.version).toBe(version);
    app.dispatch(input.confirm);
    expect(app.view().gui!.dialog?.buttons.map((b) => b.text)).not.toEqual(["閉じる"]);
  });

  it("shows each reveal one move made in turn (both decks: engine lastReveal.earlier), then the board", () => {
    // ユーザー報告 2026-11-20「山札の上を見る効果で、見たカードが何か確認できずに処理が進んでしまう」: 公開が 2 回あった操作で、
    // 最後の 1 回しか窓が開かなかった。
    const app = startGui(5);
    const session = app.session!;
    const mine = session.state.players.player1.deck[0]!;
    const theirs = session.state.players.player2.deck[0]!;
    const notice = (seq: number, playerId: "player1" | "player2", card: typeof mine, label: string) => ({
      seq,
      playerId,
      ownerId: playerId,
      effectLabel: label,
      from: "deck_top" as const,
      cards: [{ instanceId: card.instanceId, cardId: card.cardId, destination: "deck_bottom" as const }],
    });
    session.state = { ...session.state, lastReveal: { ...notice(2, "player2", theirs, "墨攻撃"), earlier: [notice(1, "player1", mine, "炎神剣")] } };
    session.version++;
    let dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("あなたが山札の上から1枚オモテにした（炎神剣）");
    expect(dialog.cards.map((c) => c.note)).toEqual(["山札の下へ"]);
    app.dispatch(input.confirm);
    dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("CPUが山札の上から1枚オモテにした（墨攻撃）");
    app.dispatch(input.confirm);
    expect(app.view().gui!.dialog?.buttons.map((b) => b.text)).not.toEqual(["閉じる"]);
    // 見せた公開は、次の操作で earlier に残っていても、もう開かない。
    session.state = { ...session.state, lastReveal: { ...notice(3, "player1", mine, "スクランブル"), earlier: [notice(1, "player1", mine, "炎神剣"), notice(2, "player2", theirs, "墨攻撃")] } };
    session.version++;
    app.dispatch(input.next); // a board move redraws (the controller caches its view between inputs)
    expect(app.view().gui!.dialog!.titleLines.map((l) => l.text).join("")).toContain("（スクランブル）");
    app.dispatch(input.confirm);
    expect(app.view().gui!.dialog?.buttons.map((b) => b.text)).not.toEqual(["閉じる"]);
  });

  it("captions pickable deck cards 「選択可能」 and the look-only ones next to them 「対象外」 (RS-186 プロバイダーベース)", () => {
    const app = startGui(5);
    const session = app.session!;
    const deck = session.state.players.player1.deck.map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "purobaidabesu_deck_top",
        sourceCardId: "RS-186",
        kind: "select_unit",
        validInstanceIds: deck.slice(0, 2),
        selectedInstanceIds: [],
        selectCount: 5,
        optional: true,
        deckLookInstanceIds: deck,
      },
    };
    session.version++;
    const cards = app.view().gui!.dialog!.cards;
    expect(cards.slice(0, 2).map((c) => c.caption)).toEqual(["選択可能", "選択可能"]);
    expect(cards.slice(2).length).toBeGreaterThan(0);
    expect(cards.slice(2).every((c) => c.caption === "対象外" && c.note === "対象外")).toBe(true);
  });

  it("shows the deck card a choice is looking at (RM-017 オメデトロフィー)", () => {
    const app = startGui(5);
    const session = app.session!;
    const top = session.state.players.player1.deck[0]!;
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "rm017_omedetrophy",
        sourceCardId: "RM-017",
        kind: "confirm",
        validInstanceIds: ["deck_top", "deck_bottom"],
        selectCount: 1,
        optional: false,
        rm1Meta: { topInstanceId: top.instanceId },
      } as never,
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => [c.instanceId, c.caption])).toEqual([[top.instanceId, "選択対象"]]);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 山札の上", "選ぶ: 山札の下"]);
    // Picking the card itself does nothing; the buttons still answer the choice.
    app.dispatch(input.confirm);
    expect(session.state.pendingEffectChoice?.effectId).toBe("rm017_omedetrophy");
  });

  it("shows face-down power face down in XG5-068 ナイトサバイブ's power window, and picking one still discards it", () => {
    // 2026-12-08 report (share vCTrqXAf): ウラ向きのパワーが表向きで選べた。ウラ向きのカードはウラ向きのまま選ぶ。
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg5-068-knight-survive.json", import.meta.url), "utf8")))!);
    const session = app.session!;
    expect(session.state.pendingEffectChoice?.effectId).toBe("xg5_068_survive_power");
    const power = session.state.players.player1.power;
    const down = power.filter((c) => c.faceDown).map((c) => c.instanceId);
    expect(down.length).toBe(2);
    const dialog = app.view().gui!.dialog!;
    const byId = new Map(dialog.cards.map((c) => [c.instanceId, c]));
    for (const card of power) {
      const tile = byId.get(card.instanceId)!;
      expect(tile.kind === "hidden").toBe(!!card.faceDown);
      if (card.faceDown) expect(tile.name).toBe("");
    }
    // The detail pane of a focused face-down card shows nothing either.
    const index = dialog.cards.findIndex((c) => c.instanceId === down[0]);
    app.dispatch(input.select(index, false));
    const art = app.view().gui!.detailArt;
    expect(!art || art.hidden).toBe(true);
    expect(app.view().gui!.detailFull).toBeUndefined();
    const damage = session.state.players.player1.damage;
    app.dispatch(input.select(index, true));
    expect(session.state.pendingEffectChoice?.effectId).not.toBe("xg5_068_survive_power");
    expect(session.state.players.player1.power.some((c) => c.instanceId === down[0])).toBe(false);
    expect(session.state.players.player1.discard.some((c) => c.instanceId === down[0])).toBe(true);
    expect(session.state.players.player1.damage).toBe(damage - 1);
  });

  it("draws every face-down card as a card back, whatever zone and whoever looks (power, stacked, resident)", () => {
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg5-068-knight-survive.json", import.meta.url), "utf8")))!);
    const state = app.session!.state;
    const fit = { maxWidthPx: 60, fontPx: 12 };
    for (const card of [...state.players.player1.power, ...state.players.player2.power]) {
      for (const player of ["player1", "player2"] as const) {
        for (const zone of ["power", "operation", "operation:stack", "battle:stack"]) {
          const tile = cardTile(testEngine, state, player, zone, card, fit);
          expect(tile.kind === "hidden").toBe(!!card.faceDown);
          if (card.faceDown) expect(tile.name).toBe("");
        }
      }
    }
  });

  it("says whose deck the card is from in XG2-048 レーダーアイ's top/bottom windows, and both windows resolve", () => {
    // 2026-12-02 report (share B8XoKkGb): お互いの山札の上を順に上か下か選ぶ窓で、どちらの山札のカードかわからなかった。
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg2-048-radar-eye.json", import.meta.url), "utf8")))!);
    const session = app.session!;
    const radar = session.state.players.player1.rush.find((c) => c.cardId === "XG2-048")!;
    const myTop = session.state.players.player1.deck[0]!;
    const enemyTop = session.state.players.player2.deck[0]!;
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        sourceInstanceId: radar.instanceId,
        sourceCardId: "XG2-048",
        effectId: "xg2_048_radar_place",
        kind: "select_unit",
        validInstanceIds: ["deck_top", "deck_bottom"],
        selectCount: 1,
        optional: false,
        xg2Meta: { owner: "player1", rest: ["player2"] },
        viewedInstanceIds: [myTop.instanceId],
      } as never,
    };
    session.version++;
    let dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("（自軍山札の上のカード）");
    expect(dialog.cards.map((c) => [c.instanceId, c.caption])).toEqual([[myTop.instanceId, "選択対象"]]);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 自軍山札の上に戻す", "選ぶ: 自軍山札の下に戻す"]);
    // 自軍の分は上に戻す → 敵軍山札の上のカードの窓が開く。
    pressDialogButton(app, "自軍山札の上に戻す");
    expect(session.state.pendingEffectChoice?.effectId).toBe("xg2_048_radar_place");
    expect(session.state.players.player1.deck[0]!.instanceId).toBe(myTop.instanceId);
    dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("（敵軍山札の上のカード）");
    expect(dialog.cards.map((c) => c.instanceId)).toEqual([enemyTop.instanceId]);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 敵軍山札の上に戻す", "選ぶ: 敵軍山札の下に戻す"]);
    pressDialogButton(app, "敵軍山札の下に戻す");
    expect(session.state.pendingEffectChoice).toBeUndefined();
    const enemyDeck = session.state.players.player2.deck;
    expect(enemyDeck[enemyDeck.length - 1]!.instanceId).toBe(enemyTop.instanceId);
  });

  it("names the enemy deck in other windows that show its cards (XG2-048 横展開: RK-270, XG1-094, XG3-043, RS-387)", () => {
    const base = { ...startGui(5).session!.state, activePlayer: "player1" as const };
    const enemyTop = base.players.player2.deck[0]!;
    // A new match per window (the controller keeps its view until an input changes it).
    const open = (choice: object) => {
      const app = startGui(5);
      const session = app.session!;
      session.state = { ...base, pendingEffectChoice: { playerId: "player1", phasePlayerId: "player1", selectCount: 1, optional: false, ...choice } as never };
      session.version++;
      return app.view().gui!.dialog!;
    };
    const title = (d: { titleLines: { text: string }[] }) => d.titleLines.map((l) => l.text).join("");
    // RK-270 チャップ【偵察】: 敵軍山札の上を上か下か。
    let dialog = open({ effectId: "rk270_scout_place", sourceCardId: "RK-270", kind: "confirm", validInstanceIds: ["deck_top", "deck_bottom"], rk13Meta: { target: enemyTop.instanceId } });
    expect(title(dialog)).toContain("（敵軍山札の上のカード）");
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 敵軍山札の上に戻す", "選ぶ: 敵軍山札の下に戻す"]);
    // XG1-094 テントウスピアー: 敵軍山札の上に戻すか、持ち主（敵軍）のコマンドゾーンにホールド状態で置く。
    dialog = open({ effectId: "xg1_094_tentou_spear_place", sourceCardId: "XG1-094", kind: "confirm", validInstanceIds: ["deck_top", "command"], xg1Meta: { target: enemyTop.instanceId } });
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 敵軍山札の上に戻す", "選ぶ: 敵軍コマンドゾーンにホールド状態で置く"]);
    // XG3-043 ライダーマン: オモテにした敵軍山札の上5枚から選ぶ。
    const enemyFive = base.players.player2.deck.slice(0, 5).map((c) => c.instanceId);
    dialog = open({ effectId: "xg3043_pluton", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: enemyFive });
    expect(title(dialog)).toContain("（敵軍山札のカード）");
    // オモテにした敵軍山札のカードはオモテで描く（2026-12-20 RS-293 ウォンタイガーの報告の横展開）。
    expect(dialog.cards.length).toBeGreaterThan(0);
    expect(dialog.cards.every((c) => c.kind !== "hidden")).toBe(true);
    // 自軍山札から選ぶ窓（「自軍山札を見て…」）には付けない。
    const ownTwo = base.players.player1.deck.slice(0, 2).map((c) => c.instanceId);
    dialog = open({ effectId: "xg3043_pluton", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: ownTwo });
    expect(title(dialog)).not.toContain("山札のカード）");
    // RS-387: 自軍と敵軍のカードが1つの順番の窓に並ぶ → 題とカードの下で分かる。
    const mixed = [base.players.player1.deck.at(-1)!.instanceId, base.players.player2.deck.at(-1)!.instanceId];
    dialog = open({ effectId: "deck_bottom_order", sourceCardId: "RS-387", kind: "select_unit", validInstanceIds: mixed, selectedInstanceIds: [], selectCount: 2, deckOrderMeta: { ids: mixed, undos: 0, to: "bottom" } });
    expect(title(dialog)).toContain("（自軍・敵軍の山札のカード）");
    expect(dialog.cards.map((c) => c.caption)).toEqual(["自山札", "敵山札"]);
    expect(dialog.cards.map((c) => c.kind === "hidden")).toEqual([false, false]);
    // 長い題は「…」で切らず、折り返す（2026-12-02）。
    expect(title(dialog)).toContain("（最後の番号が一番下）");
    expect(dialog.titleLines.some((l) => l.text.endsWith("…"))).toBe(false);
    // 敵軍だけの順番の窓（XG4-066 水中魚雷）。
    const enemyBottom = base.players.player2.deck.slice(-3).map((c) => c.instanceId);
    dialog = open({ effectId: "deck_bottom_order", sourceCardId: "XG4-066", kind: "select_unit", validInstanceIds: enemyBottom, selectedInstanceIds: [], selectCount: 3, deckOrderMeta: { ids: enemyBottom, undos: 0, to: "bottom" } });
    expect(title(dialog)).toContain("（敵軍山札のカード）");
    expect(dialog.cards.every((c) => c.caption === "選択対象")).toBe(true);
    expect(dialog.cards.every((c) => c.kind !== "hidden" && c.name !== "")).toBe(true);
  });

  it("draws deck cards a window offers or shows face up to the human, from either deck (2026-12-20 RS-293 横展開: 山札を見るすべての窓)", () => {
    const base = { ...startGui(5).session!.state, activePlayer: "player1" as const };
    const enemy = base.players.player2.deck.slice(0, 3).map((c) => c.instanceId);
    const own = base.players.player1.deck.slice(0, 2).map((c) => c.instanceId);
    const open = (choice: object, state = base) => {
      const app = startGui(5);
      const session = app.session!;
      session.state = { ...state, pendingEffectChoice: { playerId: "player1", phasePlayerId: "player1", selectCount: 1, optional: true, ...choice } as never };
      session.version++;
      return app.view().gui!.dialog!;
    };
    const faces = (d: { cards: { instanceId?: string; kind: string; name: string }[] }, ids: string[]) =>
      ids.map((id) => d.cards.find((c) => c.instanceId === id)).map((c) => (c ? (c.kind === "hidden" ? "back" : "face") : "absent"));
    // 敵軍山札から選ぶ（「敵軍山札を見て…を選び」）。
    expect(faces(open({ effectId: "xg3043_pluton", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: enemy.slice(0, 2), viewedInstanceIds: enemy }), enemy)).toEqual(["face", "face", "face"]);
    // 敵軍山札を見るだけ（選べるカードがない窓、山札全部を見る窓）。
    expect(faces(open({ effectId: "probe_look", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: [], viewedInstanceIds: enemy }), enemy)).toEqual(["face", "face", "face"]);
    expect(faces(open({ effectId: "probe_deck_look", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: [], deckLookInstanceIds: enemy }), enemy)).toEqual(["face", "face", "face"]);
    // 付加情報（…Meta）で見ている敵軍山札の上（RK-270 チャップ【偵察】）。
    expect(faces(open({ effectId: "rk270_scout_place", sourceCardId: "RK-270", kind: "confirm", validInstanceIds: ["deck_top", "deck_bottom"], rk13Meta: { target: enemy[0] } }), [enemy[0]!])).toEqual(["face"]);
    // 自軍山札から選ぶ窓はこれまでどおりオモテ。
    expect(faces(open({ effectId: "xg3043_pluton", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: own }), own)).toEqual(["face", "face"]);
    // ウラ向きのカードはウラのまま。
    const p2 = base.players.player2;
    const faceDownTop = { ...base, players: { ...base.players, player2: { ...p2, deck: [{ ...p2.deck[0]!, faceDown: true }, ...p2.deck.slice(1)] } } };
    expect(faces(open({ effectId: "xg3043_pluton", sourceCardId: "XG3-043", kind: "select_unit", validInstanceIds: enemy.slice(0, 2) }, faceDownTop), enemy.slice(0, 2))).toEqual(["back", "face"]);
    // 「オモテにしてもよい」に答える前は、山札のカードを見せない。
    const gate = open({ effectId: "daihoukou_reveal", sourceCardId: "RS-293", kind: "confirm", validInstanceIds: ["accept"], revealGate: true, viewedInstanceIds: enemy });
    expect(gate.cards.filter((c) => enemy.includes(c.instanceId!) && c.kind !== "hidden")).toEqual([]);
  });

  /** RS-580 の束を選ぶ窓（自分の山札4枚を束1 = 1・3枚目、束2 = 2・4枚目に分けたところ）。 */
  function openHungerPiles(app: AppController): [string[], string[]] {
    const session = app.session!;
    const base = { ...session.state, activePlayer: "player1" as const };
    const four = base.players.player1.deck.slice(0, 4);
    const deck = four.map((c) => c.instanceId);
    const piles: [string[], string[]] = [[deck[0]!, deck[2]!], [deck[1]!, deck[3]!]];
    session.state = {
      ...base,
      players: { ...base.players, player1: { ...base.players.player1, deck: four } },
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "rs580_hunger_pile",
        sourceCardId: "RS-580",
        kind: "pick_effect_branch",
        validInstanceIds: ["pile_1", "pile_2"],
        viewedInstanceIds: [...piles[0], ...piles[1]],
        deckPiles: piles,
        selectCount: 1,
        optional: false,
      } as never,
    };
    session.version++;
    return piles;
  }

  it("RS-580【全てを飲み込む飢餓】: each pile is one face-down card, a tap shows its cards like a pile zone, and a button per pile picks (2026-12-17)", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 800 }, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true });
    app.dispatch(input.select(3, true));
    const session = app.session!;
    const piles = openHungerPiles(app);
    const cardIdOf = (id: string) => session.state.players.player1.deck.find((c) => c.instanceId === id)!.cardId;
    let dialog = app.view().gui!.dialog!;
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 束1（2枚）を山札にする", "選ぶ: 束2（2枚）を山札にする"]);
    // 裏向きのカード2枚（束1・束2）だけが並び、中身はまだ見えない。
    expect(dialog.cards.map((c) => [c.label, c.kind, c.pile?.index])).toEqual([["束1 2枚", "hidden", 0], ["束2 2枚", "hidden", 1]]);
    expect(dialog.pileView).toBeUndefined();
    // 束2をタップすると、束2の中身が一覧で出る（窓のカードは2枚のまま）。
    app.dispatch(input.select(1, true));
    dialog = app.view().gui!.dialog!;
    expect(dialog.cards).toHaveLength(2);
    expect(dialog.cards[1]!.pile).toEqual({ index: 1, open: true });
    expect(dialog.pileView).toMatchObject({ index: 1, title: "束2（2枚）の中身", cardIds: piles[1].map(cardIdOf), anchor: dialog.cards[1]!.rect });
    // 束1をタップすると束1に切り替わり、もう一度タップすると閉じる。
    app.dispatch(input.select(0, true));
    expect(app.view().gui!.dialog!.pileView).toMatchObject({ index: 0, cardIds: piles[0].map(cardIdOf) });
    app.dispatch(input.select(0, true));
    expect(app.view().gui!.dialog!.pileView).toBeUndefined();
    // ボタンで束を選ぶ。自分が選んだら、次は相手が自分の山札の束を選ぶ。
    pressDialogButton(app, "束2（2枚）を山札にする");
    expect(session.state.pendingEffectChoice?.playerId).toBe("player2");
    expect(session.state.players.player1.deck.map((c) => c.instanceId).sort()).toEqual([...piles[1]].sort());
  });

  it("RS-580: a shell without card art (Vita) shows the tapped pile's cards in the window after the two piles", () => {
    const app = startGui(5);
    const piles = openHungerPiles(app);
    let dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.label)).toEqual(["束1 2枚", "束2 2枚"]);
    app.dispatch(input.select(0, true));
    dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.label)).toEqual(["束1 2枚", "束2 2枚", "束1", "束1"]);
    expect(dialog.cards.slice(2).map((c) => c.instanceId)).toEqual(piles[0]);
    expect(dialog.cards.slice(2).every((c) => c.kind !== "hidden")).toBe(true);
    pressDialogButton(app, "束1（2枚）を山札にする");
    expect(app.session!.state.players.player1.deck.map((c) => c.instanceId).sort()).toEqual([...piles[0]].sort());
  });

  it("says in the selection window what an optional effect does (XG3-046 撃破されたとき)", () => {
    for (const viewport of [VITA, { width: 390, height: 844 }]) {
      const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true });
      app.dispatch(input.select(3, true));
      const session = app.session!;
      session.state = {
        ...session.state,
        activePlayer: "player2",
        pendingEffectChoice: {
          playerId: "player1",
          phasePlayerId: "player2",
          effectId: "xg3046_black_damage",
          sourceCardId: "XG3-046",
          kind: "confirm",
          validInstanceIds: ["accept"],
          optional: true,
        } as never,
      };
      session.version++;
      const dialog = app.view().gui!.dialog!;
      const text = dialog.titleLines.map((l) => l.text).join("");
      expect(text).toContain("※敵軍ターン中、これが撃破されて");
      // Only the effect asked about, not the card's other one.
      expect(text).not.toContain("キングストーンフラッシュ");
      expect(dialog.buttons.map((b) => b.text)).toEqual(["発動する", "発動しない"]);
      // The text sits above the buttons, inside the window.
      const last = dialog.titleLines[dialog.titleLines.length - 1]!;
      expect(last.rect.y + last.rect.h).toBeLessThanOrEqual(dialog.buttons[0]!.rect.y);
    }
  });

  it("opens a whole-deck search on the card that can be picked (XG3-061【キャストオフ】)", () => {
    const app = startGui(5);
    const session = app.session!;
    const deck = session.state.players.player1.deck.map((c) => c.instanceId);
    const pick = deck[deck.length - 1]!;
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "castoff_deck_rush",
        sourceCardId: "XG3-061",
        kind: "scry_keep_one",
        validInstanceIds: [pick],
        viewedInstanceIds: deck,
        selectCount: 1,
        optional: false,
        unitDestination: "rush",
      } as never,
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    // The deck cards shown only to look at come after it, not in front of it on the first page.
    expect(dialog.cards[0]).toMatchObject({ instanceId: pick, actionable: true, focused: true });
    expect(dialog.cards.slice(1).every((c) => !c.actionable)).toBe(true);
    const version = session.version;
    app.dispatch(input.confirm);
    expect(session.version).not.toBe(version);
  });

  it("shows the whole deck to look at even when nothing can be picked (XG1-076 ディケイドライバー, shared board bG3HJt8o; engine rules/deckLook.ts)", () => {
    const app = startGui(5);
    const session = app.session!;
    const deck = session.state.players.player1.deck.map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "deck_look",
        sourceCardId: "XG1-076",
        kind: "select_unit",
        validInstanceIds: [],
        deckLookInstanceIds: deck,
        selectCount: 1,
        optional: true,
      } as never,
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    expect(dialog).toBeTruthy();
    // The deck cards are there to look at (the window pages through them), none of them can be picked.
    expect(dialog.cards.length).toBeGreaterThan(0);
    expect(dialog.cards.every((c) => !c.actionable)).toBe(true);
    expect(JSON.stringify(dialog.titleLines)).toContain("山札を見る");
    expect(dialog.buttons.map((b) => b.text)).toEqual(["見終わる"]);
    const version = session.version;
    app.dispatch(input.cancel);
    app.dispatch(input.confirm);
    expect(session.version).not.toBe(version);
    expect(session.state.pendingEffectChoice).toBeFalsy();
  });

  // 2026-12-16 report 「RS-185 のカーナビックで相手の手札を確認できない」: the window showed the enemy hand face down (the counters
  // it offered) or not at all (no counter). engine rules/deckLook.ts handLookChoice opens a look-only window when nothing can be picked.
  function withEnemyHand(app: AppController, cards: { instanceId: string; cardId: string }[], choice: Record<string, unknown>): void {
    const session = app.session!;
    const p2 = session.state.players.player2;
    session.state = {
      ...session.state,
      activePlayer: "player1",
      phase: "rush",
      players: { ...session.state.players, player2: { ...p2, hand: cards } },
      pendingEffectChoice: { playerId: "player1", phasePlayerId: "player1", selectCount: 1, ...choice } as never,
    };
    session.version++;
  }

  it("shows the enemy hand face up when RS-185 カーナビック finds no counter (look-only window hand_look)", () => {
    const app = startGui(5);
    const hand = [
      { instanceId: "TST-OP-h1", cardId: "RS-186" },
      { instanceId: "TST-OP-h2", cardId: "RS-001" },
    ];
    withEnemyHand(app, hand, {
      effectId: "hand_look",
      sourceCardId: "RS-185",
      kind: "select_hand",
      validInstanceIds: [],
      viewedInstanceIds: hand.map((c) => c.instanceId),
      optional: true,
    });
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId).sort()).toEqual(["TST-OP-h1", "TST-OP-h2"]);
    expect(dialog.cards.every((c) => !c.actionable && c.kind !== "hidden")).toBe(true);
    expect(dialog.cards.every((c) => c.caption === "対象外")).toBe(true);
    expect(JSON.stringify(dialog.titleLines)).toContain("相手の手札を見る");
    expect(dialog.buttons.map((b) => b.text)).toEqual(["見終わる"]);
    const version = app.session!.version;
    app.dispatch(input.cancel);
    app.dispatch(input.confirm);
    expect(app.session!.version).not.toBe(version);
    expect(app.session!.state.pendingEffectChoice).toBeFalsy();
  });

  it("shows the counter RS-185 カーナビック can pick face up, and the rest of the enemy hand to look at", () => {
    const app = startGui(5);
    const hand = [
      { instanceId: "RS-184-x", cardId: "RS-184" },
      { instanceId: "RS-001-y", cardId: "RS-001" },
    ];
    withEnemyHand(app, hand, {
      effectId: "kanabiku_counter_to_damage",
      sourceCardId: "RS-185",
      kind: "select_hand",
      validInstanceIds: ["RS-184-x"],
      viewedInstanceIds: hand.map((c) => c.instanceId),
      optional: false,
    });
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(["RS-184-x", "RS-001-y"]);
    expect(dialog.cards[0]).toMatchObject({ actionable: true });
    expect(dialog.cards[1]).toMatchObject({ actionable: false, caption: "対象外" });
    expect(dialog.cards.every((c) => c.kind !== "hidden")).toBe(true);
  });

  it("shows the enemy hand cards RS-594 ガンパード picked and both players looked at face up when choosing the S unit", () => {
    const app = startGui(5);
    const hand = [
      { instanceId: "RS-001-s", cardId: "RS-001" },
      { instanceId: "RS-186-o", cardId: "RS-186" },
      { instanceId: "RS-184-x", cardId: "RS-184" },
    ];
    withEnemyHand(app, hand, {
      effectId: "rs594_gunpard_gun_place",
      sourceCardId: "RS-594",
      kind: "select_hand",
      validInstanceIds: ["RS-001-s"],
      viewedInstanceIds: ["RS-001-s", "RS-186-o"],
      optional: false,
    });
    const cards = app.view().gui!.dialog!.cards;
    expect(cards.map((c) => c.instanceId)).toEqual(["RS-001-s", "RS-186-o"]);
    expect(cards.every((c) => c.kind !== "hidden")).toBe(true);
  });

  it("keeps enemy hand cards picked without looking face down (RK-228 「相手の手札を見ないで1枚選んで」)", () => {
    const app = startGui(5);
    const hand = [
      { instanceId: "RS-184-x", cardId: "RS-184" },
      { instanceId: "RS-001-y", cardId: "RS-001" },
    ];
    withEnemyHand(app, hand, {
      effectId: "blind_pick_for_test",
      sourceCardId: "RK-228",
      kind: "select_hand",
      validInstanceIds: hand.map((c) => c.instanceId),
      optional: true,
    });
    const cards = app.view().gui!.dialog?.cards ?? [];
    expect(cards.length).toBe(2);
    expect(cards.every((c) => c.kind === "hidden")).toBe(true);
  });

  it("captions every card of a deck look with no target 「対象外」 (XG3-063 ドレイクMF【キャストオフ】, shared board PV34qCqV)", () => {
    // ドレイクMF's キャストオフ looks at the deck for 「仮面ライダードレイクRF」; this deck has none, so the window shows
    // the whole deck with only 「選ばない」. The cards were captioned 「選択対象」 and looked like they could all be picked.
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg3-063-deck-look.json", import.meta.url), "utf8")))!);
    const choice = app.session!.state.pendingEffectChoice!;
    expect(choice).toMatchObject({ effectId: "deck_look", sourceCardId: "XG3-063", validInstanceIds: [] });
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.length).toBeGreaterThan(0);
    expect(dialog.cards.every((c) => !c.actionable)).toBe(true);
    expect(dialog.cards.every((c) => c.caption === "対象外" && c.note === "対象外")).toBe(true);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["見終わる"]);
  });

  it("asks whether to use the 「－」 additional condition when power is already enough (XG3-063 キャストオフ → ドレイクRF, engine castoff_pay_mode)", () => {
    // 2026-11-29: with 7 power, ドレイクMF's キャストオフ always sent ドレイクMF to the power zone to rush ドレイクRF.
    const app = startGui(5);
    const session = app.session!;
    const p1 = session.state.players.player1;
    const rf = { instanceId: "XG3-064-rf", cardId: "XG3-064" };
    const mf = { instanceId: "XG3-063-mf", cardId: "XG3-063" };
    session.state = {
      ...session.state,
      activePlayer: "player1",
      phase: "rush",
      players: { ...session.state.players, player1: { ...p1, deck: [rf, ...p1.deck], rush: [...p1.rush, mf] } },
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "castoff_pay_mode",
        sourceCardId: "XG3-063",
        sourceInstanceId: mf.instanceId,
        kind: "confirm",
        validInstanceIds: ["zord_down", "pay_power"],
        selectedInstanceIds: [],
        optional: false,
        castoffMfInstanceId: mf.instanceId,
        castoffDeckInstanceId: rf.instanceId,
      },
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    const text = dialog.titleLines.map((l) => l.text).join("");
    expect(text).toContain("「仮面ライダードレイクRF」の追加条件を使うか");
    expect(text).toContain("パワーゾーンに送れば必要パワー0");
    const buttons = dialog.buttons.map((b) => b.text);
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain("追加条件を使う（必要パワー0）");
    expect(buttons[1]).toContain("追加条件を使わない");
  });

  it("asks whether to activate before showing the deck top (XG7-042【ライダー大戦の世界】, engine rules/revealGate.ts)", () => {
    const app = startGui(5);
    const session = app.session!;
    const top = session.state.players.player1.deck.slice(0, 5).map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "xg7042_rider_war",
        sourceCardId: "XG7-042",
        kind: "select_unit",
        validInstanceIds: top,
        selectCount: 1,
        optional: true,
        revealGate: true,
      },
    };
    session.version++;
    let dialog = app.view().gui!.dialog!;
    // Before activating: no deck card, only 発動する / 発動しない.
    expect(dialog.cards).toEqual([]);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["発動する", "発動しない"]);
    // The cursor starts on 発動する.
    expect(dialog.buttons.find((b) => b.selected)?.text).toBe("発動する");
    app.dispatch(input.confirm);
    // After activating: the five cards are shown to pick from, and it can no longer be declined.
    dialog = app.view().gui!.dialog!;
    expect(dialog.cards.length).toBeGreaterThan(0);
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(top.slice(0, dialog.cards.length));
    expect(dialog.cards.every((c) => c.actionable)).toBe(true);
    expect(dialog.buttons.map((b) => b.text)).not.toContain("選ばない");
  });
});

describe("picking a card stacked in the operation zone", () => {
  it("lists cards stacked on a resident operation as pickable cards (XG6-048【鏡像の戦士】)", () => {
    const app = startGui(5);
    const session = app.session!;
    const p1 = session.state.players.player1;
    const [host, up, down, ...deck] = p1.deck;
    session.state = {
      ...session.state,
      activePlayer: "player1",
      players: {
        ...session.state.players,
        player1: { ...p1, deck, operation: [{ ...host!, stackedCards: [up!, { ...down!, faceDown: true }] }] },
      },
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "xg6048_mirror",
        sourceCardId: "XG6-048",
        kind: "select_hand",
        validInstanceIds: [host!.instanceId, up!.instanceId, down!.instanceId],
        selectCount: 1,
        optional: true,
      },
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId)).toEqual([host!.instanceId, up!.instanceId, down!.instanceId]);
    expect(dialog.cards.every((c) => c.actionable)).toBe(true);
    expect(dialog.cards.map((c) => c.caption)).toEqual(["自常駐", "自重ね", "自重ね"]);
    // A face-down stacked card (クロックアップ) shows its back.
    expect(dialog.cards[2]!.kind).toBe("hidden");
    expect(dialog.cards[1]!.kind).not.toBe("hidden");
  });
});

describe("choosing the order to put cards on the deck bottom", () => {
  it("numbers the cards as they are picked, keeps them in place, then offers to confirm the order (XG1-077【ライドブッカー】)", () => {
    const app = startGui(5);
    const session = app.session!;
    const bottom = session.state.players.player1.deck.slice(-3).map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "deck_bottom_order",
        sourceCardId: "XG1-077",
        kind: "select_unit",
        validInstanceIds: bottom,
        selectedInstanceIds: [],
        selectCount: 3,
        optional: false,
        deckOrderMeta: { ids: bottom, undos: 0, to: "bottom" },
      },
    };
    session.version++;
    let dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("山札の下に戻す順");
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(bottom);
    expect(dialog.cards.every((c) => c.actionable && !c.order)).toBe(true);
    app.dispatch(input.confirm);
    dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(bottom);
    expect(dialog.cards.map((c) => c.order ?? 0)).toEqual([1, 0, 0]);
    expect(dialog.cards[0]!.note).toBe("1番目");
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: 選び直す"]);
  });

  it("keeps numbered cards in place and offers to confirm once every card has a number", () => {
    const app = startGui(5);
    const session = app.session!;
    const bottom = session.state.players.player1.deck.slice(-3).map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "deck_bottom_order",
        sourceCardId: "XG1-077",
        kind: "select_unit",
        validInstanceIds: ["order_done", bottom[2]!, bottom[0]!, bottom[1]!, "order_reset"],
        selectedInstanceIds: [bottom[2]!, bottom[0]!, bottom[1]!],
        selectCount: 3,
        optional: false,
        deckOrderMeta: { ids: bottom, undos: 0, to: "bottom" },
      },
    };
    session.version++;
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(bottom);
    expect(dialog.cards.map((c) => c.order)).toEqual([2, 3, 1]);
    // A numbered card can be picked again to take its number off.
    expect(dialog.cards.every((c) => c.actionable)).toBe(true);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["選ぶ: この順で戻す", "選ぶ: 選び直す"]);
  });

  it("titles the order step as the rest of the effect, not as a second 「効果の選択」 (RS-186 プロバイダーベース)", () => {
    const app = startGui(5);
    const session = app.session!;
    const top = session.state.players.player1.deck.slice(0, 5).map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "deck_top_order",
        sourceCardId: "RS-186",
        kind: "select_unit",
        validInstanceIds: top,
        selectedInstanceIds: [],
        selectCount: 5,
        optional: false,
        deckOrderMeta: { ids: top, undos: 0, to: "top" },
      },
    };
    session.version++;
    const title = app.view().gui!.dialog!.titleLines.map((l) => l.text).join("");
    expect(title).toContain("続き「プロバイダーベース」: 山札の上に戻す順番を選ぶ（1番が一番上） 0/5");
    expect(title).not.toContain("効果の選択");
    const captions = app.view().gui!.dialog!.cards.map((c) => c.caption);
    expect(captions.length).toBeGreaterThan(0);
    expect(captions.every((c) => c === "選択対象")).toBe(true);
  });

  it("draws every line of a two-line question in the accent colour", () => {
    const app = startGui(5);
    const session = app.session!;
    const bottom = session.state.players.player1.deck.slice(-3).map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "deck_bottom_order",
        sourceCardId: "XG7-042",
        kind: "select_unit",
        validInstanceIds: bottom,
        selectedInstanceIds: [],
        selectCount: 3,
        optional: false,
        deckOrderMeta: { ids: bottom, undos: 0, to: "bottom" },
      },
    };
    session.version++;
    const lines = app.view().gui!.dialog!.titleLines;
    const source = lines.findIndex((l) => l.text.startsWith("カード:"));
    expect(source).toBeGreaterThan(1);
    expect(lines.slice(0, source).every((l) => l.tone === "accent")).toBe(true);
    expect(lines[source]!.tone).toBe("dim");
  });
});

describe("windows that keep cards or rows out of view", () => {
  it("pages the selection window's cards and buttons with ▲▼ marks (a phone has no wheel)", () => {
    const app = startGui(5);
    const session = app.session!;
    const deck = session.state.players.player1.deck.slice(0, 20).map((c) => c.instanceId);
    session.state = {
      ...session.state,
      activePlayer: "player1",
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "rk319_deck_search",
        sourceCardId: "RK-319",
        kind: "select_unit",
        validInstanceIds: deck,
        selectCount: 1,
        optional: true,
      } as never,
    };
    session.version++;
    let dialog = app.view().gui!.dialog!;
    const shownCards = dialog.cards.length;
    expect(shownCards).toBeLessThan(deck.length);
    const next = dialog.marks.find((m) => m.area === "cards" && m.direction === 1)!;
    expect(next.text).toBe(`▼ 次へ（${deck.length - shownCards}枚）`);
    // A tap on the mark shows the next page.
    app.dispatch(hitTestGui(app.view().gui!, { x: next.rect.x + 2, y: next.rect.y + 2 })!);
    dialog = app.view().gui!.dialog!;
    expect(dialog.moreLeft).toBe(shownCards);
    expect(dialog.marks.some((m) => m.area === "cards" && m.direction === -1)).toBe(true);
    // Every card can be reached, the last one included.
    for (let i = 0; i < 10; i++) app.dispatch(input.scroll("cards", 1));
    dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId)).toContain(deck[deck.length - 1]);
    expect(dialog.moreRight).toBe(0);
  });

  it("pages a list longer than its window", () => {
    const app = startGui(5);
    const gui = () => app.view().gui!;
    app.dispatch(input.allActions);
    const list = gui().list;
    expect(list?.marks?.length).toBeGreaterThan(0);
    const before = list.rows[0]!.text;
    app.dispatch(input.scroll("rows", 1));
    expect(gui().list!.rows[0]!.text).not.toBe(before);
  });

  it("groups the every-action list by card: one line per card with its verbs as buttons, a tap runs that move", () => {
    const app = startGui(5);
    app.dispatch(input.allActions);
    const list = app.view().gui!.list!;
    const groups = list.groups!;
    expect(groups.length).toBeGreaterThan(0);
    // A card's moves share its line (fewer named lines than buttons: the hand cards each have two charges),
    // and its verbs (no card name repeated) sit inside its lines.
    const names = groups.map((g) => g.text).filter(Boolean);
    expect(names.length).toBeGreaterThan(0);
    expect(names.length).toBeLessThan(list.rows.length);
    const inRect = (r: { x: number; y: number; w: number; h: number }, o: typeof r) => r.x >= o.x && r.y >= o.y && r.x + r.w <= o.x + o.w && r.y + r.h <= o.y + o.h;
    for (const row of list.rows) {
      expect(groups.some((g) => inRect(row.rect, g.rect))).toBe(true);
      expect(inRect(row.rect, list.rect)).toBe(true);
      for (const name of names) expect(row.text.endsWith(`: ${name}`)).toBe(false);
    }
    for (let i = 0; i < list.rows.length; i++)
      for (let j = i + 1; j < list.rows.length; j++) {
        const a = list.rows[i]!.rect;
        const b = list.rows[j]!.rect;
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
    // A tap on the second button runs the move it shows (the list closes and the move is played).
    const target = list.rows[1]!;
    const before = app.session!.state;
    expect(hitTestGui(app.view().gui!, { x: target.rect.x + 2, y: target.rect.y + 2 })).toEqual({ type: "select", row: 1, confirm: true });
    app.dispatch(hitTestGui(app.view().gui!, { x: target.rect.x + 2, y: target.rect.y + 2 })!);
    expect(app.view().gui!.list).toBeUndefined();
    expect(app.session!.state).not.toBe(before);
  });

  it("keeps the every-action list's card names and card popups inside the screen on a narrow phone", () => {
    // 2026-11-21: 「爆竜プテラノドン（種類:バトル進入）」 ran under its verb button on a 390 px phone.
    for (const seed of [1, 2, 3, 4]) {
      const app = new AppController({
        platform: testPlatform(),
        viewport: { width: 375, height: 667 },
        fontPx: 14,
        cpuDelayFrames: 0,
        seed: () => seed,
        gui: true,
        layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
      });
      app.dispatch(input.select(3, true));
      let checked = 0;
      for (let i = 0; i < 400 && checked < 12 && !app.session?.over; i++) {
        if (humanTurn(app) && !app.view().gui!.dialog && i % 3 === 0) {
          app.dispatch(input.allActions);
          const gui = app.view().gui!;
          for (const group of gui.list?.groups ?? []) {
            expect(measureText(group.text, gui.geometry.fontPx), group.text).toBeLessThanOrEqual(group.nameRect.w);
          }
          for (const row of gui.list?.rows ?? []) expect(measureText(row.text, gui.geometry.fontPx), row.text).toBeLessThanOrEqual(row.rect.w);
          checked++;
          app.dispatch(input.cancel);
          // The rightmost card's popup stays on the screen (2026-11-21: it ran past a 375 px phone's edge).
          const tile = app.view().gui!.rows.flatMap((r) => r.tiles).filter((t) => t.actionable).sort((a, b) => b.rect.x - a.rect.x)[0];
          if (tile) {
            app.dispatch(hitTestGui(app.view().gui!, { x: tile.rect.x + tile.rect.w / 2, y: tile.rect.y + tile.rect.h / 2 })!);
            const popup = app.view().gui!.popup;
            if (popup) {
              expect(popup.rect.x + popup.rect.w + 14).toBeLessThanOrEqual(375);
              for (const line of popup.info ?? []) expect(measureText(line.text, 14), line.text).toBeLessThanOrEqual(line.rect.w);
            }
            app.dispatch(input.cancel);
          }
        }
        if (humanTurn(app)) playOneStep(app, i);
        else app.tick();
      }
      expect(checked).toBeGreaterThan(0);
    }
  });

  it("shows a card's stats and first effect line under the name in its popup", () => {
    const app = startGui(3);
    for (let i = 0; i < 200 && !(humanTurn(app) && !app.view().gui!.dialog); i++) {
      if (humanTurn(app)) playOneStep(app, i);
      else app.tick();
    }
    const gui = app.view().gui!;
    const handRow = gui.rows.length - 1;
    const tile = gui.rows[handRow]!.tiles.find((t) => t.actionable)!;
    app.dispatch(hitTestGui(gui, { x: tile.rect.x + 2, y: tile.rect.y + 4 })!);
    const popup = app.view().gui!.popup!;
    const def = app.session!.state.definitions[tile.cardId]!;
    expect(popup.title).toBe(def.name);
    expect(popup.info![0]!.text).toContain(`必要パワー${def.powerCost}`);
    // The verb rows start under the info lines.
    const lastInfo = popup.info![popup.info!.length - 1]!.rect;
    expect(popup.rows[0]!.rect.y).toBeGreaterThanOrEqual(lastInfo.y + lastInfo.h);
    expect(popup.rows[popup.rows.length - 1]!.rect.y + popup.rows[popup.rows.length - 1]!.rect.h).toBeLessThanOrEqual(popup.rect.y + popup.rect.h + 1);
  });
});

describe("rush paid with a コール unit chosen first", () => {
  // A shared board (2026-10-31, reworked so the MA command is released): データス (※コールMA) in the rush area,
  // マジレッド (MA) in hand, a released MA command. The rush is a move of the hand card, so a tap on データス offered
  // nothing and the player could not start from the コール unit to keep the command released.
  function callBoard(): AppController {
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-call-rush.json", import.meta.url), "utf8")))!);
    return app;
  }
  function tileAt(app: AppController, id: string): { row: number; slot: number } {
    const gui = app.view().gui!;
    const row = gui.rows.findIndex((r) => r.tiles.some((t) => t.instanceId === id));
    return { row, slot: gui.rows[row]!.tiles.findIndex((t) => t.instanceId === id) };
  }
  function expectHeldByCall(app: AppController): void {
    const me = app.session!.state.players.player1;
    expect(app.session!.state.pendingCommandPayment).toBeUndefined();
    expect(me.rush.map((c) => c.instanceId)).toContain("XG7-014-38");
    expect(me.rush.find((c) => c.instanceId === "XG5-046-35")!.commandHeld).toBe(true);
    expect(me.command.find((c) => c.instanceId === "XG7-014-40")!.commandHeld).toBeFalsy();
  }

  it("lights the コール unit; its 「コール」 opens the selection window of the cards it pays the rush of", () => {
    const app = callBoard();
    const at = tileAt(app, "XG5-046-35");
    expect(app.view().gui!.rows[at.row]!.tiles[at.slot]!.actionable).toBe(true);
    app.dispatch(input.focusTile(at.row, at.slot));
    app.dispatch(input.confirm);
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    expect(rows).toEqual(["コール（ホールドしてラッシュするカードを選ぶ）"]);
    app.dispatch(input.select(0, true));
    const dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("コール: データスをホールドしてラッシュするカードを選ぶ");
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(["XG7-014-38"]);
    expect(dialog.buttons.map((b) => b.text)).toEqual(["コールをやめる"]);
    app.dispatch(input.confirm);
    expectHeldByCall(app);
  });

  it("「コールをやめる」 closes the window without a move", () => {
    const app = callBoard();
    const at = tileAt(app, "XG5-046-35");
    app.dispatch(input.focusTile(at.row, at.slot));
    app.dispatch(input.confirm);
    app.dispatch(input.select(0, true));
    const before = app.session!.version;
    app.dispatch(input.cancel);
    app.dispatch(input.confirm);
    expect(app.view().gui!.dialog).toBeUndefined();
    expect(app.session!.version).toBe(before);
    expect(app.session!.state.players.player1.hand.map((c) => c.instanceId)).toContain("XG7-014-38");
  });

  it("dropping the hand card on the コール unit holds the unit", () => {
    const app = callBoard();
    app.dropCard("XG7-014-38", { instanceId: "XG5-046-35" });
    expectHeldByCall(app);
  });

  it("still offers both the command and the unit when the rush starts from the hand card", () => {
    const app = callBoard();
    const at = tileAt(app, "XG7-014-38");
    app.dispatch(input.focusTile(at.row, at.slot));
    app.dispatch(input.confirm);
    app.dispatch(input.confirm);
    expect(app.view().gui!.dialog!.cards.map((c) => c.instanceId)).toEqual(["XG7-014-40", "XG5-046-35"]);
  });
});

describe("コール pays the category of a 「追加で自軍コマンドを1つホールド」 unit (XG7-014 → XG7-019)", () => {
  // Shared board 2026-12-08 (dc27t7hW): one released command (XG3-076), マジレッド XG7-014 (※コールMA) in the rush
  // area, XG7-019 ゴセイレッド×ゴセイピンク (MA, 2+, 追加で自軍コマンドを1つホールド) in hand. The released command
  // pays the extra hold and マジレッド the MA hold, but the rush was not offered at all (neither from the hand card nor from
  // the コール window): the extra-hold command stayed among the category payers and the legality check picked it first.
  function board(): AppController {
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-call-extra-hold.json", import.meta.url), "utf8")))!);
    return app;
  }
  function tileAt(app: AppController, id: string): { row: number; slot: number } {
    const gui = app.view().gui!;
    const row = gui.rows.findIndex((r) => r.tiles.some((t) => t.instanceId === id));
    return { row, slot: gui.rows[row]!.tiles.findIndex((t) => t.instanceId === id) };
  }
  function expectRushed(app: AppController): void {
    const state = app.session!.state;
    const me = state.players.player1;
    expect(state.pendingCommandPayment).toBeUndefined();
    expect(me.rush.map((c) => c.instanceId)).toContain("XG7-019-24");
    expect(me.rush.find((c) => c.instanceId === "XG7-014-23")!.commandHeld).toBe(true);
    expect(me.command.find((c) => c.instanceId === "XG3-076-17")!.commandHeld).toBe(true);
  }

  it("lists XG7-019 in マジレッド's コール window and rushes it", () => {
    const app = board();
    const at = tileAt(app, "XG7-014-23");
    app.dispatch(input.focusTile(at.row, at.slot));
    app.dispatch(input.confirm);
    app.dispatch(input.select(0, true));
    const cards = app.view().gui!.dialog!.cards.map((c) => c.instanceId);
    expect(cards).toContain("XG7-019-24");
    app.dispatch(input.select(cards.indexOf("XG7-019-24"), true));
    expectRushed(app);
  });

  it("offers the rush from the hand card too; its payment window has only マジレッド", () => {
    const app = board();
    const rushes = app.session!.humanOptions().filter((o) => o.action.type === "initiate_command_payment" && o.action.sourceInstanceId === "XG7-019-24");
    expect(rushes.length).toBeGreaterThan(0);
    const started = testEngine.applyAction(app.session!.state, rushes[0]!.action);
    expect(started.state!.pendingCommandPayment!.validInstanceIds).toEqual(["XG7-014-23"]);
    app.dropCard("XG7-019-24", { instanceId: "XG7-014-23" });
    expectRushed(app);
  });
});

describe("dropping a zord-rush L unit (XG6-006 ダイタンケン) on the rush area", () => {
  // Shared board 2026-11-29: 赤射 gave カブトRF 「レッド」, so ダイタンケン could rush from its popup
  // (begin_zord_setup), but dragging it to the rush area said 「そこへは動かせません」.
  function board(): AppController {
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg6-006-zord-drop.json", import.meta.url), "utf8")))!);
    return app;
  }

  it("starts the zord rush and finishes it through the material and payment windows", () => {
    const app = board();
    app.dropCard("XG6-006-36", { zone: "player1:rush" });
    const state = () => app.session!.state;
    expect(app.view().gui!.message ?? "").not.toContain("そこへは動かせません");
    expect(state().pendingZordSetup?.zordInstanceId).toBe("XG6-006-36");
    expect(app.view().gui!.dialog!.cards.map((c) => c.instanceId)).toEqual(["XG2-066-26"]);
    app.dispatch(input.confirm);
    expect(state().pendingCommandPayment?.sourceInstanceId).toBe("XG6-006-36");
    app.dispatch(input.confirm);
    const me = state().players.player1;
    expect(state().pendingZordSetup).toBeUndefined();
    expect(state().pendingCommandPayment).toBeUndefined();
    expect(me.rush.map((c) => c.instanceId)).toContain("XG6-006-36");
    expect(me.rush.map((c) => c.instanceId)).not.toContain("XG2-066-26");
    expect(me.hand.map((c) => c.instanceId)).not.toContain("XG6-006-36");
  });

  it("still refuses a drop on a zone the card cannot go to", () => {
    const app = board();
    app.dropCard("XG6-006-36", { zone: "player1:battle" });
    expect(app.session!.state.pendingZordSetup).toBeUndefined();
    expect(app.session!.state.players.player1.hand.map((c) => c.instanceId)).toContain("XG6-006-36");
  });
});

describe("choosing the fusion materials of XG6-003 キラーアバレンオー (2026-12-16 request)", () => {
  // 「合体を必要とするユニットを出す場合、素材は選択できるようにしたい。正しく合体できるものが選択されてるかのチェックもお願い。」
  // アバレンオーと、そのかわりのティラノ・トリケラ・プテラが両方いる盤面: 素材の組み合わせは2通り。
  function board(viewport = { width: 1280, height: 800 }): AppController {
    // A PC-sized window by default: all five cards fit in the selection window without scrolling.
    const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg6-003-fusion-pick.json", import.meta.url), "utf8")))!);
    return app;
  }
  const rushIds = (app: AppController) => app.session!.state.players.player1.rush.map((c) => c.instanceId);

  it("dragging it to the rush area opens a window that checks the materials on the board, and only fitting cards can be checked", () => {
    const app = board();
    expect(app.session!.humanOptions().some((o) => o.action.type === "pick_fusion_materials")).toBe(true);
    // The automatic rush is not offered beside it.
    expect(app.session!.humanOptions().some((o) => o.action.type === "initiate_command_payment" && o.action.sourceInstanceId === "XG6-003-90")).toBe(false);
    app.dropCard("XG6-003-90", { zone: "player1:rush" });
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId).sort()).toEqual(["RS-050-91", "RS-051-92", "RS-052-93", "RS-053-94", "RS-226-95"].sort());
  });

  it("checking ティラノ・トリケラ・プテラ・キラーオー and confirming rushes with those four; アバレンオー stays", () => {
    const app = board();
    app.dropCard("XG6-003-90", { zone: "player1:rush" });
    const check = (id: string) => {
      const dialog = app.view().gui!.dialog!;
      const index = dialog.cards.findIndex((c) => c.instanceId === id);
      expect(index).toBeGreaterThanOrEqual(0);
      app.dispatch(input.select(index, true));
    };
    check("RS-051-92");
    expect(app.view().gui!.dialog!.titleLines.map((l) => l.text).join("")).toContain("合体がそろうまで選ぶ");
    for (const id of ["RS-052-93", "RS-053-94", "RS-226-95"]) check(id);
    expect(app.view().gui!.dialog!.titleLines.map((l) => l.text).join("")).toContain("4体選択中・確定できます");
    pressDialogButton(app, "確定");
    for (let i = 0; i < 4 && app.session!.state.pendingCommandPayment; i++) app.dispatch(input.confirm);
    expect(rushIds(app)).toContain("XG6-003-90");
    expect(rushIds(app)).toContain("RS-050-91");
    for (const id of ["RS-051-92", "RS-052-93", "RS-053-94", "RS-226-95"]) expect(rushIds(app)).not.toContain(id);
  });

  it("on a phone-sized screen (iPhone 16 Pro, 402x874) every candidate can be reached in the window", () => {
    const app = board({ width: 402, height: 874 });
    app.dropCard("XG6-003-90", { zone: "player1:rush" });
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const dialog = app.view().gui!.dialog!;
      for (const c of dialog.cards) if (c.instanceId) seen.add(c.instanceId);
      if (dialog.moreRight === 0) break;
      app.dispatch(input.scroll("cards", 1));
    }
    expect([...seen].sort()).toEqual(["RS-050-91", "RS-051-92", "RS-052-93", "RS-053-94", "RS-226-95"].sort());
  });
});

describe("RK-080 超変身 swapping the same two units", () => {
  // A shared board: RK-080 超変身 with RK-103 クウガPF stacked, XG2-073 クウガ and RS-299 VRVマスター in the rush area.
  // Swapping back and forth (1) froze the board: the selection window looked the stacked card up by instance id and found
  // its 「このターンラッシュした」 modifier first (no cardId), so every frame threw; (2) VRVマスター fired only for a card
  // not yet rushed this turn, and its revealed card was never shown.
  function swap(app: AppController): void {
    // The legal activation names the unit to replace (one per unit), so only the stacked card is left to pick.
    for (const type of ["activate_resident_operation", "resolve_effect_choice"]) {
      const index = app.session!.humanOptions().findIndex((o) => o.action.type === type);
      expect(index).toBeGreaterThanOrEqual(0);
      app.session!.chooseHuman(index);
      app.tick();
      app.view();
    }
  }

  it("keeps drawing the selection window and fires VRVマスター on every swap", () => {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk080-vrv-master.json", import.meta.url), "utf8")))!;
    app.startSharedMatch(payload);
    const vrvLogs = () => app.session!.state.log.filter((l) => l.includes("nottemiNaika")).length;
    const before = vrvLogs();
    for (let round = 1; round <= 4; round++) {
      swap(app);
      expect(vrvLogs()).toBe(before + round);
      const reveal = app.session!.state.lastReveal!;
      expect(reveal.sourceCardId).toBe("RS-299");
      expect(reveal.cards.map((c) => [c.cardId, c.destination])).toEqual([["RK-146", "deck_top"]]);
      app.dispatch(input.confirm); // close the reveal window
    }
  });
});

describe("choose any number of cards (check window)", () => {
  // RK-080 超変身「スタートフェイズを終えるとき…好きな枚数選び…これに重ねて置いてもよい」: each pick used to take the card
  // out of the window at once. Now cards are checked in place (tap again to uncheck) and 「選択を確定」 sends them (2026-11-05).
  function superHenshinBoard(app: AppController) {
    const session = app.session!;
    const state = structuredClone(session.state);
    const deck = testEngine.deckApi.build([
      { cardId: "RK-080", count: 1 },
      { cardId: "RK-029", count: 1 },
      { cardId: "RK-102", count: 1 },
      { cardId: "RK-103", count: 1 },
    ]);
    const me = state.players.player1;
    const instances = deck.map((def, i) => ({ instanceId: `${def.id}-x${i}`, cardId: def.id }));
    for (const def of deck) state.definitions[def.id] = def;
    me.operation = [instances[0]!];
    me.hand = [...instances.slice(1), ...me.hand];
    const ids = instances.slice(1).map((c) => c.instanceId);
    state.pendingEffectChoice = {
      playerId: "player1",
      phasePlayerId: "player1",
      sourceCardId: "RK-080",
      sourceInstanceId: instances[0]!.instanceId,
      effectId: "rk080_stack_from_hand",
      kind: "select_unit",
      validInstanceIds: ids,
      selectCount: ids.length,
      optional: true,
    } as never;
    session.state = state;
    session.version++;
    return ids;
  }

  const labels = (gui: GuiView) => gui.dialog!.buttons.map((b) => b.text);

  it("checks cards in place, unchecks on a second tap, and sends them on 確定", () => {
    const app = startGui(5);
    const ids = superHenshinBoard(app);
    const handBefore = app.session!.state.players.player1.hand.length;
    let gui = app.view().gui!;
    expect(gui.dialog!.cards.map((c) => c.instanceId)).toEqual(ids);
    expect(labels(gui).some((t) => t.startsWith("選択を確定"))).toBe(false);

    // Check the first two cards: they stay in the window, marked.
    app.dispatch(input.confirm);
    app.dispatch(input.pageNext);
    app.dispatch(input.confirm);
    gui = app.view().gui!;
    expect(app.session!.state.pendingEffectChoice!.selectedInstanceIds ?? []).toEqual([]); // nothing sent yet
    expect(gui.dialog!.cards.map((c) => c.instanceId)).toEqual(ids);
    expect(gui.dialog!.cards.map((c) => !!c.checked)).toEqual([true, true, false]);
    expect(gui.dialog!.titleLines[0]!.text).toContain("2/3");
    expect(labels(gui)).toContain("選択を確定（2枚）");

    // Uncheck the second one again.
    app.dispatch(input.confirm);
    gui = app.view().gui!;
    expect(gui.dialog!.cards.map((c) => !!c.checked)).toEqual([true, false, false]);
    expect(labels(gui)).toContain("選択を確定（1枚）");

    // Check the third and confirm.
    app.dispatch(input.pageNext);
    app.dispatch(input.confirm);
    const confirm = app.view().gui!.dialog!.buttons.findIndex((b) => b.text === "選択を確定（2枚）");
    app.dispatch(input.select(ids.length + confirm, true));
    const state = app.session!.state;
    expect(state.pendingEffectChoice).toBeUndefined();
    const stacked = state.players.player1.operation[0]!.stackedCards!.map((c) => c.instanceId);
    expect(stacked).toEqual([ids[0], ids[2]]);
    expect(state.players.player1.hand.length).toBe(handBefore); // 2 placed, 2 drawn
  });

  it("a choice that keeps selectCount 1 but is marked multiPick also checks cards in place (RS-444 etc., 2026-11-21)", () => {
    const app = startGui(5);
    const ids = superHenshinBoard(app);
    const session = app.session!;
    const state = structuredClone(session.state);
    // The same board, declared the way the engine opens 「N体まで」 choices whose rules read selectCount 1.
    state.pendingEffectChoice = { ...state.pendingEffectChoice!, selectCount: 1, multiPick: { limit: 3 } };
    session.state = state;
    session.version++;
    app.dispatch(input.confirm);
    const gui = app.view().gui!;
    expect(app.session!.state.pendingEffectChoice!.selectedInstanceIds ?? []).toEqual([]);
    expect(gui.dialog!.cards.map((c) => !!c.checked)).toEqual([true, false, false]);
    expect(gui.dialog!.titleLines[0]!.text).toContain("1/3");
    expect(ids.length).toBe(3);
  });

  it("without multiPick, a selectCount 1 choice still sends each pick at once", () => {
    const app = startGui(5);
    superHenshinBoard(app);
    const session = app.session!;
    const state = structuredClone(session.state);
    state.pendingEffectChoice = { ...state.pendingEffectChoice!, selectCount: 1 };
    session.state = state;
    session.version++;
    app.dispatch(input.confirm);
    expect(app.view().gui!.dialog?.cards.some((c) => c.checked) ?? false).toBe(false);
  });

  it("clears every check with 選び直す", () => {
    const app = startGui(5);
    superHenshinBoard(app);
    app.dispatch(input.confirm);
    const gui = app.view().gui!;
    const reset = gui.dialog!.buttons.findIndex((b) => b.text.startsWith("選び直す"));
    expect(reset).toBeGreaterThanOrEqual(0);
    app.dispatch(input.select(gui.dialog!.cards.length + reset, true));
    expect(app.view().gui!.dialog!.cards.some((c) => c.checked)).toBe(false);
  });
});

describe("Replacing with RK-080 超変身: the field unit first, then the stacked card", () => {
  // The same shared board, with a second アマダム unit (XG2-073 クウガ) in the rush area.
  function swapBoard(): AppController {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk080-vrv-master.json", import.meta.url), "utf8")))!;
    const me = payload.state.players.player1;
    me.rush = [...me.rush, { instanceId: "XG2-073-99", cardId: "XG2-073" }];
    app.startSharedMatch(payload);
    return app;
  }
  function tileAt(app: AppController, id: string): { row: number; slot: number } {
    const gui = app.view().gui!;
    const row = gui.rows.findIndex((r) => r.tiles.some((t) => t.instanceId === id));
    return { row, slot: gui.rows[row]!.tiles.findIndex((t) => t.instanceId === id) };
  }
  function tap(app: AppController, id: string): void {
    const at = tileAt(app, id);
    app.dispatch(input.focusTile(at.row, at.slot));
    app.dispatch(input.confirm);
  }

  it("tapping 超変身 asks for the field unit on the board, then opens the stacked cards", () => {
    const app = swapBoard();
    // The 常駐 pile's card (web-pocket opens it from the peek window).
    app.dispatch(input.openCards(["RK-080-2"], "自分の常駐", { x: 0, y: 0, w: 40, h: 40 }));
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    const verb = rows.findIndex((t) => t.includes("常駐オペレーションを起動"));
    expect(verb).toBeGreaterThanOrEqual(0);
    app.dispatch(input.select(verb, true));
    const gui = app.view().gui!;
    expect(gui.footer).toContain("置き換える場のユニットを選ぶ");
    expect(app.session!.state.pendingEffectChoice).toBeUndefined();
    // Picking the target on the board runs the move at once.
    const at = tileAt(app, "XG2-073-99");
    app.dispatch(input.focusTile(at.row, at.slot));
    const pending = app.session!.state.pendingEffectChoice!;
    expect(pending.effectId).toBe("rider_pass_card");
    expect(pending.selectedInstanceIds).toEqual(["XG2-073-99"]);
    const dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("と置き換える重ねたカードを選ぶ");
    expect(dialog.cards.map((c) => c.instanceId)).toContain("RK-103-5");
  });

  it("tapping the field unit starts 超変身 with that unit picked, so only the stacked card is asked", () => {
    const app = swapBoard();
    tap(app, "XG2-073-32");
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    const verb = rows.findIndex((t) => t.includes("で置き換える"));
    expect(verb).toBeGreaterThanOrEqual(0);
    app.dispatch(input.select(verb, true));
    const pending = app.session!.state.pendingEffectChoice!;
    expect(pending.effectId).toBe("rider_pass_card");
    expect(pending.selectedInstanceIds).toEqual(["XG2-073-32"]);
    expect(app.view().gui!.dialog!.cards.map((c) => c.instanceId)).toContain("RK-103-5");
  });

  // 追加条件を持つ重ねたカード（2026-11-30）: クウガRM（7－）を、置き換えるユニット以外の「アマダム」を捨札にして出す。
  it("a stacked card with an additional condition asks for the material, never the unit being replaced", () => {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk080-vrv-master.json", import.meta.url), "utf8")))!;
    const me = payload.state.players.player1;
    me.rush = [...me.rush, { instanceId: "XG2-073-99", cardId: "XG2-073" }, { instanceId: "RK-103-77", cardId: "RK-103" }];
    me.operation = me.operation.map((op) => ({ ...op, stackedCards: [{ instanceId: "RK-271-88", cardId: "RK-271" }] }));
    app.startSharedMatch(payload);
    tap(app, "XG2-073-32");
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    app.dispatch(input.select(rows.findIndex((t) => t.includes("で置き換える")), true));
    expect(app.session!.state.pendingEffectChoice!.validInstanceIds).toEqual(["RK-271-88"]);
    const cards = app.view().gui!.dialog!.cards.map((c) => c.instanceId);
    app.dispatch(input.select(cards.indexOf("RK-271-88"), true));
    const pending = app.session!.state.pendingEffectChoice!;
    expect(pending.effectId).toBe("rider_pass_material");
    expect(pending.validInstanceIds).toEqual(["XG2-073-99", "RK-103-77"]);
    const dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("追加条件の素材を選ぶ");
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(expect.arrayContaining(["XG2-073-99", "RK-103-77"]));
  });
});

describe("GuiMatch: phase ended for the human because nothing else was legal", () => {
  // A shared board (2026-11-06): ライドラプター's pick (仮面ライダー龍騎) is open after rushing マジブルー. After the pick
  // the only legal move is ending the rush phase, so assist ended it silently and it looked like the effect ended it.
  it("says why the rush phase ended on its own", () => {
    const app = startGui(5);
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-ride-raptor-auto-end.json", import.meta.url), "utf8")))!);
    expect(app.view().gui!.dialog!.cards.map((c) => c.instanceId)).toEqual(["XG4-078-32"]);
    app.dispatch(input.confirm);
    const state = () => app.session!.state;
    expect(state().players.player1.rush.map((c) => c.instanceId)).toContain("XG4-078-32");
    for (let i = 0; i < 60 && state().phase === "rush"; i++) app.tick();
    expect(state().phase).toBe("battle");
    expect(app.view().gui!.toast).toBe("できる行動がないのでラッシュ終了");
    expect(app.session!.log).toContain("（できる行動がないのでラッシュフェイズを自動で終了）");
  });
});

describe("popupCardInfo", () => {
  it("joins the stats a card has and keeps only the first effect line", () => {
    expect(popupCardInfo({ id: "X", name: "x", type: "unit", powerCost: 0, bp: 1000, size: "S", category: ["WB"], text: "※これが撃破されたとき、1点ダメージを受ける。 【二撃目】ほか" } as never)).toEqual([
      "Sユニット ・ 必要パワー0 ・ BP1000 ・ WB",
      "※これが撃破されたとき、1点ダメージを受ける。",
    ]);
    expect(popupCardInfo({ id: "Y", name: "y", type: "operation", powerCost: 2 } as never)).toEqual(["オペレーション ・ 必要パワー2"]);
    expect(popupCardInfo(undefined)).toEqual([]);
  });
});

describe("dropSharedEnd", () => {
  it("keeps what differs between one card's verbs", () => {
    expect(dropSharedEnd(["パワーにチャージ", "コマンドにチャージ"])).toEqual(["パワー", "コマンド"]);
    expect(dropSharedEnd(["ラッシュ", "アタック"])).toEqual(["ラッシュ", "アタック"]);
    expect(dropSharedEnd(["パワーにチャージ"])).toEqual(["パワーにチャージ"]);
    // Nothing left to tell them apart: unchanged.
    expect(dropSharedEnd(["Aにチャージ", "Bにチャージ"])).toEqual(["Aにチャージ", "Bにチャージ"]);
  });
});

describe("sending a unit to a zone for a rush: the unit first, then the zone (XG2-005 スカイアルファー, XG2-006 キャリアベータ)", () => {
  // 2026-12-08/09: 「自軍Sユニット…を自軍ゾーンに送る」 asked the zone first and called the power zone 「行き先:捨札」.
  // The window now lists the S units; picking one opens 「「…」の送り先を選ぶ」 with the power and command zones.
  function board(card: string, units: string[]): AppController {
    const app = startGui(5);
    const session = app.session!;
    const s = structuredClone(session.state);
    const p = s.players.player1;
    let n = 0;
    const mk = (cardId: string) => ({ instanceId: `${cardId}-z${n++}`, cardId });
    p.hand = [mk(card)];
    p.rush = units.map(mk);
    p.battle = [];
    p.power = Array.from({ length: 8 }, () => ({ ...mk("XG2-010"), faceDown: true }));
    p.command = [{ ...mk("XG2-001"), commandHeld: false }];
    s.phase = "rush";
    s.activePlayer = "player1";
    s.pendingEffectChoice = undefined;
    session.loadState(s);
    const begin = session.humanOptions().findIndex((o) => o.action.type === "begin_zord_setup");
    expect(begin).toBeGreaterThanOrEqual(0);
    session.chooseHuman(begin);
    return app;
  }
  const pickRow = (app: AppController, text: string) => {
    const list = app.view().gui!.list!;
    const row = list.rows.findIndex((r) => r.text.includes(text));
    if (row < 0) throw new Error(`no row 「${text}」 in ${list.rows.map((r) => r.text).join(" / ")}`);
    app.dispatch(input.select(row, true));
  };

  it("lists the S unit with no zone buttons, then asks its zone", () => {
    const app = board("XG2-005", ["XG2-002"]);
    const dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("自軍ゾーンに送る自軍Sユニットを選ぶ");
    expect(dialog.cards.map((c) => c.cardId)).toEqual(["XG2-002"]);
    expect(dialog.buttons.map((b) => b.text).join(" / ")).not.toMatch(/ゾーンに送る|行き先/);
    app.dispatch(input.confirm);
    const list = app.view().gui!.list!;
    expect(list.title).toContain("「ファイブブルー」の送り先を選ぶ");
    expect(list.rows.map((r) => r.text)).toEqual(expect.arrayContaining(["パワーゾーンに送る（オモテ向き）", "コマンドゾーンに送る（リリース状態）"]));
    pickRow(app, "パワーゾーン");
    const me = app.session!.state.players.player1;
    expect(app.session!.state.pendingZordSetup).toBeUndefined();
    expect(me.power.find((c) => c.cardId === "XG2-002")?.faceDown).toBeFalsy();
  });

  it("asks each of the two units in turn (それぞれ)", () => {
    const app = board("XG2-006", ["XG2-002", "XG2-003"]);
    const focusCard = (cardId: string) => {
      const dialog = app.view().gui!.dialog!;
      const index = dialog.cards.findIndex((c) => c.cardId === cardId);
      app.dispatch(input.select(index, true));
    };
    focusCard("XG2-002");
    pickRow(app, "コマンドゾーン");
    expect(app.view().gui!.dialog!.titleLines.map((l) => l.text).join("")).toContain("（2体目）");
    focusCard("XG2-003");
    pickRow(app, "パワーゾーン");
    const state = app.session!.state;
    if (state.pendingCommandPayment) app.dispatch(input.confirm);
    const me = app.session!.state.players.player1;
    expect(me.command.map((c) => c.cardId)).toContain("XG2-002");
    expect(me.power.map((c) => c.cardId)).toContain("XG2-003");
    expect(me.rush.map((c) => c.cardId)).toContain("XG2-006");
  });
});

describe("morph on a unit put straight into the battle area (RK-061)", () => {
  // 2026-12-09 shared board (uDCPUMBY): 電王RF rides マシンデンバード, rides off and its RC【一本釣り】 puts the CPU's
  // デンオウモモタロス from the power zone into the CPU battle area. That unit counts as rushed, so the human's
  // 仮面ライダーディケイド (※モーフ) in the rush area may swap; the morph window never opened before.
  it("opens the human's morph window after 一本釣り and goes back to the battle entry", () => {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk061-morph.json", import.meta.url), "utf8")))!;
    app.startSharedMatch(payload);
    for (let i = 0; i < 5; i++) app.tick();
    const session = app.session!;
    const choose = (pred: (a: { type: string } & Record<string, unknown>) => boolean) => {
      const index = session.humanOptions().findIndex((o) => pred(o.action as { type: string } & Record<string, unknown>));
      expect(index).toBeGreaterThanOrEqual(0);
      expect(session.chooseHuman(index).ok).toBe(true);
    };
    choose((a) => a.type === "mount_ride" && a.riderInstanceId === "RK-061-14");
    choose((a) => a.type === "resolve_ride_off_choice" && a.rideOff === true);
    choose((a) => a.type === "resolve_effect_choice" && a.instanceId === "XG2-081-70");
    expect(session.state.players.player2.battle.map((c) => c.instanceId)).toContain("XG2-081-70");
    expect(session.state.pendingEffectChoice?.effectId).toBe("morph_replacement");
    expect(session.state.pendingEffectChoice?.sourceInstanceId).toBe("XG2-077-36");
    const dialog = app.view().gui!.dialog!;
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(["XG1-070-26", "XG1-070-27"]);
    app.dispatch(input.confirm);
    for (let i = 0; i < 30; i++) app.tick();
    expect(session.state.players.player1.rush.map((c) => c.instanceId)).toContain("XG1-070-26");
    expect(session.state.pendingMorph).toBeUndefined();
    expect(session.humanOptions().some((o) => o.action.type === "battle" && (o.action as { attackerInstanceId?: string }).attackerInstanceId === "RK-061-14")).toBe(true);
  });
});

describe("RS-605 異次元からの翼 でスカイアルファーを出す: 送るユニットを選んでから送り先（パワーゾーン／コマンドゾーン）を選ぶ", () => {
  // 2026-12-10 X の不具合報告「スカイアルファーの追加条件、また強制的にパワーに送られました」: 効果で出すときは送り先を聞かずに
  // パワーゾーンへ送っていた（engine rules/effectRush.ts）。手札からのラッシュと同じく、ユニット → 送り先の順に選ぶ。
  function board(): AppController {
    const app = startGui(5);
    const session = app.session!;
    const s = structuredClone(session.state);
    const p = s.players.player1;
    let n = 0;
    const mk = (cardId: string) => ({ instanceId: `${cardId}-w${n++}`, cardId });
    p.hand = [mk("RS-605")];
    p.deck = [mk("XG2-005"), ...p.deck.slice(0, 5)];
    p.rush = ["XG2-002", "XG2-003"].map(mk);
    p.battle = [];
    p.power = Array.from({ length: 8 }, () => ({ ...mk("XG2-010"), faceDown: true }));
    p.command = [{ ...mk("XG2-001"), commandHeld: false }, { ...mk("RS-610"), commandHeld: false }];
    s.phase = "rush";
    s.activePlayer = "player1";
    s.pendingEffectChoice = undefined;
    session.loadState(s);
    session.chooseHuman(session.humanOptions().findIndex((o) => o.action.type === "initiate_command_payment"));
    for (let i = 0; i < 4 && !session.state.pendingEffectChoice; i++) {
      const k = session.humanOptions().findIndex((o) => o.action.type === "resolve_command_payment" || o.action.type === "play_operation");
      expect(k).toBeGreaterThanOrEqual(0);
      session.chooseHuman(k);
    }
    expect(session.state.pendingEffectChoice?.effectId).toBe("rs605_wing_from_deck");
    app.dispatch(input.confirm); // スカイアルファーを選ぶ
    return app;
  }

  for (const [zone, where] of [["パワーゾーン", "power"], ["コマンドゾーン", "command"]] as const) {
    it(`ファイブブルーを選び、${zone}に送る`, () => {
      const app = board();
      const dialog = app.view().gui!.dialog!;
      expect(dialog.titleLines.map((l) => l.text).join("")).toContain("「スカイアルファー」の追加条件: 送るユニットと送り先を選ぶ");
      expect(dialog.cards.map((c) => c.cardId)).toEqual(["XG2-002", "XG2-003"]);
      app.dispatch(input.confirm);
      const list = app.view().gui!.list!;
      expect(list.title).toContain("「ファイブブルー」の送り先を選ぶ");
      expect(list.rows.map((r) => r.text)).toEqual(expect.arrayContaining(["パワーゾーンに送る（オモテ向き）", "コマンドゾーンに送る（リリース状態）"]));
      const row = list.rows.findIndex((r) => r.text.startsWith(zone));
      app.dispatch(input.select(row, true));
      const me = app.session!.state.players.player1;
      expect(app.session!.state.pendingEffectChoice).toBeUndefined();
      expect(me.rush.map((c) => c.cardId)).toContain("XG2-005");
      expect(me[where].map((c) => c.cardId)).toContain("XG2-002");
      expect(me.rush.map((c) => c.cardId)).toContain("XG2-003");
    });
  }
});

describe("ウイングのホールドの後、バトルエリアに出たときと同じアタックのポップアップが開く", () => {
  // 2026-12-11「アタックと同じ挙動やUIにしたい」: ホールドしても何も開かず、ユニットをもう一度押すと「ウイングのホールドをやめる」が
  // 先頭に選ばれたポップアップが出ていた。
  function board(): AppController {
    const app = startGui(5);
    const session = app.session!;
    const s = session.state;
    session.loadState({
      ...s,
      turn: 5,
      activePlayer: "player1",
      phase: "battle",
      pendingBattleEntry: undefined,
      players: {
        player1: { ...s.players.player1, rush: [{ instanceId: "W1", cardId: "RS-666" }, { instanceId: "N1", cardId: "RS-110" }], battle: [] },
        player2: { ...s.players.player2, rush: [], battle: [{ instanceId: "E1", cardId: "RS-055" }, { instanceId: "E2", cardId: "RS-055" }] },
      },
    });
    return app;
  }
  const tileAt = (gui: GuiView, id: string) => {
    const row = gui.rows.findIndex((r) => r.tiles.some((t) => t.instanceId === id));
    return { row, slot: gui.rows[row]!.tiles.findIndex((t) => t.instanceId === id) };
  };
  const pressRow = (app: AppController, text: string) => {
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    const index = rows.findIndex((t) => t.includes(text));
    if (index < 0) throw new Error(`no popup row 「${text}」 in ${rows.join(" / ")}`);
    for (let i = 0; i < index; i++) app.dispatch(input.next);
    app.dispatch(input.confirm);
  };
  const hold = (app: AppController) => {
    const w = tileAt(app.view().gui!, "W1");
    app.dispatch(input.focusTile(w.row, w.slot, true));
    pressRow(app, "ウイングのためホールド");
  };

  it("ホールドするとアタックが先頭のポップアップが開き、光っている敵を押すとそのままアタックする", () => {
    const app = board();
    hold(app);
    const gui = app.view().gui!;
    expect(app.session!.state.players.player1.rush.find((c) => c.instanceId === "W1")?.commandHeld).toBe(true);
    expect(gui.battleEntry).toBe(true);
    expect(gui.popup!.title).toBe("ジェットラスがウイングでアタック");
    const rows = gui.popup!.rows.map((r) => r.text);
    expect(rows[0]).toBe("アタック（相手を選ぶ）");
    // ウイングのホールドは取り消せない（R-KW-WING-04、2026-12-12 利用者決定）。
    expect(rows).not.toContain("ウイングのホールドをやめる");
    const e2 = tileAt(gui, "E2");
    app.dispatch(input.focusTile(e2.row, e2.slot, true));
    expect(app.session!.state.log.some((l) => l.startsWith("player1|battle|RS-666|"))).toBe(true);
    expect(app.session!.state.players.player2.battle.map((c) => c.instanceId)).toEqual(["E1"]);
  });

  it("「アタック（相手を選ぶ）」はバトルエリアに出たときと同じく盤面で相手を選ぶ", () => {
    const app = board();
    hold(app);
    app.dispatch(input.confirm);
    expect(app.view().gui!.footer).toContain("アタックする相手");
    expect(app.view().gui!.rows.flatMap((r) => r.tiles.filter((t) => t.targetable).map((t) => t.instanceId))).toEqual(["E1", "E2"]);
  });

  it("閉じれば盤面に戻り、ユニットを押せば今までどおりの操作が出る（ポップアップは1回のホールドで1回）", () => {
    const app = board();
    hold(app);
    app.dispatch(input.cancel);
    expect(app.view().gui!.popup).toBeUndefined();
    app.dispatch(input.next);
    expect(app.view().gui!.popup).toBeUndefined();
    const w = tileAt(app.view().gui!, "W1");
    app.dispatch(input.focusTile(w.row, w.slot, true));
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    expect(rows).toContain("アタック");
    expect(rows).not.toContain("ウイングのホールドをやめる");
  });

  it("敵のカードへドラッグしたときはポップアップを開かずにホールドからアタックまで進む", () => {
    const app = board();
    app.dropCard("W1", { zone: "player2:battle", instanceId: "E1" });
    expect(app.session!.state.log.some((l) => l.startsWith("player1|battle|RS-666|"))).toBe(true);
    expect(app.view().gui!.popup).toBeUndefined();
  });

  it("敵のエリアへドラッグしたとき（相手を決めていない）はホールドしてポップアップを開く", () => {
    const app = board();
    app.dropCard("W1", { zone: "player2:battle" });
    expect(app.view().gui!.popup?.title).toBe("ジェットラスがウイングでアタック");
  });
});

// 利用者の報告（2026-12-24）: 「シーロンの光をタップした時、シロンの光となってるから、発動するとかの文言に変えて。また、相手が選んだ
// カードが何かわからないから、通知するようして、ログに書いて」。
describe("RS-013 シーロンの光", () => {
  const PICKED = "XG6-020"; // アルティメットダイボウケン（CPU は必要パワーと BP の大きいユニットを選ぶ）
  function shironBoard(owner: "player1" | "player2"): AppController {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk080-vrv-master.json", import.meta.url), "utf8")))!;
    const s = payload.state;
    const other = owner === "player1" ? "player2" : "player1";
    s.phase = "rush";
    s.activePlayer = owner;
    s.players[owner] = { ...s.players[owner], hand: [{ instanceId: `${PICKED}-91`, cardId: PICKED }, { instanceId: "RS-124-92", cardId: "RS-124" }], operation: [{ instanceId: "RS-013-90", cardId: "RS-013" }] };
    s.players[other] = { ...s.players[other], operation: [] };
    app.startSharedMatch(payload);
    return app;
  }
  const titleOf = (gui: GuiView) => gui.dialog!.titleLines.map((l) => l.text).join("");

  const ULT = `${PICKED}-91`;
  /** CPU が選び終えて、次の窓が出るまで進める。 */
  function useShiron(app: AppController): GuiView {
    app.dispatch(input.openCards(["RS-013-90"], "自分の常駐", { x: 0, y: 0, w: 40, h: 40 }));
    const rows = app.view().gui!.popup!.rows.map((r) => r.text);
    expect(rows.some((t) => t.includes("シロンの光"))).toBe(false);
    const verb = rows.findIndex((t) => t.startsWith("発動する"));
    expect(verb).toBeGreaterThanOrEqual(0);
    app.dispatch(input.select(verb, true));
    for (let i = 0; i < 20 && !app.view().gui!.dialog; i++) app.tick();
    return app.view().gui!;
  }
  /** アルティメットダイボウケンを手札の素材で出せる盤面（XG4-008 メガシルバー【I.N.E.T.特別開発班チーフ】）。 */
  function rushableBoard(copies = 1): AppController {
    const app = shironBoard("player1");
    const state = app.session!.state as { players: Record<string, Record<string, unknown[]>> };
    const me = state.players.player1!;
    const card = (instanceId: string, cardId: string) => ({ instanceId, cardId });
    me.hand = [card(ULT, PICKED), ...Array.from({ length: copies }, (_, i) => card(`XG6-019-8${i}`, "XG6-019")), card("XG6-006-70", "XG6-006")];
    me.rush = [card("XG4-008-71", "XG4-008")];
    me.battle = [];
    me.command = [{ ...card("PR-001-72", "PR-001"), commandHeld: false } as never, { ...card("PR-001-73", "PR-001"), commandHeld: false } as never];
    me.power = Array.from({ length: 10 }, (_, i) => card(`PR-001-6${i}`, "PR-001"));
    app.session!.version++;
    return app;
  }
  const buttonsOf = (gui: GuiView) => gui.dialog!.buttons.map((b) => b.text);

  it("自分が使う: 選ばれたユニットをラッシュできるときは、通知の窓が「ラッシュする／ラッシュしない」の2択になる", () => {
    const app = rushableBoard();
    const gui = useShiron(app);
    expect(titleOf(gui)).toContain("相手が「アルティメットダイボウケン」を選んだ（シーロンの光）");
    expect(gui.dialog!.cards.map((c) => [c.instanceId, c.kind])).toEqual([[ULT, "unit"]]);
    expect(buttonsOf(gui)).toEqual(["ラッシュする", "ラッシュしない"]);
    pressDialogButton(app, "ラッシュする");
    const me = app.session!.state.players.player1;
    expect(me.rush.map((c) => c.instanceId)).toContain(ULT);
    expect(me.discard.map((c) => c.cardId)).toEqual(expect.arrayContaining(["XG6-019", "XG6-006"]));
    expect(app.session!.log.join("\n")).toContain("CPUが「シーロンの光」であなたの手札から「アルティメットダイボウケン」を選んだ");
  });

  it("「ラッシュしない」を選ぶと手札に残り、シーロンの光では出せなくなって先に進む", () => {
    const app = rushableBoard();
    useShiron(app);
    pressDialogButton(app, "ラッシュしない");
    const state = app.session!.state;
    expect(state.pendingEffectChoice).toBeUndefined();
    expect(state.players.player1.hand.map((c) => c.instanceId)).toContain(ULT);
    expect(state.players.player1.shironLightRushInstanceId).toBeUndefined();
    expect(app.session!.log.join("\n")).toContain("あなたは「シーロンの光」で「アルティメットダイボウケン」をラッシュしなかった");
  });

  it("素材の選び方が2通り以上あるときは「ラッシュする」で素材の窓が開き、やめると2択に戻る", () => {
    const app = rushableBoard(2);
    useShiron(app);
    pressDialogButton(app, "ラッシュする");
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    pressDialogButton(app, "選ばない");
    expect(buttonsOf(app.view().gui!)).toEqual(["ラッシュする", "ラッシュしない"]);
    pressDialogButton(app, "ラッシュする");
    const ids = app.view().gui!.dialog!.cards.map((c) => c.instanceId);
    app.dispatch(input.select(ids.indexOf("XG6-019-81"), true));
    app.dispatch(input.select(ids.indexOf("XG6-006-70"), true));
    pressDialogButton(app, "選択を確定");
    expect(app.session!.state.players.player1.rush.map((c) => c.instanceId)).toContain(ULT);
    expect(app.session!.state.players.player1.discard.map((c) => c.instanceId)).toContain("XG6-019-81");
  });

  it("ラッシュできないカードなら、選ばれたカードを「閉じる」の窓で見せるだけで、閉じるまで CPU は進まない", () => {
    const app = shironBoard("player1");
    const gui = useShiron(app);
    expect(titleOf(gui)).toBe("CPUがあなたの手札から1枚選んだ（シーロンの光）");
    expect(gui.dialog!.cards.map((c) => c.instanceId)).toEqual([ULT]);
    expect(buttonsOf(gui)).toEqual(["閉じる"]);
    const version = app.session!.version;
    for (let i = 0; i < 5; i++) app.tick();
    expect(app.session!.version).toBe(version);
    app.dispatch(input.confirm);
    for (let i = 0; i < 10 && app.session!.state.pendingEffectChoice; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice).toBeUndefined();
  });

  it("CPU が使う: 自分が選んだカードは「公開を確認」の窓で見せ、同じカードの窓を重ねない", () => {
    const app = shironBoard("player2");
    for (let i = 0; i < 20 && app.session!.state.pendingEffectChoice?.kind !== "shiron_light"; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.shironLightMeta?.step).toBe("pick");
    app.dispatch(input.select(0, true));
    expect(app.session!.state.pendingEffectChoice?.shironLightMeta?.step).toBe("reveal");
    const gui = app.view().gui!;
    expect(gui.dialog!.buttons.map((b) => b.text)).toContain("公開を確認");
    // 選んだカードだけがオモテで見える（残りの手札は出さない）。
    expect(gui.dialog!.cards.map((c) => [c.instanceId, c.kind])).toEqual([[`${PICKED}-91`, "unit"]]);
    pressDialogButton(app, "公開を確認");
    expect(app.session!.state.pendingEffectChoice).toBeUndefined();
    expect(app.session!.log.join("\n")).toContain("あなたが「シーロンの光」でCPUの手札から「アルティメットダイボウケン」を選んだ");
  });

  // 上の窓を直したときに見つけた同じ描き方: 見ないで選ぶ相手の手札が、選べる枚数に達すると残りだけオモテで見えていた。
  it("RS-594 ガンパード: 相手の手札を3枚チェックしても、残りの手札は裏向きのまま", () => {
    const app = shironBoard("player1");
    const state = app.session!.state as { pendingEffectChoice?: unknown; players: Record<string, { hand: unknown[] }> };
    const ids = ["RS-124-81", "RS-124-82", "RS-124-83", "RS-124-84"];
    state.players.player2!.hand = ids.map((instanceId) => ({ instanceId, cardId: "RS-124" }));
    state.pendingEffectChoice = {
      playerId: "player1", effectId: "rs594_gunpard_gun", sourceCardId: "RS-594", sourceInstanceId: "RS-594-80", kind: "select_hand", phasePlayerId: "player1",
      validInstanceIds: ids, selectedInstanceIds: [], selectCount: 3, optional: true, set8dMeta: { selected: [], maxCount: 3, ownerId: "player2" },
    };
    app.session!.version++;
    for (const row of [0, 1, 2]) app.dispatch(input.select(row, true));
    const cards = app.view().gui!.dialog!.cards;
    expect(cards.filter((c) => c.checked)).toHaveLength(3);
    expect(cards.map((c) => c.kind)).toEqual(ids.map(() => "hidden"));
  });
});

// 利用者の依頼（2026-12-24）: 「残り4枚も直して」。相手にカードを1枚選ばせる RS-183・RS-389・RS-475・XG3-049 も、何が選ばれたかを窓とログで
// 知らせる（engine sweep/opponentPickAllCards.test.ts がカードごとの確認）。
describe("相手に1枚選ばせる効果の窓（RS-183・RS-389 など）", () => {
  type Loose = { pendingEffectChoice?: unknown; phase: string; activePlayer: string; players: Record<string, Record<string, unknown[]>> };
  const card = (instanceId: string, cardId: string, extra = {}) => ({ instanceId, cardId, ...extra });
  function boardWith(set: (state: Loose) => void): AppController {
    const app = startGui(5);
    const payload = parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rk080-vrv-master.json", import.meta.url), "utf-8")))!;
    set(payload.state as unknown as Loose);
    app.startSharedMatch(payload);
    return app;
  }
  const titleOf = (gui: GuiView) => gui.dialog!.titleLines.map((l) => l.text).join("");
  const noticeOf = (gui: GuiView) => ({ title: titleOf(gui), cards: gui.dialog!.cards.map((c) => c.cardId), buttons: gui.dialog!.buttons.map((b) => b.text) });
  const DISCARD = [card("RS-057-81", "RS-057"), card("RS-124-82", "RS-124"), card("RS-058-83", "RS-058")];

  /** RS-389 ゴーブルー: シャッフルした後の、相手（picker）が選ぶ選択。 */
  const lifeSearchPick = (picker: "player1" | "player2") =>
    boardWith((s) => {
      const owner = picker === "player1" ? "player2" : "player1";
      s.phase = "battle";
      s.activePlayer = picker;
      s.players[owner]!.discard = DISCARD.map((c) => ({ ...c, faceDown: true }));
      s.pendingEffectChoice = {
        playerId: picker, effectId: "rs389_life_search_pick", sourceCardId: "RS-389", sourceInstanceId: "RS-389-80", kind: "select_unit", phasePlayerId: owner,
        validInstanceIds: DISCARD.map((c) => c.instanceId), selectedInstanceIds: [], optional: false,
      };
    });

  it("RS-389 を CPU が使う: 選ぶ窓では3枚とも裏向きで、選んだあとに選んだカードを見せる", () => {
    const app = lifeSearchPick("player1");
    const picking = app.view().gui!.dialog!;
    expect(picking.cards.map((c) => c.kind)).toEqual(["hidden", "hidden", "hidden"]);
    expect(picking.cards.every((c) => c.name === "")).toBe(true);
    app.dispatch(input.select(0, true));
    expect(noticeOf(app.view().gui!)).toEqual({ title: "あなたがCPUの捨札から1枚選んだ（人命検索）", cards: ["RS-057"], buttons: ["閉じる"] });
    expect(app.session!.log.join("\n")).toContain("あなたが「ゴーブルー」（人命検索）でCPUの捨札から「マジレッド」を選んだ → 手札に加えた");
  });

  it("RS-389 を自分が使う: CPU が選んだカードを窓とログで知らせる", () => {
    const app = lifeSearchPick("player2");
    for (let i = 0; i < 20 && !app.view().gui!.dialog; i++) app.tick();
    expect(noticeOf(app.view().gui!)).toEqual({ title: "CPUがあなたの捨札から1枚選んだ（人命検索）", cards: ["RS-057"], buttons: ["閉じる"] });
    expect(app.session!.log.join("\n")).toContain("CPUが「ゴーブルー」（人命検索）であなたの捨札から「マジレッド」を選んだ → 手札に加えた");
  });

  it("RS-183 を自分が使う: 自分の手札から選ばれた3枚は1つの窓で知らせ、CPU の手札から選ばれたカードは窓もログの名前も出さない", () => {
    const mine = [card("RS-057-91", "RS-057"), card("RS-124-92", "RS-124"), card("RS-058-93", "RS-058")];
    const theirs = [card("RS-013-94", "RS-013"), card("RS-013-95", "RS-013"), card("RS-013-96", "RS-013")];
    const app = boardWith((s) => {
      s.phase = "rush";
      s.activePlayer = "player1";
      for (const p of ["player1", "player2"]) Object.assign(s.players[p]!, { command: [], operation: [] });
      s.players.player1!.hand = mine;
      s.players.player2!.hand = theirs;
      s.players.player2!.deck = Array.from({ length: 6 }, (_, i) => card(`RS-013-6${i}`, "RS-013"));
      s.pendingEffectChoice = {
        playerId: "player1", effectId: "kuroko_memory", sourceCardId: "RS-183", kind: "optional_deck_draw", phasePlayerId: "player1",
        validInstanceIds: ["draw"], selectedInstanceIds: [], optional: true,
        kurokoMeta: { initiatorId: "player1", actorId: "player1", stage: "draw", drawn: 0, returnsLeft: 3 },
      };
    });
    const skip = app.view().gui!.dialog!.buttons.findIndex((b) => /しない|やめる|終える/.test(b.text));
    expect(skip).toBeGreaterThanOrEqual(0);
    pressDialogButton(app, app.view().gui!.dialog!.buttons[skip]!.text);
    const notice = noticeOf(app.view().gui!);
    expect(notice.title).toBe("CPUがあなたの手札から3枚選んだ（黒子ロボの記憶操作）");
    expect([...notice.cards].sort()).toEqual(["RS-057", "RS-058", "RS-124"]);
    app.dispatch(input.confirm);
    for (let i = 0; i < 200 && app.session!.state.pendingEffectChoice; i++) {
      app.tick();
      expect(app.view().gui!.dialog?.titleLines.map((l) => l.text).join("") ?? "").not.toContain("CPUの手札から");
    }
    expect(app.session!.state.pendingEffectChoice).toBeUndefined();
    expect(app.view().gui!.dialog).toBeUndefined();
    const log = app.session!.log.join("\n");
    expect(log).toContain("CPUが「黒子ロボの記憶操作」であなたの手札から「マジレッド」を選んだ → 山札の上に戻した");
    expect(log).toContain("あなたが「黒子ロボの記憶操作」でCPUの手札から1枚選んだ → 山札の上に戻した");
    expect(log).not.toContain("シーロンの光");
  });
});
