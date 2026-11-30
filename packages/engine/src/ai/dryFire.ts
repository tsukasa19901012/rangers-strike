import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getDefinition } from "../core/catalog";
import { opponent } from "../core/helpers";
import { DECK_LOOK_EFFECT_ID, hasDeckLookText } from "../rules/deckLook";
import { deckProfile } from "./deckProfile";

/**
 * 空撃ち（探すものが無いのに、山札から探す効果を代償を払って使う手）か。
 *
 * ユーザー報告（2026-11-30、XG3-068 仮面ライダーディケイド【この世界でやるべきこと】）: 山札に FFR が残っていないのに、
 * 手札を捨てて山札を見て、何も出せずに終わっていた（Lv3 で 48 試合 203 回の起動のうち 90 回）。同じ形の効果
 * （「…捨札にしてもよい。そうしたとき、自軍山札を見て…」、山札から探すオペレーション、コマンドをホールドして探す起動など）は
 * どれも、選べるカードが無いと山札を見るだけの窓（rules/deckLook.ts の deck_look）が開いて終わるので、それを目印にする。
 *
 * 手を打ち、続く自分の選択を CPU が選ぶとおりに進めて（follow）、
 *  - その手のカードの「山札を見るだけの窓」（選べるカードが無い）が開き、
 *  - 自分の手札・場・パワーに新しいカードが来ず、相手の盤面も変わらず、
 *  - 代償（手札・コマンド・場のカード）を払っていた
 * なら空撃ち。ただし、捨札が増えること自体や、捨てたカードが捨札にあることが得になるデッキ（discardPays）なら空撃ちとしない。
 * 自分の山札の中身は、デッキの 40 枚から見えているカードを引けば分かるので、CPU が見てよい。
 */
export function isDryFire(
  state: GameState,
  playerId: PlayerId,
  action: GameAction,
  follow: (state: GameState) => GameAction | null,
): boolean {
  if (action.playerId !== playerId) return false;
  const sourceCardId = dryFireSourceCardId(state, playerId, action);
  if (!sourceCardId || !hasDeckLookText(state, sourceCardId)) return false;
  const before = state.players[playerId];

  let result = applyAction(state, action);
  if (!result.ok) return false;
  let next = result.state;
  let emptySearch = false;
  for (let i = 0; i < 12 && !next.winner && next.phase === state.phase; i++) {
    const pending = next.pendingEffectChoice;
    if (pending?.playerId === playerId && pending.effectId === DECK_LOOK_EFFECT_ID && pending.validInstanceIds.length === 0 && pending.sourceCardId === sourceCardId) {
      emptySearch = true;
    }
    if (!ownTurnInProgress(next, playerId)) break;
    const step = follow(next);
    if (!step || step.playerId !== playerId) break;
    result = applyAction(next, step);
    if (!result.ok) break;
    next = result.state;
  }
  if (!emptySearch) return false;

  const after = next.players[playerId];
  if (JSON.stringify(next.players[opponent(playerId)]) !== JSON.stringify(state.players[opponent(playerId)])) return false;
  if (gained(before, after)) return false;
  const discarded = after.discard.filter((c) => !before.discard.some((d) => d.instanceId === c.instanceId));
  const paid = discarded.length > 0 || heldCommands(after) > heldCommands(before) || after.hand.length < before.hand.length;
  if (!paid) return false;
  return !discardPays(state, playerId, discarded);
}

/**
 * 空撃ちの候補にする手（山札から探す効果を始める手）の、元のカードのカード番号。起動・オペレーションの使用・コマンドを払って使う手と、
 * 「…捨札にしてもよい。そうしたとき、自軍山札を見て…」の代償を払う選択（ラッシュしたときの効果 RK-319・RS-612 など）。
 */
function dryFireSourceCardId(state: GameState, playerId: PlayerId, action: GameAction): string | null {
  const own = (instanceId: string) => findOwn(state.players[playerId], instanceId)?.cardId ?? null;
  switch (action.type) {
    case "activate_field_unit_ability":
      return own(action.unitInstanceId);
    case "activate_resident_operation":
      return own(action.operationInstanceId);
    case "play_operation":
      return own(action.instanceId);
    case "initiate_command_payment":
      return action.kind === "battle_entry" ? null : own(action.sourceInstanceId);
    case "resolve_effect_choice":
    case "confirm_effect_choice": {
      const pending = state.pendingEffectChoice;
      return pending && pending.playerId === playerId && pending.effectId !== DECK_LOOK_EFFECT_ID ? (pending.sourceCardId ?? null) : null;
    }
    default:
      return null;
  }
}

function findOwn(p: GameState["players"][PlayerId], instanceId: string): CardInstance | undefined {
  return [...p.hand, ...p.rush, ...p.battle, ...p.power, ...p.command, ...p.operation].find((c) => c.instanceId === instanceId);
}

/** 自分の選択か、自分のフェイズの支払いが続いているか。 */
function ownTurnInProgress(state: GameState, playerId: PlayerId): boolean {
  if (state.pendingEffectChoice) return state.pendingEffectChoice.playerId === playerId;
  return !!state.pendingCommandPayment && state.activePlayer === playerId;
}

function heldCommands(p: GameState["players"][PlayerId]): number {
  return p.command.filter((c) => c.commandHeld).length;
}

/** 手札・ラッシュエリア・バトルエリア・パワーゾーン・常駐置き場に、前に無かったカードが来たか。 */
function gained(before: GameState["players"][PlayerId], after: GameState["players"][PlayerId]): boolean {
  const zones = ["hand", "rush", "battle", "power", "operation"] as const;
  for (const zone of zones) {
    const had = new Set(before[zone].map((c) => c.instanceId));
    if (after[zone].some((c) => !had.has(c.instanceId))) return true;
  }
  return false;
}

/** 本文の中の、手札などから捨札になったとき（撃破されて、ではない）に働く効果・捨札にある間の効果。 */
const SELF_DISCARD_TEXT = /(?<!撃破されて)捨札にな(?:った|る)とき|(?:これ|このカード)が(?:自軍)?捨札にある/;

/**
 * 空撃ちでも捨札に送る得があるか。ユーザーの指定（2026-11-30）で次の場合は残す:
 *  - 捨札の枚数が効くカード（「自軍捨札が…枚以上」「自軍捨札の枚数」等）がデッキにある（捨札を増やすこと自体が得）。
 *  - 捨てたカードが、捨札になったとき・捨札にある間に働く効果を持つ。
 *  - 捨てたカードを、デッキのカードが自軍捨札から使う（「自軍捨札から「名前」/特徴「X」を持つ…」など）。
 */
function discardPays(state: GameState, playerId: PlayerId, discarded: CardInstance[]): boolean {
  const profile = deckProfile(state, playerId);
  if (profile.discardCountMatters) return true;
  for (const card of discarded) {
    const def = getDefinition(state.definitions, card.cardId);
    if (!def) continue;
    if (def.text && SELF_DISCARD_TEXT.test(def.text)) return true;
    for (const ref of profile.discardRecoveryRefs) {
      if (ref === def.name || def.features?.includes(ref)) return true;
      if ((ref === "ユニット" && def.type === "unit") || (ref === "オペレーション" && def.type === "operation")) return true;
    }
  }
  return false;
}
