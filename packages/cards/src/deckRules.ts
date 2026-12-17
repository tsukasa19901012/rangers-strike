import { isBannedCardId } from "./bannedCards";
import { allCardsCatalog } from "./catalog";
import { FULL_PLAYABLE_CARD_COUNT, PLAYABLE_EXCLUDED_CARD_TYPES } from "./catalog/tiers";
import type { CardCatalog, CardDefinition, DeckEntry } from "./schema";
import { hasUnnamedRule } from "./unitEffects";

/** 公式デッキ最小枚数。 */
export const DECK_MIN_SIZE = 40;

/** デッキ1枚あたりの同名カード枚数上限（既定）。 */
export const DECK_NAME_COPY_LIMIT = 3;

/**
 * 無制限枚数カードの上限（上限なし）。
 * ルール: R-DECK-03 — 「好きな枚数入れてもよい」カードは41枚以上でもよい（デッキ枚数自体にも上限はない）。
 */
export const DECK_UNLIMITED_COPY_CAP = Number.POSITIVE_INFINITY;

/**
 * 3枚制限の例外を示すカード本文の注記。
 * ルール: R-DECK-03 — 「※このカードはデッキに好きな枚数入れてもよい。」が標準。
 * 最初期の RS-080 だけ「※このカードはデッキに3枚以上入れてもよい。」。
 */
const UNLIMITED_DECK_NOTES = [
  "デッキに好きな枚数入れてもよい",
  "デッキに3枚以上入れてもよい",
] as const;

const EXCLUDED_DECK_TYPES = new Set<string>(PLAYABLE_EXCLUDED_CARD_TYPES);

function formatCardRef(card: CardDefinition): string {
  return `${card.name}（${card.id}）`;
}

export type DeckValidationResult = {
  ok: boolean;
  total: number;
  errors: string[];
};

/**
 * 通常3枚制限を超えてよいカード。
 * ルール: R-DECK-03 — 例外はカード本文の注記だけで決まる（特徴「戦闘員」の有無では決まらない）。
 */
export function deckCopyUnlimited(card: CardDefinition): boolean {
  const text = card.text ?? "";
  if (UNLIMITED_DECK_NOTES.some((note) => text.includes(note))) {
    return true;
  }
  if (hasUnnamedRule(card.id, "deck_copy_unlimited")) {
    return true;
  }
  return false;
}

export function maxCopiesForCard(card: CardDefinition): number {
  return deckCopyUnlimited(card) ? DECK_UNLIMITED_COPY_CAP : DECK_NAME_COPY_LIMIT;
}

/** 同名（正規化名称）ごとのデッキ枚数。 */
export function countDeckCopiesByName(
  entries: DeckEntry[],
  catalog: CardCatalog = allCardsCatalog,
): Map<string, number> {
  const byId = new Map(catalog.cards.map((card) => [card.id, card]));
  const byName = new Map<string, number>();
  for (const entry of entries) {
    const card = byId.get(entry.cardId);
    if (!card) continue;
    const name = card.name;
    byName.set(name, (byName.get(name) ?? 0) + entry.count);
  }
  return byName;
}

/** このカードをあと何枚デッキに入れられるか（同名の別 ID 枚数を含む）。 */
export function remainingCopiesForCard(
  card: CardDefinition,
  entries: DeckEntry[],
  catalog: CardCatalog = allCardsCatalog,
): number {
  const cardName = card.name;
  const byId = new Map(catalog.cards.map((c) => [c.id, c]));
  const inDeck: CardDefinition[] = [];
  for (const entry of entries) {
    const c = byId.get(entry.cardId);
    if (c && c.name === cardName && entry.count > 0) inDeck.push(c);
  }
  const limit = nameCopyLimit([...inDeck, card]);
  const totalForName = countDeckCopiesByName(entries, catalog).get(cardName) ?? 0;
  return Math.max(0, limit - totalForName);
}

/**
 * 同名グループの合計枚数上限。
 * ルール: R-DECK-03 — 「好きな枚数入れてもよい」はそのカード自身だけの例外。
 * 同名に枚数制限のある版が1枚でも入っていれば、その版は同名3枚制限に従うため、
 * 無制限版も含めた同名合計が3枚までになる（例: XG7-049 を3枚以上入れたら XG6-056 は入れられない）。
 * 無制限版だけなら上限なし。
 */
function nameCopyLimit(cardsInDeck: CardDefinition[]): number {
  return cardsInDeck.length > 0 && cardsInDeck.every(deckCopyUnlimited)
    ? DECK_UNLIMITED_COPY_CAP
    : DECK_NAME_COPY_LIMIT;
}

export function validateDeckEntries(
  entries: DeckEntry[],
  catalog: CardCatalog = allCardsCatalog,
  options?: { minSize?: number },
): DeckValidationResult {
  const minSize = options?.minSize ?? DECK_MIN_SIZE;
  const errors: string[] = [];
  const byId = new Map(catalog.cards.map((card) => [card.id, card]));
  // デッキに入れられないカード（コマンダー・カタログ外）は枚数に数えない。ルール: R-DECK-01, R-DECK-07
  const total = entries.reduce((sum, entry) => {
    const card = byId.get(entry.cardId);
    if (!card || EXCLUDED_DECK_TYPES.has(card.type) || entry.count <= 0) return sum;
    return sum + entry.count;
  }, 0);

  if (total < minSize) {
    const shortfall = minSize - total;
    errors.push(
      `デッキは最低${minSize}枚必要です（現在 ${total} 枚）。あと ${shortfall} 枚必要です`,
    );
  }

  const byName = new Map<string, { count: number; cards: CardDefinition[] }>();

  for (const entry of entries) {
    const card = byId.get(entry.cardId);
    if (!card) {
      errors.push(
        `カタログにないカードです: ${entry.cardId}（${FULL_PLAYABLE_CARD_COUNT.toLocaleString()}枚プール外の可能性）`,
      );
      continue;
    }
    if (EXCLUDED_DECK_TYPES.has(card.type)) {
      errors.push(`コマンダーカードはデッキに入れられません: ${formatCardRef(card)}`);
      continue;
    }
    if (entry.count <= 0) {
      errors.push(`${formatCardRef(card)} の枚数が不正です`);
      continue;
    }

    if (isBannedCardId(entry.cardId)) {
      errors.push(`禁止カードが含まれています: ${formatCardRef(card)}`);
      continue;
    }

    const perCardMax = maxCopiesForCard(card);
    if (entry.count > perCardMax) {
      errors.push(`${formatCardRef(card)}は最大 ${perCardMax} 枚までです`);
    }

    const name = card.name;
    const bucket = byName.get(name) ?? { count: 0, cards: [] };
    bucket.count += entry.count;
    if (!bucket.cards.some((c) => c.id === card.id)) {
      bucket.cards.push(card);
    }
    byName.set(name, bucket);
  }

  for (const [name, { count, cards }] of byName) {
    const limit = nameCopyLimit(cards);
    if (count > limit) {
      const ids = cards.map((c) => c.id).join(", ");
      errors.push(
        `「${name}（${ids}）」は同名で最大 ${limit} 枚までです（現在 ${count} 枚）`,
      );
    }
  }

  return { ok: errors.length === 0 && total >= minSize, total, errors };
}
