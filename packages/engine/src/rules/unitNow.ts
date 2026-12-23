/**
 * 場のカードが今「ユニット」か（ビークル・ビークルとして扱っているものを除く）。
 *
 * 「敵軍ユニットが1体もなければ」「特徴「ドラゴン」を持つ自軍ユニットが1体以上あれば」などの、大きさを問わないユニットの数え方に使う
 * （S/M/L の判定は core/catalog.ts unitOnlySize。PR #122）。ビークルはユニットではない。ユニットのカードでも、
 * RK-280・RK-281（ホールド状態かライドされている間）、XG2-082（同）、RM-020・RM-023（チェイスを持つ自軍ユニットがあるかライドされている間）は
 * ビークルとして扱うので数えない。
 */
import { isUnderPausedRider } from "./pausedRide";
import { promoNegatesUnnamedText } from "./promo/promoHooks";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { getDefinition, isLargeUnit, isMediumUnit, isSmallUnit } from "../core/catalog";
import { cardHasKeyword } from "../keywords/cardKeywords";
import { rk14ActsAsVehicle } from "./rk/rk14Fields";
import { rm1ActsAsVehicle } from "./rm/rm1Fields";
import { rm2ActsAsVehicle } from "./rm/rm2Fields";
import { xg2ActsAsVehicle } from "./xg2/xg2Fields";

export function isUnitNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance): boolean {
  if (getDefinition(state.definitions, card.cardId)?.type !== "unit") return false;
  return !actsAsVehicleNow(state, ownerId, card);
}

/**
 * ユニットのカードが今「ユニット」でないか（ビークルとして扱われている、または重ねられているカード扱い）。
 * ビークルとして扱うのは RK-280・RK-281・XG2-082 のホールド中かライドされている間、RM-020・RM-023 のチェイスを持つ自軍ユニットがある間か
 * ライドされている間。アタック・ストライクの可否（アタックもストライクもできず、アタックの対象にもならない）に使う。
 *
 * 効果名を持たないテキストが無効の間（SX-003・XG6-052）は「ビークルとして扱う」の※も無効で、ユニットに戻る（atwiki/page-2017 コメント
 * 「ダークレイダー等はビークルになるテキストが無効化されているので、ビークル化されません」・利用者の指摘 2026-12-23）。ただし、上にユニットが
 * 乗っているものは、オモテ向きで重ねられているカードとして扱い、ユニットともビークルとも数えない（rules/pausedRide.ts）。
 */
export function actsAsVehicleNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance): boolean {
  if (isUnderPausedRider(state.players[ownerId], card)) return true;
  if (!textMakesVehicle(state, ownerId, card)) return false;
  return !textNegated(state, ownerId, card) || isRidden(state.players[ownerId], card);
}

const textNegated = (state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance) =>
  promoNegatesUnnamedText(state as GameState, ownerId, card.instanceId);
const isRidden = (player: PlayerState, card: CardInstance) => player.battle.some((c) => c.mountedOnInstanceId === card.instanceId);

function textMakesVehicle(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance): boolean {
  const player = state.players[ownerId];
  if (rk14ActsAsVehicle(player, card) || xg2ActsAsVehicle(player, card)) return true;
  const hasChase = (cardId: string) => cardHasKeyword(state.definitions, cardId, "chase");
  return rm1ActsAsVehicle(state, ownerId, card, hasChase) || rm2ActsAsVehicle(state, ownerId, card, hasChase);
}

/**
 * actsAsVehicleNow をその軍の PlayerState だけで見る（追加条件の素材を集める処理など、GameState を持たないところ用）。
 * どの判定も持ち主自身のエリアだけを見るので、持ち主の盤面だけで決まる。
 */
export function actsAsVehicleInPlayer(player: PlayerState, definitions: GameState["definitions"], card: CardInstance): boolean {
  return actsAsVehicleNow({ players: { player1: player, player2: player } as GameState["players"], definitions }, "player1", card);
}

/**
 * 場（どちらかの軍のバトルエリア・ラッシュエリア）にあるカードが今ビークルとして扱われているか。持ち主を場から探す。
 * 場にないカード（コマンドゾーンでホールド状態のカードなど）は false。大きさだけを見る判定（isSmallUnitNow など）用。
 */
export function actsAsVehicleOnField(state: Pick<GameState, "players" | "definitions">, card: CardInstance): boolean {
  for (const id of ["player1", "player2"] as const) {
    const p = state.players[id];
    if (p.battle.some((c) => c.instanceId === card.instanceId) || p.rush.some((c) => c.instanceId === card.instanceId)) {
      return actsAsVehicleNow(state, id, card);
    }
  }
  return false;
}

/**
 * 場のカードが今「ビークル」か（ビークルのカード、またはビークルとして扱っているユニットのカード）。
 * 「ビークルを選ぶ・数える」効果（RK-180・RS-387・RM-026・XG2-025 等・XG6-037・追加条件「自軍ビークル1体」）に使う。
 * isUnitNow の裏返し（ビークルとして扱っているカードはユニットでなくビークル。R-ZONE-03・2026-12-18 の利用者の判断）。
 */
export function isVehicleNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance): boolean {
  if (getDefinition(state.definitions, card.cardId)?.type === "vehicle") return true;
  return actsAsVehicleNow(state, ownerId, card) && !textNegated(state, ownerId, card);
}

/** isVehicleNow を、持ち主を場から探して見る（場にないカードはビークルのカードだけ true）。 */
export function isVehicleNowOnField(state: Pick<GameState, "players" | "definitions">, card: CardInstance): boolean {
  if (getDefinition(state.definitions, card.cardId)?.type === "vehicle") return true;
  const ownerId = (["player1", "player2"] as const).find((id) =>
    [...state.players[id].battle, ...state.players[id].rush].some((c) => c.instanceId === card.instanceId),
  );
  return !!ownerId && isVehicleNow(state, ownerId, card);
}

/** 自軍エリア（バトルエリア・ラッシュエリア）のユニット（ビークル・ビークルとして扱っているものを除く）。 */
export function fieldUnitsNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId): CardInstance[] {
  const p = state.players[ownerId];
  return [...p.battle, ...p.rush].filter((c) => isUnitNow(state, ownerId, c));
}

/** 常駐置き場のカードの枚数（常駐オペレーションに重ねたカードも、ウラ向きのものも数える。XG2-questions Q6・atwiki/page-688）。 */
export function residentZoneCardCount(state: Pick<GameState, "players">, ownerId: PlayerId): number {
  return state.players[ownerId].operation.reduce((n, c) => n + 1 + (c.stackedCards?.length ?? 0), 0);
}

type SizedField = Parameters<typeof isSmallUnit>[1];

function vehicleNowOnField(state: Pick<GameState, "players" | "definitions">, card: SizedField): boolean {
  if (typeof card === "string") return false;
  const instanceId = (card as { instanceId?: string }).instanceId;
  if (!instanceId) return false;
  return actsAsVehicleOnField(state, card as CardInstance);
}

/**
 * S/M/L ユニットか（core/catalog.ts isSmallUnit 等）に、場で今ビークルとして扱っているカード（ホールド状態かライドされている
 * RK-280・RK-281・XG2-082、チェイスを持つ自軍ユニットがある間かライドされている間の RM-020・RM-023）を除く判定を足したもの。
 * 場にないカードは isSmallUnit 等と同じ。「Sユニットをすべて」「Lユニットを1体選び」などの効果はこちらを使う。
 */
export function isSmallUnitOnField(state: Pick<GameState, "players" | "definitions">, card: SizedField): boolean {
  return isSmallUnit(state.definitions, card) && !vehicleNowOnField(state, card);
}

export function isMediumUnitOnField(state: Pick<GameState, "players" | "definitions">, card: SizedField): boolean {
  return isMediumUnit(state.definitions, card) && !vehicleNowOnField(state, card);
}

export function isLargeUnitOnField(state: Pick<GameState, "players" | "definitions">, card: SizedField): boolean {
  return isLargeUnit(state.definitions, card) && !vehicleNowOnField(state, card);
}

/**
 * ラッシュされた（場に出た）カードが「ユニット」でないか（ビークルのカード、またはビークルとして扱っているユニットのカード）。
 * 他のカードの「ユニットがラッシュされたとき」（モーフ・カウンター等）はビークルには反応しない（R-CARD-04）。
 * 効果で出たビークル（XG4-051 マックジャバーの置き換えで出た RK-264 アクロバッター等）も同じ。
 * 場を離れていてもビークルのカードなら true（ラッシュされた事実だけ残ったカード。R-KW-MORPH-03）。
 */
export function rushedCardIsVehicle(state: Pick<GameState, "players" | "definitions">, instanceId: string): boolean {
  for (const id of ["player1", "player2"] as const) {
    const p = state.players[id] as unknown as Record<string, unknown>;
    for (const zone of Object.values(p)) {
      if (!Array.isArray(zone)) continue;
      const card = (zone as CardInstance[]).find((c) => c && typeof c === "object" && c.instanceId === instanceId);
      if (card) return isVehicleNowOnField(state, card);
    }
  }
  return false;
}
