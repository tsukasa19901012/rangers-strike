/**
 * 全カード × 全部のきっかけ（sweep/allTriggers.ts）で開いた選択を、4つの向きから見る（2026-12-24 過去の修正の見直しの続き）。
 *  - 候補の置き場: 文面に出てこない置き場（パワーゾーン・手札・山札…）や、文面にない側の軍のカードが候補に入らない
 *    （#195: チェンジロボ【電撃剣スーパーサンダーボルト】が、バトルエリアだけのはずがラッシュエリアのユニットも選べた）
 *  - 本人に見える: 選ぶ本人に渡す盤面（対人戦の viewFor）で、候補のカードの中身が見える（#218: オメデトロフィーの山札のカード）
 *  - ログに残る: 自分の選択で効果を使ったら、そのカードの行がログに残る（#63: ストライクへの反応、#100: ターンの終わりの効果）
 *  - 超シールド進化で守ったユニットは離れない・もう一度選ばされない（#155。watch/superShield.ts）
 */
import { describe, expect, it } from "vitest";
import { all } from "./rushBoard";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState } from "../types/game";
import { createIdAliasTable, HIDDEN_CARD_ID, viewFor } from "../view/viewFor";
import { cardsOfPart, runAllWays } from "./allTriggers";
import type { Probe } from "./effectBoard";
import { superShieldBoard, superShieldLost, superShieldProbe, type SuperShieldTally, type SuperShieldWatch } from "./watch/superShield";

const TIMEOUT = 1_800_000;
type Card = (typeof all)[number];
const norm = (x: unknown) => String(x ?? "").normalize("NFKC");

/** 候補がその置き場にあってよい文面。 */
const ZONE_WORDS = {
  power: /パワー|ダメージ|ゾーン/,
  command: /コマンド|ゾーン/,
  discard: /捨札|撃破|ゾーン/,
  hand: /手札/,
  deck: /山札/,
  operation: /常駐|オペレーション/,
  rush: /ラッシュエリア|ユニット|ビークル|エリア/,
  battle: /バトルエリア|ユニット|ビークル|エリア/,
} as const;
type Zone = keyof typeof ZONE_WORDS;
const ZONES = Object.keys(ZONE_WORDS) as Zone[];
/** 文面に「敵軍」と無くても、敵軍のカードを選べるカード。 */
const BOTH_SIDES: Record<string, string> = { "XG6-060": "「コマンドを1つ選び」は、どちらの軍のコマンドでもよい" };

/** 選択の候補のうち、文面からはそこにあるはずのないもの。 */
function outOfText(card: Card, way: string, s: GameState): string[] {
  const c = s.pendingEffectChoice!;
  const text = norm(card.text) + norm((card.rushAdditionalCondition as { text?: string } | undefined)?.text);
  const out: string[] = [];
  for (const pid of ["player1", "player2"] as const) {
    for (const zone of ZONES) {
      if (!s.players[pid][zone].some((x) => c.validInstanceIds.includes(x.instanceId))) continue;
      const at = `${card.id} ${card.name}［${way}］${c.effectId}: ${pid === "player1" ? "自軍" : "敵軍"}の ${zone}`;
      if (!ZONE_WORDS[zone].test(text)) out.push(`${at}（文面に無い置き場）`);
      if (pid === "player2" && !/敵軍|相手|持ち主|すべて|ユニット/.test(text) && !BOTH_SIDES[card.id]) out.push(`${at}（文面に無い側）`);
      const [here, there] = zone === "rush" ? ["ラッシュエリア", "バトルエリア"] : zone === "battle" ? ["バトルエリア", "ラッシュエリア"] : [];
      if (here && there) {
        // 「自軍バトルエリアから…」とだけ書いてあるのに、ラッシュエリアのカードが候補にある（逆も同じ）。
        const side = pid === "player1" ? "自軍" : "敵軍";
        const only = new RegExp(`${side}${there}(から|の|に(いる|ある))`).test(text);
        const wider = new RegExp(`${here}|${side}([SML]*ユニット|エリア)|特徴「[^」]*」を持つ${side}|${side}「|[SML]ユニットを\\d体選`).test(text);
        if (only && !wider) out.push(`${at}（文面は${side}${there}だけ）`);
      }
    }
  }
  return out;
}

/** 選ぶ本人に渡す盤面で、中身が見えない候補（ウラ向きのカードは除く）。 */
function hiddenFromChooser(s: GameState): string[] {
  const c = s.pendingEffectChoice!;
  let n = 0;
  const aliases = createIdAliasTable();
  const v = viewFor(s, c.playerId, { aliases, newAliasBody: () => `a${n++}` });
  const known = new Set<string>();
  const cards = new Map<string, CardInstance>();
  const walk = (x: unknown, f: (card: CardInstance) => void) => {
    if (!x || typeof x !== "object") return;
    const card = x as CardInstance;
    if (typeof card.instanceId === "string" && typeof card.cardId === "string") f(card);
    for (const y of Object.values(x)) walk(y, f);
  };
  const shown = (card: CardInstance) => void (card.cardId !== HIDDEN_CARD_ID && known.add(aliases.fromAlias[card.instanceId] ?? card.instanceId));
  walk(v.state.players, shown);
  walk(v.revealedCards, shown);
  walk(s.players, (card) => void cards.set(card.instanceId, card));
  return c.validInstanceIds.filter((id) => cards.has(id) && !cards.get(id)!.faceDown && !known.has(id));
}

export function coverageChoicesSuite(part: number, parts: number): void {
  describe(`全カード×全部のきっかけ: 選択の候補・見え方・ログ・超シールド進化（${part + 1}/${parts}）`, () => {
    it("候補は文面にある置き場のカードだけで、本人に中身が見え、使った効果はログに残る", async () => {
      const problems = new Set<string>();
      const tally = { choices: 0, prompted: 0 };
      for (const card of cardsOfPart(part, parts)) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          const used = new Map<string, Set<string>>();
          const probe = (way: string): Probe => {
            const sources = used.get(way) ?? new Set<string>();
            used.set(way, sources);
            return {
              see: (s) => {
                const c = s.pendingEffectChoice!;
                tally.choices += 1;
                if (c.sourceCardId === card.id) for (const p of outOfText(card, way, s)) problems.add(p);
                sources.add(c.sourceCardId);
              },
              afterAction: (_before, after) => {
                if (!after.pendingEffectChoice) return;
                for (const id of hiddenFromChooser(after)) problems.add(`${card.id} ${card.name}［${way}］${after.pendingEffectChoice.effectId}: 選ぶ本人に ${id} の中身が見えない`);
              },
            };
          };
          for (const { way, outcome } of runAllWays(card, policy, undefined, probe)) {
            if (outcome.kind !== "prompted" || !outcome.state || !outcome.start) continue;
            tally.prompted += 1;
            const sources = used.get(way.replace(/^act\/.*/, "act")) ?? new Set([card.id]);
            // 再録のカードは元のカードの番号で書かれる（PR-026 は RS-572）ので、名前でも探す。
            const lines = outcome.state.log.slice(outcome.start.log.length).filter((l) => (l.includes(`|${card.name}|`) || [...sources].some((id) => l.includes(`|${id}|`))) && /resolve_effect_choice|confirm|skip|named|number_combo|effect/.test(l));
            if (lines.length === 0) problems.add(`${card.id} ${card.name}［${way}］: 選択があったのに、ログに行がない`);
          }
        }
      }
      expect(tally.choices).toBeGreaterThan(1500 / parts);
      expect(tally.prompted).toBeGreaterThan(700 / parts);
      expect([...problems]).toEqual([]);
    }, TIMEOUT);

    it("超シールド進化で守ったユニットは、離れず、もう一度選ばされない", async () => {
      const tally: SuperShieldTally = { used: 0, problems: new Set() };
      for (const card of cardsOfPart(part, parts)) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          const watches: SuperShieldWatch[] = [];
          const runs = runAllWays(card, policy, superShieldBoard, (way) => {
            const w = superShieldProbe(tally, `${card.id} ${card.name}［${way}］`);
            watches.push(w);
            return w;
          });
          // 起動は同じきっかけで何回も動かすので、番号でそろわない。最後の盤面で見られるものだけ見る。
          if (watches.length !== runs.length) continue;
          runs.forEach((r, i) => {
            for (const id of superShieldLost(r.outcome, watches[i]!)) tally.problems.add(`${card.id} ${card.name}［${r.way}］${id} を守ったのに場を離れた`);
          });
        }
      }
      expect(tally.used).toBeGreaterThan(500 / parts);
      expect([...tally.problems]).toEqual([]);
    }, TIMEOUT);
  });
}
