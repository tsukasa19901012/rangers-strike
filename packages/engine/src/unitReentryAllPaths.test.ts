/**
 * 場を離れたカードを同じターンにもう一度出したとき、前に場にいたときの印が残らず、新しくラッシュしたユニットとして
 * 「ラッシュしたとき」が発動するか（R-ZONE-04: 場を離れて再び出たカードは別のユニット）。出し直す経路ごとに見る。
 *
 * 2026-12-09 報告（share zw6HQXoX）: XG4-077 仮面ライダーZX の出し直しで RS-433 ネコマルが発動しなくなった。
 * 「ラッシュしたとき」の受け皿は経路によって違う（手札からの通常ラッシュは core/applyAction.ts の rush の中、
 * ゾーンからのラッシュ・効果ラッシュは後処理 settleEffectRushes / finalizeEffectRush）ので、経路ごとに確かめる。
 *
 * 各経路で、出すユニットには「前に場にいたとき」の印をすべて残した盤面から始める（ユニット用のターン印 5 種、
 * 「ラッシュフェイズに1度」の使用記録、アタック・ストライクの記録）。修正前の盤面や、印を消し損ねた経路の再現になる。
 * 離れる側（効果で手札・山札・捨札・パワー・コマンド・除外・重ねるへ離れたときに印が消えるか）は
 * sweep/offFieldMarksAllCards.test.ts で全カードを通して見る。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "./types/actions";
import type { CardInstance, GameState, PlayerState } from "./types/game";
import { RESTRICTION_IDS } from "./types/scopedModifiers";
import { getLegalActions } from "./core/legalActions";
import { applyAction } from "./core/applyAction";
import { deckCards, inst, powerCards, releasedCat, st, sUnit } from "./cardSpec/XG4-064-083.helpers";

const UNIT_MARKS = [
  RESTRICTION_IDS.RUSHED_THIS_TURN,
  RESTRICTION_IDS.CANNOT_ENTER_BATTLE,
  RESTRICTION_IDS.BAKI_BAKI_EXTRA_ATTACK,
  RESTRICTION_IDS.WING_TURN_NO_STRIKE,
  RESTRICTION_IDS.NO_STRIKE_AFTER_RIDEOFF,
];

const NIN_HAND = sUnit("SPEC-NIN-HAND", { category: "WB", bp: 1000, powerCost: 0, features: ["忍者"] });
const NIN_DA = sUnit("SPEC-NIN-DA", { category: "DA", bp: 1000, powerCost: 0, sp: undefined, features: ["忍者"] });

/** 名前で出すカード（BK-010・RM-001 の対象）に特徴「忍者」を足した定義（ネコマルで「ラッシュしたとき」を見るため）。 */
function withNinja(id: string): CardDefinition {
  const def = st().definitions[id]!;
  return { ...def, features: [...(def.features ?? []), "忍者"] };
}

function board(p1: Partial<PlayerState>): GameState {
  return st(
    {
      phase: "rush",
      turn: 5,
      player1: {
        operation: [inst("RS-433", "nk")],
        hand: [inst("TST-OP", "h1"), inst("TST-OP", "h2")],
        deck: deckCards(8),
        discard: Array.from({ length: 6 }, (_, i) => inst("TST-UNIT-0", `d${i}`)),
        power: powerCards(8),
        command: [...releasedCat("MA", 1), ...releasedCat("OT", 1), ...releasedCat("DA", 1), ...releasedCat("WB", 1), ...releasedCat("ET", 1)],
        hasChargedThisTurn: true,
        ...p1,
      },
      player2: { deck: deckCards(5, "e") },
    },
    [NIN_HAND, NIN_DA, withNinja("RK-261"), withNinja("RM-018")],
  );
}

/** 出すユニットに、前に場にいたときの印・記録を残す。 */
function withStaleMarks(s: GameState, unitId: string): GameState {
  const p = s.players.player1;
  return {
    ...s,
    players: {
      ...s.players,
      player1: {
        ...p,
        modifiers: [...(p.modifiers ?? []), ...UNIT_MARKS.map((restriction) => ({ kind: "restriction" as const, instanceId: unitId, restriction, scope: "turn" as const }))],
        fieldAbilityUsedThisRush: [unitId],
        unitActionsThisTurn: { [unitId]: { attacked: true, struck: true } },
      },
    },
  };
}

/**
 * 最初の手から、ネコマルの選択が開くか保留が無くなるまで合法手で進める。prefer の ID を含む手（出す・選ぶ）を先に選ぶ。
 * 相手の反応はパスする。
 */
function drive(s: GameState, first: GameAction, prefer: string[]): GameState {
  const r0 = applyAction(s, first);
  if (!r0.ok) throw new Error(`${first.type} refused: ${r0.error}`);
  let next = r0.state;
  for (let step = 0; step < 30; step++) {
    if (next.pendingEffectChoice?.sourceCardId === "RS-433") return next;
    const pending = Object.entries(next).some(([k, v]) => k.startsWith("pending") && v != null);
    if (!pending) return next;
    const actions = getLegalActions(next).filter((a) => !/cancel|end_phase|end_turn/.test(a.type));
    const mine = actions.filter((a) => a.playerId === "player1");
    const pick =
      actions.find((a) => a.playerId === "player2" && /^(pass|skip)_/.test(a.type)) ??
      mine.find((a) => prefer.some((id) => JSON.stringify(a).includes(`"${id}"`))) ??
      mine.find((a) => a.type === "confirm_effect_choice") ??
      mine.find((a) => !/^(skip|pass)_/.test(a.type)) ??
      actions[0];
    if (!pick) throw new Error("stuck");
    const r = applyAction(next, pick);
    if (!r.ok) throw new Error(`${pick.type} refused: ${r.error}`);
    next = r.state;
  }
  throw new Error("did not settle");
}

function legalFirst(s: GameState, match: (a: GameAction) => boolean): GameAction {
  const a = getLegalActions(s).find(match);
  if (!a) throw new Error("no such legal action");
  return a;
}

const mentions = (a: GameAction, id: string) => JSON.stringify(a).includes(`"${id}"`);

type Route = {
  name: string;
  unit: string;
  build: () => GameState;
  first: (s: GameState) => GameAction;
  prefer: string[];
};

const ROUTES: Route[] = [
  {
    name: "手札から通常のラッシュ（離れた先: 手札）",
    unit: "SPEC-NIN-HAND:x",
    build: () => board({ hand: [inst("SPEC-NIN-HAND", "x"), inst("TST-OP", "h1"), inst("TST-OP", "h2")] }),
    first: (s) => legalFirst(s, (a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "SPEC-NIN-HAND:x"),
    prefer: [],
  },
  {
    name: "コマンドゾーンから出す XG4-077 仮面ライダーZX（離れた先: コマンド）",
    unit: "XG4-077:x",
    build: () => board({ command: [{ ...inst("XG4-077", "x"), commandHeld: false }, ...releasedCat("WB", 1)] }),
    first: (s) => legalFirst(s, (a) => a.type === "self_rush_from_zone" && a.instanceId === "XG4-077:x"),
    prefer: [],
  },
  {
    name: "パワーゾーンから出す XG3-083 宇宙忍デモスト（離れた先: パワー）",
    unit: "XG3-083:x",
    build: () => board({ power: [{ ...inst("XG3-083", "x"), faceDown: false }, ...powerCards(6)] }),
    first: (s) => legalFirst(s, (a) => a.type === "self_rush_from_zone" && a.instanceId === "XG3-083:x"),
    prefer: [],
  },
  {
    name: "効果で手札から出す BK-010 →仮面ライダーBLACK RX（離れた先: 手札）",
    unit: "RK-261:x",
    build: () => board({ hand: [inst("BK-010", "op"), inst("RK-261", "x"), inst("TST-OP", "h1")] }),
    first: (s) => legalFirst(s, (a) => a.playerId === "player1" && mentions(a, "BK-010:op")),
    prefer: ["RK-261:x"],
  },
  {
    name: "効果で山札から出す RM-001 →宇宙刑事ギャバン（離れた先: 山札）",
    unit: "RM-018:x",
    build: () => board({ hand: [inst("RM-001", "op"), inst("TST-OP", "h1")], deck: [inst("RM-018", "x"), ...deckCards(7)] }),
    first: (s) => legalFirst(s, (a) => a.playerId === "player1" && mentions(a, "RM-001:op")),
    prefer: ["RM-018:x"],
  },
  {
    name: "効果で捨札から出す XG5-012（離れた先: 捨札）",
    unit: "SPEC-NIN-DA:x",
    build: () => board({ hand: [inst("XG5-012", "op"), inst("TST-OP", "h1")], discard: [inst("SPEC-NIN-DA", "x"), ...Array.from({ length: 5 }, (_, i) => inst("TST-UNIT-0", `d${i}`))] }),
    first: (s) => legalFirst(s, (a) => a.playerId === "player1" && mentions(a, "XG5-012:op")),
    prefer: ["SPEC-NIN-DA:x"],
  },
];

function marksOf(s: GameState, id: string): string[] {
  return (s.players.player1.modifiers ?? [])
    .filter((m) => m.kind === "restriction" && m.instanceId === id)
    .map((m) => (m.kind === "restriction" ? m.restriction : ""))
    .sort();
}

const onField = (s: GameState, id: string) => [...s.players.player1.rush, ...s.players.player1.battle].some((c: CardInstance) => c.instanceId === id);

describe("場を離れたカードを同じターンに出し直す（経路ごと、R-ZONE-04）", () => {
  for (const route of ROUTES) {
    it(`${route.name}: 新しくラッシュしたユニットとして RS-433 ネコマルが発動し、前の印・記録は残らない`, () => {
      const start = withStaleMarks(route.build(), route.unit);
      const s = drive(start, route.first(start), [route.unit, ...route.prefer]);
      expect(onField(s, route.unit)).toBe(true);
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
      // 出し直したユニットに残るのは、今回のラッシュで付いた「ラッシュ済み」だけ
      expect(marksOf(s, route.unit)).toEqual([RESTRICTION_IDS.RUSHED_THIS_TURN]);
      expect(s.players.player1.fieldAbilityUsedThisRush ?? []).not.toContain(route.unit);
      expect(s.players.player1.unitActionsThisTurn?.[route.unit]).toBeUndefined();
      // 見送ると止まらずに続けられる
      const skipped = applyAction(s, { type: "skip_effect_choice", playerId: "player1" });
      expect(skipped.ok).toBe(true);
      expect(skipped.ok && skipped.state.pendingEffectChoice?.sourceCardId).not.toBe("RS-433");
    });
  }

  it("経路をまたいで同じカードを3回出し直しても毎回発動する（コマンド→手札→コマンド、ZX）", () => {
    const back = (s: GameState, to: "command" | "hand"): GameState => {
      const p = s.players.player1;
      const card = [...p.rush, ...p.battle].find((c) => c.instanceId === "XG4-077:x")!;
      const clean = { instanceId: card.instanceId, cardId: card.cardId };
      return {
        ...s,
        players: {
          ...s.players,
          player1: {
            ...p,
            rush: p.rush.filter((c) => c.instanceId !== "XG4-077:x"),
            battle: p.battle.filter((c) => c.instanceId !== "XG4-077:x"),
            ...(to === "command" ? { command: [...p.command, { ...clean, commandHeld: false }] } : { hand: [...p.hand, clean] }),
          },
        },
      };
    };
    const skip = (s: GameState) => {
      const r = applyAction(s, { type: "skip_effect_choice", playerId: "player1" });
      if (!r.ok) throw new Error(r.error);
      return r.state;
    };
    let s = board({ command: [{ ...inst("XG4-077", "x"), commandHeld: false }, ...releasedCat("ET", 2)] });
    s = drive(s, legalFirst(s, (a) => a.type === "self_rush_from_zone" && a.instanceId === "XG4-077:x"), []);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
    s = back(skip(s), "hand");
    s = drive(s, legalFirst(s, (a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "XG4-077:x"), []);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
    s = back(skip(s), "command");
    s = drive(s, legalFirst(s, (a) => a.type === "self_rush_from_zone" && a.instanceId === "XG4-077:x"), []);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
    expect(marksOf(s, "XG4-077:x")).toEqual([RESTRICTION_IDS.RUSHED_THIS_TURN]);
  });
});
