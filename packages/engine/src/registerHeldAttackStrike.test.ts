/**
 * ルール: R-HOLD-03 — ホールド状態でもユニットとしての働きに制限はない（atwiki/page-157「ホールド状態でも特にユニットとしての働きに制限はない」）。
 * レジストでホールド中のユニットもアタック・ストライクできる。できないのは、カード文にそう書かれたものだけ
 * （XG1-028 アバレンオージ「※これはホールド状態のときストライクできない」、RK-231 オロチ【潜水】）。
 * カード文もホールド中に動ける前提で書かれている（XG1-043 カメバズーカ「ホールド状態のとき敵軍ラッシュエリアのユニットにアタックできる」、
 * XP-030 オーズ・サゴーゾコンボ「ホールド状態なら、アタックするときBP+2000される」。どちらも※レジストを持つ）。
 * 以前は「未確定」として一律に不可にしていた（2026-12-12 X の報告「響鬼がアタックもストライクもできない」）。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { allCardsCatalog } from "@rangers-strike/cards";
import { buildDefinitionMap } from "./core/catalog";
import { applyAction, getLegalActions } from "./index";
import type { GameAction } from "./types/actions";
import type { CardInstance, GameState } from "./types/game";
import { createTestState, inst, MERGED_DEFINITIONS } from "./testing/fixtures";

const BIG: CardDefinition = {
  id: "TST-BIG",
  name: "Big Attacker",
  type: "unit",
  category: "DA",
  rarity: "N",
  expansion: "test",
  powerCost: 2,
  bp: 9000,
  sp: 1,
  size: "S",
  text: "",
};
const LOW: CardDefinition = { ...BIG, id: "TST-LOW", name: "Low Unit", category: "MA", bp: 1000, sp: undefined };
const DEFS = { ...MERGED_DEFINITIONS, ...buildDefinitionMap([allCardsCatalog.cards]), "TST-BIG": BIG, "TST-LOW": LOW };

function unwrap(r: ReturnType<typeof applyAction>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function act(s: GameState, pred: (a: GameAction) => boolean, label: string): GameState {
  const a = getLegalActions(s).find(pred);
  expect(a, `${label}: ${JSON.stringify(getLegalActions(s).map((x) => x.type))}`).toBeDefined();
  return unwrap(applyAction(s, a!));
}

/** レジストでホールドしたあと、スタートフェイズでラッシュエリアに戻った状態（rules/resist.ts prepareRegisterUnitReturnedToRush）。 */
function heldByRegister(cardId: string, id: string): CardInstance {
  return { ...inst(cardId, id), registerHeld: true, commandHeld: true };
}

/** 自軍バトルフェイズ。自軍バトルエリアに左から順にユニットが出ている（並び順が確定したあと）。 */
function ownBattle(battle: CardInstance[], enemy: { battle?: CardInstance[]; rush?: CardInstance[] } = { battle: [inst("TST-LOW", "e1")] }): GameState {
  return createTestState({
    definitions: DEFS,
    phase: "battle",
    activePlayer: "player1",
    turn: 3,
    player1: { battle },
    player2: { battle: enemy.battle ?? [], rush: enemy.rush ?? [] },
  });
}

const canAttack = (s: GameState, attacker: string, defender?: string) =>
  getLegalActions(s).some(
    (a) => a.type === "battle" && a.attackerInstanceId === attacker && (defender === undefined || a.defenderInstanceId === defender),
  );
const canStrike = (s: GameState, id: string) => getLegalActions(s).some((a) => a.type === "strike" && a.instanceId === id);

describe("R-HOLD-03: レジストでホールド中のユニットもアタック・ストライクできる", () => {
  it("XG5-071 仮面ライダー響鬼: レジストでホールド中でも、3番目ならストライクでき、敵軍バトルエリアのユニットにアタックできる（SP「1/3」）", () => {
    const s = ownBattle([inst("TST-LOW", "a"), inst("TST-LOW", "b"), heldByRegister("XG5-071", "h")]);
    const hibiki = s.players.player1.battle.find((c) => c.instanceId === "XG5-071:h");
    expect(hibiki?.registerHeld).toBe(true);
    expect(s.players.player1.battle.map((c) => c.instanceId)).toEqual(["TST-LOW:a", "TST-LOW:b", "XG5-071:h"]);
    expect(canAttack(s, "XG5-071:h", "TST-LOW:e1")).toBe(true);
    expect(canStrike(s, "XG5-071:h")).toBe(true);
  });

  it("XG5-071: アタックすると、そのままバトルする（ホールド状態のまま）", () => {
    const s = ownBattle([inst("TST-LOW", "a"), inst("TST-LOW", "b"), heldByRegister("XG5-071", "h")]);
    const n = act(s, (a) => a.type === "battle" && a.attackerInstanceId === "XG5-071:h" && a.defenderInstanceId === "TST-LOW:e1", "attack");
    expect(n.players.player2.battle.some((c) => c.instanceId === "TST-LOW:e1")).toBe(false);
    expect(n.players.player1.battle.find((c) => c.instanceId === "XG5-071:h")?.registerHeld).toBe(true);
  });

  it("XG5-071: 1番目では SP がない（「1/3」は3番目から）のでストライクできないが、アタックはできる（対照）", () => {
    const s = ownBattle([heldByRegister("XG5-071", "h")]);
    expect(canAttack(s, "XG5-071:h", "TST-LOW:e1")).toBe(true);
    expect(canStrike(s, "XG5-071:h")).toBe(false);
  });

  it("XG1-028 アバレンオージ: レジストでホールド中はカード文どおりストライクできないが、アタックはできる（出典: atwiki/page-1665「※これはホールド状態のときストライクできない」）", () => {
    const s = ownBattle([heldByRegister("XG1-028", "o")]);
    expect(canAttack(s, "XG1-028:o", "TST-LOW:e1")).toBe(true);
    expect(canStrike(s, "XG1-028:o")).toBe(false);
  });

  it("XG1-028: リリース状態ならストライクできる（対照）", () => {
    const s = ownBattle([inst("XG1-028", "o")]);
    expect(canStrike(s, "XG1-028:o")).toBe(true);
  });

  it("XG1-043 カメバズーカ: レジストでホールド中は、敵軍ラッシュエリアのユニットにもアタックできる（出典: atwiki/page-1612「ホールド状態のとき敵軍ラッシュエリアのユニットにアタックできる」）", () => {
    const s = ownBattle([heldByRegister("XG1-043", "k")], { battle: [], rush: [inst("TST-LOW", "r1")] });
    expect(canAttack(s, "XG1-043:k", "TST-LOW:r1")).toBe(true);
  });

  it("XG1-043: リリース状態なら敵軍ラッシュエリアのユニットにはアタックできない（対照）", () => {
    const s = ownBattle([inst("XG1-043", "k")], { battle: [], rush: [inst("TST-LOW", "r1")] });
    expect(canAttack(s, "XG1-043:k", "TST-LOW:r1")).toBe(false);
  });

  it("XP-030 オーズ・サゴーゾコンボ: レジストでホールド中もアタックできる（「ホールド状態なら、アタックするときBP+2000される」）", () => {
    const s = ownBattle([heldByRegister("XP-030", "x")]);
    expect(canAttack(s, "XP-030:x", "TST-LOW:e1")).toBe(true);
  });

  it("レジストのホールドはウイングのホールドの代わりにならない（ラッシュエリアからはアタックできないまま）", () => {
    const s = createTestState({
      definitions: DEFS,
      phase: "battle",
      activePlayer: "player1",
      turn: 3,
      player1: { rush: [heldByRegister("XG1-043", "k")] },
      player2: { battle: [inst("TST-LOW", "e1")] },
    });
    expect(canAttack(s, "XG1-043:k")).toBe(false);
  });
});
