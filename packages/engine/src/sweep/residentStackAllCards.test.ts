/**
 * 「常駐置き場のカード」は、常駐カードの下・上に重ねたカードも数える・選べる（#71 鏡像の戦士、#170 冥府神スレイプニル）。
 *
 * 文面・追加条件に「常駐置き場」とある全カードで、両軍の常駐置き場を「常駐3枚」にした盤面と「常駐1枚に2枚重ねた」盤面を、全部の
 * きっかけで同じように動かし、選択の候補・結果・BP・SP が同じことを見る。
 */
import { describe, expect, it } from "vitest";
import { effectiveBp } from "../core/catalog";
import { strikeDamageFor } from "../rules/combo";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { allCards, runAllWays } from "./allTriggers";
import { mk, type ChoicePolicy } from "./effectBoard";
import { plainOperations } from "./rushBoard";

const text = (d: CardDefinition) => `${d.text ?? ""}${(d.rushAdditionalCondition as { text?: string } | undefined)?.text ?? ""}`.normalize("NFKC");
const targets = allCards.filter((d) => text(d).includes("常駐置き場"));
const RESIDENT = plainOperations.find((d) => /常駐/.test(d.text ?? ""))!.id;

/** アタック・ターンの終わりまでの間に、相手が一番下の常駐を動かすカード（重ねたカードも一緒に無くなるので、結果は変わってよい）。 */
const BASE_LEAVES_FIRST = new Set(["RS-645"]);

const flat = (tag: string): CardInstance[] => [mk(RESIDENT, { instanceId: `${tag}1` }), mk("RS-001", { instanceId: `${tag}2` }), mk("RS-029", { instanceId: `${tag}3` })];
const stacked = (tag: string): CardInstance[] => {
  const [base, ...rest] = flat(tag);
  return [{ ...base!, stackedCards: rest }];
};

function trace(d: CardDefinition, policy: ChoicePolicy, residents: (tag: string) => CardInstance[]): string[] {
  const out: string[] = [];
  const put = (p: PlayerState, tag: string): PlayerState => ({ ...p, operation: residents(tag) });
  const runs = runAllWays(d, policy, (s) => ({ ...s, players: { player1: put(s.players.player1, "OWN"), player2: put(s.players.player2, "FOE") } }), (way) => ({
    // 相手が選ぶときは重ねた側のカードにする（一番下の常駐を動かすと、重ねたカードも一緒に捨札になる）。
    react: (_s, actions) => actions.find((a) => "instanceId" in a && a.instanceId === "FOE3"),
    see: (s) => {
      const c = s.pendingEffectChoice!;
      const picks = c.validInstanceIds.filter((id) => /^(OWN|FOE)\d$/.test(id)).sort();
      out.push(`［${way}］${c.effectId}: ${picks.join()} ほか${c.validInstanceIds.length - picks.length}`);
    },
  }));
  for (const { way, outcome } of runs) if (!(BASE_LEAVES_FIRST.has(d.id) && (way === "attack" || way === "end"))) out.push(`［${way}］${outcome.kind}: ${outcome.state ? values(outcome.state, d.id) : ""}`);
  return [...new Set(out)];
}
function values(s: GameState, cardId: string): string {
  return (["player1", "player2"] as const)
    .flatMap((p) => [...s.players[p].rush, ...s.players[p].battle].filter((c) => c.cardId === cardId).map((c) => `BP${effectiveBp(s, p, c)} SP${strikeDamageFor(s.definitions, c, s, p)}`))
    .join("/");
}

describe("常駐に重ねたカードも、常駐置き場のカードとして数える", () => {
  it("対象のカードがある", () => expect(targets.length).toBeGreaterThan(30));
  for (const d of targets) {
    it(`${d.id} ${d.name}`, async () => {
      await yieldToEventLoop();
      for (const policy of ["first", "last"] as const) {
        const side = trace(d, policy, flat);
        const under = trace(d, policy, stacked);
        expect(under, policy).toEqual(side);
      }
    }, 60_000);
  }
});
