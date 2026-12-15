/**
 * カード別スペック: XG6-059〜XG6-065（クロスギャザー ザ・ギガンティックタイタン 仮面ライダーオーズ・タカトラーター〜サブマシーン）
 *
 * 出典（優先順、docs/rules/README.md §1.2）:
 *  1. docs/rules/08-errata.md（本範囲のエラッタなし）。grnrngr の公式FAQ（card_1〜9・card_plomo・rider_1〜4・rider.html）を「XG6-」とカード名で検索:
 *     本範囲のカードの項はない。atwiki に転載された公式 Q&A: XG6-060 Q1
 *  2. atwiki カードページ（docs/wiki/sources/atwiki/page-N-XG6-NNN.md。本範囲のライブ写し pages/N.txt はなし）
 *  3. docs/rules/*.md の一般ルール（R-ADD-01・R-KW-WING・R-KW-MORPH・R-STK）・atwiki のカード評価（コミュニティの記述）
 * 期待値は出典に従う。エンジンが誤っている箇所は it.fails（「既知の不具合: CARD-XG6-NNN …」）で残す。カタログの誤りは「カタログ」と書く。
 * レアリティは atwiki の「ノーマル／レア／スーパーレア」を N／R／SR として照合する。
 */
import { describe, expect, it } from "vitest";
import {
  DEFS,
  act,
  attackTargets,
  beltUsed,
  bpOf,
  canEndPhase,
  canEnter,
  canSkip,
  canStartRush,
  choiceIds,
  destroyedInEnemyBattle,
  enemyTurn,
  entered,
  expectCatalogText,
  expectChoiceFrom,
  expectOpStats,
  expectRarityIn,
  expectRushCondition,
  expectUnit,
  inst,
  legal,
  ncEnter,
  morphTest,
  mount,
  p1Battle,
  pick,
  powerCards,
  released,
  releasedCat,
  resolveAll,
  rushBoard,
  rushFromHand,
  spOf,
  st,
  sUnit,
  toTurnEnd,
  wingTests,
  zoneOf,
  deckCards,
} from "./XG6-045-065.helpers";
import { held as heldRs1, playOp as playOpRs1, powerCards as powerCardsRs1, specState as specStateRs1 } from "./RS1-001-023.helpers";
import { ncEnter as ncEnterRs7, powerCards as powerCardsRs7 } from "./RS7-453-473.helpers";
import { formatGameLog } from "../log/formatLog";
import * as R4 from "./RS4-179-200.helpers";
import * as X1 from "./XG1-021-040.helpers";
import { afterCommandCardsLeft } from "../rules/commandLeaveRefill";
import type { GameState, PlayerId } from "../types/game";
import { countAvailablePower } from "../core/power";
import { commandCategoriesOf } from "../core/catalog";
import { redactNewLogLines } from "../view/viewFor";

const ETL = sUnit("SPEC-ETL", { category: "ET", bp: 10000, size: "L" });
const WBL = sUnit("SPEC-WBL", { category: "WB", bp: 10000, size: "L" });
const S3K = sUnit("SPEC-S3K", { bp: 3000 });
const E9K = sUnit("SPEC-E9K", { bp: 9000 });
const E8K = sUnit("SPEC-E8K", { bp: 8000, size: "M" });
const MECHA3 = sUnit("SPEC-MECHA3", { category: "ET", bp: 1000, powerCost: 3, features: ["メカ"] });
const MECHA5 = sUnit("SPEC-MECHA5", { category: "ET", bp: 1000, powerCost: 5, features: ["メカ"] });
const PLAIN3 = sUnit("SPEC-PLAIN3", { category: "ET", bp: 1000, powerCost: 3 });
const C1 = sUnit("SPEC-C1", { category: "DA", bp: 1000, powerCost: 1 });
const C8 = sUnit("SPEC-C8", { category: "DA", bp: 1000, powerCost: 8 });
const EXTRA = [ETL, WBL, S3K, E9K, E8K, MECHA3, MECHA5, PLAIN3, C1, C8];

// ===========================================================================
describe("XG6-059 仮面ライダーオーズ・タカトラーター", () => {
  const TEXT = "※モーフ ※ウイング ※これは毎ターン、可能ならバトルエリア に出る。 ※これはBP3000以上のユニットにアタックされない。";
  const PAGE = "atwiki/page-2296";

  it(`XG6-059: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-059", TEXT);
    expectUnit("XG6-059", { name: "仮面ライダーオーズ・タカトラーター", category: "WB", size: "S", bp: 1000, sp: "1/2", powerCost: 2, features: ["仮面ライダー", "男", "オーズドライバー"] });
    expectRushCondition("XG6-059", undefined);
    expectRarityIn("XG6-059", ["N"]);
  });

  morphTest("XG6-059", "XG6-058", "XG6-036", PAGE);
  wingTests("XG6-059", PAGE);

  it(`XG6-059: ※ 毎ターン、可能ならバトルエリアに出る（出さずにバトルフェイズを終えられない）（出典: ${PAGE}「これは毎ターン、可能ならバトルエリアに出る」）`, () => {
    expect(canEndPhase(p1Battle({ rush: [inst("XG6-059", "t")] }, {}, EXTRA))).toBe(false);
  });

  it(`XG6-059: ※ BP3000 以上のユニット（サイズを問わない）にアタックされない。BP1000 のユニットにはアタックされる（出典: ${PAGE}「これはBP3000以上のユニットにアタックされない」）`, () => {
    const s = enemyTurn({ battle: [inst("XG6-059", "t")] }, { battle: [inst("SPEC-S3K", "s3"), inst("SPEC-WBL", "l"), inst("TST-UNIT-0", "s1")] }, EXTRA);
    expect(attackTargets(s, "SPEC-S3K:s3", "player2")).not.toContain("XG6-059:t");
    expect(attackTargets(s, "SPEC-WBL:l", "player2")).not.toContain("XG6-059:t");
    expect(attackTargets(s, "TST-UNIT-0:s1", "player2")).toContain("XG6-059:t");
  });
});

// ===========================================================================
describe("XG6-060 タカカン", () => {
  const TEXT = "※これが自軍コマンドゾーンに置かれたとき、これを手札に加えてもよい。 ◎コマンドを１つ選び、カテゴリを１つ宣言する。そうしたとき、このターン、宣言したカテゴリを選んだコマンドに追加する。";
  const PAGE = "atwiki/page-2301";

  it(`XG6-060: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-060", TEXT);
    expectOpStats("XG6-060", { name: "タカカン", category: "ET", powerCost: 1 });
    expectRarityIn("XG6-060", ["N"]);
  });

  it(`XG6-060: カタログの特徴が出典と一致（特徴「カンドロイド」）（出典: ${PAGE}「特徴：カンドロイド」）`, () => {
    expect(DEFS["XG6-060"]?.features ?? []).toEqual(["カンドロイド"]);
  });

  it(
    `XG6-060: ※ チャージフェイズに自軍コマンドゾーンに置いたとき、手札に加えるかを選べる（任意）（出典: ${PAGE}「これが自軍コマンドゾーンに置かれたとき、これを手札に加えてもよい」・カード評価「ライドベンダーからサーチすると、そのまま手札に回収できる」）`,
    () => {
      const s = act(st({ phase: "charge", player1: { hand: [inst("XG6-060", "tk")], deck: deckCards(3) } }, EXTRA), { type: "charge_command", playerId: "player1", instanceId: "XG6-060:tk" });
      expectChoiceFrom(s, "player1", "XG6-060");
      expect(canSkip(s)).toBe(true);
    },
  );

  it(
    `XG6-060: ◎ コマンドを1つ（自軍・敵軍）選んでカテゴリを1つ宣言すると、このターン、そのコマンドにそのカテゴリが追加される（出典: ${PAGE}「コマンドを１つ選び、カテゴリを１つ宣言する。そうしたとき、このターン、宣言したカテゴリを選んだコマンドに追加する」・カード評価「敵軍コマンドに追加して一時的なパワー加速」）`,
    () => {
      const s = beltUsed("XG6-060", "ET", 1, { command: [released("TST-OP-MA", "m")] }, { command: [released("TST-OP", "e")] }, EXTRA);
      expectChoiceFrom(s, "player1", "XG6-060");
      expect(choiceIds(s)).toEqual(expect.arrayContaining(["TST-OP-MA:m", "TST-OP:e"]));
    },
  );

  // 2026-12-02 報告「CPUがタカカンの効果で何をしたかわからない」: ログが「効果を解決」だけで、選んだコマンドも宣言したカテゴリも出なかった。
  it("XG6-060: ◎ ログに選んだコマンド（持ち主つき）と宣言したカテゴリが1行で出る。相手側の表示（対人戦の伏せ字のあと）にも出る", () => {
    const s0 = beltUsed("XG6-060", "ET", 1, { command: [released("TST-OP-MA", "m")] }, { command: [released("TST-OP", "e")] }, EXTRA);
    const s = pick(pick(s0, "TST-OP:e"), "WB");
    const labels = { player1: "相手", player2: "あなた" } as const;
    const redacted = redactNewLogLines(s0, s, "player2");
    const lines = redacted.map((l) => formatGameLog(l, s.definitions, labels)).filter((l) => l.includes("タカカン") && !l.endsWith("を使用"));
    const name = s.definitions["TST-OP"]!.name;
    // コマンドを選んだ行は出さず（""）、1行にまとめて書く（エンジンのログの行の数は変えない）。
    expect(lines).toEqual([`相手の「タカカン」の効果 → あなたのコマンド「${name}」にカテゴリ「WB」を追加（このターン）`]);
    expect(redacted).toHaveLength(2);
  });

  // 2026-12-09 報告「タカカンで相手コマンドをマルチカテゴリにしてもパワー増加なし」（share zw6HQXoX）。
  // atwiki/page-1581 XG1-033 Q1「効果でカテゴリが追加されたコマンドも、相手のパワーとして扱われます」。
  it("XG6-060: ◎ 敵軍コマンドにカテゴリを追加してマルチカテゴリにすると、このターン自分のパワーが1増え、ログにも出る", () => {
    const s0 = beltUsed("XG6-060", "ET", 1, { command: [released("TST-OP-MA", "m")] }, { command: [released("TST-OP", "e")] }, EXTRA);
    const before = countAvailablePower(s0, "player1");
    const s = pick(pick(s0, "TST-OP:e"), "MA");
    expect(countAvailablePower(s, "player1")).toBe(before + 1);
    expect(countAvailablePower(s, "player2")).toBe(countAvailablePower(s0, "player2"));
    const name = s.definitions["TST-OP"]!.name;
    const mine = s.log.slice(s0.log.length).map((l) => formatGameLog(l, s.definitions, { player1: "あなた", player2: "相手" })).filter((l) => l.includes("カテゴリ「MA」"));
    expect(mine).toEqual([`あなたの「タカカン」の効果 → 相手のコマンド「${name}」にカテゴリ「MA」を追加（このターン）。マルチカテゴリになり、あなたのパワー+1（このターン）`]);
  });

  // 2026-12-09 報告「タカカンで相手のコマンド1つをマルチにしたのに、自分のパワーが2増えた」（share HfURhrvp。敵軍コマンドに RS-049 が2枚）。
  // 追加したカテゴリを cardId で記録していたので、同じカードのもう1枚もマルチカテゴリになっていた。選んだ1枚（instanceId）だけに足す。
  it("XG6-060: ◎ 同じカードのコマンドが2枚あっても、カテゴリが追加されるのは選んだ1枚だけ（パワー+1、ログも+1）", () => {
    const s0 = beltUsed("XG6-060", "ET", 1, { command: [released("TST-OP-MA", "m")] }, { command: [released("TST-OP", "e1"), released("TST-OP", "e2")] }, EXTRA);
    const before = countAvailablePower(s0, "player1");
    const s = pick(pick(s0, "TST-OP:e1"), "DA");
    expect(countAvailablePower(s, "player1")).toBe(before + 1);
    const lines = s.log.slice(s0.log.length).map((l) => formatGameLog(l, s.definitions, { player1: "あなた", player2: "相手" })).filter((l) => l.includes("カテゴリ「DA」"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("あなたのパワー+1（このターン）");
    // 選んでいない方は DA を持たない（「DA を持つコマンド」を数える効果も1つだけ）。
    const [e1, e2] = s.players.player2.command;
    expect(commandCategoriesOf(s, "player2", e1!)).toEqual(["WB", "DA"]);
    expect(commandCategoriesOf(s, "player2", e2!)).toEqual(["WB"]);
  });
});

// ===========================================================================
// タカカン※の横展開（2026-12-11 の報告: XG7-037 カイザファイズ【紅と金】でタカカンを置いて回収すると、2回目が出なかった）。
// タカカンを効果で置くほかのカードとの組み合わせ。全カードの一括の確認は sweep/takakanArrivalAllCards.test.ts。
describe("XG6-060 タカカン — ほかのカードで置かれたとき", () => {
  const PAGE = "atwiki/page-2291";
  const takakanChoice = (s: GameState, playerId: PlayerId, instanceId: string) =>
    s.pendingEffectChoice?.effectId === "xg6060_to_hand" && s.pendingEffectChoice.playerId === playerId && s.pendingEffectChoice.sourceInstanceId === instanceId;

  it(
    `RS-238 → XG6-060: 敵軍ターン中に【プロジェットカノン】で捨札のタカカンを置き、※で手札に加えると、コマンドゾーンを離れたので【プロジェットカノン】でもう1枚置ける（出典: ${PAGE}・grnrngr/faq-card-4 RS-238 Q2「手札に戻る」でも発動）`,
    () => {
      let s = enemyTurn({ rush: [inst("RS-238", "gf")], discard: [inst("XG6-060", "tk"), inst("TST-OP", "x")], command: [released("TST-OP", "c1")] }, {}, EXTRA);
      s = afterCommandCardsLeft(s, "player1", 1);
      s = pick(s, "XG6-060:tk");
      expect(takakanChoice(s, "player1", "XG6-060:tk")).toBe(true);
      s = act(s, { type: "confirm_effect_choice", playerId: "player1" });
      expect(zoneOf(s, "player1", "XG6-060:tk")).toBe("hand");
      expect(s.pendingEffectChoice?.effectId).toBe("command_leave_refill_from_discard");
      expect(choiceIds(s)).toEqual(["TST-OP:x"]);
      s = pick(s, "TST-OP:x");
      expect(zoneOf(s, "player1", "TST-OP:x")).toBe("command");
      expect(s.pendingEffectChoice).toBeUndefined();
      expect(s.activePlayer).toBe("player2");
    },
  );

  it("RS-238 → XG6-060: 自軍ターン中は【プロジェットカノン】は発動しない（タカカンを手札に加えても選択は開かない）", () => {
    let s = rushBoard({ rush: [inst("RS-238", "gf"), inst("XG6-061", "rv")], discard: [inst("TST-OP", "x")], deck: [inst("XG6-060", "tk"), ...deckCards(2)] }, {}, EXTRA);
    s = act(s, legal(s).find((x) => x.playerId === "player1" && JSON.stringify(x).includes("XG6-061:rv"))!);
    s = pick(s, "XG6-060:tk");
    s = act(s, { type: "confirm_effect_choice", playerId: "player1" });
    expect(zoneOf(s, "player1", "XG6-060:tk")).toBe("hand");
    expect(s.pendingEffectChoice).toBeUndefined();
  });

  /** RS-193【フラワーカーニバル】を2番目で成立させて、自軍（player1）のターンを終えるところまで進める。 */
  const flowerCarnivalEnd = (p2: Partial<GameState["players"]["player2"]>) => {
    let s = st({ turn: 3, player1: { rush: [...R4.fillers(1), inst("RS-193", "p")], deck: deckCards(5) }, player2: { deck: deckCards(5, "e"), ...p2 } }, EXTRA);
    s = R4.lineUp(s, R4.fillers(1).map((c) => c.instanceId));
    s = R4.enter(s, "RS-193:p");
    s = act(s, { type: "pass_battle_entry", playerId: "player1" });
    return act(s, { type: "end_phase", playerId: "player1" });
  };

  it(
    `RS-193 → XG6-060: 【フラワーカーニバル】で相手がタカカンをコマンドゾーンに置くと、ターンが渡る前に相手が※で手札に加えるかを選べ、その後に相手のターンになる（出典: ${PAGE}「これが自軍コマンドゾーンに置かれたとき、これを手札に加えてもよい」・atwiki/page-395）`,
    () => {
      let s = flowerCarnivalEnd({ command: [released("XG6-060", "tk"), released("TST-OP", "er")] });
      expect(s.pendingEffectChoice?.effectId).toBe("furawakanibaru_hand_to_command");
      s = act(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: "XG6-060:tk" });
      s = R4.declineEffect(s, "player2");
      expect(takakanChoice(s, "player2", "XG6-060:tk")).toBe(true);
      expect(s.phase).toBe("end");
      expect(s.turn).toBe(3);
      s = act(s, { type: "confirm_effect_choice", playerId: "player2" });
      expect(zoneOf(s, "player2", "XG6-060:tk")).toBe("hand");
      // ターンは相手（player2）に渡る（自軍が続けて動けない）。
      expect(s.turn).toBe(4);
      expect(legal(s).every((a) => a.playerId === "player2")).toBe(true);
      expect(legal(s).length).toBeGreaterThan(0);
    },
  );

  it("RS-193 → XG6-060: タカカンを置いてコマンドゾーンが5枚になっても、※の確認は消えない（手札に加えなければそのまま相手のターンになる）", () => {
    let s = flowerCarnivalEnd({ command: [R4.held("TST-OP", "h1"), R4.held("TST-OP", "h2"), R4.held("TST-OP", "h3"), R4.held("TST-OP", "h4"), released("XG6-060", "tk")] });
    s = act(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: "XG6-060:tk" });
    expect(s.players.player2.command).toHaveLength(5);
    expect(takakanChoice(s, "player2", "XG6-060:tk")).toBe(true);
    s = act(s, { type: "skip_effect_choice", playerId: "player2" });
    expect(zoneOf(s, "player2", "XG6-060:tk")).toBe("command");
    expect(s.turn).toBe(4);
    expect(legal(s).every((a) => a.playerId === "player2")).toBe(true);
  });

  it(`XG1-022 → XG6-060: 敵軍捨札のタカカンを持ち主（相手）のコマンドゾーンに置くと、※の確認は持ち主に開く（出典: ${PAGE}・atwiki/page-1575）`, () => {
    let s = X1.ncAt("XG1-022:pt", 2, {}, { command: X1.fullCommand(3), discard: [inst("XG6-060", "tk")] }, EXTRA);
    s = pick(s, "XG6-060:tk");
    expect(zoneOf(s, "player2", "XG6-060:tk")).toBe("command");
    expect(takakanChoice(s, "player2", "XG6-060:tk")).toBe(true);
    s = act(s, { type: "confirm_effect_choice", playerId: "player2" });
    expect(zoneOf(s, "player2", "XG6-060:tk")).toBe("hand");
    expect(s.activePlayer).toBe("player1");
  });

  it("XG6-049 → XG6-060: 【オルフェノクの帝王】で手札のタカカンを置くと、続きの敵軍ユニットの選択は置いたタカカンの必要パワー（1）で選び、その後に※の確認が開く", () => {
    let s = ncEnter("XG6-049:o", 0, { hand: [inst("XG6-060", "tk")] }, { battle: [inst("TST-UNIT-0", "e0"), inst("TST-UNIT-7", "big")] }, EXTRA);
    s = pick(s, "XG6-060:tk");
    expect(choiceIds(s)).toEqual(["TST-UNIT-0:e0"]);
    s = resolveAll(s);
    expect(zoneOf(s, "player2", "TST-UNIT-0:e0")).toBe("command");
  });
});

// ===========================================================================
describe("XG6-061 ライドベンダー", () => {
  const TEXT =
    "※これにライドしているユニットはBP+1000される。 【ベンダーモード】自軍ラッシュフェイズ中、このビークルを捨札にして次の効果を発動できる→自軍山札を見てオペレーションカードを1枚選び、自軍コマンドゾーンにホールド状態で置く（置けなければ自軍コマンドを1つ選び、捨札にしてから置く）。その後、山札をシャッフルする。";
  const PAGE = "atwiki/page-2289";

  it(`XG6-061: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-061", TEXT);
    const d = DEFS["XG6-061"]!;
    expect({ name: d.name, type: d.type, category: d.category, size: d.size, powerCost: d.powerCost, features: d.features }).toEqual({
      name: "ライドベンダー",
      type: "vehicle",
      category: "ET",
      size: "S",
      powerCost: 2,
      features: ["メカ", "車両"],
    });
    expectRushCondition("XG6-061", undefined);
    expectRarityIn("XG6-061", ["N"]);
  });

  it(`XG6-061: ※ これにライドしているユニット（XG6-054 スカル BP1000）は BP+1000（出典: ${PAGE}「これにライドしているユニットはBP+1000される」）`, () => {
    const s = mount(p1Battle({ rush: [inst("XG6-054", "sk"), inst("XG6-061", "rv")] }, {}, EXTRA), "XG6-054:sk", "XG6-061:rv");
    expect(bpOf(s, "player1", "XG6-054:sk")).toBe(2000);
  });

  it(
    `XG6-061: 【ベンダーモード】自軍ラッシュフェイズ中、このビークルを捨札にして、山札のオペレーションカードを1枚選び自軍コマンドゾーンにホールド状態で置ける（出典: ${PAGE}「このビークルを捨札にして次の効果を発動できる→自軍山札を見てオペレーションカードを1枚選び、自軍コマンドゾーンにホールド状態で置く」）`,
    () => {
      const s = rushBoard({ rush: [inst("XG6-061", "rv")], deck: [inst("TST-UNIT-0", "u"), inst("XG6-060", "op"), ...deckCards(2)] }, {}, EXTRA);
      const a = legal(s).find((x) => x.playerId === "player1" && JSON.stringify(x).includes("XG6-061:rv"));
      expect(a).toBeDefined();
    },
  );

  // X の不具合報告（2026-12-09）「タカカンをライドベンダーでコマンドに置いても手札に戻らない」: チャージ以外で置いたとき、
  // XG6-060 タカカンの※（自軍コマンドゾーンに置かれたとき手札に加えてもよい）が開いていなかった。
  it(
    `XG6-061 → XG6-060: ライドベンダーで山札のタカカンをコマンドゾーンに置くと、タカカンの※で手札に加えるかを選べる（出典: ${PAGE}、atwiki/page-2301 カード評価「ライドベンダーからサーチすると、そのまま手札に回収できる」）`,
    () => {
      let s = rushBoard({ rush: [inst("XG6-061", "rv")], deck: [inst("TST-UNIT-0", "u"), inst("XG6-060", "op"), ...deckCards(2)] }, {}, EXTRA);
      s = act(s, legal(s).find((x) => x.playerId === "player1" && JSON.stringify(x).includes("XG6-061:rv"))!);
      s = pick(s, "XG6-060:op");
      expect(zoneOf(s, "player1", "XG6-060:op")).toBe("command");
      expectChoiceFrom(s, "player1", "XG6-060");
      expect(canSkip(s)).toBe(true);
      const added = act(s, { type: "confirm_effect_choice", playerId: "player1" });
      expect(zoneOf(added, "player1", "XG6-060:op")).toBe("hand");
      const kept = act(s, { type: "skip_effect_choice", playerId: "player1" });
      expect(zoneOf(kept, "player1", "XG6-060:op")).toBe("command");
    },
  );
});

// ===========================================================================
describe("XG6-062 戦闘ワンセブン", () => {
  const TEXT =
    "※これがユニットでなくなったとき、自軍捨札から「要塞ワンセブン」のカードを１枚選び、自軍ラッシュエリアに出す。 【グラビトン攻撃】これが自軍エリアにある間、自分がターンを終えるとき、このユニットのBP以下のBPを持つ敵軍ユニットを１体選び撃破してもよい。そうしたとき、このユニットを捨札にする。";
  const PAGE = "atwiki/page-2311";

  it(`XG6-062: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-062", TEXT);
    expectUnit("XG6-062", { name: "戦闘ワンセブン", category: "ET", size: "L", bp: 8000, sp: 1, powerCost: "5+", features: ["メカ", "人型"] });
    expectRushCondition("XG6-062", "discard_named_unit", "自軍「要塞ワンセブン」１体を捨札にする");
    expectRarityIn("XG6-062", ["SR"]);
  });

  it(`XG6-062: 追加条件 — 自軍「要塞ワンセブン」1体を捨札にしてラッシュできる。いなければラッシュできない（出典: ${PAGE}「自軍「要塞ワンセブン」１体を捨札にする」）`, () => {
    const mk = (rush: ReturnType<typeof inst>[]) => rushBoard({ hand: [inst("XG6-062", "s")], rush, command: releasedCat("ET", 1), power: powerCards(5) }, {}, EXTRA);
    const r = rushFromHand(mk([inst("XG6-064", "y")]), "player1", "XG6-062:s");
    expect(r.ok).toBe(true);
    expect(zoneOf(r.state, "player1", "XG6-064:y")).toBe("discard");
    expect(canStartRush(mk([]), "player1", "XG6-062:s")).toBe(false);
  });

  it(
    `XG6-062: ※ ユニットでなくなったとき（バトルで撃破）、自軍捨札の「要塞ワンセブン」を1枚選んで自軍ラッシュエリアに出す（出典: ${PAGE}「自軍捨札から「要塞ワンセブン」のカードを１枚選び、自軍ラッシュエリアに出す」・カード評価「素体の要塞ワンセブンが返って来る」）`,
    () => {
      const s = resolveAll(destroyedInEnemyBattle(inst("XG6-062", "s"), { discard: [inst("XG6-064", "y")] }, {}, EXTRA));
      expect(zoneOf(s, "player1", "XG6-064:y")).toBe("rush");
    },
  );

  it(
    `XG6-062: 【グラビトン攻撃】自分がターンを終えるとき、これの BP（8000）以下の BP の敵軍ユニット（エリア・サイズを問わない）を1体選んで撃破してよい。撃破したらこれを捨札にする（出典: ${PAGE}「このユニットのBP以下のBPを持つ敵軍ユニットを１体選び撃破してもよい。そうしたとき、このユニットを捨札にする」・カード評価「エリアを問わず」）`,
    () => {
      let s = toTurnEnd(p1Battle({ battle: [inst("XG6-062", "s")] }, { battle: [inst("SPEC-E9K", "big")], rush: [inst("SPEC-E8K", "m")] }, EXTRA), "XG6-062");
      expectChoiceFrom(s, "player1", "XG6-062");
      expect(choiceIds(s)).toEqual(["SPEC-E8K:m"]);
      expect(canSkip(s)).toBe(true);
      s = resolveAll(pick(s, "SPEC-E8K:m"));
      expect(zoneOf(s, "player2", "SPEC-E8K:m")).toBe("discard");
      expect(zoneOf(s, "player1", "XG6-062:s")).toBe("discard");
    },
  );

  // 2026-12-12 X の報告（#レンストアプリ改善）: グラビトン攻撃で戦闘ワンセブンが捨札になっても、要塞ワンセブンがラッシュエリアに戻らなかった。
  it(
    `XG6-062: 【グラビトン攻撃】でこれが捨札になったときも「ユニットでなくなったとき」で、自軍捨札の「要塞ワンセブン」を自軍ラッシュエリアに出す（出典: ${PAGE}「これがユニットでなくなったとき、自軍捨札から「要塞ワンセブン」のカードを１枚選び、自軍ラッシュエリアに出す」「そうしたとき、このユニットを捨札にする」・2026-12-12 X の報告）`,
    () => {
      let s = toTurnEnd(p1Battle({ battle: [inst("XG6-062", "s")], discard: [inst("XG6-064", "y")] }, { rush: [inst("SPEC-E8K", "m")] }, EXTRA), "XG6-062");
      expectChoiceFrom(s, "player1", "XG6-062");
      s = resolveAll(pick(s, "SPEC-E8K:m"));
      expect(zoneOf(s, "player2", "SPEC-E8K:m")).toBe("discard");
      expect(zoneOf(s, "player1", "XG6-062:s")).toBe("discard");
      expect(zoneOf(s, "player1", "XG6-064:y")).toBe("rush");
    },
  );

  // 2026-12-15 X の報告: 『戦闘ワンセブン』が除去された場合に※が発動していない。「ユニットで無くなるのはエリアを離れる時全てを指す」（ユーザー裁定）。
  const RUSH_S = sUnit("SPEC-S1", { category: "ET", bp: 1000 });

  it(
    `XG6-062: 相手の RS-136 ランドライオン【強襲】で持ち主のコマンドゾーンに置かれたときも「ユニットでなくなったとき」で、要塞ワンセブンを自軍ラッシュエリアに出す（出典: ${PAGE}「これがユニットでなくなったとき」・2026-12-15 X の報告・ユーザー裁定「ユニットで無くなるのはエリアを離れる時全てを指す」）`,
    () => {
      const b = rushBoard(
        { hand: [inst("RS-136", "ll")], rush: [inst("SPEC-S1", "x")], command: releasedCat("ET", 3), power: powerCards(8) },
        { battle: [inst("XG6-062", "s")], discard: [inst("XG6-064", "y")] },
        [...EXTRA, RUSH_S],
      );
      const r = rushFromHand(b, "player1", "RS-136:ll");
      expect(choiceIds(r.state)).toContain("XG6-062:s");
      let s = pick(r.state, "XG6-062:s");
      expect(zoneOf(s, "player2", "XG6-062:s")).toBe("command");
      expectChoiceFrom(s, "player2", "XG6-062");
      expect(choiceIds(s)).toEqual(["XG6-064:y"]);
      s = resolveAll(pick(s, "XG6-064:y"));
      expect(zoneOf(s, "player2", "XG6-064:y")).toBe("rush");
    },
  );

  it(
    `XG6-062: 相手の RS-007 ダイナマイトパワーで持ち主のコマンドゾーンにホールド状態で置かれたときも、要塞ワンセブンを自軍ラッシュエリアに出す（出典: ${PAGE}「これがユニットでなくなったとき」・ユーザー裁定 2026-12-15）`,
    () => {
      const s0 = specStateRs1(["RS-007"], {
        phase: "rush",
        player1: { hand: [inst("RS-007", "op")], power: powerCardsRs1(6), command: [heldRs1("TST-OP-ET", "c1")] },
        player2: { battle: [inst("XG6-062", "s")], discard: [inst("XG6-064", "y")] },
      } as never);
      let s = playOpRs1(s0, "RS-007:op", { targetInstanceId: "XG6-062:s" });
      expect(zoneOf(s, "player2", "XG6-062:s")).toBe("command");
      expectChoiceFrom(s, "player2", "XG6-062");
      s = resolveAll(pick(s, "XG6-064:y"));
      expect(zoneOf(s, "player2", "XG6-064:y")).toBe("rush");
    },
  );

  it(
    `XG6-062: 相手の RS-458 ニンジャホワイト【忍法折鶴之舞】で持ち主の手札に戻されたときも、要塞ワンセブンを自軍ラッシュエリアに出す（出典: ${PAGE}「これがユニットでなくなったとき」・ユーザー裁定 2026-12-15）`,
    () => {
      const s0 = ncEnterRs7("RS-458", 4, {}, { power: powerCardsRs7(2, "ep"), rush: [inst("XG6-062", "s")], discard: [inst("XG6-064", "y")], hand: [] });
      expect(choiceIds(s0)).toEqual(["XG6-062:s"]);
      let s = pick(s0, "XG6-062:s");
      expect(zoneOf(s, "player2", "XG6-062:s")).toBe("hand");
      expectChoiceFrom(s, "player2", "XG6-062");
      s = resolveAll(pick(s, "XG6-064:y"));
      expect(zoneOf(s, "player2", "XG6-064:y")).toBe("rush");
    },
  );

  it(
    `XG6-062: 要塞ワンセブンが捨札になければ、場を離れても何も開かない（出典: ${PAGE}「自軍捨札から「要塞ワンセブン」のカードを１枚選び」）`,
    () => {
      const s0 = ncEnterRs7("RS-458", 4, {}, { power: powerCardsRs7(2, "ep"), rush: [inst("XG6-062", "s")], hand: [] });
      const s = pick(s0, "XG6-062:s");
      expect(zoneOf(s, "player2", "XG6-062:s")).toBe("hand");
      expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG6-062");
    },
  );
});

// ===========================================================================
describe("XG6-063 ワンエイト", () => {
  const TEXT =
    "※これはDAを持つコマンドがないとき、アタックすることができない。 【全弾発射】自軍ターン中、これがバトルエリアに出たとき、自軍コマンドを2つホールドしてもよい。そうしたとき、このターン、これはSP1/5になり、ホールドしたコマンドの必要パワーの数字が1と8だったなら、SP1になる。";
  const PAGE = "atwiki/page-2353";

  it(`XG6-063: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-063", TEXT);
    expectUnit("XG6-063", { name: "ワンエイト", category: ["ET", "DA"], size: "L", bp: 8000, sp: "special", powerCost: 8, features: ["メカ", "人型"] });
    expectRushCondition("XG6-063", undefined);
    expectRarityIn("XG6-063", ["R"]);
  });

  it(
    `XG6-063: ※ DA を持つコマンド（両軍とも）がないとき、アタックできない（出典: ${PAGE}「これはDAを持つコマンドがないとき、アタックすることができない」）`,
    () => {
      const s = p1Battle({ battle: [inst("XG6-063", "w")], command: [released("TST-OP", "c")] }, { battle: [inst("TST-UNIT-0", "x")], command: [released("TST-OP-ET", "ec")] }, EXTRA);
      expect(attackTargets(s, "XG6-063:w")).toEqual([]);
    },
  );

  it(`XG6-063: ※ DA を持つ自軍コマンドがあればアタックできる（出典: ${PAGE}）`, () => {
    const s = p1Battle({ battle: [inst("XG6-063", "w")], command: [released("TST-OP-DA", "c")] }, { battle: [inst("TST-UNIT-0", "x")] }, EXTRA);
    expect(attackTargets(s, "XG6-063:w")).toContain("TST-UNIT-0:x");
  });

  it(`XG6-063: SP は「！」— 【全弾発射】を使わなければ SP を持たない（出典: ${PAGE}「SP：！」）`, () => {
    expect(spOf(p1Battle({ battle: [inst("XG6-063", "w")] }, {}, EXTRA), "player1", "XG6-063:w")).toBe(0);
  });

  it(
    `XG6-063: 【全弾発射】出たとき、自軍コマンドを2つホールドできる（任意）。必要パワーの数字が1と8のコマンドなら、このターン SP1（1番目でもストライクできる）（出典: ${PAGE}「自軍コマンドを2つホールドしてもよい…ホールドしたコマンドの必要パワーの数字が1と8だったなら、SP1になる」）`,
    () => {
      let s = entered("XG6-063:w", { command: [released("SPEC-C1", "c1"), released("SPEC-C8", "c8"), released("TST-OP-DA", "c3")] }, {}, EXTRA);
      expectChoiceFrom(s, "player1", "XG6-063");
      expect(canSkip(s)).toBe(true);
      s = resolveAll(pick(pick(s, "SPEC-C1:c1"), "SPEC-C8:c8"));
      expect(spOf(s, "player1", "XG6-063:w")).toBe(1);
    },
  );
});

// ===========================================================================
describe("XG6-064 要塞ワンセブン", () => {
  const TEXT =
    "※ウイング ※これはバトルエリアに出られない。 【要塞能力】これが自軍エリアにある間、自軍ラッシュフェイズごとに1度だけ、自分の手札を1枚捨札にしてもよい。そうしたとき、捨札にしたカードの必要パワーの数字以下の必要パワーの数字を持ち、特徴「メカ」を持つカードを自軍捨札から1枚選び手札に加える。";
  const PAGE = "atwiki/page-2333";

  it(`XG6-064: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-064", TEXT);
    expectUnit("XG6-064", { name: "要塞ワンセブン", category: "ET", size: "L", bp: 5000, sp: undefined, powerCost: 5, features: ["メカ", "母艦"] });
    expectRushCondition("XG6-064", undefined);
    expectRarityIn("XG6-064", ["R"]);
  });

  wingTests("XG6-064", PAGE);

  it(`XG6-064: ※ バトルエリアに出られない（コマンドがあっても）（出典: ${PAGE}「これはバトルエリアに出られない」）`, () => {
    expect(canEnter(p1Battle({ rush: [inst("XG6-064", "y")], command: [released("TST-OP-ET", "c")] }, {}, EXTRA), "XG6-064:y")).toBe(false);
  });

  it(
    `XG6-064: 【要塞能力】自軍ラッシュフェイズに、手札を1枚捨札にして、その必要パワーの数字（3）以下で特徴「メカ」を持つカードを自軍捨札から1枚手札に加えられる（出典: ${PAGE}「自分の手札を1枚捨札にしてもよい。そうしたとき…特徴「メカ」を持つカードを自軍捨札から1枚選び手札に加える」）`,
    () => {
      const s = rushBoard({ rush: [inst("XG6-064", "y")], hand: [inst("SPEC-PLAIN3", "h")], discard: [inst("SPEC-MECHA3", "m3"), inst("SPEC-MECHA5", "m5")] }, {}, EXTRA);
      const a = legal(s).find((x) => x.playerId === "player1" && JSON.stringify(x).includes("XG6-064:y"));
      expect(a).toBeDefined();
    },
  );
});

// ===========================================================================
describe("XG6-065 サブマシーン", () => {
  const TEXT = "※ウイング 【友情の証】これは自軍Lユニットがあれば、敵軍ユニットにアタックされない。また、このユニットと隣り合うETを持つLユニットはBP+1000される。";
  const PAGE = "atwiki/page-2299";

  it(`XG6-065: カタログ本文・スペックが出典と一致（出典: ${PAGE}）`, () => {
    expectCatalogText("XG6-065", TEXT);
    expectUnit("XG6-065", { name: "サブマシーン", category: "ET", size: "S", bp: 1000, sp: undefined, powerCost: 3, features: ["メカ", "車両", "航空機"] });
    expectRushCondition("XG6-065", undefined);
    expectRarityIn("XG6-065", ["N"]);
  });

  wingTests("XG6-065", PAGE);

  it(
    `XG6-065: 【友情の証】自軍 L ユニット（ラッシュエリアでもよい）があれば、敵軍ユニットにアタックされない（出典: ${PAGE}「これは自軍Lユニットがあれば、敵軍ユニットにアタックされない」）`,
    () => {
      const s = enemyTurn({ battle: [inst("XG6-065", "sm")], rush: [inst("SPEC-ETL", "l")] }, { battle: [inst("TST-UNIT-0", "x")] }, EXTRA);
      expect(attackTargets(s, "TST-UNIT-0:x", "player2")).not.toContain("XG6-065:sm");
    },
  );

  it(`XG6-065: 【友情の証】自軍 L ユニットがなければアタックされる（出典: ${PAGE}「自軍Lユニットがあれば」）`, () => {
    const s = enemyTurn({ battle: [inst("XG6-065", "sm")] }, { battle: [inst("TST-UNIT-0", "x")] }, EXTRA);
    expect(attackTargets(s, "TST-UNIT-0:x", "player2")).toContain("XG6-065:sm");
  });

  it(
    `XG6-065: 【友情の証】これと隣り合う（左右の）ET を持つ L ユニットは BP+1000。隣り合わない L ユニット・ET を持たない L ユニットは変わらない（出典: ${PAGE}「このユニットと隣り合うETを持つLユニットはBP+1000される」・カード評価「これ1つで2体まで強化できる」）`,
    () => {
      const s = p1Battle({ battle: [inst("SPEC-ETL", "l1"), inst("XG6-065", "sm"), inst("SPEC-ETL", "l2"), inst("SPEC-ETL", "l3")] }, {}, EXTRA);
      expect(bpOf(s, "player1", "SPEC-ETL:l1")).toBe(11000);
      expect(bpOf(s, "player1", "SPEC-ETL:l2")).toBe(11000);
      expect(bpOf(s, "player1", "SPEC-ETL:l3")).toBe(10000);
      const t = p1Battle({ battle: [inst("SPEC-WBL", "w"), inst("XG6-065", "sm")] }, {}, EXTRA);
      expect(bpOf(t, "player1", "SPEC-WBL:w")).toBe(10000);
    },
  );
});
