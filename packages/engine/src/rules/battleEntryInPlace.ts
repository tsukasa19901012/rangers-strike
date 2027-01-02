/**
 * バトルエリアのユニットと置き換えて出るカードが、バトルエリアに出られるか・出るために何をホールドするか。
 *
 * 置き換えで出るカードも、置き換えた後の場所に「出た」ユニット（R-REPL-04・atwiki/page-1413）。「バトルエリアに出られない」「〜しなければ
 * バトルエリアに出られない」は、バトルフェイズ外や効果で出るときにも満たす（R-BA-04・atwiki/page-457）。置き換えについての公式Q&A:
 * - 出られないことが明確なカードとは置き換えられない（atwiki/page-1370 Q2・Q3、モーフ）
 * - 「自軍コマンドを2つホールドしなければ出られない」RK-312 は、モーフで置き換わるときもホールドする（atwiki/page-1365 Q2・page-1346 Q1）
 * RK-330 の※だけ「（モーフで出るときは除く）」と書かれている（ほかの置き換えではホールドする）。
 *
 * 2026-12-31 報告（?s=cYk8XAjf）: RK-080 超変身で、リリース状態の自軍コマンドが足りなくても、バトルエリアのクウガを RK-104 クウガTF・
 * RK-330 クウガRT と置き換えられた。モーフと XG7-001〜005 のほかは、置き換えて出られるかを見ていなかった。
 */
import { turnPlayerOf, updatePlayer } from "../core/helpers";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { satisfyCostWindow } from "../core/costWindow";
import { getPlayerModifiers } from "../core/scopedModifiers";
import { RUSH_AREA_NO_ENTRY_RULE } from "./legend1/set5NamedEffects";
import { enterInPlaceOf } from "./replacement";
import { autoHoldForBattleEntry, canMoveUnitToBattle } from "./restrictions";
import { settleUnitSizes } from "./sizeSync";
import { markRushedThisTurn } from "./turnModifiers";

type EntryOptions = {
  /** モーフの置き換え（RK-330 の「（モーフで出るときは除く）」）。 */
  viaMorph?: boolean;
  /** 「自軍ラッシュエリアの…を1体捨札にしなければ出られない」の捨札は済んでいる（XG5-078 ファイナルフォームライド）。 */
  rushDiscardPaid?: boolean;
};

/**
 * 置き換えて出る直前の盤面。出ていく leaving はもうユニットでなく、card は元のゾーンを離れている（自身はホールドできるコマンドに数えない。
 * RS-194 Q3「ホールドできるコマンドが別にあれば」）。card は leaving の状態・ライドを引き継ぐので（rules/replacement.ts）、その姿で判定する。
 */
function entryView(state: GameState, playerId: PlayerId, leaving: CardInstance, card: CardInstance): { state: GameState; unit: CardInstance } {
  const p = state.players[playerId];
  const without = (cards: CardInstance[]) => cards.filter((c) => c.instanceId !== card.instanceId);
  const moved: PlayerState = {
    ...p,
    hand: without(p.hand),
    command: without(p.command),
    discard: without(p.discard),
    // 置き換えではパワーゾーンの枚数は変わらない（RK-122「6枚以上カードが無ければ出られない」）。
    power: p.power.map((c) => (c.instanceId === card.instanceId ? { instanceId: leaving.instanceId, cardId: leaving.cardId } : c)),
    battle: p.battle.filter((c) => c.instanceId !== leaving.instanceId),
    rush: [...without(p.rush), enterInPlaceOf(state, leaving, card, "unit")],
    // RS-320・RS-324「敵軍ラッシュエリアのユニットは…バトルエリアに出られない」は、ラッシュエリアを通らずに出るカードには働かない。
    modifiers: getPlayerModifiers(p).filter((m) => !(m.kind === "rule" && m.ruleId === RUSH_AREA_NO_ENTRY_RULE)),
  };
  // 置き換えて出るのはラッシュなので、「ラッシュしたターンにバトルエリアに出られない」（条件付きのものも）を見る。
  // 選んでいる間の activePlayer は選ぶ側なので、「自軍ターン中…出られない」（RS-146 ドグランダー等）のためにターンプレイヤーに戻して見る。
  const view = settleUnitSizes({ ...state, activePlayer: turnPlayerOf(state), players: { ...state.players, [playerId]: markRushedThisTurn(moved, card.instanceId) } });
  return { state: view, unit: view.players[playerId].rush.find((c) => c.instanceId === card.instanceId)! };
}

/** 出るために払うもの: ホールドする自軍コマンド・捨札にする手札（instanceId）。 */
export type EntryCost = { holds: string[]; discards: string[] };

/**
 * バトルエリアの leavingId と置き換えて card を出すために払うもの（先頭から選ぶ）。出られなければ null。
 * leavingId がバトルエリアにいなければ（ラッシュエリアの置き換え）、何も払わずに出られる。
 */
export function entryCostInPlaceOf(state: GameState, playerId: PlayerId, leavingId: string, card: CardInstance, options: EntryOptions = {}): EntryCost | null {
  const leaving = state.players[playerId].battle.find((c) => c.instanceId === leavingId);
  if (!leaving) return { holds: [], discards: [] };
  const { state: view, unit } = entryView(state, playerId, leaving, card);
  const held = autoHoldForBattleEntry(view, playerId, unit, options);
  const ready = held && options.rushDiscardPaid ? satisfyCostWindow(held, "battle_entry_rush_discard") : held;
  if (!ready || !canMoveUnitToBattle({ ...view, players: { ...view.players, [playerId]: ready } }, playerId, unit, "rush")) return null;
  const before = view.players[playerId];
  return {
    holds: ready.command.filter((c, i) => c.commandHeld && !before.command[i]!.commandHeld).map((c) => c.instanceId),
    discards: before.hand.filter((c) => !ready.hand.some((h) => h.instanceId === c.instanceId)).map((c) => c.instanceId),
  };
}

export function canEnterBattleInPlaceOf(state: GameState, playerId: PlayerId, leavingId: string, card: CardInstance, options: EntryOptions = {}): boolean {
  return entryCostInPlaceOf(state, playerId, leavingId, card, options) !== null;
}

/** 出るために払うものを払う（置き換える直前に呼ぶ）。 */
export function applyEntryCost(player: PlayerState, cost: EntryCost): PlayerState {
  if (cost.holds.length === 0 && cost.discards.length === 0) return player;
  return {
    ...player,
    command: player.command.map((c) => (cost.holds.includes(c.instanceId) ? { ...c, commandHeld: true, mothershipHold: false } : c)),
    hand: player.hand.filter((c) => !cost.discards.includes(c.instanceId)),
    discard: [...player.discard, ...player.hand.filter((c) => cost.discards.includes(c.instanceId))],
  };
}

/** entryCostInPlaceOf を払った盤面。出られなければ null。 */
export function payEntryInPlaceOf(state: GameState, playerId: PlayerId, leavingId: string, card: CardInstance, options: EntryOptions = {}): GameState | null {
  const cost = entryCostInPlaceOf(state, playerId, leavingId, card, options);
  if (!cost) return null;
  const player = state.players[playerId];
  const paid = applyEntryCost(player, cost);
  // 手札を捨てる分（RS-165 の2枚等）も、効果の結果のログに残す（core/helpers.ts updatePlayer）。
  return paid === player ? state : { ...state, ...updatePlayer(state, playerId, paid) };
}
