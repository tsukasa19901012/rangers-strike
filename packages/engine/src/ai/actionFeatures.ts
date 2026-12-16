// 方策ネットワーク p2 の「手そのもの」の特徴（2026-12-16、DeNA のポケポケ RL 講演の「原子行動」を参考に）。
// p1 は「指した直後の盤面」だけで手を見分けていたので、盤面が変わらない手（支払いを始める・選ぶだけの手）を区別できず、
// 同じ局面をくり返す手を好んだ（引き分け 146/920）。p2 は手の種類と、手が指すカード（動かすカード・対象のカード）も入れる。
// 盤面の変化（指した後 − 指す前）は学習側（scripts/nn/train_policy.py --arch action）とゲーム側（ai/policyNet.ts）で同じように作る。
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";

/** 手の種類（並びは重みの JSON に保存し、ゲーム側で名前どうしで突き合わせる）。 */
export const ACTION_TYPES = [
  "charge_power", "charge_command", "self_rush_from_zone", "rush", "move_to_battle", "mount_ride", "resolve_ride_off_choice",
  "strike", "battle", "hold_for_wing", "cancel_wing_hold", "draw", "end_phase", "play_operation", "use_magi_ticket",
  "shiron_light", "hidora_egg", "activate_resident_operation", "activate_field_unit_ability", "battle_dance_retreat",
  "bonus_draw", "skip_bonus_draw", "release_start_commands", "return_all_battle_to_rush", "pass_strike_reaction",
  "five_tech_intercept", "play_counter", "pass_battle_reaction", "pass_rush_reaction", "pass_leave_reaction", "use_register",
  "pass_register", "resolve_chase", "pass_chase", "use_super_shield", "use_juu_kun_do", "use_plasma_energy",
  "resolve_ruin_survey", "resolve_seabed_draw", "confirm_denji_reveal", "confirm_shiron_reveal", "confirm_effect_choice",
  "resolve_effect_choice", "skip_effect_choice", "pass_morph_reaction", "select_morph_unit", "pass_battle_entry",
  "initiate_command_payment", "resolve_command_payment", "cancel_command_payment", "pick_fusion_materials",
  "begin_zord_setup", "resolve_zord_setup", "cancel_zord_setup", "resolve_damage_payment",
] as const satisfies readonly GameAction["type"][];

/** 動かすカード（手の主語）を探すフィールド。前にあるものほど優先。 */
const ACTOR_FIELDS = [
  "instanceId", "unitInstanceId", "attackerInstanceId", "operationInstanceId", "sourceInstanceId", "riderInstanceId",
  "zordInstanceId", "battleInstanceId", "morphUnitInstanceId", "interceptInstanceId", "newVehicleInstanceId", "materialInstanceId",
] as const;
/** 対象のカード（攻撃先・乗る先・素材など）を探すフィールド。 */
const TARGET_FIELDS = [
  "targetInstanceId", "defenderInstanceId", "vehicleInstanceId", "substituteInstanceId", "extraInstanceId", "zordMaterialInstanceId",
  "zordMaterialInstanceIds", "commandInstanceIds", "godomDiscardInstanceIds", "zordMothershipHoldInstanceIds", "zordExtraCommandHoldInstanceIds",
] as const;

/** 手の数値の特徴の列（ACTION_TYPES の one-hot の後ろにつなぐ）。 */
export const ACTION_EXTRA_COLUMNS = ["target_is_enemy", "has_actor", "has_target"] as const;
export const ACTION_FEATURE_DIM = ACTION_TYPES.length + ACTION_EXTRA_COLUMNS.length;

export type EncodedAction = {
  /** ACTION_TYPES の番号（知らない種類は -1）。 */
  typeIndex: number;
  /** one-hot + ACTION_EXTRA_COLUMNS。 */
  features: Float32Array;
  /** 動かすカード・対象のカードの ID（無ければ ""）。 */
  actorCardId: string;
  targetCardId: string;
};

function firstId(action: GameAction, fields: readonly string[], skip?: string): string | null {
  const rec = action as unknown as Record<string, unknown>;
  for (const f of fields) {
    const v = rec[f];
    const id = typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? (v[0] as string) : null;
    if (id && id !== skip) return id;
  }
  return null;
}

/** 両プレイヤーのゾーン（配列のフィールド）からインスタンスを探す。どちらの持ち物かも返す。 */
function locate(state: GameState, instanceId: string): { card: CardInstance; owner: PlayerId } | null {
  for (const owner of ["player1", "player2"] as const) {
    const p = state.players[owner] as unknown as Record<string, unknown>;
    for (const key of Object.keys(p)) {
      const zone = p[key];
      if (!Array.isArray(zone)) continue;
      for (const c of zone) {
        if (c && typeof c === "object" && (c as CardInstance).instanceId === instanceId) return { card: c as CardInstance, owner };
      }
    }
  }
  return null;
}

const TYPE_INDEX = new Map<string, number>(ACTION_TYPES.map((t, i) => [t, i]));

/** 指す前の盤面 `state` で、`playerId` の手 `action` を特徴にする。 */
export function encodeAction(state: GameState, action: GameAction, playerId: PlayerId): EncodedAction {
  const typeIndex = TYPE_INDEX.get(action.type) ?? -1;
  const features = new Float32Array(ACTION_FEATURE_DIM);
  if (typeIndex >= 0) features[typeIndex] = 1;
  const actorId = firstId(action, ACTOR_FIELDS);
  const targetId = firstId(action, TARGET_FIELDS, actorId ?? undefined);
  const actor = actorId ? locate(state, actorId) : null;
  const target = targetId ? locate(state, targetId) : null;
  const base = ACTION_TYPES.length;
  features[base] = target && target.owner !== playerId ? 1 : 0;
  features[base + 1] = actor ? 1 : 0;
  features[base + 2] = target ? 1 : 0;
  // 相手の見えないカード（手札・山札・ウラのパワー）は ID を出さない（見えない情報を使わない）。
  const visible = (x: { card: CardInstance; owner: PlayerId } | null) => (x && (x.owner === playerId || isPublic(state, x)) ? x.card.cardId : "");
  return { typeIndex, features, actorCardId: visible(actor), targetCardId: visible(target) };
}

function isPublic(state: GameState, x: { card: CardInstance; owner: PlayerId }): boolean {
  const p = state.players[x.owner];
  if (x.card.faceDown) return false;
  return !p.hand.includes(x.card) && !p.deck.includes(x.card);
}
