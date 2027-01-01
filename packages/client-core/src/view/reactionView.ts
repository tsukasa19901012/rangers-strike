// 反応の窓（カウンターの窓など）が、何に対する反応かを題と窓の中のカードで出す（2027-01-01 利用者「カウンターの窓も何に対して
// 反応しているかが分かる窓にして欲しい」）。それまでは「ラッシュへの反応」「ストライクへの反応」だけで、どのカードのことかは
// 書いておらず、盤面のそのカードも窓の下に隠れていた。
// 出すのは、場・捨札にあるカードと、相手が使うと決めたカード（オペレーション・カウンター）だけ。相手の手札は出さない。
import type { GameState, PlayerId } from "../engineApi";
import { HUMAN } from "../engineApi";
import { locateInstance } from "./gui";

type Leave = NonNullable<GameState["pendingLeave"]>;
/** 窓に見るだけで並べるカードと、その下の言葉（スマホの小さなカードの幅に収まるよう5文字まで）。 */
export type ReactionCard = { id: string; caption: string };
/** `line`: 起きたこと（「相手が「X」をラッシュした」）。 */
export type ReactionTrigger = { line: string; cards: ReactionCard[] };

const who = (player: PlayerId): string => (player === HUMAN ? "自分" : "相手");

/** カードの名前。分からないとき（場を離れて見えなくなったとき）は「ユニット」。 */
function nameOf(state: GameState, instanceId: string, cardId = locateInstance(state, instanceId)?.card.cardId): string {
  const name = cardId ? (state.definitions[cardId]?.name as string | undefined) : undefined;
  return name ? `「${name}」` : "ユニット";
}

/** 「相手の「X」」。 */
const owned = (state: GameState, player: PlayerId, instanceId: string, cardId?: string): string => `${who(player)}の${nameOf(state, instanceId, cardId)}`;

/** ユニットがどうなるか（「撃破される」「手札に戻る」）と、カードの下の短い言葉。撃破の判定は engine rules/leaveReaction と同じ。 */
function leavesHow(leave: Leave): [how: string, caption: string] {
  if (!leave.notDestruction && (leave.toZone === "discard" || leave.registerEligible || leave.replacedDestruction)) return ["撃破される", "撃破"];
  const where: Record<Leave["toZone"], [string, string]> = {
    discard: ["捨札になる", "捨札"],
    power: ["パワーゾーンに送られる", "パワーへ"],
    command: ["コマンドゾーンに送られる", "コマンドへ"],
    deck_top: ["山札の上に戻る", "山札へ"],
    deck_bottom: ["山札の下に戻る", "山札へ"],
    battle: ["バトルエリアに移る", "バトルへ"],
    hand: ["手札に戻る", "手札へ"],
    exile: ["ゲームから除外される", "除外"],
  };
  return where[leave.toZone];
}

/** ユニットが場を離れることへの反応（カウンター・レジスト・チェイス）。 */
export function leaveTrigger(state: GameState, leave: Leave): ReactionTrigger {
  const unit = owned(state, leave.ownerPlayerId, leave.instanceId, leave.leavingCardId);
  const [how, caption] = leavesHow(leave);
  const opponentId = leave.battleOpponentInstanceId;
  const foe = opponentId ? locateInstance(state, opponentId) : null;
  return {
    line: foe ? `${owned(state, foe.player, opponentId!)}とのバトルで${unit}が${how}` : `${unit}が${how}`,
    cards: [{ id: leave.instanceId, caption }, ...(foe ? [{ id: opponentId!, caption: "バトル相手" }] : [])],
  };
}

function rushTrigger(state: GameState, rush: NonNullable<GameState["pendingRush"]>): ReactionTrigger {
  const id = rush.rushedInstanceId;
  const owner = locateInstance(state, id)?.player ?? rush.rusherPlayerId;
  // モーフで出たユニットへのカウンターの窓（engine keywords/morphReaction.ts）。
  const morphed = state.deferredMorphContinuation?.enteredInstanceId === id;
  const line = morphed ? `${owned(state, owner, id)}がモーフで出た` : owner === rush.rusherPlayerId ? `${who(owner)}が${nameOf(state, id)}をラッシュした` : `${owned(state, owner, id)}が${who(rush.rusherPlayerId)}の効果でラッシュされた`;
  return { line, cards: [{ id, caption: morphed ? "モーフ" : "ラッシュ" }] };
}

function battleTrigger(state: GameState, battle: NonNullable<GameState["pendingBattle"]>): ReactionTrigger {
  const { attackerPlayerId, attackerInstanceId, defenderPlayerId, defenderInstanceId } = battle;
  return {
    line: `${owned(state, attackerPlayerId, attackerInstanceId)}が${owned(state, defenderPlayerId, defenderInstanceId)}にアタックした`,
    cards: [
      { id: attackerInstanceId, caption: "攻撃側" },
      { id: defenderInstanceId, caption: "防御側" },
    ],
  };
}

function strikeTrigger(state: GameState, strike: NonNullable<GameState["pendingStrike"]>): ReactionTrigger {
  const damage = !strike.damageCancelled && strike.damage > 0 ? `（ダメージ${strike.damage}）` : "";
  return {
    line: `${owned(state, strike.strikerPlayerId, strike.strikerInstanceId)}がストライクした${damage}`,
    cards: [{ id: strike.strikerInstanceId, caption: "ストライク" }],
  };
}

/** いま開いている反応の窓（engine core/legalActions.ts と同じ順）が、何に対するものか。反応の窓がなければ undefined。 */
export function reactionTrigger(state: GameState): ReactionTrigger | undefined {
  const { pendingLeave: leave, pendingStrike: strike, pendingBattle: battle, pendingRush: rush, pendingGiantBomb: bomb } = state;
  // 離れるユニットとほかの反応が同時に開いているときは、先に答える方（engine rules/effectStack.ts）。
  const top = leave ? state.effectStack?.frames[0]?.id : undefined;
  const leaveFirst = !(top === "pendingStrike" && strike) && !(top === "pendingBattle" && battle) && !(top === "pendingRush" && rush);
  if (leave && leaveFirst) return leaveTrigger(state, leave);
  if (!leave && bomb) {
    return {
      line: `${who(bomb.ownerId)}の${bomb.unitInstanceIds.map((id) => nameOf(state, id)).join("")}が撃破された`,
      cards: bomb.unitInstanceIds.map((id) => ({ id, caption: "撃破" })),
    };
  }
  if (strike) return strikeTrigger(state, strike);
  if (battle) return battleTrigger(state, battle);
  if (rush) return rushTrigger(state, rush);
  return undefined;
}

/** 使うと決めたカード（まだ相手の手札にある）への反応。 */
function playedTrigger(state: GameState, player: PlayerId, instanceId: string | undefined, kind: string): ReactionTrigger {
  const at = instanceId ? locateInstance(state, instanceId) : null;
  const name = at ? state.definitions[at.card.cardId]?.name : undefined;
  return { line: `${who(player)}が${kind}${name ? `「${name}」` : ""}を使った`, cards: at && name ? [{ id: at.card.instanceId, caption: "使用" }] : [] };
}

const cardNameOf = (state: GameState, cardId: string): string => String(state.definitions[cardId]?.name ?? cardId);

/** 効果の選択として開く反応の窓（RK-251・RK-011・XG5-064）の題と、何に対するものか。ほかの選択は undefined。 */
export function reactionChoice(state: GameState): { title: string; trigger: ReactionTrigger } | undefined {
  const choice = state.pendingEffectChoice;
  if (!choice) return undefined;
  const name = `「${cardNameOf(state, choice.sourceCardId)}」`;
  if (choice.effectId === "rk251_gorgom" && choice.rk12Meta?.operation) {
    const trigger = playedTrigger(state, choice.rk12Meta.operation.playerId, choice.rk12Meta.operation.instanceId, "オペレーション");
    return { trigger, title: `${trigger.line}: ${name}で無効にするか選ぶ` };
  }
  if (choice.effectId === "rk011_third_eye" && choice.rk1Meta?.counterUserId) {
    const counter = choice.rk1Meta.counterAction as { instanceId?: string } | undefined;
    const trigger = playedTrigger(state, choice.rk1Meta.counterUserId, counter?.instanceId, "カウンター");
    return { trigger, title: `${trigger.line}: ${name}で無効にするなら、捨札にする手札を選ぶ（任意）` };
  }
  if (choice.effectId === "xg5_064_confine_window") {
    const trigger = { line: `${who(choice.phasePlayerId)}のバトルフェイズが始まった`, cards: [] };
    return { trigger, title: `${trigger.line}: ${name}を使うか選ぶ` };
  }
  return undefined;
}

/**
 * 反応の途中で開く支払い・選択の窓の題に足す言葉（「（相手が「X」をラッシュしたとき）」）。
 * 反応する側（起こした側でない方）の窓だけ。自分が起こしたことへの自分の窓には足さない。
 */
export function reactionNote(state: GameState, player: PlayerId): string {
  const { pendingStrike: strike, pendingBattle: battle, pendingRush: rush, pendingLeave: leave, pendingGiantBomb: bomb } = state;
  const actor = strike?.strikerPlayerId ?? battle?.attackerPlayerId ?? rush?.rusherPlayerId;
  if (actor ? actor === player : !leave && !bomb) return "";
  const trigger = reactionTrigger(state);
  return trigger ? `（${trigger.line}とき）` : "";
}

/** 反応の窓に、見るだけで並べるカード（選べるカードのあと。窓が盤面のそのカードを隠すので）。 */
export function reactionCards(state: GameState): ReactionCard[] {
  const choice = reactionChoice(state);
  const busy = state.pendingEffectChoice || state.pendingCommandPayment || state.pendingDamagePayment || state.pendingRideOffChoice || state.pendingZordSetup || state.pendingMorph || state.pendingRegister || state.pendingChase;
  const cards = choice ? choice.trigger.cards : busy ? [] : (reactionTrigger(state)?.cards ?? []);
  return cards.filter((c) => {
    const at = locateInstance(state, c.id);
    return !!at && !at.card.faceDown && !!state.definitions[at.card.cardId];
  });
}
