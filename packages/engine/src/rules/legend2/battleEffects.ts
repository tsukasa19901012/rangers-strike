import { activeOnAttackNamedEffect } from "../ncGatedEffects";
import type { CardInstance, GameState, PendingBattle, PlayerId } from "../../types/game";
import {
  getDefinition,
  unitBp,
  unitSizeOf,
} from "../../core/catalog";
import { findBattleAttacker, findInZone, opponent } from "../../core/helpers";
import { bounceAllFromZone } from "../bounce";
import { isSmallUnitOnField } from "../unitNow";
import { buildLogEntry } from "../../log/formatLog";
import {
  collectCommandIds,
  startSelectCommandChoice,
  startSelectUnitChoice,
} from "../pendingChoices";
import { defenderHasPowerCostMinus } from "../zordDown";
import { resolveSkyMagicSlash } from "../namedUnitEffects";
import { rk7RiderKickEnabled } from "../rk/rk7UnitEffects";
import type { NamedEffectOutcome } from "../namedUnitEffects";
import type { ComboOutcome } from "../comboTypes";

/** RS-095: 敵ラッシュのSをすべて手札へ戻す。 */
export function resolveManeHurricane(
  state: GameState,
  playerId: PlayerId,
  cardId: string,
): NamedEffectOutcome {
  const enemyId = opponent(playerId);
  const bounced = bounceAllFromZone(
    state,
    enemyId,
    "rush",
    (card) => isSmallUnitOnField(state, card),
  );
  if (!bounced.bounced) {
    return { state, logs: [] };
  }

  return {
    state: bounced.state,
    logs: [
      buildLogEntry(playerId, "enter_battle", cardId, state.definitions, "mane_hurricane"),
    ],
  };
}

/** RS-121: 相手がコマンドからユニットをラッシュできる（効果は抑制）。 */
export function resolveRuinExcavation(
  state: GameState,
  playerId: PlayerId,
  cardId: string,
): NamedEffectOutcome {
  const enemyId = opponent(playerId);
  const targets = state.players[enemyId].command
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      return def?.type === "unit" && (unitSizeOf(state.definitions, c) === "S" || unitSizeOf(state.definitions, c) === "M");
    })
    .map((c) => c.instanceId);

  if (targets.length === 0) {
    return { state, logs: [] };
  }

  const withChoice = startSelectCommandChoice(state, {
    playerId: enemyId,
    effectId: "ruin_excavation",
    sourceCardId: cardId,
    phasePlayerId: playerId,
    commandFilter: "any",
    commandAction: "rush_silent",
    optional: true,
    validInstanceIds: targets,
  });

  if (!withChoice) return { state, logs: [] };

  return {
    state: withChoice,
    logs: [
      buildLogEntry(playerId, "enter_battle", cardId, state.definitions, "ruin_excavation"),
    ],
  };
}

export function resolveLegend2EnterBattle(
  state: GameState,
  playerId: PlayerId,
  cardId: string,
  effectId: string,
): ComboOutcome {
  switch (effectId) {
    case "mane_hurricane": {
      const result = resolveManeHurricane(state, playerId, cardId);
      return { state: result.state, logs: result.logs };
    }
    case "sky_magic_slash":
    case "phantom_illusion": {
      const result = resolveSkyMagicSlash(state, playerId, cardId);
      return { state: result.state, logs: result.logs };
    }
    case "ruin_excavation": {
      const result = resolveRuinExcavation(state, playerId, cardId);
      return { state: result.state, logs: result.logs };
    }
    default:
      return { state, logs: [] };
  }
}

export function legend2AttackerBpBonus(
  state: GameState,
  pending: PendingBattle,
): number {
  const attackerCard = findBattleAttacker(
    state.players[pending.attackerPlayerId],
    pending.attackerInstanceId,
  );
  if (!attackerCard) return 0;
  const attacker = { card: attackerCard };

  let bonus = 0;
  const atkEffect = activeOnAttackNamedEffect(attacker.card);

  if (atkEffect?.effectId === "dump_punch") bonus += 2000;
  // PR-002 ダイボウケン【ゴースコッパー＆ゴービッカー】は RS-117 と同じ文面。
  if (atkEffect?.effectId === "adventure_drive_sword" || atkEffect?.effectId === "gosukopagobika") bonus += 4000;
  // RS-346 バトルフィーバーロボ【雷光剣唐竹割り】。
  if (atkEffect?.effectId === "kami_hikari_ken_ri") bonus += 2000;
  // RK-134【ライダーキック】は RC を発動したターンだけ（rules/rk/rk7UnitEffects.ts）。
  if (atkEffect?.effectId === "raidakiku" && attacker.card.commandHeld && rk7RiderKickEnabled(state, pending.attackerPlayerId, attacker.card)) bonus += 2000;

  if (
    atkEffect &&
    (atkEffect.name === "時の列車" || atkEffect.name === "戦闘モード")
  ) {
    const defenderZone = findInZone(
      state.players[pending.defenderPlayerId],
      "battle",
      pending.defenderInstanceId,
    )
      ? "battle"
      : "rush";
    if (
      defenderHasPowerCostMinus(
        state,
        pending.defenderPlayerId,
        pending.defenderInstanceId,
        defenderZone,
      )
    ) {
      bonus += 5000;
    }
  }

  return bonus;
}

export function legend2UsePrintedDefenderBp(
  state: GameState,
  pending: PendingBattle,
): boolean {
  const attacker = findInZone(
    state.players[pending.attackerPlayerId],
    "battle",
    pending.attackerInstanceId,
  );
  if (!attacker) return false;

  const effect = activeOnAttackNamedEffect(attacker.card);
  // RS-074 バルカン砲: 「自軍ラッシュエリアに「ブルバルカン」があるとき」だけ本来の BP で比べる。
  if (effect?.effectId === "val_cannon") {
    return state.players[pending.attackerPlayerId].rush.some((c) => c.cardId === "RS-075");
  }
  return (
    effect?.effectId === "ptera_dagger" ||
    (effect?.effectId === "raidakiku" && rk7RiderKickEnabled(state, pending.attackerPlayerId, attacker.card))
  );
}

export function legend2BlocksDefenderCounters(
  state: GameState,
  attackerPlayerId: PlayerId,
  attackerInstanceId: string,
): boolean {
  const attacker = findInZone(
    state.players[attackerPlayerId],
    "battle",
    attackerInstanceId,
  );
  if (!attacker) return false;

  const effect = activeOnAttackNamedEffect(attacker.card);
  if (effect?.effectId !== "val_cannon") return false;

  const player = state.players[attackerPlayerId];
  return player.rush.some((c) => c.cardId === "RS-075");
}

export function tryStartLegend2ConditionalChoice(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  effectId: string,
  phasePlayerId: PlayerId,
): GameState | null {
  switch (effectId) {
    case "ghost_absorption": {
      const enemyId = opponent(playerId);
      const targets = state.players[enemyId].discard
        .filter((c) => isSmallUnitOnField(state, c))
        .map((c) => c.instanceId);
      if (targets.length === 0) return null;
      return startSelectUnitChoice(state, {
        playerId,
        effectId,
        sourceCardId: card.cardId,
        sourceInstanceId: card.instanceId,
        phasePlayerId,
        validInstanceIds: targets,
        unitDestination: "hand_from_discard",
        optional: true,
      });
    }
    case "shift_up": {
      const targets = collectCommandIds(state, playerId, "released");
      if (targets.length < 5) return null;
      return startSelectCommandChoice(state, {
        playerId,
        effectId,
        sourceCardId: card.cardId,
        sourceInstanceId: card.instanceId,
        phasePlayerId,
        commandFilter: "released",
        commandAction: "hold",
        optional: true,
        // 出典: atwiki/page-293「自軍コマンドを5つホールドしてもよい」— どの5つかは自分が選ぶ。
        validInstanceIds: targets,
        selectCount: 5,
      });
    }
    case "precious_guardian": {
      const targets = state.players[playerId].battle
        .filter(
          (c) =>
            isSmallUnitOnField(state, c) &&
            c.instanceId !== card.instanceId,
        )
        .map((c) => c.instanceId);
      if (targets.length === 0) return null;
      return startSelectUnitChoice(state, {
        playerId,
        effectId,
        sourceCardId: card.cardId,
        sourceInstanceId: card.instanceId,
        phasePlayerId,
        validInstanceIds: targets,
        unitDestination: "swap_battle",
        optional: true,
      });
    }
    default:
      return null;
  }
}

export function applyLegend2ConditionalModifiers(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  effectId: string,
): CardInstance {
  /** val_shield / dance_of_darkness は legend2EffectiveSp で動的に計算。 */
  if (effectId === "val_shield" || effectId === "dance_of_darkness") {
    return card;
  }
  return card;
}
