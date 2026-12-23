import { promoNegatesUnnamedText } from "../rules/promo/promoHooks";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { opponent } from "../core/helpers";
import { findCardInField } from "../rules/fieldLookup";
import { cardHasGrantKeyword } from "../dsl/promotedKeywordBridge";
import { getCardDslDocument } from "../dsl/effectLookup";
import {
  breakerBlocksEffectTarget,
  cardHasNotSelectableExceptAttack,
} from "./battleKeywords";
import { rs627NotSelectable } from "../rules/rs/rsCatchallField";
import { set7BNotSelectable } from "../rules/legend1/set7NamedEffectsB";
import { rk6SnakeBlocksSelection } from "../rules/rk/rk6Fields";
import { rk10G3xProtects } from "../rules/rk/rk10Fields";
import { xg7CycloneBlocksSelection, xg7NotSelectable } from "../rules/xg7/xg7Fields";
import { unitFeatures } from "../rules/addedFeatures";
import { xg5NotSelectable } from "../rules/xg5/xg5Fields";
import { xg2CommandZoneProtected } from "../rules/xg2/xg2Fields";
import { fieldUnitSpBlank } from "../rules/legend3/fieldEffects";

/**
 * 場以外（コマンドゾーン等）にあるカードが「相手に選ばれない」能力（not_selectable／アタックされる以外では
 * 相手に選ばれない）を持つか。オモテ向きのカードはその能力が有効（atwiki/page-81 RS-039 Q2 ガタックRF）。
 * ユーザー決定（2026-10-19）「ゾーンだけでなく手札等からでも面（オモテ）状態のカードから選ぶ場合は「相手に選ばれない」が効く」
 * 「クエスターレイ等の相手の手札を見て選ぶ場合も指しています」: 相手が見て選ぶとき（オモテ向きのゾーン・捨札、見た手札、
 * お互いに見たカード）はこれで候補から外す。見ないで選ぶ手札（RS-594 の最初の3枚・RK-276・RM-037 等）は外さない。
 * docs/rules/README.md §5.7 j。
 */
export function cardNotSelectableByOpponent(cardId: string): boolean {
  return cardHasPlainNotSelectable(cardId) || cardHasNotSelectableExceptAttack(cardId);
}

/**
 * RS-129 バイオジェット2号【ステルス】「相手がオペレーションの効果でユニットを選ぶとき、このユニットを選ぶことはできない。」は
 * DSL では not_selectable になっているが、防ぐのはオペレーションの効果だけ（ユニットの効果では選べる。atwiki/page-361）。
 * オペレーションの効果のときは effects/resolveOperation.ts の isStealthUnit が別に外す。
 */
function notSelectableIsStealthOnly(cardId: string): boolean {
  const text = (getCardDslDocument(cardId)?.text ?? "").normalize("NFKC");
  return /【ステルス】/.test(text) && !/相手に選ばれない/.test(text);
}

/** 「※これは相手に選ばれない。」（ステルスのようにオペレーションだけを防ぐものは除く）。 */
function cardHasPlainNotSelectable(cardId: string): boolean {
  return cardHasGrantKeyword(cardId, "not_selectable") && !notSelectableIsStealthOnly(cardId);
}

/**
 * 敵効果の対象にできるユニットか（ブレイカー / not_selectable 等）。
 * sourceOwnerId は効果の発生源の持ち主（省略時は選ぶプレイヤー）。
 * ブレイカーは「敵軍ユニット／ビークルの効果」に選ばれないので、敵軍ユニットの効果で
 * 持ち主自身が選ぶ場合も選べない。ルール: R-KW-BREAKER-03
 */
export function isSelectableByOpponentEffect(
  state: GameState,
  selectorPlayerId: PlayerId,
  targetInstanceId: string,
  sourceCardId?: string,
  sourceOwnerIdArg?: PlayerId,
  opts: { sourceNotUnit?: boolean } = {},
): boolean {
  const found = findCardInField(state, targetInstanceId);
  if (!found) return false;
  // SX-003・XG6-052: 効果名を持たないテキスト（※ブレイカー・※「相手に選ばれない」）が無効なユニット（rules/promo/promoHooks.ts）。
  const unnamedOff = found.zone === "battle" && promoNegatesUnnamedText(state, found.playerId, found.card.instanceId);
  const sourceOwnerId = sourceOwnerIdArg ?? inferEffectSourceOwnerId(state, selectorPlayerId, sourceCardId);

  // ブレイカーは「敵軍」（ブレイカーの持ち主から見て）の効果だけを防ぐ。選ぶのが持ち主でも防ぐ。
  // 手札から見せたカードの効果はユニットの効果ではないので防げない（atwiki/page-2355 Q5）。
  // 「これが自軍エリアにある間」なので、守るのはバトルエリア・ラッシュエリアにある間だけ（パワーゾーン・コマンドゾーン・
  // 捨札・手札にあるブレイカー持ちは選べる。2026-12-18 ユーザー報告）。
  if (
    !opts.sourceNotUnit &&
    !unnamedOff &&
    (found.zone === "battle" || found.zone === "rush") &&
    found.playerId !== sourceOwnerId &&
    breakerBlocksEffectTarget(state.definitions, found.card.cardId, sourceCardId)
  ) {
    return false;
  }
  // XG7-031 新サイクロン号「これにライドしているユニットは…敵軍Sユニットまたは敵軍Sビークルの効果に選ばれない。」
  // （ブレイカーと同じく、選ぶのが持ち主でも敵軍の効果なら防ぐ。rules/xg7/xg7Fields.ts）。
  if (xg7CycloneBlocksSelection(state, found.playerId, found.card, sourceCardId, sourceOwnerId)) return false;
  if (found.playerId === selectorPlayerId) return true;
  // XG2-093 ソルドーザー【道路封鎖】（rules/xg2/xg2Fields.ts）。
  if (found.zone === "command" && xg2CommandZoneProtected(state, found.playerId)) return false;

  if (!unnamedOff && cardHasPlainNotSelectable(found.card.cardId)) return false;
  if (!unnamedOff && cardHasNotSelectableExceptAttack(found.card.cardId)) return false;
  if (rs627NotSelectable(state, found.playerId, targetInstanceId)) return false;
  // RS-464 花忍者ユリ【斬撃の回避】「次の相手ターン、相手はこのユニットを選べない。」（rules/legend1/set7NamedEffectsB.ts）。
  if (set7BNotSelectable(state, found.playerId, targetInstanceId)) return false;
  // RK-124 スネークオルフェノク【人を守る決意】（rules/rk/rk6Fields.ts）。
  if (rk6SnakeBlocksSelection(state, selectorPlayerId, found.playerId, found.card, unitFeatures)) return false;
  // RK-194 仮面ライダーG3-X ※（自軍ラッシュエリアの SP が空欄のユニットは相手に選ばれない。rules/rk/rk10Fields.ts）。
  if (rk10G3xProtects(state, found.playerId, found.card, (c) => fieldUnitSpBlank(state, found.playerId, c))) return false;
  // XG5-041 ゴセイイエロー【兄妹の絆】（手札が1枚以下のとき。rules/xg5/xg5Fields.ts）。
  if (xg5NotSelectable(state, found.playerId, targetInstanceId)) return false;
  // XG7-009【受け継いだもの】等（rules/xg7/xg7Fields.ts）。
  if (xg7NotSelectable(state, selectorPlayerId, found.playerId, found.card)) return false;
  return true;
}

/**
 * 「相手に選ばれない」（「アタックされる以外では」が付かないもの）で、相手のアタックの対象にも選ばれないか
 * （rules/legend3/restrictions.ts canAttackDefender）。
 * - XG5-051 仮面ライダーカブトHF・XG6-052 仮面ライダーコーカサス「※これは相手に選ばれない。」
 * - RS-627 メガシップ【シールドシステム】・RK-194 仮面ライダーG3-X ※（自軍ラッシュエリアのユニット）
 * - RS-464 花忍者ユリ【斬撃の回避】「次の相手ターン、相手はこのユニットを選べない。」
 * 出典: atwiki/page-999 RK-194 Q1（アタックしなければならない効果でも G3-X に守られたユニットは選べない）・
 *       atwiki/page-2258 XG5-051「アタックだろうと能力だろうと問答無用で「相手に選ばれない」」・atwiki/page-826 RS-464。
 * 「アタックされる以外では相手に選ばれない」（RF 等・XG5-041・XG7-009）とブレイカー（効果だけ）はアタックを防がない。
 */
export function notSelectableByOpponentAttack(state: GameState, ownerId: PlayerId, card: CardInstance): boolean {
  if (cardHasPlainNotSelectable(card.cardId)) return true;
  if (rs627NotSelectable(state, ownerId, card.instanceId)) return true;
  if (set7BNotSelectable(state, ownerId, card.instanceId)) return true;
  if (rk10G3xProtects(state, ownerId, card, (c) => fieldUnitSpBlank(state, ownerId, c))) return true;
  return false;
}

/**
 * 効果の発生源の持ち主を推定する（呼び出し側が渡さないとき）。
 * - 発生源のカードが片方のプレイヤーの場（ラッシュ／バトル）にだけあれば、そのプレイヤー。
 * - 「相手は自分自身の…を選び」の効果（RK-264 アクロバッター、XG6-040 ジョーカー等）は、選ぶのが相手で
 *   発生源は選ぶプレイヤーの敵軍。ルール: R-KW-BREAKER-03（atwiki/page-2355 Q2）
 * - それ以外は選ぶプレイヤー自身の効果とみなす。
 */
function inferEffectSourceOwnerId(
  state: GameState,
  selectorPlayerId: PlayerId,
  sourceCardId: string | undefined,
): PlayerId {
  if (!sourceCardId) return selectorPlayerId;
  const holders = (Object.keys(state.players) as PlayerId[]).filter((pid) => {
    const player = state.players[pid];
    return [...player.rush, ...player.battle].some((c) => c.cardId === sourceCardId);
  });
  if (holders.length === 1) return holders[0]!;
  const text = getDefinition(state.definitions, sourceCardId)?.text ?? "";
  if (/相手は自分自身の/.test(text)) return opponent(selectorPlayerId);
  return selectorPlayerId;
}
