/**
 * 順番を選ぶ窓（orderedPicks）は、残りが1枚（1体）になったら最後の番号が自動で付き、「この順で確定（N枚）」を押すまで開いたまま
 * （山札に戻す順番の窓と同じ動き）。
 *
 * 2026-12-16 の報告: クウガUF（SK-004）【凄まじき戦士】の重ねる順の窓で、4枚のうち3枚を選ぶと4枚目が選べず、確定が「3枚」と出た。
 * ルール側は3枚選んだ時点で残りの1枚を一番下に重ねて選択を閉じるので、窓は4枚目に番号を付けず、3枚と数えていた。
 * 利用者の決定（同日）: 山札に戻す順番の窓と同じ動きに揃え、この形はなくす。
 *
 * 横展開（残り1枚（1体）を自動で決める順番の選択）:
 *  - SK-004 クウガUF・RK-277 ン・ダグバ・ゼバ（重ねる順）
 *  - RK-087 ゼクトマイザー（出す順番・並べ替え。全カードの窓は sweep/checkWindowAllCards.test.ts）
 *  - RS-397 タイムジェット1【予期せぬ出現】（敵軍バトルエリアの並べ替え。番号が付かずチェックだった）
 *  - RS-284 ホワイトスワン【スワンウィング】（処理の順。番号が付かずチェックだった）
 *  - XG5-061 バッファローアンデッド【スペード8－マグネット】（出す順番。最後の1体は選ぶ手だけが残る）
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "@rangers-strike/engine";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { beltUsed, cardIn, deckCards, inst, pick, powerCards, releasedCat, st } from "../../../engine/src/cardSpec/PROMO1-PK-SK.helpers";
import { rushBoard, rushedInstead } from "../../../engine/src/cardSpec/XG5-061-080.helpers";
import { openReorderEnemyBattle } from "../../../engine/src/rules/legend1/set6NamedEffectsB";
import { act, enter, passEntry } from "../../../engine/src/cardSpec/XG5-001-020.helpers";

type Dialog = NonNullable<NonNullable<ReturnType<AppController["view"]>["gui"]>["dialog"]>;

function open(state: GameState): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(parseSharePayload({ v: 1, cpuLevel: 1, state })!);
  return app;
}

const dialog = (app: AppController): Dialog => app.view().gui!.dialog!;
const total = (d: Dialog) => d.moreLeft + d.cards.length + d.moreRight;

/** 番号の付いていないカードを、見えている順に1枚ずつ選ぶ（n 枚）。選んだカードの id を返す。 */
function pickInOrder(app: AppController, n: number): string[] {
  const picked: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = dialog(app);
    const at = d.cards.findIndex((c) => c.actionable && !c.order);
    expect(at, `${i + 1}枚目を選べる`).toBeGreaterThanOrEqual(0);
    picked.push(d.cards[at]!.instanceId!);
    app.dispatch(input.select(d.moreLeft + at, true));
  }
  return picked;
}

/** 残り1枚を除いて選ぶと、最後の1枚に番号が付き、「この順で確定（N枚）」が出る。押して閉じ、選んだ順（最後の1枚まで）を返す。 */
function orderAllButLast(app: AppController, effectId: string): string[] {
  const d0 = dialog(app);
  const ids = d0.cards.filter((c) => c.actionable).map((c) => c.instanceId!);
  const n = ids.length;
  expect(n).toBeGreaterThanOrEqual(2);
  const picked = pickInOrder(app, n - 1);
  const d = dialog(app);
  const last = ids.find((id) => !picked.includes(id))!;
  const orders = Object.fromEntries(d.cards.map((c) => [c.instanceId, c.order]));
  expect(picked.map((id) => orders[id])).toEqual(picked.map((_, i) => i + 1));
  expect(orders[last], "最後の1枚に最後の番号が付く").toBe(n);
  const confirm = d.buttons.findIndex((b) => b.text === `この順で確定（${n}枚）`);
  expect(confirm, d.buttons.map((b) => b.text).join("/")).toBeGreaterThanOrEqual(0);
  // まだ送っていない（確定を押すまで開いたまま）。
  expect(app.session!.state.pendingEffectChoice?.effectId).toBe(effectId);
  app.dispatch(input.select(total(d) + d.buttonOffset + confirm, true));
  expect(app.session!.state.pendingEffectChoice?.effectId).not.toBe(effectId);
  return [...picked, last];
}

describe("順番を選ぶ窓は、最後の1枚に番号が自動で付く", () => {
  it("SK-004 クウガUF【凄まじき戦士】: 3枚選ぶと4枚目が4番になり「この順で確定（4枚）」。選んだ順に重なる（2026-12-16 報告）", () => {
    let s = beltUsed("BK-011", "MA", 3, {
      hand: [inst("SK-004", "uf")],
      operation: [inst("RK-102", "a"), inst("RK-271", "b"), inst("RK-330", "d"), inst("RK-271", "e")],
    });
    s = pick(s, "SK-004:uf");
    for (const id of ["RK-102:a", "RK-271:b", "RK-330:d", "RK-271:e"]) if (s.pendingEffectChoice?.effectId !== "sk004_majiki_stack") s = pick(s, id);
    expect(s.pendingEffectChoice?.effectId).toBe("sk004_majiki_stack");
    const app = open(s);
    expect(dialog(app).cards.filter((c) => c.actionable)).toHaveLength(4);
    const order = orderAllButLast(app, "sk004_majiki_stack");
    const under = cardIn(app.session!.state, "player1", "SK-004:uf")!.stackedCards!.map((c) => c.instanceId);
    expect([...under].sort()).toEqual([...order].sort());
    expect(under).toHaveLength(4);
  });

  it("SK-004: 自動で番号が付いた4枚目を外すと、3枚目の番号も外れて2枚を選び直せる", () => {
    let s = beltUsed("BK-011", "MA", 3, {
      hand: [inst("SK-004", "uf")],
      operation: [inst("RK-102", "a"), inst("RK-271", "b"), inst("RK-330", "d"), inst("RK-271", "e")],
    });
    s = pick(s, "SK-004:uf");
    for (const id of ["RK-102:a", "RK-271:b", "RK-330:d", "RK-271:e"]) if (s.pendingEffectChoice?.effectId !== "sk004_majiki_stack") s = pick(s, id);
    const app = open(s);
    const picked = pickInOrder(app, 3);
    let d = dialog(app);
    const last = d.cards.findIndex((c) => c.actionable && c.order === 4);
    expect(last).toBeGreaterThanOrEqual(0);
    app.dispatch(input.select(d.moreLeft + last, true));
    d = dialog(app);
    const orders = Object.fromEntries(d.cards.map((c) => [c.instanceId, c.order]));
    expect([orders[picked[0]!], orders[picked[1]!], orders[picked[2]!]]).toEqual([1, 2, undefined]);
    expect(d.cards.filter((c) => c.actionable && !c.order)).toHaveLength(2);
    expect(d.buttons.some((b) => b.text.startsWith("この順で確定"))).toBe(false);
  });

  it("RS-397 タイムジェット1【予期せぬ出現】: 敵軍バトルエリア3体の並べ替えは番号が付き、2体選ぶと3体目が3番。選んだ順に並ぶ", () => {
    const j = inst("RS-397", "j");
    const s0 = st({ phase: "rush", player1: { rush: [j], deck: deckCards(5) }, player2: { battle: [inst("TST-UNIT-0", "e1"), inst("TST-UNIT-2", "e2"), inst("TST-UNIT-0", "e3")], deck: deckCards(5, "e") } });
    // 「これをラッシュしたとき」に開く選択（core/applyAction.ts の手札からのラッシュの後）。
    const s = openReorderEnemyBattle(s0, "player1", j);
    expect(s.pendingEffectChoice?.effectId).toBe("reorder_enemy_battle");
    const app = open(s);
    const order = orderAllButLast(app, "reorder_enemy_battle");
    expect(app.session!.state.players.player2.battle.map((c) => c.instanceId)).toEqual(order);
  });

  it("RS-397: 敵軍バトルエリアが2体でも番号の窓になり、1体選ぶと2体目が2番。「この順で確定（2枚）」を押すまで送らない", () => {
    const j = inst("RS-397", "j");
    const s0 = st({ phase: "rush", player1: { rush: [j], deck: deckCards(5) }, player2: { battle: [inst("TST-UNIT-0", "e1"), inst("TST-UNIT-2", "e2")], deck: deckCards(5, "e") } });
    const app = open(openReorderEnemyBattle(s0, "player1", j));
    const order = orderAllButLast(app, "reorder_enemy_battle");
    expect(app.session!.state.players.player2.battle.map((c) => c.instanceId)).toEqual(order);
  });

  it("RS-284 ホワイトスワン【スワンウィング】: 出した3体の処理の順は番号が付き、2体選ぶと3体目が3番", () => {
    const rush = [inst("RS-279", "s"), inst("TST-UNIT-0", "m"), inst("RS-284", "w")];
    let s = st({ turn: 3, player1: { rush, deck: deckCards(5) }, player2: { command: [inst("TST-UNIT-0", "c1"), inst("TST-UNIT-0", "c2"), inst("TST-UNIT-0", "c3")].map((c) => ({ ...c, held: true })), deck: deckCards(5, "e") } });
    s = passEntry(enter(s, "RS-279:s"));
    s = passEntry(enter(s, "TST-UNIT-0:m"));
    s = enter(s, "RS-284:w");
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: s.pendingEffectChoice!.validInstanceIds[0]! });
    expect(s.pendingEffectChoice?.effectId).toBe("swan_wing_order");
    const app = open(s);
    orderAllButLast(app, "swan_wing_order");
  });

  it("XG5-061 バッファローアンデッド【スペード8－マグネット】: メカ3体の出す順番は、2体選ぶと3体目が3番。選んだ順に出る", () => {
    // 共有の盤面はカード定義を持たないので、本物の「メカ」の S ユニット（RK-031 仮面ライダーG3MILD）を使う。
    const s0 = rushBoard(
      { hand: [inst("XG5-061", "x")], power: powerCards(4), command: releasedCat("DA", 1) },
      { rush: [inst("RK-031", "a"), inst("RK-031", "b"), inst("RK-031", "c")] },
    );
    const s = rushedInstead(s0, "XG5-061:x");
    expect(s.pendingEffectChoice?.effectId).toBe("xg5_061_magnet");
    const app = open(s);
    const order = orderAllButLast(app, "xg5_061_magnet");
    expect(app.session!.state.players.player2.battle.map((c) => c.instanceId)).toEqual(order);
  });
});
