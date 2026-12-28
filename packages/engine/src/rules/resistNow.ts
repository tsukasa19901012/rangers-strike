/**
 * 「レジストを持つ」かの判定（場のユニット）。
 *
 * レジストは、本文の「※レジスト」のほかに効果で得ることがある。「レジストを持つ（持たない）ユニット」を選ぶ・条件にする効果と、
 * バトルで撃破されたときにレジストを使えるか（rules/resist.ts）は、どちらもここを使う（カードごとに調べると、効果で得たレジストを見落とす。
 * 2026-12-27）。無効になっているだけのレジスト（RK-175・SX-003 等）は、持っているものとして見る（docs/verification/rm-bk-judgments.md RM-057）。
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { cardHasRegisterKeyword } from "../keywords/registerReaction";
import { riddenVehicleGrantsResist } from "./legend1/set7NamedEffectsB";
import { set8BGrantsResist } from "./legend1/set8NamedEffectsB";
import { unitFeatures } from "./addedFeatures";
import { promoGrantsKeyword } from "./promo/promoHooks";
import { rk10AntlordGrantsResist } from "./rk/rk10Fields";
import { rm3GrantsResist } from "./rm/rm3Fields";
import { stackOntoLargeGrantsKeyword } from "./stackOntoLargeGrants";
import { xg4GrantsResist } from "./xg4/xg4Fields";
import { xg6GrantsRegister } from "./xg6/xg6Fields";

/** 効果で得たレジスト。unnamedOff は、効果名を持たないテキストが無効なユニットか（SX-003・XG6-052）。 */
export function unitGainedResist(state: GameState, ownerId: PlayerId, unit: CardInstance, unnamedOff = false): boolean {
  const id = unit.instanceId;
  return (
    // RS-466 ギンガレオン【炎の星獣】: ライドしている S ユニット。
    riddenVehicleGrantsResist(state, ownerId, id) ||
    // RS-547【守護獣の使徒】: WB を持つ自軍 M ユニット。
    set8BGrantsResist(state, ownerId, id) ||
    // SR-008 ビッグワン・SX-005 仮面ライダーW・CJX・XP-018 ゴールド寿司（自軍コマンドゾーンのカードによる）。
    promoGrantsKeyword(state, ownerId, id, "register") ||
    // RM-051 メガヘラクレス【メガビートフォーメーション】: 自軍エリアに「レッドジャイロ」。
    rm3GrantsResist(state, ownerId, id) ||
    // RK-197 アントロード【女王の僕】: 特徴「女」を持つ自軍ユニット。
    rk10AntlordGrantsResist(state, ownerId, unit) ||
    // XG6-043 仮面ライダーゼロノスZF の※: 特徴「女」を持つ自軍ユニットがあれば。
    (!unnamedOff && xg6GrantsRegister(state, ownerId, id, (c) => unitFeatures(state, ownerId, c))) ||
    // XG4-099 ホバリアン【バリア】: ライドしている「メカ」のユニット。
    xg4GrantsResist(state, ownerId, id) ||
    // RS-647 ピヨちゃん【ソウルバード】: 重ねたユニット。
    stackOntoLargeGrantsKeyword(unit, "register")
  );
}

/** 場のユニット（ownerId の軍）がいまレジストを持つか。 */
export function unitHasResist(state: GameState, ownerId: PlayerId, unit: CardInstance): boolean {
  return cardHasRegisterKeyword(state, unit.cardId, ownerId) || unitGainedResist(state, ownerId, unit);
}
