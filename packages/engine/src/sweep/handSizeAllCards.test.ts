/**
 * 手札が何枚あっても、効果は同じように進む（R-SETUP-04 手札に上限はない）。
 * ユーザー報告（2026-12-26）「マーフィーK9で相手のマジブルーを選択したがドロー効果が発動しない」: 手札が6枚あると、山札から選ぶ窓が
 * 開かずに終わっていた（rules/murphyChase.ts に、ルールにない「手札6枚以上なら何もしない」があった）。
 *
 * 見ること: 同じ盤面で、お互いの手札に効果と関係のないオペレーションを8枚足しても、
 *  - 効果の結果（選択が出た・ログに残った・対象なし 等）と、開いた選択の並びが同じ
 *  - 両軍の各ゾーンの枚数の増減が同じ
 * 選択は候補の最初と最後の 2 通り（「次の効果から1つ選び」の 2 つ目も通す。例: BK-010 のドローして1枚戻す）。
 * 対象は、手札・ドローの文面を持つカード全部（手札の枚数で止める処理が入りうるのはこのカードだけ）。きっかけは allTriggers.ts の全部。
 * 文面に手札の枚数が関わるカードは COUNTS_HAND に理由とあわせて載せる。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { allFieldCards, mk, type ChoicePolicy, type DriveResult, type Tweak } from "./effectBoard";
import type { PlayerId } from "../types/game";
import { allCards, laterWaysOf, runAllWays, type Way } from "./allTriggers";
import { plainOperations } from "./rushBoard";

const PLAYERS: readonly PlayerId[] = ["player1", "player2"];
const ZONES = ["hand", "deck", "discard", "power", "command", "rush", "battle", "operation"] as const;
const EXTRA_HAND = 8;

const norm = (x: string) => x.normalize("NFKC").replace(/\s/g, "");
const targets = allCards.filter((d) => /手札|ドロー/.test((d.text ?? "").normalize("NFKC")));

/** 文面に手札の枚数が関わるので、手札を増やすと結果が変わるカード。 */
const COUNTS_HAND: Record<string, string> = {
  "RS-092": "「手札をすべてパワーゾーンに置く」",
  "RS-365": "「自分の手札をすべて捨札にし」（追加条件も手札をすべて捨札にする）",
  "XG1-059": "「自分の手札を5枚選び、相手に見せてもよい」",
  "XG5-039": "「自分の手札の枚数以上の必要パワーの数字を持つユニットカード」",
};

/**
 * 山札に、文面に名前のあるカードと、場に出ているユニットと同じカードを足す（「同じカード名のカードを山札から」の対象）。
 * 手札に extra 枚足す（使うカードは手札の先頭。足したカードが選ばれないよう、最初を選ぶときは後ろ、最後を選ぶときは先頭の次に入れる）。
 */
const withHand = (card: CardDefinition, extra: number, policy: ChoicePolicy): Tweak => (s) => {
  const names = new Set([...(card.text ?? "").normalize("NFKC").matchAll(/「([^」]+)」/g)].map((m) => norm(m[1]!)));
  const named = [...names].map((n) => allFieldCards.find((d) => norm(d.name) === n)?.id);
  const onField = PLAYERS.flatMap((p) => [...s.players[p].rush, ...s.players[p].battle].map((c) => c.cardId));
  const wanted = [...new Set([...named, ...onField])].filter((id): id is string => !!id && id !== card.id);
  const side = (p: PlayerId) => {
    const { deck, hand } = s.players[p];
    const added = Array.from({ length: extra }, (_, i) => mk(plainOperations[i % plainOperations.length]!.id));
    const at = policy === "last" ? 1 : hand.length;
    return { ...s.players[p], deck: [...deck, ...wanted.map((id) => mk(id))], hand: [...hand.slice(0, at), ...added, ...hand.slice(at)] };
  };
  return { ...s, players: { player1: side("player1"), player2: side("player2") } };
};

function zoneChanges(o: DriveResult): string {
  if (!o.start || !o.state) return "";
  return PLAYERS.map((p) => ZONES.map((z) => `${z}${o.state!.players[p][z].length - o.start!.players[p][z].length}`).join(" ")).join(" / ");
}

/** そのカードの全部のきっかけについて、「結果・開いた選択・枚数の増減」。 */
function traces(card: CardDefinition, extra: number, policy: ChoicePolicy): string[] {
  const opened: string[][] = [];
  const ways = new Set<Way>(["rush", "enter", "act", "op", ...laterWaysOf(card)]);
  const runs = runAllWays(card, policy, withHand(card, extra, policy), () => {
    const list: string[] = [];
    opened.push(list);
    return { see: (s) => list.push(s.pendingEffectChoice!.effectId) };
  }, ways);
  return runs.map((r, i) => `${r.way}: ${r.outcome.kind} [${opened[i]!.join(" > ")}] ${zoneChanges(r.outcome)}`);
}

describe("手札が何枚あっても、効果は同じように進む（R-SETUP-04）", () => {
  it.each([
    ["first", ["RS-059", "RS-349", "RS-404", "RS-439"]],
    ["last", ["RS-059", "RS-404", "XG7-045"]],
  ] as Array<[ChoicePolicy, string[]]>)("手札・ドローの文面を持つ全カード（候補の %s を選ぶ）", async (policy, mustSearch) => {
    const changed: Record<string, string[]> = {};
    const searched = new Set<string>();
    for (const [i, card] of targets.entries()) {
      if (i % 5 === 0) await new Promise((resolve) => setImmediate(resolve));
      const few = traces(card, 0, policy);
      const many = traces(card, EXTRA_HAND, policy);
      if (few.some((t) => /deck-/.test(t))) searched.add(card.id);
      const diff = few.flatMap((t, n) => (t === many[n] ? [] : [`${t} → ${many[n]}`]));
      if (diff.length > 0) changed[card.id] = diff;
    }
    expect(Object.fromEntries(Object.entries(changed).filter(([id]) => !(id in COUNTS_HAND)))).toEqual({});
    if (policy === "first") {
      // 一覧に載せたカードは、実際に手札の枚数で変わっている（古い例外を残さない）。
      expect(Object.keys(COUNTS_HAND).filter((id) => !(id in changed))).toEqual([]);
    }
    // 山札からカードが動く効果を実際に通している。
    expect([...searched]).toEqual(expect.arrayContaining(mustSearch));
  }, 600_000);
});
