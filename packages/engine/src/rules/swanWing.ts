/**
 * RS-284 ホワイトスワン【スワンウィング】（NC）:
 * 敵軍コマンドゾーンにある S ユニットのカードをすべてラッシュエリアに出してもよい。
 *
 * - 出したユニットは持ち主（相手）のラッシュエリアに出て「ラッシュされた」扱い。ラッシュしたときの効果や
 *   「敵軍ユニットがラッシュされたとき」の効果（RS-279 グリーンサイ【サイカッター】等）は発動する
 *   （atwiki/page-472 コメント、faq rider_1 RS-284 の問）。
 * - 必要パワー・追加条件は問わない（「出す」効果）。
 * - 1体ずつ出す（ユーザー決定 2027-01-02。R-RUSH-23。RS-005 ランドバルカン Q1「選んだ１枚ごとに「ラッシュエリアに出してもよい」を実行します」に
 *   合わせた）。1体のラッシュへの反応（モーフの置き換えと、出たユニットの効果を含む）がすべて終わるまで、残りのカードは敵軍コマンドゾーンに残る。
 *   出す順は使用者（ターンプレイヤー）が先に決める（`swan_wing_order`。最後の1体は自動。R-SIM-01）。
 * - 出すカードは使ったときに敵軍コマンドゾーンにあった S ユニットのカードに決まる。途中でコマンドゾーンに来たカードは加えず、途中で
 *   コマンドゾーンを離れたカードは出さない（R-TGT-03「先に対象をすべて選んでから…１体ずつ」）。
 * - 出したユニットごとに、効果ラッシュの共通経路（rules/effectRush.ts → events/emitUnitRushed `finalizeEffectRush`）で
 *   「ラッシュしたとき」誘発と「ラッシュされたとき」の窓を処理する（R-RUSH-22, R-RUSH-30）。
 *   スワンウィングを使ったプレイヤーのターンなので、カウンター（敵軍ターン中のみ。R-CTR-01）で応答できるのは
 *   出されたユニットの持ち主: RK-012 宏のオルゴール時計（BP4000以上の S ユニット → 使用者はバトルフェイズを飛ばす）、
 *   RS-026／RS-247 疾風流超忍法（BP8000以下 → 持ち主の山札の上。相手に出された自軍ユニットにも使える。
 *   faq-card-1 RS-026 Q2）。使用者は自軍ターンなのでカウンターを使えない（XG7-027 雷撃ディスクも不可）。
 */
import { getDefinition, unitSizeOf } from "../core/catalog";
import { opponent } from "../core/helpers";
import { buildLogEntry } from "../log/formatLog";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { rushInOrder } from "./effectRush";
import { openEffectChoice } from "./pendingChoices";

export const SWAN_WING_EFFECT_ID = "swan_wing_deploy_enemy_command_s";
/** 出す順の選択（R-SIM-01）。 */
export const SWAN_WING_ORDER_EFFECT_ID = "swan_wing_order";

export function listSwanWingTargets(state: GameState, playerId: PlayerId): CardInstance[] {
  const enemy = state.players[opponent(playerId)];
  return enemy.command.filter((c) => {
    const def = getDefinition(state.definitions, c.cardId);
    return def?.type === "unit" && unitSizeOf(state.definitions, c) === "S";
  });
}

/** 「出してもよい」— 使うかどうかを選ぶ（使わないときは skip）。対象がなければ何もしない。 */
export function startSwanWingChoice(
  state: GameState,
  args: { playerId: PlayerId; phasePlayerId: PlayerId; sourceCardId: string; sourceInstanceId?: string },
): GameState | null {
  if (listSwanWingTargets(state, args.playerId).length === 0) return null;
  return openEffectChoice(state, {
    playerId: args.playerId,
    effectId: SWAN_WING_EFFECT_ID,
    sourceCardId: args.sourceCardId,
    sourceInstanceId: args.sourceInstanceId,
    kind: "confirm",
    phasePlayerId: args.phasePlayerId,
    validInstanceIds: [SWAN_WING_EFFECT_ID],
    optional: true,
  });
}

/** 敵軍コマンドゾーンの S ユニットのカードをすべて、持ち主のラッシュエリアに1体ずつ出す。 */
export function applySwanWing(state: GameState, playerId: PlayerId, phasePlayerId: PlayerId): GameState {
  const ids = listSwanWingTargets(state, playerId).map((c) => c.instanceId);
  if (ids.length === 0) return state;
  const used: GameState = {
    ...state,
    log: [...state.log, buildLogEntry(playerId, "named_effect", "RS-284", state.definitions, `swan_wing:${ids.length}`)],
  };
  if (ids.length >= 2) return openSwanWingOrderChoice(used, playerId, phasePlayerId, ids, []);
  return rushSwanWingUnits(used, playerId, ids, phasePlayerId);
}

function openSwanWingOrderChoice(
  state: GameState,
  playerId: PlayerId,
  phasePlayerId: PlayerId,
  remaining: string[],
  ordered: string[],
): GameState {
  return openEffectChoice(state, {
    playerId,
    effectId: SWAN_WING_ORDER_EFFECT_ID,
    sourceCardId: "RS-284",
    kind: "select_unit",
    phasePlayerId,
    validInstanceIds: remaining,
    selectedInstanceIds: ordered,
    // 選んだ順が出す順（GUI は番号を付け、残り1体には最後の番号が付く。2026-12-16）。
    orderedPicks: true,
    optional: false,
  });
}

/** 出す順の選択。残りが 1 体になったら順番が決まるので、決めた順に1体ずつ出す。 */
export function resolveSwanWingOrderChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): { state: GameState; log: string } | { error: string } {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.effectId !== SWAN_WING_ORDER_EFFECT_ID) return { error: "no_pending_choice" };
  if (pending.playerId !== playerId) return { error: "wrong_player" };
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const ordered = [...(pending.selectedInstanceIds ?? []), instanceId];
  const remaining = pending.validInstanceIds.filter((id) => id !== instanceId);
  const log = buildLogEntry(playerId, "resolve_effect_choice", "RS-284", state.definitions, `swan_wing_order:${instanceId}`);
  const cleared: GameState = { ...state, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId };
  if (remaining.length >= 2) {
    return { state: openSwanWingOrderChoice(cleared, playerId, pending.phasePlayerId, remaining, ordered), log };
  }
  return {
    state: rushSwanWingUnits(cleared, playerId, [...ordered, ...remaining], pending.phasePlayerId),
    log,
  };
}

/** 決めた順に、1体ずつ持ち主（相手）のラッシュエリアに出す。窓が閉じてから次へ（残りは pendingEffectRush で待つ）。 */
function rushSwanWingUnits(state: GameState, playerId: PlayerId, orderedIds: string[], phasePlayerId: PlayerId): GameState {
  return rushInOrder(
    state,
    { playerId: opponent(playerId), phasePlayerId, effectId: SWAN_WING_EFFECT_ID, sourceCardId: "RS-284", fromZone: "command" },
    orderedIds,
  );
}
