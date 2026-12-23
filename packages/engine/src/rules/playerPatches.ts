import { turnPlayerOf } from "../core/helpers";
import type { SpValue } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { updatePlayer } from "../core/helpers";
import type { CardDefinition } from "@rangers-strike/cards";
import { withSpBecomes } from "./fractionalSp";

/** 不変プレイヤーパッチ — NC / コンボ効果後の古い状態上書きを防ぐ。 */
export function patchPlayer(
  state: GameState,
  playerId: PlayerId,
  patch: (player: PlayerState) => PlayerState,
): GameState {
  const player = state.players[playerId];
  return { ...state, ...updatePlayer(state, playerId, patch(player)) };
}

export function grantSpOverrideOnPlayer(
  player: PlayerState,
  instanceId: string,
  sp: SpValue,
  zone: "hand" | "rush" | "battle" = "battle",
): PlayerState {
  const cards = [...player[zone]];
  const index = cards.findIndex((c) => c.instanceId === instanceId);
  if (index < 0) return player;
  cards[index] = { ...cards[index]!, spOverride: sp };
  return { ...player, [zone]: cards };
}

/**
 * バトルエリアのユニットに「SP1」を与える。定義（definitions）を渡すと「SP1 になる」（置き換え。
 * もともと SP1 のユニットは SP2 にならない。rules/fractionalSp の withSpBecomes）として扱う。
 */
export function grantSp1OnPlayer(
  player: PlayerState,
  instanceId: string,
  definitions?: Record<string, CardDefinition>,
): PlayerState {
  const battle = [...player.battle];
  const index = battle.findIndex((c) => c.instanceId === instanceId);
  if (index < 0) return player;
  battle[index] = definitions
    ? withSpBecomes(definitions, player.battle, battle[index]!, 1)
    : { ...battle[index]!, spModifier: (battle[index]!.spModifier ?? 0) + 1 };
  return { ...player, battle };
}

export function grantBpBoostOnPlayer(
  player: PlayerState,
  instanceId: string,
  amount: number,
): PlayerState {
  const battle = [...player.battle];
  const index = battle.findIndex((c) => c.instanceId === instanceId);
  if (index < 0) return player;
  battle[index] = {
    ...battle[index]!,
    bpModifier: (battle[index]!.bpModifier ?? 0) + amount,
  };
  return { ...player, battle };
}

export function findBattleUnit(
  player: PlayerState,
  instanceId: string,
): CardInstance | undefined {
  return player.battle.find((c) => c.instanceId === instanceId);
}

/**
 * 効果でライドオフさせたユニット（ids）のうち、持ち主の敵軍ターン中にバトルエリアにあったものを、バトルエリアの一番右に置き直す。
 * 「敵軍ターン中に…ライドオフさせられるとき…バトルエリアにユニットを出すときと同じように、バトルエリアの一番右に置きます」
 * （atwiki/page-141 Q10/A10）。置き直してもバトルエリアを離れたわけではないのでラッシュされたことにはならない（同 Q11/A11）。
 */
export function moveRiddenOffToRight(state: GameState, ownerId: PlayerId, ids: readonly string[]): GameState {
  if (turnPlayerOf(state) === ownerId) return state;
  const set = new Set(ids);
  const battle = state.players[ownerId].battle;
  if (!battle.some((c) => set.has(c.instanceId))) return state;
  return patchPlayer(state, ownerId, (p) => ({
    ...p,
    battle: [...p.battle.filter((c) => !set.has(c.instanceId)), ...p.battle.filter((c) => set.has(c.instanceId))],
  }));
}
