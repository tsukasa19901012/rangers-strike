import { unitFeatures } from "../addedFeatures";
import { isSmallUnitOnField } from "../unitNow";
import { ncEstablishedThisTurn } from "../legend1/set7NamedEffectsA";
import { namedEffectActive } from "../ncGatedEffects";
import { xg5EndTurnChoice } from "../xg5/xg5Fields";
import type { GameState, PlayerId } from "../../types/game";
import { getDefinition } from "../../core/catalog";
import { findInZone, updatePlayer } from "../../core/helpers";
import { openEffectChoice, startSelectUnitChoice } from "../pendingChoices";
import { tryOpenSet4EndTurnChoice } from "../legend1/set4NamedEffects";
import { openXg4EndPhaseChoice } from "../xg4/xg4Effects";
import { openRk170EndPhaseChoice } from "../rk/rk9UnitEffects";

const END_TURN_EFFECT_IDS = ["jet_skateboard", "end_turn_battle_to_rush"] as const;

function hasEndTurnBattleEffect(card: { cardId: string; activatedNcEffects?: string[] }, effectId: string): boolean {
  // ナンバーの欄の効果（RS-138【ジェットスケボー】）は NC が成立していなければ有効でない（R-CN-02）。
  if (namedEffectActive(card, effectId)) return true;
  return card.activatedNcEffects?.includes(effectId) ?? false;
}

export function collectEndTurnEffectInstanceIds(
  state: GameState,
  playerId: PlayerId,
): string[] {
  const declined =
    state.endTurnEffectsDeclined?.turn === state.turn ? state.endTurnEffectsDeclined.instanceIds : [];
  return state.players[playerId].battle
    .filter((c) => !declined.includes(c.instanceId))
    .filter((c) =>
      END_TURN_EFFECT_IDS.some((effectId) => hasEndTurnBattleEffect(c, effectId)),
    )
    .map((c) => c.instanceId);
}

export function hasEndPhaseBlockingPending(state: GameState): boolean {
  return !!(
    state.pendingEffectChoice ||
    state.pendingBattleEntry ||
    state.pendingCommandPayment ||
    state.pendingDamagePayment ||
    state.pendingStrike ||
    state.pendingBattle ||
    state.pendingRush ||
    state.pendingMorph ||
    state.pendingLeave ||
    // 「ターンを終えるとき」の離場（XG2-055 変身一発のコマンド送り等）で出たチェイス・続きの離場もこのターン中に処理する（R-END-01）。
    state.pendingChase ||
    (state.queuedFieldLeaves?.length ?? 0) > 0 ||
    (state.leaveHolds?.length ?? 0) > 0 ||
    state.pendingScry ||
    state.pendingZordSetup
  );
}

/** エンドフェイズで未処理の選択がなく、ターン終了してよい状態。 */
export function shouldAutoFinalizeEndPhase(state: GameState): boolean {
  if (state.phase !== "end") return false;
  if (state.winner) return false;
  return !hasEndPhaseBlockingPending(state);
}

export function tryOpenEndTurnEffectsMenu(
  state: GameState,
  playerId: PlayerId,
): GameState | null {
  if (state.phase !== "end") return null;
  if (state.pendingEffectChoice) return null;

  // 第4弾 RS-192【アタックボード】・RS-193【フラワーカーニバル】（rules/legend1/set4NamedEffects.ts）。
  const set4 = tryOpenSet4EndTurnChoice(state, playerId);
  if (set4) {
    if (set4.pendingEffectChoice) return set4;
    state = set4;
  }

  // XG5-032 ゲキペンギン【ジェットボード】（rules/xg5/xg5Fields.ts・xg5bEffects.ts）。
  const xg5 = xg5EndTurnChoice(state, playerId);
  if (xg5) return openEffectChoice(xg5.state, xg5.choice);

  const discoChoice = tryStartDiscoDanceEndTurnChoice(state, playerId);
  if (discoChoice) return discoChoice;

  const instanceIds = collectEndTurnEffectInstanceIds(state, playerId);
  // RK-170 プロジェクトG4（自軍エンドフェイズ中に使える常駐。何度でも。rules/rk/rk9UnitEffects.ts）。
  // XG4-084【乱れ独楽】（自軍エンドフェイズ中に発動できる。rules/xg4/xg4eEffects.ts）。
  if (instanceIds.length === 0) return openRk170EndPhaseChoice(state, playerId) ?? openXg4EndPhaseChoice(state, playerId);

  const first = findInZone(state.players[playerId], "battle", instanceIds[0]!);
  return openEffectChoice(state, {
    playerId,
    effectId: "end_turn_effects",
    sourceCardId: first?.card.cardId ?? instanceIds[0]!,
    kind: "end_turn_menu",
    phasePlayerId: playerId,
    validInstanceIds: instanceIds,
    optional: true,
  });
}

export function startJetSkateboardChoiceForUnit(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState | null {
  const player = state.players[playerId];
  const found = findInZone(player, "battle", instanceId);
  if (!found || !hasEndTurnBattleEffect(found.card, "jet_skateboard")) {
    return null;
  }

  return startSelectUnitChoice(state, {
    playerId,
    effectId: "jet_skateboard",
    sourceCardId: found.card.cardId,
    sourceInstanceId: instanceId,
    phasePlayerId: playerId,
    validInstanceIds: [instanceId],
    unitDestination: "rush",
    optional: true,
  });
}

export function startEndTurnBattleToRushChoiceForUnit(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState | null {
  const player = state.players[playerId];
  const found = findInZone(player, "battle", instanceId);
  if (!found || !hasEndTurnBattleEffect(found.card, "end_turn_battle_to_rush")) {
    return null;
  }

  return startSelectUnitChoice(state, {
    playerId,
    effectId: "end_turn_battle_to_rush",
    sourceCardId: found.card.cardId,
    sourceInstanceId: instanceId,
    phasePlayerId: playerId,
    validInstanceIds: [instanceId],
    unitDestination: "rush",
    optional: true,
  });
}

function battleHasDiscoDanceActive(state: GameState, playerId: PlayerId): boolean {
  // ルール: R-CN-06 — NC の効果はターン終了まで有効（発動元が撃破されても無効にならない）。
  return (
    state.players[playerId].battle.some((c) => c.activatedNcEffects?.includes("disco_dance")) ||
    ncEstablishedThisTurn(state, playerId, "disco_dance")
  );
}

export function applyDiscoDanceReturnFemaleSToRush(
  state: GameState,
  playerId: PlayerId,
): GameState {
  const player = state.players[playerId];
  const toMove = new Set(
    player.battle
      .filter((c) => {
        return isSmallUnitOnField(state, c) && unitFeatures(state, playerId, c).includes("女");
      })
      .map((c) => c.instanceId),
  );
  if (toMove.size === 0) return state;

  const keepBattle = player.battle.filter((c) => !toMove.has(c.instanceId));
  const moved = player.battle.filter((c) => toMove.has(c.instanceId));
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      battle: keepBattle,
      rush: [...player.rush, ...moved],
    }),
  };
}

export function tryStartDiscoDanceEndTurnChoice(
  state: GameState,
  playerId: PlayerId,
): GameState | null {
  if (!battleHasDiscoDanceActive(state, playerId)) return null;

  const player = state.players[playerId];
  const hasFemaleSInBattle = player.battle.some((c) => {
    return isSmallUnitOnField(state, c) && unitFeatures(state, playerId, c).includes("女");
  });
  if (!hasFemaleSInBattle) return null;

  const source = player.battle.find((c) => c.activatedNcEffects?.includes("disco_dance"));
  return openEffectChoice(state, {
    playerId,
    effectId: "disco_dance",
    sourceCardId: source?.cardId ?? "RS-445",
    kind: "confirm",
    phasePlayerId: playerId,
    validInstanceIds: ["return"],
    optional: true,
  });
}
