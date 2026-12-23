/**
 * ラッシュされたユニットが場を離れたあとの「ラッシュしたとき」「ラッシュされたとき」（rules/rushedUnitView.ts。
 * R-KW-MORPH-03・atwiki/page-1294 A6: ラッシュされた事実は残る）。全カードは sweep/rushReactionsAfterLeaveAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import { DEFS, inst, released, specState } from "./RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerState } from "../types/game";

type Def = (typeof DEFS)[string];
const TY = "RS-035";
const ID = `${TY}:ty`;

function start(p1: Partial<PlayerState>, p2: Partial<PlayerState>, unit: Partial<Def> = {}, card = TY): GameState {
  const s = specState([], {
    phase: "rush",
    activePlayer: "player1",
    player1: {
      hasChargedThisTurn: true,
      power: Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `p${i}`)),
      command: [released("TST-OP-ET", "c1"), released(card, "c2")],
      deck: Array.from({ length: 6 }, (_, i) => inst("TST-UNIT-0", `k${i}`)),
      ...p1,
      hand: [inst(card, "ty"), ...(p1.hand ?? [])],
    },
    player2: {
      deck: Array.from({ length: 6 }, (_, i) => inst("TST-OP-ET", `z${i}`)),
      ...p2,
      rush: [inst("TST-UNIT-0", "e1"), ...(p2.rush ?? [])],
    },
  });
  return { ...s, definitions: { ...s.definitions, [card]: { ...DEFS[card]!, powerCost: 1, ...unit } as Def } };
}

function act(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${r.error} ${JSON.stringify(a)}`);
  return r.state;
}
const legal = (s: GameState, f: (a: GameAction) => boolean) => getLegalActions(s).find(f);

/** ラッシュする（支払いも済ませる）。 */
function rush(s0: GameState, id = ID): GameState {
  let s = act(s0, legal(s0, (a) => (a.type === "rush" || a.type === "initiate_command_payment") && JSON.stringify(a).includes(`"${id}"`))!);
  while (s.pendingCommandPayment) s = act(s, legal(s, (a) => !/cancel/.test(a.type))!);
  return s;
}
/** 【ティラノソニック】で自分自身と敵軍ユニットを撃破する。 */
function sonicSelf(s0: GameState): GameState {
  let s = s0;
  expect(s.pendingEffectChoice?.sourceCardId).toBe(TY);
  s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: ID });
  s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "TST-UNIT-0:e1" });
  expect(s.players.player1.discard.some((c) => c.instanceId === ID)).toBe(true);
  return s;
}
const skip = (s: GameState) => act(s, legal(s, (a) => a.type === "skip_effect_choice")!);

describe("ラッシュしたユニットが自分の「ラッシュしたとき」で場を離れた（RS-035【ティラノソニック】）", () => {
  it("RS-433 ネコマル: 「忍者」を持っていれば手札を入れ替えられる", () => {
    const s = sonicSelf(rush(start({ operation: [inst("RS-433", "neko")], hand: [inst("TST-UNIT-0", "h")] }, {}, { features: ["恐竜", "忍者"] })));
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
  });

  it("RS-433 ネコマル: 「忍者」を持っていなければ発動しない", () => {
    const s = sonicSelf(rush(start({ operation: [inst("RS-433", "neko")], hand: [inst("TST-UNIT-0", "h")] }, {})));
    expect(s.pendingEffectChoice).toBeUndefined();
  });

  it("XG7-018 シンケンレッド【影武者】: 「レッド」を持っていれば捨札になる", () => {
    const s = sonicSelf(rush(start({}, { rush: [inst("XG7-018", "kage")] }, { features: ["レッド"] })));
    expect(s.players.player2.discard.map((c) => c.instanceId)).toContain("XG7-018:kage");
  });

  it("RS-318【出動指令】と RS-490【予言】が両方あれば、両方尋ねる", () => {
    let s = sonicSelf(
      rush(start({ rush: [inst("TST-UNIT-0", "a"), inst("TST-UNIT-0", "b"), inst("TST-UNIT-0", "c")] }, { rush: [inst("RS-318", "dog")], battle: [inst("RS-490", "mama")] }, { category: "DA" })),
    );
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-318");
    const hand = s.players.player2.hand.length;
    s = act(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: "reveal" });
    expect(s.players.player2.hand.length).toBe(hand + 1);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-490");
    s = skip(s);
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(s.activePlayer).toBe("player1");
    expect(legal(s, (a) => a.type === "end_phase")).toBeTruthy();
  });

  it("RS-490【予言】: オモテにしたカードを、場を離れたユニットの特徴と比べる", () => {
    let s = sonicSelf(
      rush(
        start(
          { rush: [inst("TST-UNIT-0", "a"), inst("TST-UNIT-0", "b")] },
          { battle: [inst("RS-490", "mama")], deck: [inst("RS-035", "top"), inst("TST-OP-ET", "z")] },
          { size: "S", rushAdditionalCondition: undefined },
        ),
      ),
    );
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-490");
    s = act(s, legal(s, (a) => a.type === "confirm_effect_choice" || a.type === "resolve_effect_choice")!);
    expect(s.players.player2.rush.map((c) => c.instanceId)).toContain("RS-035:top");
  });

  it("RK-012 宏のオルゴール時計: BP4000 以上の S ユニットなら使える", () => {
    const s = sonicSelf(rush(start({}, { hand: [inst("RK-012", "box")], command: [released("RK-012", "x1"), released("RK-012", "x2")], power: Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `q${i}`)) }, { size: "S" })));
    expect(s.pendingRush).toBeTruthy();
    expect(legal(s, (a) => a.type !== "pass_counter" && JSON.stringify(a).includes("RK-012:box"))).toBeTruthy();
  });
});

describe("同じラッシュに反応したほかのカードで場を離れた", () => {
  const saiCutter = { kind: "rule", ruleId: "rs_destroy_on_enemy_rush_bp_le_4000", scope: "turn", payload: { maxBp: 4000 } };

  it("RS-279【サイカッター】で撃破されても、RS-318【出動指令】を発動できる", () => {
    const s = rush(
      start({ command: [released("TST-OP-ET", "c1"), released("DA-S", "c2")] }, { rush: [inst("RS-318", "dog")], modifiers: [saiCutter as never] }, { ...DEFS["TST-UNIT-0"]!, category: "DA", size: "S", bp: 1000 }, "DA-S"),
      "DA-S:ty",
    );
    expect(s.players.player1.discard.map((c) => c.instanceId)).toContain("DA-S:ty");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-318");
  });
});

describe("「ラッシュエリアに出すかわりに…」を発動した", () => {
  it.each(["XG2-060", "XG5-061", "XG5-062"])("%s: 相手のモーフも、自軍の RS-299【乗ってみないか？】も発動しない", (card) => {
    const id = `${card}:ty`;
    const make = () =>
      rush(
        start(
          { rush: [inst("RS-299", "vrv")], deck: [inst("TST-UNIT-0", "k0"), inst("TST-UNIT-0", "k1")] },
          { rush: [inst("RK-305", "sf")], command: [released("RK-306", "af")] },
          { category: DEFS[card]!.category },
          card,
        ),
        id,
      );
    let s = make();
    expect(s.pendingEffectChoice?.sourceCardId).toBe(card);
    const before = s.log.length;
    s = act(s, legal(s, (a) => a.type === "confirm_effect_choice")!);
    expect(s.players.player1.rush.some((c) => c.instanceId === id)).toBe(false);
    expect(s.pendingMorph ?? s.pendingEffectChoice).toBeUndefined();
    expect(s.log.slice(before).join("\n")).not.toContain("RS-299");
    // 発動しなければ、ふつうにラッシュしたことになる。
    const kept = skip(make());
    expect(kept.log.slice(before).join("\n")).toContain("RS-299");
    expect(kept.pendingMorph ?? kept.pendingEffectChoice).toBeTruthy();
  });
});
