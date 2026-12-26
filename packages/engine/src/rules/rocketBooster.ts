/**
 * XG4-031 ロケットブースター（オペレーション）の宣言と、宣言したカード名のSユニット（のカード）が得るテキスト。
 *
 * 「カード名を１つ宣言する。このターン、宣言したカード名と同じカード名を持つSユニットとSユニットのカードは次のテキストを得る⇒「ウイング」、
 *  「このユニットの持ち主は、自分自身のターンを終えるとき、このユニットがラッシュエリアにあれば手札に戻してもよい。」」（atwiki/page-2094）
 *
 * - 宣言できるのはゲームの全カード名（rules/declarableNames.ts）。盤面・手札にあるカードに限らない（同コメント「場に出てなくてもいい」）。
 * - 得るのは両軍の「Sユニット」（場）と「Sユニットのカード」（山札・手札・捨札・コマンド・パワー等）。本文に自軍・敵軍の指定がない
 *   （同カード評価「自軍ユニットだけでなく敵軍ユニットやユニットカードにもウイングを追加できる」「異次元からの翼でサーチ及びラッシュ」、
 *   コメント「捨て札のカードにもウイングが付与される」）。
 * - 宣言の記録は使ったプレイヤーのこのターンの記録に残し、判定は両プレイヤーの記録を見る。
 *
 * 以前は、宣言できる名前が自分の手札・場のSユニットだけで、敵軍のユニットと、場にないカードを見る効果（RS-605 等）には付かなかった
 * （2026-12-27 報告）。ウイングを持つかの判定は rules/wingNow.ts。
 */
import { isSmallUnitOnField } from "./unitNow";
import type { CardInstance, GameState, PlayerId, ScopedModifier } from "../types/game";
import { cardName } from "../core/catalog";
import { hasNameOrAlias } from "../core/cardNames";
import { updatePlayer } from "../core/helpers";
import { addTurnRuleModifier, getPlayerModifiers } from "../core/scopedModifiers";
import { declarableCardNames } from "./declarableNames";
import { openEffectChoice } from "./pendingChoices";
import { isXg3RaijingoUnit } from "./xg3/xg3Fields";

export const ROCKET_BOOSTER_RULE = "rocket_booster";

type RocketBoosterPayload = { declaredName: string };

function isRocketBoosterModifier(
  m: ScopedModifier,
): m is Extract<ScopedModifier, { kind: "rule" }> {
  return m.kind === "rule" && m.ruleId === ROCKET_BOOSTER_RULE && m.scope === "turn";
}

/** このターン、どちらかのプレイヤーが宣言したカード名（2枚使えば2つ）。 */
function declaredNames(state: Pick<GameState, "players">): string[] {
  const names: string[] = [];
  for (const id of ["player1", "player2"] as const) {
    for (const m of getPlayerModifiers(state.players[id])) {
      if (!isRocketBoosterModifier(m)) continue;
      const name = (m.payload as RocketBoosterPayload | undefined)?.declaredName;
      if (name) names.push(name);
    }
  }
  return names;
}

/**
 * card が宣言したカード名のSユニット（Sユニットのカード）で、このターンのテキストを得ているか。
 * 名前は「としてつかえる」別名も同名（atwiki/page-1668 Q1）。場のインスタンスを渡せば、効果で変わったいまの大きさで見る
 * （ビークルとして扱われている間はSユニットではない。XG3-103 ライジンゴーは【噛みつき】でSユニットとして扱う間だけ）。
 * カード ID だけなら、場にないカードとして印刷の大きさで見る。
 */
export function rocketBoosterGrants(state: GameState, card: CardInstance | string): boolean {
  const names = declaredNames(state);
  if (names.length === 0) return false;
  const cardId = typeof card === "string" ? card : card.cardId;
  const def = state.definitions[cardId];
  if (!names.some((name) => cardName(state.definitions, cardId) === name || hasNameOrAlias(def, name))) return false;
  if (def?.type === "vehicle") return typeof card !== "string" && isXg3RaijingoUnit(state, card);
  return def?.type === "unit" && isSmallUnitOnField(state, card);
}

/** playerId の場の cardId のユニットのどれかが得ているか（場になければカードとして見る）。個体が分かるときは rocketBoosterGrants。 */
export function rocketBoosterMatchesCard(state: GameState, playerId: PlayerId, cardId: string): boolean {
  const { rush, battle } = state.players[playerId];
  const onField = [...rush, ...battle].filter((c) => c.cardId === cardId);
  return (onField.length > 0 ? onField : [cardId]).some((c) => rocketBoosterGrants(state, c));
}

/** XG4-031: カード名宣言の選択を開く（宣言は必ず行う）。 */
export function startRocketBoosterChoice(
  state: GameState,
  playerId: PlayerId,
  operationInstanceId: string,
): GameState {
  return openEffectChoice(state, {
    playerId,
    effectId: ROCKET_BOOSTER_RULE,
    sourceCardId: "XG4-031",
    sourceInstanceId: operationInstanceId,
    kind: "confirm",
    phasePlayerId: playerId,
    validInstanceIds: declarableCardNames(state),
    selectCount: 1,
    optional: false,
  });
}

export function applyRocketBoosterDeclaredName(
  state: GameState,
  playerId: PlayerId,
  declaredName: string,
): GameState {
  const player = addTurnRuleModifier(state.players[playerId], ROCKET_BOOSTER_RULE, {
    sourceCardId: "XG4-031",
    payload: { declaredName } satisfies RocketBoosterPayload,
  });
  return { ...state, ...updatePlayer(state, playerId, player) };
}
