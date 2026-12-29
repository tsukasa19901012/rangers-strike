/**
 * 常駐置き場の見張り: 1つのアクションの前後を渡すと、常駐の置き方の間違いを返す。
 *
 * 2026-12-29 の報告（常駐とタッグがあるとき、選べずに古い方が捨札になる）の横展開。文面とルール（R-ZONE-12・R-KW-TAG-01・
 * atwiki/page-149）だけから判定し、エンジンの置く処理（rules/permanentOperation.ts）は使わない。
 * - 新しい常駐が置かれたとき、常駐置き場は1枚、またはタッグを含む2枚。
 * - どちらを残してもよい常駐が2枚あったなら、捨札になるのは、プレイヤーがその操作で選んだ1枚だけ。
 * - 一緒に置いておける常駐が1枚だけなら、それは残る。
 */
import { getDefinition } from "../core/catalog";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";

const textOf = (state: GameState, card: CardInstance) => (getDefinition(state.definitions, card.cardId)?.text ?? "").normalize("NFKC").replace(/\s/g, "");
export const isTagResident = (state: GameState, card: CardInstance): boolean => textOf(state, card).includes("※タッグ");

export type ResidentArrival = { owner: PlayerId; card: CardInstance; stayable: CardInstance[]; left: CardInstance[] };

/** この操作で常駐置き場に新しく置かれたオペレーション。 */
export function residentArrivals(before: GameState, after: GameState): ResidentArrival[] {
  return (["player1", "player2"] as const).flatMap((owner) => {
    const was = before.players[owner].operation;
    const now = after.players[owner].operation;
    const stacked = new Set(was.flatMap((op) => (op.stackedCards ?? []).map((c) => c.instanceId)));
    return now
      .filter((c) => getDefinition(after.definitions, c.cardId)?.type === "operation" && !stacked.has(c.instanceId) && !was.some((w) => w.instanceId === c.instanceId))
      .map((card) => ({
        owner,
        card,
        stayable: was.filter((w) => isTagResident(after, card) || isTagResident(after, w)),
        left: was.filter((w) => !now.some((c) => c.instanceId === w.instanceId)),
      }));
  });
}

export function residentZoneProblems(before: GameState, action: GameAction, after: GameState): string[] {
  const problems: string[] = [];
  for (const { owner, card, stayable, left } of residentArrivals(before, after)) {
    const now = after.players[owner].operation;
    const names = (cards: CardInstance[]) => cards.map((c) => c.cardId).join("・");
    if (now.length > 2 || (now.length === 2 && !now.some((c) => isTagResident(after, c)))) {
      problems.push(`${card.cardId} を置いたあと、常駐置き場に ${names(now)} が並んでいる`);
      continue;
    }
    // RS-411 冥府神ダゴン【今は俺が戒律だ】は、文面で「すでに配置されている自軍常駐オペレーションは捨札にしてから配置する」。
    if (before.pendingEffectChoice?.sourceCardId === "RS-411") continue;
    if (stayable.length === 1 && left.some((c) => c.instanceId === stayable[0]!.instanceId)) problems.push(`${card.cardId} を置いたとき、残せる ${stayable[0]!.cardId} が無くなった`);
    if (stayable.length < 2) continue;
    const chosen = action.type === "resolve_effect_choice" && before.pendingEffectChoice?.playerId === owner ? action.instanceId : undefined;
    if (left.length !== 1 || left[0]!.instanceId !== chosen) problems.push(`${card.cardId} を置いたとき、${names(stayable)} のどちらを捨札にするか選んでいない（無くなった: ${names(left)}）`);
  }
  return problems;
}
