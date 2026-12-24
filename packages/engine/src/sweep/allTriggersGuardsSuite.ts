/**
 * これまでの見張り（印・留まる・選ばれない・ミラーワールド・コマンドのホールド・タカカン・待つ選択）を、NC・アタック・撃破・
 * ターンの終わり・相手のターンに効果で出たときにも通す（sweep/allTriggers.ts LATER_WAYS）。
 *
 * 2026-12-24 に過去の修正を見直すと、これらの見張りはラッシュ・出たとき・起動・オペレーションだけを通していて、NC で働く
 * RS-690【スペードアーツ】（留まる効果を聞かない）・XG4-045【スカイックショット】（ミラーワールドで選べない相手が候補に出る）、
 * 撃破されたときの RS-626【メガシールド】（ブレイカーを選べる）が残っていた。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameState } from "../types/game";
import { allCards, cardsOfPart, laterWaysOf, runAllWays, type Way } from "./allTriggers";
import { mk, type ChoicePolicy, type Probe, type Tweak } from "./effectBoard";
import { mirrorWorldBoard, untouchableBoard } from "./laterRestrictionBoards";
import { commandHoldProbe, holdCommandUnits, type CommandHoldTally } from "./watch/commandHold";
import { NOT_SELECTABLE_BOARDS, notSelectableProbe } from "./watch/notSelectable";
import { markField, offFieldMarksProbe, type OffFieldTally } from "./watch/offFieldMarks";
import { staleChoiceProbe } from "./watch/staleChoice";
import { STAY_BOARDS, stayProbe, type StayBoard, type StayTally } from "./watch/stayOnLeave";
import { takakanMissed, takakanWatch, withTakakan, type TakakanWatch } from "./watch/takakan";
import { waitingChoiceDropped, waitingChoiceProbe } from "./watch/waitingChoice";

const ALL = "「すべて」・条件に合うもの全部（選んでいない）";
const OWNER = "「相手は自分自身の…を選び」（持ち主が選ぶ。ミラーワールドは相手が選ぶのを止める）";
/** ミラーワールドで選べない敵軍ユニットが動いてよいカード。 */
const MIRROR_MOVES: Record<string, string> = {
  "RK-302": ALL, "RS-049": ALL, "RS-095": ALL, "RS-103": ALL, "RS-116": ALL, "RS-537": ALL, "RS-629": ALL, "XG2-085": ALL,
  "RS-319": ALL, "RS-365": ALL, "RS-565": ALL, "XG3-023": ALL, "RS-546": ALL, "XG1-075": ALL, "XG4-038": ALL,
  "RS-101": OWNER, "RS-209": OWNER, "RS-308": OWNER, "RS-358": OWNER, "RS-462": OWNER, "RS-463": OWNER, "RS-491": OWNER,
  "PR-026": OWNER, "RK-290": OWNER, "RS-572": OWNER, "RS-679": OWNER, "RS-328": OWNER, "RS-551": OWNER, "RS-587": OWNER, "RS-589": OWNER, "XG2-092": OWNER, "XG4-023": OWNER, "XG4-082": OWNER,
  "RS-288": "自軍ユニットも含めて選ぶ（足した敵軍ではなく、バトルの相手が動く）",
};

const ALL_FEATURES = [...new Set(allCards.flatMap((d) => d.features ?? []))];
/**
 * XG6-031 ジョーカーアンデッド（自軍捨札を3枚除外して留まる）を、いろいろな効果の条件に合う姿にする。「BP…以下」「必要パワー…」
 * 「特徴…」「カテゴリ…」「大きさ」で選ぶ効果は、元のジョーカーのままでは対象にできず、留まるかを確かめられない。
 */
const JOKER_SHAPES: Array<Partial<CardDefinition>> = [
  { bp: 1000, powerCost: 1, features: ALL_FEATURES, category: ["WB", "DA"] as never, comboNumber: 3, sp: 1 },
  { bp: 3000, powerCost: 3, features: ALL_FEATURES, category: ["OT", "MA", "ET", "DA"] as never, comboNumber: 2 },
  { bp: 5000, powerCost: 5, features: ["怪人"], category: "DA" },
  { bp: 2000, powerCost: 2, features: ["メカ", "男"], category: ["ET", "OT"] as never, size: "M" },
];
const JOKER_IDS = ["XG6-031~Sb", "XG6-031~Sr"];
const jokerBoard = (shape: Partial<CardDefinition>, i: number): StayBoard => ({
  name: `条件に合わせたジョーカーアンデッド ${i + 1}`,
  ids: JOKER_IDS,
  tweak: (s: GameState) => {
    const joker = s.definitions["XG6-031"]!;
    const p2 = s.players.player2;
    // 「BPの下三桁が500でない自軍ユニットはラッシュできない」は、効果の確かめに関係しないので外す。
    const text = (joker.text ?? "").replace(/※これが自軍エリアにある間、[^。]*ラッシュできない。/, "");
    return {
      ...s,
      definitions: { ...s.definitions, "XG6-031": { ...joker, ...shape, categories: undefined, text } as CardDefinition },
      players: {
        ...s.players,
        player2: {
          ...p2,
          battle: [mk("XG6-031", { instanceId: JOKER_IDS[0]! })],
          rush: [mk("XG6-031", { instanceId: JOKER_IDS[1]!, commandHeld: true })],
          discard: Array.from({ length: 12 }, () => mk("TST-OP")),
        },
      },
    };
  },
  // 捨札を3枚選んで留まった直後は除く（BP0 のままなら、払えなくなるまで何度でも撃破される）。
  canStay: (s) => s.pendingEffectChoice?.effectId !== "xg6031_stay" && s.players.player2.discard.length >= 3,
});
/** 敵軍のユニットを場から離す文面。 */
const REMOVES = /撃破|ゾーン(に|へ)|手札(に|へ)戻|山札(に|へ|の)|除外|捨札/;

const TIMEOUT = 1_800_000;
const POLICIES: ChoicePolicy[] = ["first", "last"];

export function allTriggersGuardsSuite(part: number, parts: number): void {
  const cards = cardsOfPart(part, parts, allCards.filter((d) => d.type !== "operation"));
  /** LATER_WAYS だけを、選び方ごとに回す。 */
  const later = async (tweak: Tweak | undefined, probe: (card: CardDefinition, way: string) => Probe, policies = POLICIES, each?: (card: CardDefinition, way: string, r: ReturnType<typeof runAllWays>[number]["outcome"], p: Probe) => void, targets = cards) => {
    for (const card of targets) {
      const ways = laterWaysOf(card);
      if (ways.size === 0) continue;
      await yieldToEventLoop();
      for (const policy of policies) {
        const used: Probe[] = [];
        const runs = runAllWays(card, policy, tweak, (way) => { const p = probe(card, way); used.push(p); return p; }, ways);
        if (each) runs.forEach((r, i) => each(card, r.way, r.outcome, used[i]!));
      }
    }
  };

  describe(`NC・アタック・撃破・ターンの終わりにも通す見張り（${part + 1}/${parts}）`, () => {
    it("場を離れたユニットに「このターン」の印・場だけの値が残らない", async () => {
      const tally: OffFieldTally = { leaves: new Map(), problems: [] };
      await later(markField, (card, way) => offFieldMarksProbe(tally, `${card.id} ${card.name}［${way}］`));
      expect([...tally.leaves.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(400 / parts);
      expect(tally.problems).toEqual([]);
    }, TIMEOUT);

    it("「その場に留まる」効果を、どの離れ方でも選べる", async () => {
      const tally: StayTally = { stays: 0, hits: [] };
      for (const board of STAY_BOARDS) await later(board.tweak, (card, way) => stayProbe(card, `${board.name}・${way}`, board, tally));
      expect(tally.stays).toBeGreaterThan(200 / parts);
      expect([...new Set(tally.hits)]).toEqual([]);
    }, TIMEOUT);

    it("「その場に留まる」効果を、選ぶ条件に合わせたユニットでも選べる（全部のきっかけ）", async () => {
      const tally: StayTally = { stays: 0, hits: [] };
      const removing = cardsOfPart(part, parts, allCards.filter((d) => REMOVES.test((d.text ?? "").normalize("NFKC"))));
      for (const [i, shape] of JOKER_SHAPES.entries()) {
        const board = jokerBoard(shape, i);
        for (const card of removing) {
          await yieldToEventLoop();
          const ways: Set<Way> = new Set([...laterWaysOf(card), "rush", "enter", "act", "op"] as Way[]);
          runAllWays(card, "last", board.tweak, (way) => stayProbe(card, `${board.name}・${way}`, board, tally), ways);
        }
      }
      expect(tally.stays).toBeGreaterThan(1000 / parts);
      expect([...new Set(tally.hits)]).toEqual([]);
    }, TIMEOUT);

    it("ミラーワールド・「相手に選ばれない」で候補が減っても止まらず、選べない敵軍ユニットは動かない", async () => {
      const hits = new Set<string>();
      const plain = new Map<string, boolean>();
      const zones = (s: GameState) => new Map([...s.players.player2.rush.map((c) => [c.instanceId, "rush"] as const), ...s.players.player2.battle.map((c) => [c.instanceId, "battle"] as const)]);
      await later(undefined, () => ({}), POLICIES, (card, way, r) => void plain.set(`${card.id}|${way}`, r.kind === "error"));
      for (const [name, tweak] of [["ミラーワールド", mirrorWorldBoard], ["選ばれない", untouchableBoard]] as const) {
        await later(tweak, () => ({}), POLICIES, (card, way, r) => {
          const at = `${card.id} ${card.name}［${way}］${name}`;
          if (r.kind === "error") {
            if (!plain.get(`${card.id}|${way}`)) hits.add(`${at}: ${r.why}`);
          } else if (name === "ミラーワールド" && r.start && r.state && way !== "attack" && !MIRROR_MOVES[card.id]) {
            const after = zones(r.state);
            const moved = [...zones(r.start)].filter(([id, z]) => after.get(id) !== z).map(([id]) => id);
            if (moved.length > 0) hits.add(`${at}: ${moved.join(",")} が動いた`);
          }
        });
      }
      expect([...hits]).toEqual([]);
    }, TIMEOUT);

    it("「選ばれない」敵軍のカード・ブレイカーは候補に入らない", async () => {
      const hits = new Set<string>();
      const choosing = cards.filter((d) => /選/.test(d.text ?? ""));
      for (const [board, tweak] of Object.entries(NOT_SELECTABLE_BOARDS)) await later(tweak, (card, way) => notSelectableProbe(board, hits, card, way), POLICIES, undefined, choosing);
      expect([...hits]).toEqual([]);
    }, TIMEOUT);

    it("コマンドゾーンを離れたカードにホールドの状態が残らない・タカカンの確認が消えない", async () => {
      const tally: CommandHoldTally = { moved: new Map(), problems: [] };
      await later(holdCommandUnits, (card, way) => commandHoldProbe(tally, `${card.id} ${card.name}［${way}］`));
      expect(tally.problems).toEqual([]);
      const missed: string[] = [];
      await later(withTakakan, () => takakanWatch(), POLICIES, (card, way, r, p) => {
        if (takakanMissed(r, p as TakakanWatch)) missed.push(`${card.id} ${card.name}［${way}］`);
      });
      expect(missed).toEqual([]);
    }, TIMEOUT);

    it("後ろで待つ選択が消えず、場から消えたカードを候補に残さない", async () => {
      const dropped: string[] = [];
      let waited = 0;
      await later(undefined, () => waitingChoiceProbe(), ["first", "decline"], (card, way, r, p) => {
        if (p.injected) waited += 1;
        if (waitingChoiceDropped(r, p)) dropped.push(`${card.id} ${card.name}［${way}］`);
      });
      const stale: string[] = [];
      const counts = { checked: 0 };
      await later(undefined, (card, way) => staleChoiceProbe(stale, `${card.id} ${card.name}［${way}］`, counts), ["first"]);
      expect(waited).toBeGreaterThan(150 / parts);
      expect(counts.checked).toBeGreaterThan(80 / parts);
      expect(dropped).toEqual([]);
      expect(stale).toEqual([]);
    }, TIMEOUT);
  });
}
