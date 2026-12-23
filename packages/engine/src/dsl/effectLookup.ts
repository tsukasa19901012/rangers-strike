import {
  createFullPlayableRegistry,
  getDefaultCardRegistry,
  type CardRegistry,
} from "@rangers-strike/cards/dsl/registry";
import { dslEffectMatchesRidingComboTrigger } from "@rangers-strike/cards";
import type {
  EffectDefinition,
  EffectTrigger,
  OperationTiming,
} from "@rangers-strike/cards/dsl/types";

import { normalizeCardDslDocument } from "./effectTextNormalization";

let fullPlayableRegistry: CardRegistry | null = null;

function getFullPlayableRegistry(): CardRegistry {
  if (!fullPlayableRegistry) {
    fullPlayableRegistry = createFullPlayableRegistry();
  }
  return fullPlayableRegistry;
}

/** コア 179 枚 → なければ full-playable（昇格 stub）レジストリへフォールバック。 */
export function getCardDslDocument(cardId: string) {
  const core = getDefaultCardRegistry().getCard(cardId);
  if (core) return normalizeCardDslDocument(core);
  return normalizeCardDslDocument(getFullPlayableRegistry().getCard(cardId));
}

export function isDslInterpreterCard(cardId: string): boolean {
  return getCardDslDocument(cardId)?.implementation?.handler === "interpreter";
}

function triggerMatches(
  effectTrigger: EffectTrigger,
  triggerType: EffectTrigger["type"],
  operationTiming?: OperationTiming,
): boolean {
  if (effectTrigger.type !== triggerType) return false;
  if (triggerType === "operation" && operationTiming) {
    return effectTrigger.type === "operation" && effectTrigger.timing === operationTiming;
  }
  return true;
}

export function listDslEffectsForTrigger(
  cardId: string,
  triggerType: EffectTrigger["type"],
  operationTiming?: OperationTiming,
): EffectDefinition[] {
  const doc = getCardDslDocument(cardId);
  if (!doc?.effects || !isDslInterpreterCard(cardId)) return [];
  if (triggerType === "riding_combo") {
    return doc.effects.filter((effect) =>
      dslEffectMatchesRidingComboTrigger(
        effect.trigger,
        effect.text ?? "",
        doc.comboNumber,
      ),
    );
  }
  return doc.effects.filter((effect) =>
    triggerMatches(effect.trigger, triggerType, operationTiming),
  );
}

const namedTextCache = new Map<string, boolean>();

/**
 * 効果名を持つテキスト（【】）の効果か。効果の名前がデータにないもの（RS-289 ドラゴンレンジャー【獣奏剣】・XG7-025 の
 * 「（この効果はこれがウイングでアタックするとき…）」等）は、カードの本文で直前にあるのが【】か※かで決める。
 */
export function dslEffectIsNamedText(cardId: string, effect: Pick<EffectDefinition, "id" | "name" | "text">): boolean {
  if (effect.name) return true;
  const key = `${cardId}:${effect.id}`;
  let named = namedTextCache.get(key);
  if (named === undefined) {
    const norm = (s: string | undefined) => (s ?? "").normalize("NFKC").replace(/\s+/g, "");
    const text = norm(effect.text);
    const card = norm((getCardDslDocument(cardId) as { text?: string } | undefined)?.text);
    const at = text && !text.startsWith("※") ? card.indexOf(text) : -1;
    const before = at < 0 ? "" : card.slice(0, at);
    named = before.lastIndexOf("】") > before.lastIndexOf("※");
    namedTextCache.set(key, named);
  }
  return named;
}

export function getDslEffectById(cardId: string, effectId: string): EffectDefinition | undefined {
  const doc = getCardDslDocument(cardId);
  return doc?.effects?.find((effect) => effect.id === effectId);
}
