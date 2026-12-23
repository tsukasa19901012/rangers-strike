import type { PlayerState } from "../types/game";
import type {
  ModifierScope,
  RushPhaseRuleId,
  ScopedModifier,
  TurnRuleId,
} from "../types/scopedModifiers";

export { RUSH_PHASE_RULE_IDS, RESTRICTION_IDS, TURN_RULE_IDS } from "../types/scopedModifiers";
export type {
  ModifierScope,
  RushPhaseRuleId,
  ScopedModifier,
  TurnRuleId,
} from "../types/scopedModifiers";

export function getPlayerModifiers(player: PlayerState): ScopedModifier[] {
  return player.modifiers ?? [];
}

export function hasScopedRuleModifier(
  player: PlayerState,
  ruleId: string,
  scope: ModifierScope,
): boolean {
  return getPlayerModifiers(player).some(
    (m) => m.kind === "rule" && m.ruleId === ruleId && m.scope === scope,
  );
}

export function hasTurnRuleModifier(
  player: PlayerState,
  ruleId: TurnRuleId | string,
): boolean {
  return hasScopedRuleModifier(player, ruleId, "turn");
}

export function hasRushPhaseRuleModifier(
  player: PlayerState,
  ruleId: RushPhaseRuleId | string,
): boolean {
  return hasScopedRuleModifier(player, ruleId, "rush_phase");
}

export function hasScopedRestriction(
  player: PlayerState,
  instanceId: string,
  restriction: string,
  scope: ModifierScope = "turn",
): boolean {
  return getPlayerModifiers(player).some(
    (m) =>
      m.kind === "restriction" &&
      m.instanceId === instanceId &&
      m.restriction === restriction &&
      m.scope === scope,
  );
}

function addScopedRuleModifier(
  player: PlayerState,
  ruleId: string,
  scope: ModifierScope,
  options?: { sourceCardId?: string; payload?: unknown },
): PlayerState {
  // 中身（選んだユニット・宣言したカード名等）が違えば別の記録として重ねる。同じ規則が既にあるだけで捨てると、
  // 同じ効果をこのターン2回使ったとき（同じカード2枚等）に、2回目に選んだものへ何も起きない。
  const payload = JSON.stringify(options?.payload);
  const recorded = getPlayerModifiers(player).some(
    (m) => m.kind === "rule" && m.ruleId === ruleId && m.scope === scope && JSON.stringify(m.payload) === payload,
  );
  if (recorded) return player;
  const modifiers: ScopedModifier[] = [
    ...getPlayerModifiers(player),
    {
      kind: "rule",
      ruleId,
      scope,
      sourceCardId: options?.sourceCardId,
      payload: options?.payload,
    },
  ];
  return { ...player, modifiers };
}

export function addTurnRuleModifier(
  player: PlayerState,
  ruleId: TurnRuleId | string,
  options?: { sourceCardId?: string; payload?: unknown },
): PlayerState {
  return addScopedRuleModifier(player, ruleId, "turn", options);
}

/** 次のターンだけ有効なルール修飾子（ターン終了時に turn へ繰り上がる）。 */
export function addNextTurnRuleModifier(
  player: PlayerState,
  ruleId: TurnRuleId | string,
  options?: { sourceCardId?: string; payload?: unknown },
): PlayerState {
  return addScopedRuleModifier(player, ruleId, "next_turn", options);
}

export function addRushPhaseRuleModifier(
  player: PlayerState,
  ruleId: RushPhaseRuleId | string,
  options?: { sourceCardId?: string },
): PlayerState {
  return addScopedRuleModifier(player, ruleId, "rush_phase", options);
}

export function addTurnRestrictionModifier(
  player: PlayerState,
  instanceId: string,
  restriction: string,
): PlayerState {
  if (hasScopedRestriction(player, instanceId, restriction, "turn")) return player;
  return {
    ...player,
    modifiers: [
      ...getPlayerModifiers(player),
      { kind: "restriction", instanceId, restriction, scope: "turn" },
    ],
  };
}

export function clearScopedModifiersByScope(
  player: PlayerState,
  scope: ModifierScope,
): PlayerState {
  const remaining = getPlayerModifiers(player).filter((m) => m.scope !== scope);
  return {
    ...player,
    modifiers: remaining.length > 0 ? remaining : undefined,
  };
}

export function clearTurnScopedModifiers(player: PlayerState): PlayerState {
  const cleared = clearScopedModifiersByScope(player, "turn");
  const modifiers = getPlayerModifiers(cleared);
  if (!modifiers.some((m) => m.scope === "next_turn")) return cleared;
  return {
    ...cleared,
    modifiers: modifiers.map((m) =>
      m.scope !== "next_turn"
        ? m
        : m.kind === "rule"
          ? { ...m, scope: "turn" as const, fromNextTurn: true }
          : { ...m, scope: "turn" as const },
    ),
  };
}

export function clearRushPhaseScopedModifiers(player: PlayerState): PlayerState {
  return clearScopedModifiersByScope(player, "rush_phase");
}

/** 指定インスタンスのターン制限 modifier を除去（ウイング再発動等）。 */
export function clearTurnRestrictionModifiersForInstance(
  player: PlayerState,
  instanceId: string,
  restrictions?: string[],
): PlayerState {
  const remaining = getPlayerModifiers(player).filter((m) => {
    if (m.kind !== "restriction" || m.scope !== "turn") return true;
    if (m.instanceId !== instanceId) return true;
    if (restrictions && !restrictions.includes(m.restriction)) return true;
    return false;
  });
  return {
    ...player,
    modifiers: remaining.length > 0 ? remaining : undefined,
  };
}
