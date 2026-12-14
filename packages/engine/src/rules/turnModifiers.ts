import { isSameCardIdentity } from "@rangers-strike/cards";
import {
  addTurnRestrictionModifier,
  clearRushPhaseScopedModifiers,
  getPlayerModifiers,
  hasRushPhaseRuleModifier,
  hasScopedRestriction,
  hasTurnRuleModifier,
} from "../core/scopedModifiers";
import { RESTRICTION_IDS, RUSH_PHASE_RULE_IDS, TURN_RULE_IDS } from "../types/scopedModifiers";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { unitOnlySize, unitSizeOf } from "../core/catalog";

export function isBattleBlocked(player: PlayerState, instanceId: string): boolean {
  return hasScopedRestriction(player, instanceId, RESTRICTION_IDS.CANNOT_ENTER_BATTLE, "turn");
}

export function markBattleBlocked(player: PlayerState, instanceId: string): PlayerState {
  if (isBattleBlocked(player, instanceId)) return player;
  return addTurnRestrictionModifier(
    player,
    instanceId,
    RESTRICTION_IDS.CANNOT_ENTER_BATTLE,
  );
}

export function resetRushPhaseFlags(player: PlayerState): PlayerState {
  return clearRushPhaseScopedModifiers({
    ...player,
    shironLightRushInstanceId: undefined,
    operation: player.operation.map((card) => {
      let next = card;
      if (card.shironLightUsedThisRush) {
        const { shironLightUsedThisRush: _used, ...rest } = next;
        next = rest;
      }
      if (card.residentActivatedThisRush) {
        const { residentActivatedThisRush: _activated, ...rest } = next;
        next = rest;
      }
      return next;
    }),
  });
}

export function markRushedThisTurn(player: PlayerState, instanceId: string): PlayerState {
  // 場を離れて再びラッシュしたカードは別のユニット（そのターンのアタック・ストライクの記録は引き継がない。
  // XG2-041【真・土煙の舞い】で手札に戻して出し直したユニットは再びアタックできる: atwiki/page-1758 Q1）。
  if (player.unitActionsThisTurn?.[instanceId]) {
    const { [instanceId]: _dropped, ...restActions } = player.unitActionsThisTurn;
    player = { ...player, unitActionsThisTurn: restActions };
  }
  if (wasRushedThisTurn(player, instanceId)) return player;
  return addTurnRestrictionModifier(
    player,
    instanceId,
    RESTRICTION_IDS.RUSHED_THIS_TURN,
  );
}

/**
 * 場のユニット1体に付く「このターン」の印（restriction）。カードが場（ラッシュ・バトルエリア）を離れたら消す。
 * ルール: R-ZONE-04 — 場を離れて再び出たカードは別のユニット。印が残っていると、同じターンに出し直したユニットが
 * 「ラッシュ済み」と見なされ、「ラッシュしたとき」（RS-433 ネコマル等）が発動しなかった（2026-12-09、XG4-077 の
 * ゾーンからのラッシュを繰り返すループで2回目以降に止まった）。
 */
const UNIT_TURN_MARKS: ReadonlySet<string> = new Set([
  RESTRICTION_IDS.RUSHED_THIS_TURN,
  RESTRICTION_IDS.CANNOT_ENTER_BATTLE,
  RESTRICTION_IDS.BAKI_BAKI_EXTRA_ATTACK,
  RESTRICTION_IDS.WING_TURN_NO_STRIKE,
  RESTRICTION_IDS.NO_STRIKE_AFTER_RIDEOFF,
  // 「このターン、そのユニット（これ）は…できない」等、そのユニット自身に付いた制限・許可（場を離れれば新しいユニット — R-ZONE-04）。
  // RS-326【猫だまし】・RK-205・XG3-099（アタックもストライクもできない）、RK-048・XG2-009（アタックできない）、
  // XG5-091（ストライクできない）、XG2-009・XG2-033・XG2-055（ストライクできない）、XG5-063（アタックとストライクを1度ずつ）。
  "neko_damashi_no_attack_strike",
  "no_attack_this_turn",
  "xg5_no_strike_this_turn",
  "xg2_no_strike_this_turn",
  "xg5_attack_and_strike_once",
  // そのユニット・ビークル自身に付いた「このターン」の目印（場を離れて出し直したものは別のカード — R-ZONE-04）。
  // XG5-064 コンファインベントの「効果名を持つテキストは無効」（rules/xg5/xg5Core.ts XG5_CONFINE_RESTRICTION）、
  // 【ゼニボム】の「新しくラッシュエリアに出た」目印（rules/rushAreaEntries.ts）、直接バトルエリアにラッシュした目印
  // （rules/restrictions.ts DIRECT_BATTLE_RUSH_RESTRICTION）、ライドしないでバトルできるビークルの目印（rules/bkOperationTurnRules.ts）。
  "xg5_064_named_text_negated",
  "zenibomb_new_rush_entry",
  "direct_battle_rush",
  "vehicle_battle_without_ride",
]);

/**
 * 場にいないカードに残った UNIT_TURN_MARKS と、ユニットごとの「ラッシュフェイズに1度」の使用記録
 * （fieldAbilityUsedThisRush。XG3-069 カメンライド等）を消す（core/applyAction.ts の前後処理で毎回呼ぶ）。
 * 変化がなければ同じ state を返す。
 */
export function dropUnitTurnMarksOffField(state: GameState): GameState {
  let next = state;
  for (const pid of ["player1", "player2"] as const) {
    const player = next.players[pid];
    const modifiers = getPlayerModifiers(player);
    const used = player.fieldAbilityUsedThisRush;
    if (modifiers.length === 0 && !used?.length) continue;
    let onField: Set<string> | undefined;
    const offField = (instanceId: string): boolean => {
      onField ??= new Set([...player.rush, ...player.battle].map((c) => c.instanceId));
      return !onField.has(instanceId);
    };
    const isStale = (m: (typeof modifiers)[number]): boolean =>
      m.kind === "restriction" && m.scope === "turn" && UNIT_TURN_MARKS.has(m.restriction) && offField(m.instanceId);
    const staleMarks = modifiers.some(isStale);
    const staleUsed = !!used?.some(offField);
    if (!staleMarks && !staleUsed) continue;
    let patched: PlayerState = player;
    if (staleMarks) {
      const remaining = modifiers.filter((m) => !isStale(m));
      patched = { ...patched, modifiers: remaining.length > 0 ? remaining : undefined };
    }
    if (staleUsed) {
      const kept = used!.filter((id) => !offField(id));
      patched = { ...patched, fieldAbilityUsedThisRush: kept.length > 0 ? kept : undefined };
    }
    next = { ...next, players: { ...next.players, [pid]: patched } };
  }
  return next;
}

/**
 * 効果でバトルエリアからラッシュエリアに戻ったユニットは、このターンのアタック・ストライクの記録（unitActionsThisTurn・battleActed）を消し、
 * もう一度バトルエリアに出ればアタック・ストライクできるようにする（core/applyAction.ts の後処理で毎回呼ぶ）。
 * 出典: atwiki/page-873 RK-203 ファイズAF【アクセルモード】カード評価（ラッシュエリアに戻して出し直し、アタックを繰り返す）、
 * atwiki/page-1537（効果でラッシュエリアに戻ったユニットはウイングで再びアタックできる。R-KW-WING-04）。
 * 以前は記録が残ったので、【アクセルモード】で戻ったファイズAF がバトルエリアに出直してもアタックできなかった（2026-12-14 報告）。
 * 「このターン、アタックもストライクもできない」一時ユニット（tempDiscardAtTurnEnd。カメンライド等）とレジストのホールドは消さない。
 * 「再びバトルエリアに出ることはできない」（バトルダンス等）は別の印（cannot_enter_battle）なので、そのまま出られない。
 * 変化がなければ同じ state を返す。
 */
export function refreshUnitsReturnedToRush(before: GameState, after: GameState): GameState {
  let next = after;
  for (const pid of ["player1", "player2"] as const) {
    const was = before.players[pid];
    const now = next.players[pid];
    if (was.battle.length === 0 || now.rush.length === 0) continue;
    const fromBattle = new Set(was.battle.map((c) => c.instanceId));
    const returned = now.rush.filter(
      (c) =>
        fromBattle.has(c.instanceId) &&
        !c.tempDiscardAtTurnEnd &&
        !c.registerHeld &&
        (c.battleActed || now.unitActionsThisTurn?.[c.instanceId]),
    );
    if (returned.length === 0) continue;
    const ids = new Set(returned.map((c) => c.instanceId));
    let actions = now.unitActionsThisTurn;
    if (actions && returned.some((c) => actions![c.instanceId])) {
      actions = Object.fromEntries(Object.entries(actions).filter(([id]) => !ids.has(id)));
    }
    const rush = now.rush.map((c) => {
      if (!ids.has(c.instanceId) || !c.battleActed) return c;
      const { battleActed: _acted, ...rest } = c;
      return rest;
    });
    const patched: PlayerState = { ...now, rush, unitActionsThisTurn: actions && Object.keys(actions).length > 0 ? actions : undefined };
    next = { ...next, players: { ...next.players, [pid]: patched } };
  }
  return next;
}

export function wasRushedThisTurn(player: PlayerState, instanceId: string): boolean {
  return hasScopedRestriction(player, instanceId, RESTRICTION_IDS.RUSHED_THIS_TURN, "turn");
}

export function isHidoraEggUsed(player: PlayerState): boolean {
  return hasRushPhaseRuleModifier(player, RUSH_PHASE_RULE_IDS.HIDORA_EGG);
}

export function isInfiniteChainActive(state: GameState, playerId: PlayerId): boolean {
  return hasTurnRuleModifier(state.players[playerId], TURN_RULE_IDS.INFINITE_CHAIN);
}

export function opponentInfiniteChainBlocks(
  state: GameState,
  targetPlayerId: PlayerId,
): boolean {
  const opponentId = targetPlayerId === "player1" ? "player2" : "player1";
  return isInfiniteChainActive(state, opponentId);
}

export function countAdventureReturns(state: GameState): number {
  let count = 0;
  for (const pid of ["player1", "player2"] as const) {
    if (state.players[pid].operation.some((c) => isSameCardIdentity(c.cardId, "RS-030"))) {
      count += 1;
    }
  }
  return count;
}

export function applyAdventureEndTurn(
  state: GameState,
  endingPlayerId: PlayerId,
): GameState {
  const returns = countAdventureReturns(state);
  if (returns === 0) return state;

  let player = state.players[endingPlayerId];
  for (let i = 0; i < returns; i += 1) {
    const heldIndex = player.command.findIndex((c) => c.commandHeld);
    if (heldIndex < 0) break;

    const command = [...player.command];
    const [card] = command.splice(heldIndex, 1);
    player = {
      ...player,
      command,
      hand: [...player.hand, { ...card!, commandHeld: false }],
    };
  }

  return {
    ...state,
    players: { ...state.players, [endingPlayerId]: player },
  };
}

export function isSOnlyComboLine(
  definitions: GameState["definitions"],
  battle: CardInstance[],
): boolean {
  if (battle.length === 0) return false;
  return battle.every((card) => {
    const def = definitions[card.cardId];
    return unitOnlySize(definitions, card) === "S";
  });
}
