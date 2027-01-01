import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { parseSharePayload } from "./share";

// 2026-12-17: choices that only differ by which card is picked used to come up as a list of rows
// (「コマンドを支払って使う: ○○ / △△（種類:カテゴリ）」 once per card). They now open the card window.
// The boards are the ones the before/after captures were taken on (one per kind).

function open(board: string): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL(`./fixtures/share-rows-${board}.json`, import.meta.url), "utf8")))!);
  for (let i = 0; i < 5; i++) app.tick();
  return app;
}

/** Opens the card's popup and runs its only verb (「コマンドを支払って使う」). */
function useCard(app: AppController, instanceId: string): void {
  const rows = app.view().gui!.rows;
  let found = false;
  rows.forEach((row, r) => row.tiles.forEach((tile, slot) => {
    if (tile.instanceId === instanceId) {
      app.dispatch(input.focusTile(r, slot));
      found = true;
    }
  }));
  expect(found).toBe(true);
  app.dispatch(input.confirm);
  expect(app.view().gui!.dialog).toBeFalsy();
  app.dispatch(input.confirm);
}

function dialog(app: AppController) {
  const d = app.view().gui!.dialog!;
  expect(d).toBeTruthy();
  return { title: d.titleLines.map((l) => l.text).join(""), cards: d.cards.map((c) => c.instanceId), buttons: d.buttons.map((b) => b.text), raw: d };
}

function pressCard(app: AppController, instanceId: string): void {
  const index = dialog(app).cards.indexOf(instanceId);
  expect(index).toBeGreaterThanOrEqual(0);
  app.dispatch(input.select(index, true));
}

function pressButton(app: AppController, text: string): void {
  const d = dialog(app).raw;
  const index = d.buttons.findIndex((b) => b.text.includes(text));
  if (index < 0) throw new Error(`no dialog button 「${text}」: ${d.buttons.map((b) => b.text).join(" / ")}`);
  app.dispatch(input.select(d.cards.length + d.buttonOffset + index, true));
}

/** The move the player started: the payment it opened carries it (or the move itself when nothing was paid). */
function started(app: AppController): string {
  return JSON.stringify(app.session!.state.pendingCommandPayment ?? app.session!.state.log.at(-1));
}

describe("choices that differ by a card open the card window, not a list of rows", () => {
  it("1. ゼロノスAF RK-139: the 追加条件 card is picked in the window", () => {
    const app = open("1-zeronos-af");
    useCard(app, "RK-139#0");
    expect(dialog(app)).toMatchObject({ title: "「仮面ライダーゼロノスAF」をラッシュ: 追加条件で捨札にする手札を選ぶ追加条件：自分の手札を1枚選び捨札にする", cards: ["PR-004#1", "BK-004#2", "PK-004~27", "RK-032~28", "BK-006~29"], buttons: ["やめる（盤面に戻る）"] });
    pressCard(app, "PK-004~27");
    expect(app.session!.state.pendingCommandPayment?.sourceInstanceId).toBe("RK-139#0");
    expect(started(app)).toContain("PK-004~27");
  });

  it("2. 龍騎サバイブ PK-012: two copies of the same material are told apart by where they are", () => {
    const app = open("2-ryuki-survive");
    useCard(app, "PK-012#0");
    expect(dialog(app).cards).toEqual(["PK-001#6", "PK-001~117"]);
    pressCard(app, "PK-001~117");
    expect(started(app)).toContain("PK-001~117");
  });

  it("3. ドラゴンレンジャー×ティラノレンジャー XG7-007: the extra command to hold is picked in the window", () => {
    const app = open("3-dragon-tyranno");
    useCard(app, "XG7-007#0");
    expect(dialog(app).cards).toEqual(["BK-001#4", "BK-002#5", "PK-005~189", "RS-004~190"]);
    pressCard(app, "BK-002#5");
    expect(started(app)).toContain("BK-002#5");
  });

  it("4. オーラパワー RS-011: the target is picked in the window, or left to the effect", () => {
    const app = open("4-aura-power");
    useCard(app, "RS-011#op");
    const d = dialog(app);
    // 「自軍Sユニットを1体選ぶ」— ラッシュエリアの4体と、バトルエリアの2体
    expect(d.cards).toEqual(["PR-008~393", "RS-338~394", "PK-001~395", "RK-025~396", "PR-004~391", "RK-311~392"]);
    expect(d.buttons).toEqual(["対象を先に選ばずに使う（効果のときに選ぶ）", "やめる（盤面に戻る）"]);
    pressCard(app, "PK-001~395");
    expect(started(app)).toContain("PK-001~395");

    // Without a target the operation asks for it when it resolves.
    const later = open("4-aura-power");
    useCard(later, "RS-011#op");
    pressButton(later, "対象を先に選ばずに使う");
    const session = later.session!;
    expect(session.state.pendingCommandPayment?.sourceInstanceId).toBe("RS-011#op");
    expect(started(later)).not.toContain("PK-001~395");
    for (let i = 0; i < 10 && session.state.pendingCommandPayment; i++) {
      const pay = session.humanOptions().findIndex((o) => o.action.type === "resolve_command_payment");
      expect(pay).toBeGreaterThanOrEqual(0);
      expect(session.chooseHuman(pay)).toMatchObject({ ok: true });
    }
    const choice = session.state.pendingEffectChoice;
    expect(choice).toBeTruthy();
    expect(JSON.stringify(choice)).toContain("PK-001~395");
  });

  it("5. サイバースライダー RS-021: up to two hand cards are ticked in the first window", () => {
    const app = open("5-cyber-slider");
    useCard(app, "RS-021#0");
    let d = dialog(app);
    expect(d.title).toContain("カードを2枚まで選んで確定（0枚選択中）");
    expect(d.cards).toEqual(["PR-004#1", "BK-004#2", "PK-004~303", "RK-032~304", "BK-006~305"]);
    pressCard(app, "PR-004#1");
    d = dialog(app);
    expect(d.title).toContain("（1枚選択中）");
    expect(d.buttons[0]).toBe("この組み合わせで確定（1枚）");
    pressCard(app, "PK-004~303");
    d = dialog(app);
    expect(d.title).toContain("（2枚選択中）");
    expect(d.buttons[0]).toBe("この組み合わせで確定（2枚）");
    // A third card cannot be ticked.
    const third = d.raw.cards.find((c) => c.instanceId === "RK-032~304")!;
    expect(third.caption).toContain("対象外");
    pressButton(app, "この組み合わせで確定（2枚）");
    const run = started(app);
    expect(run).toContain("PR-004#1");
    expect(run).toContain("PK-004~303");

    // One card is enough too.
    const one = open("5-cyber-slider");
    useCard(one, "RS-021#0");
    pressCard(one, "BK-006~305");
    pressButton(one, "この組み合わせで確定（1枚）");
    expect(started(one)).toContain("BK-006~305");
    expect(started(one)).not.toContain("PR-004#1");
  });

  it("6. 仮面ライダージョーカー XG6-040: the ロストドライバー is picked in the window, or none", () => {
    const app = open("6-lost-driver");
    useCard(app, "XG6-040#0");
    const d = dialog(app);
    expect(d.cards).toEqual(["XG7-045~x0", "XG7-045~x1"]);
    expect(d.buttons).toEqual(["ドライバーを使わずに出す", "やめる（盤面に戻る）"]);
    pressCard(app, "XG7-045~x1");
    // Rushing through the driver pays by holding that driver alone.
    expect(app.session!.state.pendingCommandPayment?.validInstanceIds).toEqual(["XG7-045~x1"]);

    const none = open("6-lost-driver");
    useCard(none, "XG6-040#0");
    pressButton(none, "ドライバーを使わずに出す");
    expect(none.session!.state.pendingCommandPayment?.sourceInstanceId).toBe("XG6-040#0");
    expect(none.session!.state.pendingCommandPayment?.validInstanceIds.length).toBeGreaterThan(1);
  });

  it("8. バトルフィーバーロボ RS-440【武器換装】: the three commands are ticked in one window", () => {
    const app = open("8-battle-fever");
    let d = dialog(app);
    expect(d.title).toContain("カードを3枚選んで確定（0枚選択中）");
    expect(d.cards).toHaveLength(5);
    for (const id of d.cards.slice(0, 3)) pressCard(app, id);
    d = dialog(app);
    expect(d.buttons[0]).toBe("この組み合わせで確定（3枚）");
    expect(d.raw.cards.filter((c) => c.caption?.includes("対象外"))).toHaveLength(2);
    const before = app.session!.version;
    pressButton(app, "この組み合わせで確定（3枚）");
    expect(app.session!.version).not.toBe(before);
    expect(app.session!.state.pendingCommandPayment).toBeUndefined();
  });
});
