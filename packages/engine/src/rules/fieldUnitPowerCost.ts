/**
 * エリアにあるユニットの「いまの必要パワーの数字」。
 *
 * 必要パワーの数字を変える効果は次の3つ。必要パワーの数字を読む効果（「必要パワーの数字が○以下の敵軍ユニット」等）は、
 * 印刷された値ではなくこの値を見る（2026-12-16 報告: 花忍者ラン【忍法花爆弾】で宣言した数字が、ゲキバイオレット【狼狼蹴】の合計に使われなかった）。
 * - RS-460 花忍者ラン【忍法花爆弾】「このターン、すべての敵軍Sユニットの必要パワーは宣言した数字になる」（rules/legend1/coreGapEffects.ts）
 * - XG1-099 ガンツ先生【採点】「このターン、選んだユニットの必要パワーの数字は、ホールドした自軍コマンドの必要パワーの数字になる」（rules/xg1/xg1eEffects.ts）
 * - XG5-003 ゴーグルブルー【ブルージェットダッシュ】「このターン、敵軍ユニットの必要パワーの数字は1少なくなる」（0より少なくならない。rules/promotedNcEffects.ts）
 *
 * 手札・山札・パワーゾーン等のカードと、エリアのビークルの必要パワーはこれらの効果を受けない（ラッシュするときの必要パワーは core/power.ts）。
 * 逆に RS-375 レッドレーサー（2nd）の※「自分のユニットカードの必要パワーの数字は1増える」は、エリアの外のユニットカードだけに効き、
 * エリアのユニットには効かない（faq-card-6 RS-375 Q2/Q4）。これも powerCostOf で読む。
 * 依存の輪を作らないよう、記録の ID はここでは文字列で読む（定義はそれぞれのファイル）。
 */

import type { CardInstance, GameState, PlayerId, ScopedModifier } from "../types/game";
import { isSmallUnit, getDefinition, parsePowerCost } from "../core/catalog";

const FLOWER_BOMB_RULE = "flower_bomb_power_cost"; // rules/legend1/coreGapEffects.ts FLOWER_BOMB_RULE
const SAITEN_RULE = "xg1_099_saiten"; // rules/xg1/xg1Fields.ts XG1_099_SAITEN_RULE
const ENEMY_COST_MINUS_RULE = "enemy_power_cost_minus"; // rules/promotedNcEffects.ts（XG5-003）

type View = Pick<GameState, "players" | "definitions">;

function otherPlayer(id: PlayerId): PlayerId {
  return id === "player1" ? "player2" : "player1";
}

function turnRule(state: View, playerId: PlayerId, ruleId: string): Extract<ScopedModifier, { kind: "rule" }> | undefined {
  return (state.players[playerId]?.modifiers ?? []).find(
    (m): m is Extract<ScopedModifier, { kind: "rule" }> => m.kind === "rule" && m.ruleId === ruleId && m.scope === "turn",
  );
}

/**
 * ownerId のエリアにあるユニット card のいまの必要パワーの数字。
 * fallback は必要パワーが印刷されていないカード（ビークル等）のときの値（省略時は parsePowerCost(undefined)）。
 */
export function fieldUnitPowerCost(
  state: View,
  ownerId: PlayerId,
  card: Pick<CardInstance, "cardId"> & Partial<Pick<CardInstance, "instanceId">>,
  fallback?: number,
): number {
  const def = getDefinition(state.definitions, card.cardId);
  if (def?.powerCost === undefined && fallback !== undefined) return fallback;
  let cost = parsePowerCost(def?.powerCost);
  // 「ユニット」はバトルエリアとラッシュエリアにいるユニットカードだけ（2026-12-16 ユーザー指定）。ビークル等は変わらない。
  if (def?.type !== "unit") return cost;
  const enemyId = otherPlayer(ownerId);
  // RS-460: 宣言したプレイヤーの敵軍の S ユニット。
  if (isSmallUnit(state.definitions, card)) {
    const declared = (turnRule(state, enemyId, FLOWER_BOMB_RULE)?.payload as { declaredCost?: unknown } | undefined)?.declaredCost;
    if (typeof declared === "number") cost = declared;
  }
  // XG1-099: どちらのプレイヤーの記録でも、選んだユニットのもの（あとから発動したものを優先する）。
  if (card.instanceId) {
    for (const pid of [ownerId, enemyId] as const) {
      for (const m of state.players[pid]?.modifiers ?? []) {
        if (m.kind !== "rule" || m.ruleId !== SAITEN_RULE || m.scope !== "turn") continue;
        const p = m.payload as { instanceId?: unknown; cost?: unknown } | undefined;
        if (p?.instanceId === card.instanceId && typeof p.cost === "number" && Number.isFinite(p.cost)) cost = p.cost;
      }
    }
  }
  // XG5-003: 発動したプレイヤーの敵軍ユニットは1少なくなる。
  if (Number.isFinite(cost) && turnRule(state, enemyId, ENEMY_COST_MINUS_RULE)) cost = Math.max(0, cost - 1);
  return cost;
}

/**
 * カードの必要パワーの数字。エリアにあるユニット（インスタンスで渡したとき）は fieldUnitPowerCost のいまの値、
 * 手札・山札・パワーゾーン・コマンドゾーン・捨札・除外等のユニットカード（インスタンスで渡したとき）は、印刷された値に RS-375 の※の分を足した値
 * （ラッシュ等で払うときの必要パワーは core/power.ts。こちらは効果が読む数字）。カード ID だけで渡したときは印刷された値。
 * fallback は必要パワーが印刷されていないときの値。
 */
export function powerCostOf(
  state: View,
  card: string | (Pick<CardInstance, "cardId"> & Partial<Pick<CardInstance, "instanceId">>),
  fallback?: number,
): number {
  const cardId = typeof card === "string" ? card : card.cardId;
  if (typeof card !== "string" && card.instanceId && state.players) {
    for (const pid of ["player1", "player2"] as const) {
      const p = state.players[pid];
      if (!p) continue;
      if (p.battle.some((c) => c.instanceId === card.instanceId) || p.rush.some((c) => c.instanceId === card.instanceId)) {
        return fieldUnitPowerCost(state, pid, card, fallback);
      }
    }
  }
  const def = getDefinition(state.definitions, cardId);
  const raw = def?.powerCost;
  if (raw === undefined && fallback !== undefined) return fallback;
  const printed = parsePowerCost(raw);
  // RS-375 レッドレーサー（2nd）の※: 持ち主の自軍エリアにある数だけ、エリアの外のユニットカードの必要パワーが増える。
  if (typeof card !== "string" && card.instanceId && state.players && def?.type === "unit" && Number.isFinite(printed)) {
    for (const pid of ["player1", "player2"] as const) {
      const p = state.players[pid] as unknown as Record<string, CardInstance[] | undefined> | undefined;
      if (!p) continue;
      if (OFF_FIELD_ZONES.some((z) => (p[z] ?? []).some((c) => c.instanceId === card.instanceId))) {
        return printed + redRacerCount(state, pid);
      }
    }
  }
  return printed;
}

/** エリアの外で、カードとして扱うゾーン（RS-375 の※「自分のユニットカード」が及ぶところ。faq-card-6 RS-375 Q1/Q3）。 */
const OFF_FIELD_ZONES = ["hand", "deck", "power", "command", "discard", "exile", "operation"] as const;
const RED_RACER = "RS-375";

/**
 * RS-375 レッドレーサー（2nd）「※これが自軍エリアにある間、自分のユニットカードの必要パワーの数字は1増える。」（atwiki/page-552）
 * ownerId の自軍エリア（バトルエリア・ラッシュエリア）にある RS-375 の数（重複する。R-CONT-01）。core/power.ts redRacerPowerCostBonus と同じ。
 */
function redRacerCount(state: View, ownerId: PlayerId): number {
  const p = state.players[ownerId];
  if (!p) return 0;
  return [...p.battle, ...p.rush].filter((c) => c.cardId === RED_RACER).length;
}

/** カード ID か、カードそのもの（エリアのユニットならいまの必要パワーを読む）。 */
export type CardRef = string | (Pick<CardInstance, "cardId"> & Partial<Pick<CardInstance, "instanceId">>);
export const refCardId = (card: CardRef): string => (typeof card === "string" ? card : card.cardId);

/**
 * 印刷された必要パワーの数字 printed を、card がエリアのユニットならいまの数字に、エリアの外のユニットカードなら RS-375 の分を足した数字に直す
 * （各弾の costNumber 等から使う）。
 * カード ID だけのとき・数字が無いとき・players の無い state では printed のまま。
 */
export function withFieldCost(state: Pick<GameState, "definitions"> & Partial<Pick<GameState, "players">>, card: CardRef, printed: number): number {
  if (typeof card === "string" || !card.instanceId || !state.players || !Number.isFinite(printed)) return printed;
  return powerCostOf(state as View, card, printed);
}
