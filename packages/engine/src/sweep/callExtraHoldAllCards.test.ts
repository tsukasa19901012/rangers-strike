/**
 * 「追加で自軍コマンドをNつホールドする」（hold_extra_command）のユニットを、カテゴリ分はエリアのコールのユニットで、
 * 追加分だけをリリース状態のコマンドで払ってラッシュできるか（全カード）。
 *
 * 不具合（2026-12-08、共有 dc27t7hW）: リリース状態のコマンドが1つのとき、エリアの XG7-014 マジレッド（※コールMA）で
 * XG7-019 ゴセイレッド×ゴセイピンク（2+、追加で自軍コマンドを1つホールド）をラッシュできなかった。
 * 宣言で決めた追加分のコマンドがカテゴリの支払いの候補にも残り、合法判定が候補の先頭（＝追加分）で試して失敗していた。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition, Category } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { unitHasCallLeadKeyword } from "../rules/callLead";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { all, base, plainOperations, plainUnits, real } from "./rushBoard";

const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]) as Category[];
const costNumber = (cost: unknown) => Number(/\d+/.exec(String(cost ?? 0))?.[0] ?? 0);

const extraHoldUnits = all.filter(
  (d) => real(d) && d.type === "unit" && d.rushAdditionalCondition?.conditionId === "hold_extra_command" && cats(d).length === 1,
);
// 横展開: 「自軍コマンドを1つ捨札にする」（discard_command_card）も、追加条件にコマンドを使う。
const discardCommandUnits = all.filter(
  (d) => real(d) && d.type === "unit" && d.rushAdditionalCondition?.conditionId === "discard_command_card" && cats(d).length === 1,
);

/** カテゴリ cat の ※コール を持ち、ほかに何も書かれていない S ユニット（無ければ ※コール を持つ最初のユニット）。 */
function callUnitFor(cat: Category): CardDefinition | undefined {
  const callers = all.filter((d) => real(d) && d.type === "unit" && unitHasCallLeadKeyword(d.id, "call", cat));
  return callers.find((d) => d.size === "S" && !/【/.test(d.text ?? "")) ?? callers[0];
}

type Board = { state: GameState; handId: string; callId: string; extraIds: string[]; discard?: boolean };

/** extraCategory: 追加分のコマンドのカテゴリを、ラッシュするユニットと同じにするか（同じなら、カテゴリの支払いにも見える）。 */
function buildBoard(unit: CardDefinition, sameCategoryExtras: boolean): Board | null {
  const cat = cats(unit)[0]!;
  const caller = callUnitFor(cat);
  if (!caller) return null;
  const count = unit.rushAdditionalCondition?.unitCount ?? 1;
  const extraPool = plainOperations.filter((d) => (sameCategoryExtras ? cats(d).includes(cat) : !cats(d).includes(cat)));
  if (extraPool.length === 0) return null;
  let seq = 0;
  const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}#${seq++}`, cardId, ...extra });
  const hand = [mk(unit.id)];
  const callUnit = mk(caller.id);
  const command = Array.from({ length: count }, (_, i) => mk(extraPool[i % extraPool.length]!.id, { commandHeld: false }));
  const power = Array.from({ length: costNumber(unit.powerCost) }, (_, i) => mk(plainUnits[(i * 7 + 3) % plainUnits.length]!.id));
  const p1 = base.players.player1;
  const p2 = base.players.player2;
  const state: GameState = {
    ...base,
    turn: 5,
    phase: "rush",
    activePlayer: "player1",
    log: [],
    players: {
      player1: { ...p1, hand, power, command, rush: [callUnit], battle: [], discard: [], operation: [], exile: [], hasChargedThisTurn: true, deck: p1.deck.slice(0, 20) },
      player2: { ...p2, hand: p2.deck.slice(0, 3), rush: [], battle: [], command: [], power: [], discard: [], deck: p2.deck.slice(3, 23) },
    },
  };
  const discard = unit.rushAdditionalCondition?.conditionId === "discard_command_card";
  return { state, handId: hand[0]!.instanceId, callId: callUnit.instanceId, extraIds: command.map((c) => c.instanceId), discard };
}

/** 合法手の支払いを始め、カテゴリ分をコールのユニットで払う。ラッシュできれば null、できなければ理由。 */
function rushWithCall(board: Board): string | null {
  const starts = getLegalActions(board.state).filter(
    (a): a is Extract<GameAction, { type: "initiate_command_payment" }> =>
      a.type === "initiate_command_payment" && a.kind === "category_use" && a.sourceInstanceId === board.handId && !a.prismSubstitute,
  );
  if (starts.length === 0) return "rush not offered";
  for (const start of starts) {
    const begun = applyAction(board.state, start);
    if (!begun.ok) continue;
    const pending = begun.state.pendingCommandPayment;
    if (!pending || !pending.validInstanceIds.includes(board.callId)) continue;
    const picks =
      pending.totalNeeded === 1 ? [board.callId] : [board.callId, ...board.extraIds.filter((id) => pending.validInstanceIds.includes(id))];
    if (picks.length !== pending.totalNeeded) continue;
    let state = begun.state;
    const paid = applyAction(state, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: picks });
    if (!paid.ok) return `payment refused: ${paid.error}`;
    state = paid.state;
    // 追加条件の選択（捨札にするコマンド等）が残れば、合法手の先頭で進める。
    for (let step = 0; step < 10 && !state.players.player1.rush.some((c) => c.instanceId === board.handId); step++) {
      const next = getLegalActions(state).find((a) => !/cancel|end_phase|end_turn/.test(a.type));
      if (!next) break;
      const r = applyAction(state, next);
      if (!r.ok) return `step refused: ${r.error}`;
      state = r.state;
    }
    const me = state.players.player1;
    if (!me.rush.some((c) => c.instanceId === board.handId) && !me.battle.some((c) => c.instanceId === board.handId)) {
      return `not rushed (pending: ${Object.keys(state).filter((k) => k.startsWith("pending") && (state as Record<string, unknown>)[k]).join(",")})`;
    }
    if (!me.rush.find((c) => c.instanceId === board.callId)?.commandHeld) return "call unit not held";
    const discarding = board.discard === true;
    if (!discarding && !board.extraIds.every((id) => me.command.find((c) => c.instanceId === id)?.commandHeld)) return "extra commands not held";
    if (discarding && !board.extraIds.every((id) => me.discard.some((c) => c.instanceId === id))) return "command not discarded";
    return null;
  }
  return "no payment lets the call unit pay";
}

describe("discard_command_card units rushed with a コール unit paying the category (all cards)", () => {
  for (const same of [true, false]) {
    it(`each card rushes with exactly one released command (${same ? "same" : "other"} category)`, () => {
      const failures: string[] = [];
      let checked = 0;
      for (const unit of discardCommandUnits) {
        const board = buildBoard(unit, same);
        if (!board) continue;
        checked++;
        const why = rushWithCall(board);
        if (why) failures.push(`${unit.id} ${unit.name}: ${why}`);
      }
      expect(checked).toBeGreaterThan(3);
      expect(failures).toEqual([]);
    });
  }
});

describe("hold_extra_command units rushed with a コール unit paying the category (all cards)", () => {
  it("finds cards to check", () => {
    expect(extraHoldUnits.map((d) => d.id)).toEqual(expect.arrayContaining(["XG7-019", "XG7-022", "XG7-037"]));
  });

  for (const same of [true, false]) {
    it(`each card rushes with exactly the extra commands released (extras ${same ? "same" : "other"} category)`, () => {
      const failures: string[] = [];
      let checked = 0;
      for (const unit of extraHoldUnits) {
        const board = buildBoard(unit, same);
        if (!board) continue;
        checked++;
        const why = rushWithCall(board);
        if (why) failures.push(`${unit.id} ${unit.name}: ${why}`);
      }
      expect(checked).toBeGreaterThan(5);
      expect(failures).toEqual([]);
    });
  }
});
