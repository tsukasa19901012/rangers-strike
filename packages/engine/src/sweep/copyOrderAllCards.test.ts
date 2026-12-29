/**
 * 同じカードが2枚あるとき、並び順だけで片方の効果が決まっていないか — 全ユニット・全ビークル。
 *
 * 仮面ライダーアーク（XG6-053）は、2体が同時に「これ以外のユニットがSユニットだけなら、これはLユニットになり」を満たすと、先に並んでいるほうが
 * 自動で L ユニットになっていた。公式Q&A（atwiki/page-2308 Q1）ではターンプレイヤーが選ぶ。同じ形（2枚が互いの条件を崩し合い、エンジンが並び順で
 * 片方を決める）のカードがほかに無いことと、これから増えたら気づけることを見る。
 *
 * 2枚を同じ場所（自軍ラッシュエリア）に並べるか、両軍に1枚ずつ置いて手番を入れ替え、サイズ・BP・SP・特徴が2枚で同じかを比べる。バトルエリアは
 * 並び順で成立する効果（ナンバーコンビネーション等）があるので比べない。違うものは、選択が開くこと（CHOSEN）を確かめたカードだけ。
 */
import { describe, expect, it } from "vitest";
import { effectiveBp, unitSizeOf } from "../core/catalog";
import { unitFeatures } from "../rules/addedFeatures";
import { legend3EffectiveSp } from "../rules/legend3/fieldEffects";
import { settleUnitSizes } from "../rules/sizeSync";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, base, plainOperations, plainUnits, real } from "./rushBoard";

/** ターンプレイヤーが選ぶカード（arkLargeChoice.test.ts）。 */
const CHOSEN = new Set(["XG6-053"]);
const mk = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });
const cards = all.filter((d) => real(d) && (d.type === "unit" || d.type === "vehicle"));
const small = plainUnits.find((d) => d.sp === undefined && d.category === "DA")!;
const CONTEXTS: Record<string, string[]> = { なし: [], "S ユニット": [small.id], "L ユニット": ["RS-410"] };

function board(own: CardInstance[], enemy: CardInstance[], active: PlayerId, phase: "rush" | "battle"): GameState {
  const side = (id: PlayerId, rush: CardInstance[]) => ({
    ...base.players[id],
    hand: [mk(plainOperations[0]!.id, `${id}-h`)],
    battle: [],
    rush,
    operation: [],
    command: [],
    power: [mk(plainUnits[3]!.id, `${id}-p`, { faceDown: false })],
    discard: [],
    exile: [],
    deck: base.players[id].deck.slice(0, 20),
    hasChargedThisTurn: true,
  });
  return settleUnitSizes({ ...base, turn: 5, phase, activePlayer: active, log: [], players: { player1: side("player1", own), player2: side("player2", enemy) } } as GameState);
}
function stats(s: GameState, id: string): string {
  const pid = s.players.player1.rush.some((c) => c.instanceId === id) ? "player1" : "player2";
  const c = s.players[pid].rush.find((x) => x.instanceId === id)!;
  const unit = s.definitions[c.cardId]!.type === "unit";
  return [unit ? unitSizeOf(s.definitions, c) : "", unit ? effectiveBp(s, pid, c) : "", legend3EffectiveSp(s, pid, c), [...unitFeatures(s, pid, c)].sort().join("/")].join(" ");
}

describe("同じカードが2枚あるとき、並び順だけで片方の効果を決めない（全ユニット・全ビークル）", () => {
  it("自軍ラッシュエリアに2枚／両軍に1枚ずつ", () => {
    const bad: string[] = [];
    const uneven = new Set<string>();
    for (const d of cards) {
      for (const [name, around] of Object.entries(CONTEXTS)) {
        for (const phase of ["rush", "battle"] as const) {
          const extra = around.map((id, i) => mk(id, `x${i}`));
          const same = board([mk(d.id, "a"), mk(d.id, "b"), ...extra], [], "player1", phase);
          if (stats(same, "a") !== stats(same, "b")) {
            uneven.add(d.id);
            if (!CHOSEN.has(d.id)) bad.push(`${d.id} ${d.name}（自軍に2枚・${name}・${phase}）: ${stats(same, "a")} と ${stats(same, "b")}`);
          }
          // 両軍に1枚ずつ: 手番の側の1枚どうしを比べる（「敵軍ターン中」等の違いを除く）。
          const mine = board([mk(d.id, "a")], [mk(d.id, "b")], "player1", phase);
          const theirs = board([mk(d.id, "a")], [mk(d.id, "b")], "player2", phase);
          if (stats(mine, "a") !== stats(theirs, "b")) {
            uneven.add(d.id);
            if (!CHOSEN.has(d.id)) bad.push(`${d.id} ${d.name}（両軍に1枚ずつ・${phase}）: ${stats(mine, "a")} と ${stats(theirs, "b")}`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
    expect([...uneven]).toEqual([...CHOSEN]);
    expect(cards.length).toBeGreaterThan(1_500);
  }, 120_000);
});
