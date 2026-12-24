/**
 * 効果を消しても何も変わらないカード（#280: ザビーRF XG1-074 の「ほかの自軍ユニットはアタックされない」は、文面が効果データに入っていても
 * どこも見ていなかった。カード別のテストは「その効果がなくても通る」盤面だったので気づけなかった）。
 *
 * カードを、名前・BP・特徴などが同じで文面も固有の処理もない写し（HOLLOW）に置き換え、同じ盤面を同じ手で動かして比べる。
 * どの盤面でも1つも違わなければ、効果が実装されていないか、盤面が条件を満たしていないかのどちらか。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { effectiveBp } from "../core/catalog";
import { getLegalActions } from "../core/legalActions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { runAllWays } from "./allTriggers";
import { allFieldCards, allOperations, mk, type Tweak } from "./effectBoard";
import { placed } from "./triggerBoard";

export const HOLLOW = "HOLLOW-CARD";
const SIDES = ["player1", "player2"] as const;
const ZONES = ["hand", "rush", "battle", "command", "power", "discard", "operation", "deck"] as const;

/** 盤面のこのカード（重ねたカードも）を、写しに替える。 */
const swap = (card: CardDefinition, on: boolean): Tweak => (s) => {
  const fix = (c: CardInstance): CardInstance => ({ ...c, cardId: on && c.cardId === card.id ? HOLLOW : c.cardId, ...(c.stackedCards ? { stackedCards: c.stackedCards.map(fix) } : {}) });
  const players = Object.fromEntries(SIDES.map((p) => [p, { ...s.players[p], ...Object.fromEntries(ZONES.map((z) => [z, s.players[p][z].map(fix)])) }])) as unknown as GameState["players"];
  const keep = s.definitions[card.id]!;
  // 追加条件の文（合体―…）は本文にあるので、ラッシュの条件はデータの欄のまま残る。
  return { ...s, players, definitions: { ...s.definitions, [HOLLOW]: { ...keep, id: HOLLOW, text: "" } } };
};

/** instanceId・カード番号の違いをならした、盤面の見え方。 */
function normalizer(card: CardDefinition) {
  const ids = new Map<string, string>();
  return (x: string) => x.replaceAll(HOLLOW, card.id).replace(/[A-Z]+\d*-(?:CARD|\d+)[~#:]\w+/g, (id) => ids.get(id) ?? ids.set(id, `<${ids.size}>`).get(id)!);
}
function look(s: GameState): string {
  const out: unknown[] = [];
  for (const p of SIDES) {
    out.push(ZONES.map((z) => s.players[p][z].map((c) => `${c.instanceId}${c.commandHeld ? "*" : ""}${c.faceDown ? "-" : ""}`).join()));
    out.push([...s.players[p].rush, ...s.players[p].battle].map((c) => effectiveBp(s, p, c)).join());
  }
  out.push(getLegalActions(s).map((a) => JSON.stringify(a)).sort());
  return JSON.stringify(out);
}

/** 全部のきっかけを動かした跡（手・ログ・途中の盤面）。 */
function traces(card: CardDefinition, hollow: boolean): Map<string, string> {
  const out = new Map<string, string>();
  for (const policy of ["first", "last"] as const) {
    const parts = new Map<string, string[]>();
    runAllWays(card, policy, swap(card, hollow), (way) => {
      const mine: string[] = [];
      parts.set(way, mine);
      return { afterAction: (before, after, action) => void mine.push(action.type, ...after.log.slice(before.log.length), look(after)) };
    });
    for (const [way, lines] of parts) out.set(`${way}/${policy}`, normalizer(card)(lines.join("\n")));
  }
  return out;
}

/** 置いてあるだけで働く効果（常駐・「これが自軍エリアにある間」・コマンドやパワーにある間・捨札にある間）を見る盤面。 */
function* still(card: CardDefinition): Generator<[string, GameState]> {
  const host = allFieldCards.find((d) => d.type === "unit" && d.id !== card.id && d.size === "S" && !d.rushAdditionalCondition)!;
  for (const turn of SIDES)
    for (const phase of ["start", "charge", "rush", "battle"] as const) {
      const { s } = placed(host, "battle", turn, "battle");
      for (const zone of ["rush", "battle", "command", "power", "discard", "hand", "operation"] as const) {
        if (zone === "operation" && card.type !== "operation") continue;
        if ((zone === "rush" || zone === "battle") && card.type === "operation") continue;
        for (const held of zone === "rush" || zone === "battle" || zone === "command" ? [false, true] : [false]) {
          const me = mk(card.id, held ? { commandHeld: true } : {});
          const p1 = s.players.player1;
          yield [`${turn}/${phase}/${zone}${held ? "（ホールド）" : ""}`, { ...s, phase: phase as GameState["phase"], players: { ...s.players, player1: { ...p1, [zone]: [me, ...(zone === "command" ? p1.command.slice(0, 4) : p1[zone])] } } }];
        }
      }
    }
}

/** 効果を消したときに違いが出た盤面の名前（なければ空）。1つ見つければ十分なので、見つけたら終わる。 */
export function differs(card: CardDefinition): string | null {
  for (const [name, s] of still(card)) {
    const a = normalizer(card)(look(swap(card, false)(s)));
    const b = normalizer(card)(look(swap(card, true)(s)));
    if (a !== b) return name;
  }
  const mine = traces(card, false);
  const bare = traces(card, true);
  for (const [way, t] of mine) if (bare.get(way) !== t) return way;
  return null;
}

/** 対戦で働く文面があるか（「なし」と、デッキに入れられる枚数だけのカードを除く）。 */
const NO_EFFECT = /^(なし|※このカードはデッキに(好きな枚数|\d枚以上)入れてもよい。)?$/;
export const cardsWithText: CardDefinition[] = [...allFieldCards, ...allOperations].filter((d) => !NO_EFFECT.test((d.text ?? "").normalize("NFKC").trim()));
export type { PlayerId };
