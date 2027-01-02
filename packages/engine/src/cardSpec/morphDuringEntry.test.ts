/**
 * 効果で敵軍ユニットが続けてラッシュされ、そのたびに自軍ユニットがモーフするときの順番（R-TIME-04・R-TIME-08・R-KW-MORPH-03）。
 * 2027-01-02 報告（?s=9LdbWAQ4）。1体のラッシュへの反応（モーフ・「ラッシュされたとき」・出たユニットの効果）をすべて終えてから、次のユニットに進む。
 * 全ユニットの確認は sweep/morphDuringEntryAllCards、報告の盤面は client-core の shareRs284SwanKiba.test.ts。
 */
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allUnits, prompting, runSwan, swanBoard, type Run } from "../sweep/morphDuringEntryBoard";
import { runAllWays, allCards } from "../sweep/allTriggers";
import { withMarkers } from "../sweep/effectRushWatch";
import { inst } from "./RS1-001-023.helpers";

const unit = (id: string) => allUnits.find((d) => d.id === id)!;
/** モーフの選択がどの敵軍ユニットへの反応で開いたか（開いた順）。 */
const reactedTo = (r: Run) => r.swaps.map(([step]) => step!.before.pendingMorph?.rushedInstanceId.split(":")[1]);
const choices = (r: Run) => r.swaps.map((steps) => steps.slice(1).map(({ before }) => before.pendingEffectChoice?.effectId).filter((id) => id !== "morph_replacement"));
const isSkip = (a: GameAction) => /^(skip|pass|decline)/.test(a.type);

describe("敵軍ユニットが続けてラッシュされる間のモーフの順番", () => {
  it("XG2-063【鬼幻術・鬼火】は、前のモーフが終わってから、次の敵軍ユニットのラッシュに反応する", () => {
    const r = runSwan(swanBoard(unit("PK-001"), 3, { battle: [inst("XG2-063", "hibiki")] }), "decline");
    expect(r.error).toBeUndefined();
    expect(reactedTo(r)).toEqual(["f0", "f1", "f2"]);
    expect(choices(r)).toEqual([["xg2_063_onibi"], ["xg2_063_onibi"], []]);
  });

  it("前のモーフの効果で、まだ順番の来ていない敵軍ユニットが場を離れても、そのユニットへのモーフは選べる", () => {
    // RS-328【デストラクションファイヤー】: 相手は自分自身のユニットを1体選び、山札に戻す（敵軍ユニットの数が自軍コマンドの数より多いとき）。
    const b = swanBoard(unit("RS-328"), 3);
    const { player1 } = b.players;
    const start: GameState = { ...b, players: { ...b.players, player1: { ...player1, command: player1.command.slice(0, 3) } } };
    const r = runSwan(start, "last", (s, legal) =>
      s.pendingEffectChoice?.effectId === "rs328_destruction_fire_pick" ? legal.find((a) => "instanceId" in a && a.instanceId === "TST-UNIT-0:f2") : undefined,
    );
    expect(r.error).toBeUndefined();
    expect(r.swaps[1]![0]!.before.players.player2.rush.some((c) => c.instanceId === "TST-UNIT-0:f2")).toBe(false);
    expect(reactedTo(r)).toEqual(["f0", "f1", "f2"]);
  });

  it("モーフで出たユニットの効果でラッシュされた敵軍ユニットに反応したあと、元のラッシュへの残りのモーフに戻る", () => {
    // RK-276【キョクギンジャンママ】で相手の手札の S ユニットを出す。自軍にはモーフを持つユニットが2体いる。
    const b = swanBoard(unit("RK-276"), 2, { battle: [inst("RK-276", "c")] });
    const { player2 } = b.players;
    const start: GameState = { ...b, players: { ...b.players, player2: { ...player2, hand: [player2.hand[0]!], deck: player2.deck.filter((c) => c.cardId !== "TST-UNIT-0") } } };
    const asked: (string | undefined)[] = [];
    const r = runSwan(start, "last", (s, legal) => {
      if (s.pendingEffectChoice?.effectId === "morph_replacement") {
        const rushed = s.pendingMorph?.rushedInstanceId.split(":")[1];
        asked.push(rushed);
        return rushed === "eh1" ? legal.find(isSkip) : undefined;
      }
      return undefined;
    });
    expect(r.error).toBeUndefined();
    expect(asked).toEqual(["f0", "eh1", "eh1", "f0", "f1", "f1"]);
  });

  it("RS-120【空輸搬送】で出したユニットへのモーフの効果が終わってから、ゴーゴージャイロ自身へのモーフに進む", () => {
    // 2027-01-02「効果でラッシュされる場合で同様の不具合がないかも調べて」で見つけた。グリーンホバーの選択のあと、出たユニットの効果の前に次のモーフが開いていた。
    const card = allCards.find((d) => d.id === "RS-120")!;
    const order: string[] = [];
    runAllWays(
      card,
      "first",
      withMarkers("battle"),
      () => ({
        pick: (s, actions) => {
          const c = s.pendingEffectChoice;
          if (c?.effectId === "morph_replacement") return actions.find((a) => !isSkip(a));
          return c?.sourceCardId === "RS-385" || c?.sourceCardId === "RS-504" ? actions.find(isSkip) : undefined;
        },
        afterAction: (before, after) => {
          const c = after.pendingEffectChoice;
          if (!c || c === before.pendingEffectChoice) return;
          if (c.effectId === "morph_replacement") order.push(after.pendingMorph!.rushedInstanceId.endsWith("#0") ? "ジャイロへのモーフ" : "出たユニットへのモーフ");
          if (c.sourceCardId === "RS-385") order.push("特殊消化弾");
          if (c.sourceCardId === "RS-504") order.push("獣人メレ");
        },
      }),
      new Set(["rush"]),
    );
    expect(order).toEqual(["出たユニットへのモーフ", "特殊消化弾", "獣人メレ", "ジャイロへのモーフ", "特殊消化弾", "獣人メレ"]);
  });

  it("相手（player2）の番でも同じ順に進む", () => {
    const r1 = runSwan(swanBoard(unit("RK-245"), 3, { rush: [inst("RS-504", "mele")] }), "last");
    const end = mirrored(swanBoard(unit("RK-245"), 3, { rush: [inst("RS-504", "mele")] }));
    const own = r1.swaps.flat().map(({ before }) => before.pendingEffectChoice?.effectId);
    expect(end.slice(-own.length)).toEqual(own);
    expect(own.filter((id) => id === "morph_replacement")).toHaveLength(3);
  });
});

/** 盤面を左右入れ替えて（player2 の番で）同じ手を選び、開いた選択を順に返す。 */
function mirrored(b: GameState): (string | undefined)[] {
  const swapIds = (v: unknown): unknown => JSON.parse(JSON.stringify(v).replace(/"player([12])"/g, (_, n) => `"player${3 - Number(n)}"`));
  const { definitions, ...rest } = b;
  let s = { ...(swapIds(rest) as Omit<GameState, "definitions">), definitions } as GameState;
  const opened: (string | undefined)[] = [];
  const act = (a: GameAction | undefined) => {
    const r = applyAction(s, a!);
    if (!r.ok) throw new Error(`${opened.join(" → ")}: ${r.error}`);
    s = r.state;
  };
  act(getLegalActions(s).find((a) => a.type === "move_to_battle" && a.instanceId === "RS-284:swan"));
  while (prompting(s)) {
    if (opened.length > 100) throw new Error("100手で終わらない");
    opened.push(s.pendingEffectChoice?.effectId);
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/cancel/.test(a.type));
    const use = legal.filter((a) => !isSkip(a));
    const must = /^(swan_wing|morph_replacement)/.test(s.pendingEffectChoice?.effectId ?? "");
    act(must ? use[0] : s.pendingEffectChoice ? (use.at(-1) ?? legal[0]) : (legal.find(isSkip) ?? legal[0]));
  }
  return opened;
}
