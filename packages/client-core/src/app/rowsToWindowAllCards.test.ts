import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { rowsBoard, type Placement } from "../testing/rowsBoards";
import { actionInstanceIds, actionSubjectId } from "../view/gui";
import { ACTION_LABELS } from "../text/labels";

// 2026-12-17: every card whose 「コマンドを支払って使う」 differs only by a card (a material, a 追加条件 card, an extra
// command to hold, a target, a second card, a driver) opens the card window, never a list of rows. The list is every card
// the sweep of all cards found (each card in hand or in the rush area, the cards its text names placed next to it).
type Row = { id: string; where: "hand" | "rush"; placement: Placement; kind: number };
const CARDS: Row[] = JSON.parse(readFileSync(new URL("./fixtures/rows-to-window-cards.json", import.meta.url), "utf8"));
const KIND_NAMES: Record<number, string> = {
  1: "1. 追加条件・素材を何枚か選ぶ",
  2: "2. 素材を1枚選ぶ",
  3: "3. 追加でホールドするコマンドを選ぶ",
  4: "4. 対象を選ぶ（または効果のときに選ぶ）",
  5: "5. 2枚目のカードも選ぶ",
  6: "6. ドライバーを選ぶ（または使わない）",
};
const NONE_LABELS = ["素材を使わずに出す", "ドライバーを使わずに出す", "対象を先に選ばずに使う（効果のときに選ぶ）", "カードを選ばずに使う"];

function openBoard(row: Row): { app: AppController; subject: string } {
  const { state, subject } = rowsBoard(row.id, row.placement, row.where);
  const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch({ v: 1, cpuLevel: 3, state });
  for (let i = 0; i < 3; i++) app.tick();
  return { app, subject };
}

/** The cards that tell the card's 「コマンドを支払って使う」 moves apart. */
function differingCards(app: AppController, subject: string): string[] {
  const moves = app.session!.humanOptions().filter((o) => o.action.type === "initiate_command_payment" && actionSubjectId(o.action) === subject);
  const sets = moves.map((o) => [...new Set(actionInstanceIds(o.action))]);
  const shared = sets[0]!.filter((id) => sets.every((s) => s.includes(id)));
  return [...new Set(sets.flatMap((s) => s.filter((id) => !shared.includes(id))))];
}

/** Focuses the card, opens its popup and runs 「コマンドを支払って使う」. */
function runUse(app: AppController, subject: string): void {
  let found = false;
  app.view().gui!.rows.forEach((row, r) => row.tiles.forEach((tile, slot) => {
    if (tile.instanceId === subject && !found) {
      app.dispatch(input.focusTile(r, slot));
      found = true;
    }
  }));
  expect(found).toBe(true);
  app.dispatch(input.confirm);
  const label = ACTION_LABELS.initiate_command_payment!;
  for (let k = 0; k < 20 && app.view().gui!.popup && !app.view().gui!.popup!.rows.find((r) => r.selected)?.text.startsWith(label); k++) app.dispatch(input.next);
  if (app.view().gui!.popup) app.dispatch(input.confirm);
}

describe("every card whose choice differs only by a card opens the card window", () => {
  for (const kind of Object.keys(KIND_NAMES).map(Number)) {
    const rows = CARDS.filter((row) => row.kind === kind);
    describe(KIND_NAMES[kind]!, () => {
      it.each(rows.map((row) => [row.id, row] as const))("%s", (_id, row) => {
        const { app, subject } = openBoard(row);
        const cards = differingCards(app, subject);
        expect(cards.length).toBeGreaterThan(0);
        runUse(app, subject);
        const gui = app.view().gui!;
        expect(gui.list).toBeUndefined();
        expect(gui.dialog).toBeTruthy();
        const shown = gui.dialog!.cards.map((c) => c.instanceId);
        expect(shown).toEqual(expect.arrayContaining(cards));
        const buttons = gui.dialog!.buttons.map((b) => b.text);
        expect(buttons).toContain("やめる（盤面に戻る）");
        // No button repeats the card's name the way a row of the old list did.
        expect(buttons.filter((b) => b.startsWith(ACTION_LABELS.initiate_command_payment!))).toEqual([]);
        for (const b of buttons.filter((b) => !b.startsWith("やめる"))) expect(NONE_LABELS.concat(["この組み合わせで確定", "選び直す"]).some((l) => b.startsWith(l))).toBe(true);

        // Picking a card starts the move with that card (ticking more cards first where the window asks for several, and
        // choosing where the material goes where the card can be sent to the 捨札 or the コマンドゾーン).
        const pick = cards[0]!;
        app.dispatch(input.select(shown.indexOf(pick), true));
        for (let step = 0; step < 6; step++) {
          const d = app.view().gui!.dialog;
          if (!d || app.session!.state.pendingCommandPayment) break;
          const texts = d.buttons.map((b) => b.text);
          expect(new Set(texts).size).toBe(texts.length);
          const confirm = texts.findIndex((t) => t.startsWith("この組み合わせで確定"));
          const free = d.cards.findIndex((c) => c.instanceId !== pick && !c.caption?.includes("対象外") && !c.checked);
          const plain = texts.findIndex((t) => !t.startsWith("やめる") && !t.startsWith("選び直す"));
          if (confirm >= 0) app.dispatch(input.select(d.cards.length + d.buttonOffset + confirm, true));
          else if (d.cards.length > 0 && free >= 0) app.dispatch(input.select(free, true));
          else if (d.cards.length === 0 && plain >= 0) app.dispatch(input.select(d.buttonOffset + plain, true));
          else break;
        }
        const state = app.session!.state;
        const startedWith = JSON.stringify(state.pendingCommandPayment ?? state.log.at(-1));
        expect(state.pendingCommandPayment?.sourceInstanceId ?? subject).toBe(subject);
        if (row.kind === 6) expect(state.pendingCommandPayment?.validInstanceIds).toEqual([pick]);
        else expect(startedWith).toContain(pick);
      });
    });
  }
});

// 7: units that hold commands to enter the battle area; 8: effects paid by holding several commands. Both tick the
// commands in one window (「カードをN枚選んで確定」) instead of picking a list of combinations.
const BATTLE_HOLDS: Array<[string, number, number]> = [
  ["RK-104", 7, 2], ["RK-238", 7, 2], ["RK-312", 7, 2], ["RK-330", 7, 3], ["RS-229", 7, 2], ["RS-547", 7, 2], ["XG2-046", 7, 2], ["XG4-020", 7, 2],
  ["XG1-070", 8, 3], ["RS-440", 8, 3], ["XG3-014", 8, 2],
];
const COMMANDS = ["BK-001", "BK-002", "BK-003", "BK-005", "RS-004"];

describe("commands held for a unit or an effect are ticked in one window", () => {
  it.each(BATTLE_HOLDS)("%s (%i): %i commands", (id, kind, count) => {
    const { state, subject } = rowsBoard(id, "hand", "rush");
    state.phase = "battle";
    state.players.player1.command = COMMANDS.map((cardId, i) => ({ instanceId: `${cardId}~k${i}`, cardId, commandHeld: false }));
    const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    app.startSharedMatch({ v: 1, cpuLevel: 3, state });
    const session = app.session!;
    if (kind === 7) {
      runUse(app, subject);
    } else {
      // Into the battle area, then the effect: 発動する / ユニット能力を起動.
      for (let step = 0; step < 6 && session.state.pendingCommandPayment?.kind !== "effect_hold"; step++) {
        const options = session.humanOptions();
        const order = ["move_to_battle", "initiate_command_payment", "activate_field_unit_ability"];
        let index = options.findIndex((o) => order.includes(o.action.type) && JSON.stringify(o.action).includes(subject));
        if (index < 0) index = options.findIndex((o) => o.label === "発動する");
        // バトルフィーバーロボ: its 【武器換装】 is offered once it has attacked.
        if (index < 0) index = options.findIndex((o) => o.action.type === "battle" && JSON.stringify(o.action).includes(subject));
        expect(index).toBeGreaterThanOrEqual(0);
        session.chooseHuman(index);
      }
    }
    const payment = session.state.pendingCommandPayment!;
    expect(payment.kind).toBe(kind === 7 ? "battle_entry" : "effect_hold");
    const gui = app.view().gui!;
    expect(gui.list).toBeUndefined();
    let d = gui.dialog!;
    expect(d.titleLines.map((l) => l.text).join("")).toContain(`カードを${count}枚選んで確定（0枚選択中）`);
    expect(d.cards.map((c) => c.instanceId)).toEqual(expect.arrayContaining(COMMANDS.map((c, i) => `${c}~k${i}`)));
    const ticked = d.cards.slice(0, count).map((c) => c.instanceId);
    for (const id of ticked) app.dispatch(input.select(app.view().gui!.dialog!.cards.findIndex((c) => c.instanceId === id), true));
    d = app.view().gui!.dialog!;
    const confirm = d.buttons.findIndex((b) => b.text === `この組み合わせで確定（${count}枚）`);
    expect(confirm).toBeGreaterThanOrEqual(0);
    expect(d.cards.filter((c) => c.caption?.includes("対象外"))).toHaveLength(COMMANDS.length - count);
    app.dispatch(input.select(d.cards.length + d.buttonOffset + confirm, true));
    expect(session.state.pendingCommandPayment?.sourceInstanceId === subject).toBe(false);
    const held = session.state.players.player1.command.filter((c) => c.commandHeld).map((c) => c.instanceId);
    expect(held.sort()).toEqual([...ticked].sort());
  });
});


describe("a material that can go to the 捨札 or the コマンドゾーン", () => {
  it("カメロックSM XG2-099: after the material, the window asks where it goes", () => {
    const { app, subject } = openBoard({ id: "XG2-099", where: "hand", placement: "rush", kind: 2 });
    runUse(app, subject);
    let d = app.view().gui!.dialog!;
    expect(d.cards.map((c) => c.instanceId)).toEqual(["XG2-098~a0", "XG2-098~b0"]);
    expect(d.buttons.map((b) => b.text)).toEqual(["素材を使わずに出す", "やめる（盤面に戻る）"]);
    app.dispatch(input.select(1, true));
    d = app.view().gui!.dialog!;
    expect(d.titleLines.map((l) => l.text).join("")).toContain("素材の送り先を選ぶ");
    expect(d.buttons.map((b) => b.text)).toEqual(["素材を捨札に送る", "素材をコマンドゾーンに送る", "やめる（盤面に戻る）"]);
    app.dispatch(input.select(d.buttonOffset + 1, true));
    expect(app.session!.state.pendingCommandPayment?.continuation).toMatchObject({ zordMaterialInstanceId: "XG2-098~b0", zordMaterialDestination: "command" });
  });
});
