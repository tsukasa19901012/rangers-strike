/**
 * 1枚のカードの効果を、ありうるきっかけ全部で1回ずつ進める（全カードの見張りの共通部品）。
 *
 * これまでの見張り（mirrorWorldProtectsAllCards・stayOnLeaveAllCards・offFieldMarksAllCards 等）は、ラッシュ・バトルエリアに出たとき・起動・
 * オペレーションだけを通していた。2026-12-24 に過去の修正を見直すと、NC やアタックで働く効果に同じ原因の不具合が残っていた
 * （RS-690【スペードアーツ】・XG4-045【スカイックショット】等）ので、きっかけを1か所にまとめて全部通す。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type ChoicePolicy, type DriveResult, type Probe, type Tweak } from "./effectBoard";
import { checkAttack, checkDestroyed, checkEnteredByEffect, checkNumberCombo, checkTurnEnd } from "./triggerBoard";

/** rush: ラッシュしたとき／enter: 出たとき／act: 起動／nc: NC・RC／attack: アタック／destroyed: 撃破されたとき／end・endR: ターンの終わり（バトル・ラッシュエリア）／effEnter: 相手のターンに効果で出た／op: オペレーション。 */
export type Way = "rush" | "enter" | "act" | "nc" | "attack" | "destroyed" | "end" | "endR" | "effEnter" | "op";
export type Run = { way: string; outcome: DriveResult };

export const allCards: CardDefinition[] = [...allFieldCards, ...allOperations];
/** ラッシュ・出たとき・起動・オペレーションのほかのきっかけ（それまでの見張りが通していなかったもの）。 */
export const LATER_WAYS: ReadonlySet<Way> = new Set(["nc", "attack", "destroyed", "end", "endR", "effEnter"]);

export function runAllWays(card: CardDefinition, policy: ChoicePolicy, tweak: Tweak | undefined, probe: (way: string) => Probe, only?: ReadonlySet<Way>): Run[] {
  const out: Run[] = [];
  const add = (way: Way, run: (p: Probe) => DriveResult) => {
    if (!only || only.has(way)) out.push({ way, outcome: run(probe(way)) });
  };
  if (card.type === "operation") {
    add("op", (p) => checkOperation(card, policy, undefined, tweak, p));
    return out;
  }
  add("rush", (p) => checkOnRush(card, policy, undefined, tweak, p));
  add("enter", (p) => checkEnterBattle(card, policy, undefined, tweak, p));
  if (!only || only.has("act")) for (const a of checkActivations(card, policy, tweak, () => probe("act"))) out.push({ way: `act/${a.where}`, outcome: a.outcome });
  add("destroyed", (p) => checkDestroyed(card, policy, undefined, tweak, p));
  if (card.type !== "unit") return out;
  add("nc", (p) => checkNumberCombo(card, policy, tweak, p));
  add("attack", (p) => checkAttack(card, policy, tweak, p));
  add("end", (p) => checkTurnEnd(card, policy, "battle", tweak, p));
  add("endR", (p) => checkTurnEnd(card, policy, "rush", tweak, p));
  add("effEnter", (p) => checkEnteredByEffect(card, policy, "player2", tweak, p));
  return out;
}

/** そのきっかけで働く文面がありそうか（関係のないカードを回さない。広めに拾う）。 */
export function mayWorkAt(card: CardDefinition, way: Way): boolean {
  const text = (card.text ?? "").normalize("NFKC");
  switch (way) {
    case "nc":
      return text.length > 0;
    case "attack":
      return /アタック|バトル(で|する|した|に勝)|撃破/.test(text);
    case "destroyed":
      return /撃破|ゾーンに置かれ|離れ|捨札になった|なくなる/.test(text);
    case "end":
    case "endR":
      return /ターン[をのが]?終/.test(text);
    case "effEnter":
      return /バトルエリアに出/.test(text);
    default:
      return true;
  }
}

/** LATER_WAYS のうち、このカードで回すきっかけ。 */
export function laterWaysOf(card: CardDefinition): Set<Way> {
  return card.type === "operation" ? new Set() : new Set([...LATER_WAYS].filter((w) => mayWorkAt(card, w)));
}

/** カードを parts 個に分けたうちの part 番目（0 から）。並びが近いカード（同じ弾）が1つに固まらないように配る。 */
export function cardsOfPart(part: number, parts: number, cards: readonly CardDefinition[] = allCards): CardDefinition[] {
  return cards.filter((_, i) => i % parts === part);
}
