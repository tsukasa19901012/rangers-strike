/**
 * 条件つきで「Lユニット」「Mユニット」になる継続効果のサイズを、行動の後（core/applyAction.ts の後処理）に場のカードの
 * sizeOverride に合わせる（XG6-053 仮面ライダーアークの※・XG2-029【災魔ツリー】と同じやり方）。
 *
 * サイズの判定の多く（isSmallUnit・unitOnlySize・unitSizeOf: M ユニットの追加条件の「自軍Sユニット」、RS-516 アースフォースの
 * 「SPが空欄のSユニット」、効果の「Sユニットを選ぶ」等）は印刷サイズと sizeOverride しか見ない。2026-12-10 報告: L ユニットに
 * なっている RS-558 ガンマジンが S ユニットとして選べた。
 *
 * 合わせるもの:
 * - 「※自分か相手のLユニットがあれば、これはLユニットになる」（RS-420 大剣人ズバーン・RS-454 ニンジャマン・RS-558 ガンマジン・
 *   RS-672 ゴローダーGT・XG3-003 ラジエッカーロボ）。同じ種類の能力で L になったユニットどうしは支え合わない（atwiki/page-799 コメント）。
 * - RS-539 ギョダーイ【再生巨大化能力】で L ユニットになっている「怪人」（atwiki/page-1164）。
 * - RS-527 バルジオン【反バイオ粒子砲】「これにライドしているユニットは「Lユニット」になり」（atwiki/page-1156）。
 * - XG3-029 魔導騎士ウルザード ※「自軍Mビークルがあれば、これはMユニットになり」（RK-013 Jパワーとの優先の選択がある場合は
 *   rules/xg3/xg3bEffects.ts が合わせるので触らない）。
 *
 * 付けたものには sizeFromSync を立て、条件が崩れたら・場を離れたら（山札・手札等では印刷どおりのカード: atwiki/page-1186 Q4）外す。
 * ほかの効果の sizeOverride（RK-154 の S、アーク・災魔ツリーの L 等）には触らない。
 */
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { getDefinition, unitSizeOf } from "../core/catalog";
import { zubaanIsLarge } from "./legend1/set6NamedEffectsB";
import { hasBecomesLAbility, regenGiantLarge } from "./legend1/set8NamedEffectsB";
import { ridingVehicleCardId } from "./legend1/set8NamedEffectsA";
import { urzardJPowerConflict, xg3SizeNow } from "./xg3/xg3Fields";

type Size = "S" | "M" | "L";

/** 条件つきの継続効果で決まるいまのサイズ（なければ undefined = 印刷どおり）。 */
function syncedSize(state: GameState, ownerId: PlayerId, card: CardInstance, regenPresent: boolean): Size | undefined {
  if (getDefinition(state.definitions, card.cardId)?.type !== "unit") return undefined;
  const printed: CardInstance = { ...card, sizeOverride: undefined, sizeFromSync: undefined };
  // 重ねた J パワー等で L のもの（core/catalog.ts instanceSizeOverride）はそのまま。
  if (unitSizeOf(state.definitions, printed) === "L") return undefined;
  if (!urzardJPowerConflict(state, printed) && xg3SizeNow(state, printed) === "M") return "M";
  if (hasBecomesLAbility(state, card.cardId) && zubaanIsLarge(state, printed)) return "L";
  if (ridingVehicleCardId(state, ownerId, card) === "RS-527") return "L";
  if (regenPresent && regenGiantLarge(state, ownerId, printed)) return "L";
  return undefined;
}

function withSize(card: CardInstance, size: Size | undefined): CardInstance {
  const { sizeOverride: _size, sizeFromSync: _flag, ...rest } = card;
  return size ? { ...rest, sizeOverride: size, sizeFromSync: true } : (rest as CardInstance);
}

/** この後処理が管理するカードか（ほかの効果の sizeOverride を持たない）。 */
function managed(card: CardInstance): boolean {
  if (card.sizeOverride !== undefined && !card.sizeFromSync) return false;
  return !isSameCardIdentity(card.cardId, "XG6-053") && !isSameCardIdentity(card.cardId, "XG2-029");
}

const regenMemo = new WeakMap<object, Map<string, boolean>>();

/** 【再生巨大化能力】の文言を持つカードか（行動のたびに場のカードを見るので、定義表ごとにカード ID で覚える）。 */
function hasRegenGiantText(state: GameState, cardId: string): boolean {
  let memo = regenMemo.get(state.definitions);
  if (!memo) regenMemo.set(state.definitions, (memo = new Map()));
  let hit = memo.get(cardId);
  if (hit === undefined) {
    hit = /本来の特徴に「[^」]+」を持つ自軍ユニットは、自軍捨札に同じカード名のユニットカードがあれば/.test(getDefinition(state.definitions, cardId)?.text ?? "");
    memo.set(cardId, hit);
  }
  return hit;
}

export function syncConditionalSizes(state: GameState): GameState {
  let next = state;
  for (const pid of ["player1", "player2"] as const) {
    const player = next.players[pid];
    const regenPresent = [...player.rush, ...player.battle].some((c) => hasRegenGiantText(next, c.cardId));
    let patched: PlayerState | undefined;
    for (const zone of ["rush", "battle"] as const) {
      const cards = player[zone];
      let changed = false;
      const out = cards.map((c) => {
        if (!managed(c)) return c;
        const want = syncedSize(next, pid, c, regenPresent);
        const have = c.sizeFromSync ? c.sizeOverride : undefined;
        if (want === have) return c;
        changed = true;
        return withSize(c, want);
      });
      if (changed) patched = { ...(patched ?? player), [zone]: out };
    }
    for (const zone of ["hand", "deck", "discard", "power", "command"] as const) {
      if (!player[zone].some((c) => c.sizeFromSync)) continue;
      patched = { ...(patched ?? player), [zone]: player[zone].map((c) => (c.sizeFromSync ? withSize(c, undefined) : c)) };
    }
    if (patched) next = { ...next, players: { ...next.players, [pid]: patched } };
  }
  return next;
}
