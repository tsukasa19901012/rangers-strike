/**
 * 文面の「「X」」は、カード名が X と完全に同じカードだけを指す（#184: キバDGBKF の追加条件が「名前に含む」で、別のキバでも出せた）。
 *
 * 文面に出る名前 X ごとに、名前に X を含むだけの別のカード（「真・X改」）と、名前が関係ないカード（「見張り」）を、同じ中身
 * （特徴・カテゴリ・大きさ・BP）で両軍の全部の場所に並べる。全部のきっかけで動かし、2枚の扱い（候補に入るか）がいつも同じことを見る。
 * 追加条件も、素材を「真・X改」に替えたときと「見張り」に替えたときで、出せるかが同じことを見る。
 * 違ってよいのは「名前に「X」を含む」と書いているカードだけ。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { allCards, cardsOfPart, runAllWays } from "./allTriggers";
import type { Tweak } from "./effectBoard";
import { buildRushBoard, all } from "./rushBoard";

const norm = (x: unknown) => String(x ?? "").normalize("NFKC").replace(/\s/g, "");
const byName = new Map(all.filter((d) => !/^TST/.test(d.id)).map((d) => [norm(d.name), d]));
const fullText = (d: CardDefinition) => norm(d.text) + norm((d.rushAdditionalCondition as { text?: string } | undefined)?.text);
const quotedCards = (d: CardDefinition) => [...new Set([...fullText(d).matchAll(/「([^「」]+)」/g)].map((m) => m[1]!))].flatMap((n) => byName.get(n) ?? []).slice(0, 4);
/** 「名前に「X」を含む」と書いてあるカード。 */
const containsName = (d: CardDefinition) => /名(前)?に[^。]*「[^」]+」[^。]*(含|が付)|「[^」]+」と名の付く/.test(fullText(d));

/** 直前に選んだカードと同じ名前のカードを選ぶ効果。 */
const SAME_NAME_AS_PICKED: Record<string, string> = { rm039_jumonji_unit: "選んだユニットカードと同じカード名の敵軍ユニットを1体選び" };

const near = (i: number) => `NEAR-${i}`;
const other = (i: number) => `OTHER-${i}`;
/** X と同じ中身で、名前だけ違う2枚（文面は消す。「※これは「X」としてつかえる」等が付いてこないように）。 */
function lookalikes(named: CardDefinition[]): Record<string, CardDefinition> {
  const out: Record<string, CardDefinition> = {};
  named.forEach((d, i) => {
    out[near(i)] = { ...d, id: near(i), name: `真・${d.name}改`, text: "" };
    out[other(i)] = { ...d, id: other(i), name: `見張り${i}`, text: "" };
  });
  return out;
}

const withLookalikes = (named: CardDefinition[]): Tweak => (s) => {
  const place = (owner: string, zone: string, extra: Partial<CardInstance> = {}): CardInstance[] =>
    named.flatMap((_, i) => [near(i), other(i)].map((cardId) => ({ instanceId: `${cardId}@${owner}.${zone}`, cardId, ...extra })));
  const fill = (owner: "player1" | "player2"): PlayerState => {
    const p = s.players[owner];
    return {
      ...p,
      rush: [...p.rush, ...place(owner, "rush")],
      // 自軍バトルエリアを増やすと、ナンバーコンビネーションの番号が変わる。
      battle: owner === "player1" ? p.battle : [...p.battle, ...place(owner, "battle")],
      command: [...p.command.slice(0, 3), ...place(owner, "command", { commandHeld: owner === "player2" }).slice(0, 2)],
      power: [...p.power, ...place(owner, "power", { faceDown: false })],
      hand: [...p.hand, ...place(owner, "hand")],
      discard: [...place(owner, "discard"), ...p.discard],
      deck: [...p.deck, ...place(owner, "deck")],
    };
  };
  return { ...s, definitions: { ...s.definitions, ...lookalikes(named) }, players: { player1: fill("player1"), player2: fill("player2") } };
};

/** 片方だけが候補に入っている組。 */
function uneven(s: GameState): string[] {
  const ids = new Set(s.pendingEffectChoice!.validInstanceIds);
  const present = new Set((["player1", "player2"] as const).flatMap((p) => Object.values(s.players[p]).flatMap((z) => (Array.isArray(z) ? z.map((c: { instanceId?: string }) => c?.instanceId) : []))));
  return [...present].flatMap((id) => {
    if (!id?.startsWith("NEAR-")) return [];
    const twin = id.replace("NEAR-", "OTHER-");
    return present.has(twin) && ids.has(id) !== ids.has(twin) ? [id] : [];
  });
}

function canStart(s: GameState, id: string): boolean {
  return getLegalActions(s).some((a) => a.playerId === "player1" && (("sourceInstanceId" in a && a.sourceInstanceId === id) || ("zordInstanceId" in a && a.zordInstanceId === id) || (a.type === "rush" && a.instanceId === id)));
}

export function coverageNamesSuite(part: number, parts: number): void {
  const named = allCards.filter((d) => quotedCards(d).length > 0);
  describe(`文面の「X」は同じ名前のカードだけ（${part + 1}/${parts}）`, () => {
    it("効果の候補に、名前に X を含むだけのカードが入らない", async () => {
      const problems = new Set<string>();
      let choices = 0;
      for (const card of cardsOfPart(part, parts, named)) {
        if (containsName(card)) continue;
        await yieldToEventLoop();
        const tweak = withLookalikes(quotedCards(card));
        for (const policy of ["first", "last"] as const) {
          runAllWays(card, policy, tweak, (way) => {
            // 一度選んだカードは、次の選択の候補から外れてよい。
            let picked = "";
            return {
              afterAction: (_before, _after, action) => void (picked += JSON.stringify(action)),
              see: (s) => {
                if (s.pendingEffectChoice!.sourceCardId !== card.id || SAME_NAME_AS_PICKED[s.pendingEffectChoice!.effectId]) return;
                choices += 1;
                for (const id of uneven(s)) if (!picked.includes(`"${id}"`) && !picked.includes(`"${id.replace("NEAR-", "OTHER-")}"`)) problems.add(`${card.id} ${card.name}［${way}］${s.pendingEffectChoice!.effectId}: ${s.definitions[id.split("@")[0]!]!.name}（${id.split("@")[1]}）`);
              },
            };
          });
        }
      }
      expect(choices).toBeGreaterThan(200 / parts);
      expect([...problems]).toEqual([]);
    }, 900_000);

    it("追加条件の素材に、名前に X を含むだけのカードは使えない", async () => {
      const problems: string[] = [];
      let checked = 0;
      for (const card of cardsOfPart(part, parts, named)) {
        if (card.type !== "unit" || !card.rushAdditionalCondition || containsName(card)) continue;
        await yieldToEventLoop();
        const s = buildRushBoard(card, { commands: "operation", extraPower: 0, minimalCommands: true });
        const p1 = s.players.player1;
        const id = p1.hand[0]!.instanceId;
        const materials = [...p1.rush, ...p1.battle];
        if (materials.length === 0 || !canStart(s, id)) continue;
        const defs = lookalikes(materials.map((m) => s.definitions[m.cardId]!));
        const swap = (to: (i: number) => string): GameState => {
          const at = new Map(materials.map((m, i) => [m.instanceId, to(i)]));
          const go = (c: CardInstance) => ({ ...c, cardId: at.get(c.instanceId) ?? c.cardId });
          return { ...s, definitions: { ...s.definitions, ...defs }, players: { ...s.players, player1: { ...p1, rush: p1.rush.map(go), battle: p1.battle.map(go), power: String(card.rushAdditionalCondition!.conditionId).startsWith("zord_down") ? [] : p1.power } } };
        };
        checked += 1;
        if (canStart(swap(near), id) !== canStart(swap(other), id)) problems.push(`${card.id} ${card.name}: ${card.rushAdditionalCondition.text ?? ""}`);
      }
      expect(checked).toBeGreaterThan(150 / parts);
      expect(problems).toEqual([]);
    }, 300_000);
  });
}
