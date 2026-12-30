/**
 * 選択（pendingEffectChoice）を伴う未消費キーワードのランタイム。
 * dsl/grantKeyword.ts のディスパッチから呼ばれる。
 */
import { declarableNumberIds } from "./declarableNumbers";
import { isUnitNow, isVehicleNow } from "./unitNow";
import { recordReveal } from "./revealNotice";
import type { Category } from "@rangers-strike/cards";
import { cardCategories } from "@rangers-strike/cards";
import type { GameState, PlayerId } from "../types/game";
import type { GrantKeywordContext } from "../dsl/grantKeyword";
import { cardName, getDefinition, isSmallUnit, unitSizeOf } from "../core/catalog";
import { opponent, updatePlayer } from "../core/helpers";
import { featuresExactlyMatch } from "../keywords/morph";
import { unitFeatures } from "./addedFeatures";
import { kibaraDamage, openKibaraDamagePick } from "./xg3/xg3dEffects";
import { openEffectChoice, applyUnitLeave } from "./pendingChoices";

/** RS-496 / XP-010: 敵ダメージ1枚をオモテに→敵オモテ向きパワー1枚をダメージに。 */
export function beginFlipEnemyPowerDamage(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  const enemyId = opponent(ctx.playerId);
  const faceDown = state.players[enemyId].power.filter((c) => c.faceDown);
  const faceUp = state.players[enemyId].power.filter((c) => !c.faceDown);
  if (faceDown.length === 0 || faceUp.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "flip_enemy_power_damage_pick",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_power",
    validInstanceIds: faceDown.map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
  });
}

export function resolveFlipEnemyPowerDamagePick(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  instanceId: string,
): GameState | null {
  const enemyId = opponent(pending.playerId);
  const enemy = state.players[enemyId];
  const idx = enemy.power.findIndex((c) => c.instanceId === instanceId && c.faceDown);
  if (idx < 0) return null;
  const power = enemy.power.map((c, i) => (i === idx ? { ...c, faceDown: false } : c));
  const flipped = { ...state, ...updatePlayer(state, enemyId, { ...enemy, power, damage: Math.max(0, enemy.damage - 1) }) };
  const faceUp = power.filter((c) => !c.faceDown && c.instanceId !== instanceId);
  const validIds = power.filter((c) => !c.faceDown).map((c) => c.instanceId);
  if (validIds.length === 0) return flipped;
  return openEffectChoice(flipped, {
    playerId: pending.playerId,
    effectId: "flip_enemy_power_damage_damage",
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.sourceInstanceId,
    phasePlayerId: pending.phasePlayerId,
    kind: "select_power",
    validInstanceIds: validIds,
    selectCount: 1,
    optional: false,
  });
}

export function resolveFlipEnemyPowerDamageDamage(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  instanceId: string,
): GameState | null {
  const enemyId = opponent(pending.playerId);
  const enemy = state.players[enemyId];
  const idx = enemy.power.findIndex((c) => c.instanceId === instanceId && !c.faceDown);
  if (idx < 0) return null;
  const power = enemy.power.map((c, i) => (i === idx ? { ...c, faceDown: true } : c));
  return { ...state, ...updatePlayer(state, enemyId, { ...enemy, power, damage: enemy.damage + 1 }) };
}

/** XG1-002 / XG1-051: 敵常駐が2枚以上なら1枚選び、パワー送り or ホールドでコマンド送り。 */
export function beginEnemyResidentPick(
  state: GameState,
  ctx: GrantKeywordContext,
  destination: "power" | "command_hold",
): GameState | null {
  const enemyId = opponent(ctx.playerId);
  const ops = state.players[enemyId].operation;
  if (ops.length < 2) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId:
      destination === "power" ? "enemy_resident_pick_to_power" : "enemy_resident_pick_hold",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: ops.map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
  });
}

export function resolveEnemyResidentPick(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  instanceId: string,
): GameState | null {
  const enemyId = opponent(pending.playerId);
  const enemy = state.players[enemyId];
  const found = enemy.operation.find((c) => c.instanceId === instanceId);
  if (!found) return null;
  const operation = enemy.operation.filter((c) => c.instanceId !== instanceId);
  const stacked = (found.stackedCards ?? []).map((c) => ({ ...c }));
  const { stackedCards: _sc, ...card } = found;

  if (pending.effectId === "enemy_resident_pick_to_power") {
    const power = [...enemy.power, { ...card, faceDown: false }, ...stacked.map((c) => ({ ...c, faceDown: true }))];
    return { ...state, ...updatePlayer(state, enemyId, { ...enemy, operation, power }) };
  }
  // command_hold: 置けなければ捨札
  const COMMAND_MAX = 5;
  if (enemy.command.length < COMMAND_MAX) {
    const command = [...enemy.command, { ...card, commandHeld: true }];
    const discard = [...enemy.discard, ...stacked];
    return { ...state, ...updatePlayer(state, enemyId, { ...enemy, operation, command, discard }) };
  }
  const discard = [...enemy.discard, card, ...stacked];
  return { ...state, ...updatePlayer(state, enemyId, { ...enemy, operation, discard }) };
}

/** XG2-069 / XP-007: 数字宣言→山札トップ公開→条件で敵ユニットをパワー送り。 */
export function beginDeclareNumberDeckReveal(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  if (state.players[ctx.playerId].deck.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "declare_number_deck_reveal_destroy",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "declare_number",
    // declare_number は validInstanceIds の各値が宣言可能な数字になる
    validInstanceIds: declarableNumberIds(),
    selectCount: 1,
    optional: true,
  });
}

export function resolveDeclareNumberDeckReveal(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  declared: number,
): GameState {
  const player = state.players[pending.playerId];
  const [top, ...rest] = player.deck;
  if (!top) return state;
  const def = getDefinition(state.definitions, top.cardId);
  const topCost =
    typeof def?.powerCost === "number" ? def.powerCost : parseInt(String(def?.powerCost ?? ""), 10);
  // オモテにして山札の下へ
  const matched = Number.isFinite(topCost) && topCost >= declared;
  const withBottom = recordReveal(
    {
      ...state,
      ...updatePlayer(state, pending.playerId, { ...player, deck: [...rest, top] }),
      log: [
        ...state.log,
        `${cardName(state.definitions, top.cardId)} を公開（宣言: ${declared}）`,
      ],
    },
    {
      playerId: pending.playerId,
      ownerId: pending.playerId,
      sourceCardId: pending.sourceCardId,
      effectLabel: pending.sourceCardId
        ? `${cardName(state.definitions, pending.sourceCardId)}の効果`
        : "数字宣言",
      from: "deck_top",
      declaredNumber: declared,
      matched,
      cards: [{ instanceId: top.instanceId, cardId: top.cardId, destination: "deck_bottom" }],
    },
  );
  if (!matched) return withBottom;
  const enemyId = opponent(pending.playerId);
  const enemy = withBottom.players[enemyId];
  const targets = [...enemy.battle, ...enemy.rush].filter((c) => {
    // ビークルはユニットではない（2026-12-14、カードごとの盤面の sweep で見つかった。rules/unitNow.ts）。
    if (!isUnitNow(withBottom, enemyId, c)) return false;
    const d = getDefinition(withBottom.definitions, c.cardId);
    // 「7+」「7-」は数字7（XG2-069・XP-007 atwiki/page-1723「必要パワーの数字」）。
    const cost = typeof d?.powerCost === "number" ? d.powerCost : parseInt(String(d?.powerCost ?? ""), 10);
    return cost === declared;
  });
  if (targets.length === 0) return withBottom;
  return (
    openEffectChoice(withBottom, {
      playerId: pending.playerId,
      effectId: "declare_number_send_power",
      sourceCardId: pending.sourceCardId,
      sourceInstanceId: pending.sourceInstanceId,
      phasePlayerId: pending.phasePlayerId,
      kind: "select_unit",
      validInstanceIds: targets.map((c) => c.instanceId),
      unitDestination: "power",
      selectCount: 1,
      optional: false,
    }) ?? withBottom
  );
}

/** PK-006: 敵SビークルとライダーをまとめてBAから除去。 */
export function beginDestroyVehicleAndRider(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  const enemyId = opponent(ctx.playerId);
  const vehicles = state.players[enemyId].battle.filter((c) => {
    const d = getDefinition(state.definitions, c.cardId);
    return d?.type === "vehicle" && unitSizeOf(state.definitions, c) === "S";
  });
  if (vehicles.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "destroy_vehicle_and_rider",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: vehicles.map((c) => c.instanceId),
    selectCount: 1,
    optional: false,
  });
}

export function resolveDestroyVehicleAndRider(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  instanceId: string,
): GameState | null {
  const enemyId = opponent(pending.playerId);
  let nextState = state;
  const rider = state.players[enemyId].battle.find(
    (c) => c.mountedOnInstanceId === instanceId,
  );
  if (rider) {
    const left = applyUnitLeave(nextState, rider.instanceId, "discard", pending.phasePlayerId);
    if (!("error" in left)) nextState = left.state;
  }
  const left = applyUnitLeave(nextState, instanceId, "discard", pending.phasePlayerId);
  if ("error" in left) return null;
  return left.state;
}

/** XG3-072: 自身をホールド→特徴「男」の敵ユニット撃破→特徴完全一致の敵オモテパワーをウラに。 */
export function beginHoldEntryDestroy(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  const selfId = ctx.triggerSourceInstanceId;
  if (!selfId) return null;
  // ホールド状態ではホールドできないので発動しない。
  if (state.players[ctx.playerId].battle.some((c) => c.instanceId === selfId && c.commandHeld)) return null;
  const enemyId = opponent(ctx.playerId);
  const enemy = state.players[enemyId];
  // 「特徴「男」を持つ敵軍ユニット」: ビークル（「男」を持つ XG4-062 アクセル バイクフォーム等）は選べず、効果で追加された特徴も見る。
  const targets = [...enemy.battle, ...enemy.rush].filter((c) => isUnitNow(state, enemyId, c) && unitFeatures(state, enemyId, c).includes("男"));
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "hold_entry_destroy_male",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: selfId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets.map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
  });
}

export function resolveHoldEntryDestroy(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  instanceId: string,
): GameState | null {
  const selfId = pending.sourceInstanceId;
  const player = state.players[pending.playerId];
  const enemyId = opponent(pending.playerId);
  const target =
    state.players[enemyId].battle.find((c) => c.instanceId === instanceId) ??
    state.players[enemyId].rush.find((c) => c.instanceId === instanceId);
  if (!target || !selfId) return null;
  const targetFeatures = unitFeatures(state, enemyId, target);

  // 自身をホールド
  const battle = player.battle.map((c) =>
    c.instanceId === selfId ? { ...c, commandHeld: true } : c,
  );
  let nextState: GameState = {
    ...state,
    ...updatePlayer(state, pending.playerId, { ...player, battle }),
  };

  const left = applyUnitLeave(nextState, instanceId, "discard", pending.phasePlayerId);
  if ("error" in left) return null;
  nextState = left.state;

  // 「特徴が完全一致するオモテ向きの敵軍パワーがあれば、1枚選び」: 完全一致は種類と並び順（R-KW-MORPH-03）。2枚以上あれば選ぶ。
  const ids = nextState.players[enemyId].power
    .filter((c) => !c.faceDown && featuresExactlyMatch(getDefinition(nextState.definitions, c.cardId)?.features ?? [], targetFeatures))
    .map((c) => c.instanceId);
  if (ids.length === 0) return nextState;
  if (ids.length === 1) return kibaraDamage(nextState, enemyId, ids[0]!);
  return openKibaraDamagePick(nextState, { playerId: pending.playerId, phasePlayerId: pending.phasePlayerId, sourceInstanceId: selfId }, ids);
}

/** XG2-025 等: ライドされていない自軍ビークルを自身の下に重ねる。 */
export function beginStackVehicleUnderSelf(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  const selfId = ctx.triggerSourceInstanceId;
  if (!selfId) return null;
  const player = state.players[ctx.playerId];
  // すでにビークルにライドして出た（XG4-009【緊急出動】）なら、ビークルを重ねられない（atwiki/page-1233 Q2・page-2083 Q1）。
  if (player.rush.concat(player.battle).some((c) => c.instanceId === selfId && c.mountedOnInstanceId)) return null;
  const ridden = new Set(
    player.rush.concat(player.battle).map((c) => c.mountedOnInstanceId).filter(Boolean),
  );
  // ビークルとして扱っているユニットのカード（ホールド状態の RK-280・XG2-082 等）も「自軍ビークル」（unitNow.ts isVehicleNow）。
  const vehicles = player.rush.filter((c) => isVehicleNow(state, ctx.playerId, c) && !ridden.has(c.instanceId));
  if (vehicles.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "stack_vehicle_under_self",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: selfId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: vehicles.map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
  });
}

export function resolveStackVehicleUnderSelf(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  vehicleInstanceId: string,
): GameState | null {
  const selfId = pending.sourceInstanceId;
  if (!selfId) return null;
  const player = state.players[pending.playerId];
  const vehicle = player.rush.find((c) => c.instanceId === vehicleInstanceId);
  if (!vehicle) return null;
  const rush = player.rush
    .filter((c) => c.instanceId !== vehicleInstanceId)
    .map((c) =>
      c.instanceId === selfId
        ? { ...c, stackedCards: [...(c.stackedCards ?? []), vehicle] }
        : c,
    );
  const battle = player.battle.map((c) =>
    c.instanceId === selfId
      ? { ...c, stackedCards: [...(c.stackedCards ?? []), vehicle] }
      : c,
  );
  return { ...state, ...updatePlayer(state, pending.playerId, { ...player, rush, battle }) };
}
