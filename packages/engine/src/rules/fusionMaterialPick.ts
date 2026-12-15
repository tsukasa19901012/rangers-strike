/**
 * 合体ユニット（「合体―」の行があるユニット）をラッシュするとき、素材にするカードをプレイヤーが選ぶ窓。
 *
 * 2026-12-16 の要望「合体を必要とするユニットを出す場合、素材は選択できるようにしたい。正しく合体できるものが選択されてるかの
 * チェックもお願い。」— これまでは素材を自動で決めていた（rules/zord.ts collectRequiredFusionMaterials）。素材の組み合わせが
 * 2通り以上あるとき（同名のユニットが2体いる、「X（または、A＋B＋…）」の別の組み合わせもそろう等）だけ、pick_fusion_materials
 * （core/legalActions.ts getFusionPickActions。getLegalActions には入れない）で、カードをチェックして選ぶ窓を開く。
 *
 * - 選べるカード（validInstanceIds）は、いま選んだカードと合わせて、合体がそろう組み合わせに入るものだけ（正しく合体できない
 *   カードは選べない）。
 * - 確定できるのは、選んだカードがちょうど合体がそろう組み合わせになったときだけ。
 * - 確定すると、選んだ素材を PlayerState.fusionMaterialPick に記録してラッシュする（ラッシュの処理は記録した素材だけを使う）。
 */
import type { GameAction } from "../types/actions";
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { listFusionMaterialSets, requiresAllFusionPartners } from "./zord";
import { registerPromoChoice } from "./promo/promoRegistry";

export const FUSION_PICK_EFFECT_ID = "fusion_material_pick";

let collapseSuppressed = 0;

/** 確定後のラッシュを探すあいだは、pick_fusion_materials を数えない（素材の組み合わせを数え直さない）。 */
export function withoutFusionPickCollapse<T>(fn: () => T): T {
  collapseSuppressed++;
  try {
    return fn();
  } finally {
    collapseSuppressed--;
  }
}

function rushSourceId(action: GameAction): string | undefined {
  if (action.type === "rush") return action.instanceId;
  if (action.type === "initiate_command_payment" && action.kind === "category_use") return action.sourceInstanceId;
  if (action.type === "begin_zord_setup") return action.zordInstanceId;
  return undefined;
}

function materialSets(state: GameState, playerId: PlayerId, instanceId: string): string[][] {
  const player = state.players[playerId];
  const card = player.hand.find((c) => c.instanceId === instanceId);
  if (!card || !requiresAllFusionPartners(card.cardId)) return [];
  return listFusionMaterialSets(player, state.definitions, card.cardId, instanceId);
}

/**
 * legal（いまの合法手）のうち、素材の組み合わせが2通り以上ある合体ユニットのラッシュ（rush / 支払いの開始 / ゾードラッシュ準備）について、
 * 素材を選ぶ窓を開く pick_fusion_materials を返す（core/legalActions.ts getFusionPickActions）。
 */
export function fusionPickActionsFrom(
  state: GameState,
  legal: readonly GameAction[],
): Extract<GameAction, { type: "pick_fusion_materials" }>[] {
  if (collapseSuppressed > 0) return [];
  const out: Extract<GameAction, { type: "pick_fusion_materials" }>[] = [];
  const seen = new Set<string>();
  for (const action of legal) {
    const id = rushSourceId(action);
    const playerId = (action as { playerId?: PlayerId }).playerId;
    if (!id || !playerId || seen.has(id)) continue;
    seen.add(id);
    if (!state.players[playerId].hand.some((c) => c.instanceId === id)) continue;
    if (materialSets(state, playerId, id).length < 2) continue;
    out.push({ type: "pick_fusion_materials", playerId, instanceId: id });
  }
  return out;
}

function refreshPick(pending: PendingEffectChoice, selected: string[]): PendingEffectChoice {
  const sets = pending.fusionPickMeta!.sets;
  const fits = sets.filter((set) => selected.every((id) => set.includes(id)));
  const valid = [...new Set(fits.flat())].filter((id) => !selected.includes(id));
  const complete = fits.some((set) => set.length === selected.length);
  return { ...pending, selectedInstanceIds: selected, validInstanceIds: valid, mayConfirm: complete || undefined };
}

/** 素材を選ぶ窓を開く。組み合わせが2通り以上なければ null。 */
export function openFusionMaterialPick(state: GameState, playerId: PlayerId, instanceId: string): GameState | null {
  const sets = materialSets(state, playerId, instanceId);
  if (sets.length < 2) return null;
  const card = state.players[playerId].hand.find((c) => c.instanceId === instanceId)!;
  const max = Math.max(...sets.map((s) => s.length));
  const pending: PendingEffectChoice = refreshPick(
    {
      playerId,
      phasePlayerId: state.activePlayer,
      effectId: FUSION_PICK_EFFECT_ID,
      sourceCardId: card.cardId,
      sourceInstanceId: instanceId,
      kind: "select_unit",
      validInstanceIds: [],
      selectCount: 1,
      multiPick: { limit: max },
      optional: true,
      fusionPickMeta: { sets },
    },
    [],
  );
  const player = state.players[playerId];
  const { fusionMaterialPick: _drop, ...rest } = player;
  return { ...state, players: { ...state.players, [playerId]: rest }, pendingEffectChoice: pending };
}

/** 確定: 選んだ素材を記録して窓を閉じる。ラッシュは呼び出し側（core/applyAction.ts）が行う。 */
export function confirmFusionMaterialPick(state: GameState, playerId: PlayerId): { state: GameState; instanceId: string } | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.effectId !== FUSION_PICK_EFFECT_ID || pending.playerId !== playerId || !pending.mayConfirm) return null;
  const instanceId = pending.sourceInstanceId!;
  const player = state.players[playerId];
  return {
    instanceId,
    state: {
      ...state,
      pendingEffectChoice: undefined,
      players: {
        ...state.players,
        [playerId]: { ...player, fusionMaterialPick: { instanceId, materialInstanceIds: [...(pending.selectedInstanceIds ?? [])] } },
      },
    },
  };
}

registerPromoChoice(
  FUSION_PICK_EFFECT_ID,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
    return { state: { ...state, pendingEffectChoice: refreshPick(pending, selected) } };
  },
  // 選ぶのをやめる: ラッシュしない（カードは手札のまま）。
  (state) => ({ state: { ...state, pendingEffectChoice: undefined } }),
  // 確定は core/applyAction.ts（ラッシュまで続ける）。ここは確定できるかの判定（canConfirmPromoChoice）のための登録。
  () => ({ error: "fusion_pick_confirm_in_apply_action" }),
);
