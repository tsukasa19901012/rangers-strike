/**
 * 常駐置き場のカード（置かれた常駐オペレーションと、常駐に重ねたカード。ウラ向きのものも）を選ぶ・取り出す共通の処理。
 *
 * 「常駐オペレーションによっては…さらに他のカードを重ねるものがあり、その場合は上に重ねたカードも常駐置き場にある事になる」（atwiki/page-149）。
 * 公式 Q&A も、RS-417 冥府神サイクロプス1体で「自軍常駐置き場に3枚のカード」を1枚ずつ捨札にして3体を撃破できるとしている（faq-card-6 RS-417 Q3。
 * 常駐オペレーションは1枚までなので、重ねたカードを含む枚数）。
 *
 * 「自軍常駐置き場からカードを1枚選び…」の効果は、ここの residentZoneIds を候補にし、takeFromResidentZone で動かす。operation だけを
 * 候補にすると重ねたカードを選べない（2026-12-29 報告「冥府神サイクロプスで常駐オペレーションカードしか選べず、重ねたカードが使用できない」）。
 */
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { updatePlayer } from "../core/helpers";

/** 常駐置き場のカード（置かれた常駐と、常駐に重ねたカード。ウラ向きのものも）。parent は重ねた先の常駐。 */
export function residentZoneCards(state: Pick<GameState, "players">, ownerId: PlayerId): Array<{ card: CardInstance; parent?: string }> {
  const out: Array<{ card: CardInstance; parent?: string }> = [];
  for (const op of state.players[ownerId].operation) {
    out.push({ card: op });
    for (const s of op.stackedCards ?? []) out.push({ card: s, parent: op.instanceId });
  }
  return out;
}

/** 常駐置き場のカードの instanceId（選択の候補）。 */
export function residentZoneIds(state: Pick<GameState, "players">, ownerId: PlayerId): string[] {
  return residentZoneCards(state, ownerId).map((e) => e.card.instanceId);
}

const plain = (c: CardInstance): CardInstance => ({ instanceId: c.instanceId, cardId: c.cardId });

/**
 * 常駐置き場のカードを1枚、捨札か手札へ移す。なければ null。
 * - 重ねたカード: その1枚だけを移す（常駐オペレーションとほかの重ねたカードは残る）。
 * - 常駐オペレーションそのもの: 重ねたカードは「これが常駐置き場を離れるとき、重ねたカードはすべて捨札になる」。
 *   ミラーワールド（RK-016・RK-075）だけは「すべて手札に加える」。
 */
export function takeFromResidentZone(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  to: "discard" | "hand",
): { state: GameState; card: CardInstance } | null {
  const entry = residentZoneCards(state, ownerId).find((e) => e.card.instanceId === instanceId);
  if (!entry) return null;
  const { card, parent } = entry;
  const p = state.players[ownerId];
  const operation = parent
    ? p.operation.map((op) => (op.instanceId === parent ? { ...op, stackedCards: (op.stackedCards ?? []).filter((c) => c.instanceId !== instanceId) } : op))
    : p.operation.filter((op) => op.instanceId !== instanceId);
  const leftover = parent ? [] : (card.stackedCards ?? []).map(plain);
  const leftoverToHand = isSameCardIdentity(card.cardId, "RK-016");
  const arrivals = (zone: "discard" | "hand") => [...(to === zone ? [plain(card)] : []), ...(leftoverToHand === (zone === "hand") ? leftover : [])];
  return {
    card,
    state: {
      ...state,
      ...updatePlayer(state, ownerId, { ...p, operation, discard: [...p.discard, ...arrivals("discard")], hand: [...p.hand, ...arrivals("hand")] }),
    },
  };
}
