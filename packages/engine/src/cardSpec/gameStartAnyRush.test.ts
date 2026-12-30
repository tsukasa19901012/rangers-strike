/**
 * XG7-059 トリガー・ドーパント【ゲームスタート……】は、手札からのラッシュ以外で発動した「ラッシュしたとき」にも使える。
 *
 * 出典: 本文「効果に「ラッシュしたとき」とある敵軍ユニットがその効果を発動するとき、それを実行する前に、これを自軍ラッシュエリアに出してもよい。
 *       そうしたとき、その効果は無効になる。」（「手札から」は無い。RK-208 の本文は「手札からラッシュされたとき」）、atwiki/page-2277 XG5-010 Q2
 *       （ほかのカードの効果で発動した「ラッシュしたとき」も、そのユニットの効果として対象になる）。
 * 全ユニット × 効果・モーフ・置き換えは sweep/onRushDeclarationAllCards.test.ts・sweep/gameStartEveryRouteAllCards.test.ts、ほかのカードが発動した
 * 「ラッシュしたとき」は sweep/gameStartFiredByOthers.test.ts。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { updatePlayer } from "../core/helpers";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { mk, ownTurnBoard } from "../sweep/effectBoard";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { accept, deckCards, enemyAttacks, enemyTurn, inst, powerCards, releasedCat, resolveAll, sUnit, zoneOf } from "./XG6-001-022.helpers";

const START = "xg7059_game_start";
const trigger = () => ({ ...inst("XG7-059", "tg"), faceDown: false });
const effect = (s: GameState) => s.pendingEffectChoice?.effectId;
const act = (s: GameState, find: (a: GameAction) => boolean): GameState => {
  const actor = getActionPlayerId(s);
  const a = getLegalActions(s).find((x) => x.playerId === actor && find(x));
  if (!a) throw new Error(`手が無い: ${effect(s)}`);
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
};
/** 窓には stop で答え、ほかの選択は「する」の先頭で進める。 */
function finish(start: GameState, stop: boolean): { state: GameState; asked: number } {
  let s = start;
  let asked = 0;
  for (let i = 0; i < 60; i += 1) {
    if (!Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))) return { state: s, asked };
    const window = effect(s) === START;
    if (window) asked += 1;
    s = act(s, (a) => !/cancel/.test(a.type) && (window && !stop ? a.type === "skip_effect_choice" : !/^(skip|pass|decline)/.test(a.type) || getLegalActions(s).filter((x) => !/cancel/.test(x.type)).every((x) => /^(skip|pass|decline)/.test(x.type))));
  }
  throw new Error(`終わらない: ${effect(s)}`);
}
describe("2体を同時に出したとき", () => {
  it("1体ずつ聞く。1体目を見送り、2体目に使える", () => {
    const [a, b] = ["RS-036", "RS-039"].map((id) => mk(id));
    const s0 = ownTurnBoard("rush", { rush: [a!, b!] }, 7);
    const p2 = s0.players.player2;
    const placed: GameState = { ...s0, ...updatePlayer(s0, "player2", { ...p2, power: [...p2.power, trigger()] }) };
    const out = finalizeEffectRush(placed, "player1", [a!.instanceId, b!.instanceId], "player1");
    expect(out.state.pendingEffectChoice).toMatchObject({ effectId: START, xg7Meta: { target: a!.instanceId } });
    let s = act(out.state, (x) => x.type === "skip_effect_choice");
    for (let i = 0; i < 10 && effect(s) !== START; i += 1) s = act(s, (x) => !/^(skip|pass|decline)|cancel/.test(x.type));
    expect(s.pendingEffectChoice).toMatchObject({ effectId: START, xg7Meta: { target: b!.instanceId } });
    const end = finish(s, true).state;
    expect(zoneOf(end, "player2", "XG7-059:tg")).toBe("rush");
    expect(end.effectRushTriggerQueue ?? []).toEqual([]);
  });
});

describe("XG6-005 セイントカイザー【マジカルショータイム】", () => {
  const swap = (hand: ReturnType<typeof inst>[] = []) =>
    accept(
      enemyAttacks(
        enemyTurn(
          { hand: [inst("XG6-005", "sk"), ...hand], command: releasedCat("MA", 2), battle: [inst("SPEC-MAG", "m")], deck: deckCards(6), power: powerCards(3) },
          { battle: [inst("TST-UNIT-0", "atk")], power: [trigger()] },
          [sUnit("SPEC-MAG", { features: ["魔法"], bp: 3000 } as never)],
        ),
        "TST-UNIT-0:atk",
        "SPEC-MAG:m",
      ),
    );
  const drawn = (s: GameState) => s.players.player1.hand.filter((c) => c.instanceId.startsWith("TST-OP:dk")).length;

  it("置き換えで出たときのドローも、実行する前に止められる。止めても見送っても、そのあとバトルする", () => {
    const s = swap();
    expect(effect(s)).toBe(START);
    expect(drawn(s)).toBe(0);
    for (const stop of [true, false]) {
      const end = resolveAll(act(s, (a) => a.type === (stop ? "resolve_effect_choice" : "skip_effect_choice")));
      expect(drawn(end)).toBe(stop ? 0 : 1);
      expect(zoneOf(end, "player2", "XG7-059:tg")).toBe(stop ? "rush" : "power");
      expect(zoneOf(end, "player2", "TST-UNIT-0:atk")).toBe("discard");
      expect(zoneOf(end, "player1", "XG6-005:sk")).toBe("battle");
    }
  });

  it("止めたあとも、疾風流超忍法の窓はバトルの前に開く", () => {
    const s = act(swap([inst("RS-026", "sh")]), (a) => a.type === "resolve_effect_choice");
    expect(s.pendingRush?.rushedInstanceId).toBe("XG6-005:sk");
    expect(zoneOf(s, "player2", "TST-UNIT-0:atk")).toBe("battle");
  });
});

describe("止めるカードに聞いたあとの、続きの選択", () => {
  it("RM-023 スクーパー【地中潜行】: 敵軍の捨札が空でも、見送ったあとに「敵軍捨札からカードを1枚選び」が開く", () => {
    const card = mk("RM-023");
    const s0 = ownTurnBoard("rush", { rush: [card] }, 7);
    const p2 = s0.players.player2;
    const placed: GameState = { ...s0, ...updatePlayer(s0, "player2", { ...p2, discard: [], power: [...p2.power, trigger()] }) };
    let s = finalizeEffectRush(placed, "player1", [card.instanceId], "player1").state;
    const picked = s.pendingEffectChoice!.validInstanceIds[0]!;
    s = act(s, (a) => a.type === "resolve_effect_choice");
    expect(effect(s)).toBe(START);
    s = act(s, (a) => a.type === "skip_effect_choice");
    expect(s.pendingEffectChoice).toMatchObject({ playerId: "player1", sourceCardId: "RM-023", validInstanceIds: [picked] });
    expect(zoneOf(act(s, (a) => a.type === "resolve_effect_choice"), "player2", picked)).toBe("power");
  });
});
