/**
 * 「ウイングを持つ（持たない）」を見る全カードの効果が、効果で得たウイングも見るかを確かめる（2026-12-27 報告、XG4-031 ロケットブースターで
 * 宣言したカードが RS-605 異次元からの翼の対象にならない）。
 *
 * - 対象のカードは、本文の「※ウイング」（自分が持つキーワード）と効果名・カード名を除いて「ウイング」と書かれた全カード。
 *   新しいカードが増えて表にないと落ちる。
 * - 場のユニットを見る効果: ウイングの得かたごと（ロケットブースターを自分・相手が使った、RS-657 パトウイング、RS-623 ツバサマルに重ねた、
 *   XG4-065 マシンハードタービュラーにライドした、元から持つ）に試す。ウイングなし・別の名前の宣言・Lユニットになった同名のユニットでは持たない。
 * - 場にないカードを見る効果: 山札・捨札のカード。ロケットブースターだけが付ける。
 * 判定は rules/wingNow.ts。カードごとに cardHasKeyword(…, "wing") を書いていないことも見張る。
 * 全カード名・全Sユニットの宣言は sweep/rocketBoosterAllCards.test.ts。
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  act, attack, attackTargets, bpOf, canStartRush, choiceIds, deckCards, enter, held, inst, lastBattleBps, legal, ncEnter, passEntry, playOp, powerCards,
  releasedCat, resolveAll, rushFromHand, settle, spOf, st, sUnit, zoneOf,
} from "../cardSpec/RK1-001-021.helpers";
import { refsOf } from "../cardSpec/XG3-002-021.helpers";
import { rushKeepReaction } from "../cardSpec/XG3-022-041.helpers";
import { enterNow } from "../cardSpec/XG4-022-043.helpers";
import { rcRideOff } from "../cardSpec/RK4-064-084.helpers";
import { applyRocketBoosterDeclaredName } from "../rules/rocketBooster";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, real } from "./rushBoard";

type P = Partial<GameState["players"]["player1"]>;
const W = sUnit("SPEC-WG", { name: "翼の的", bp: 1000, sp: 1, powerCost: 1, category: "WB" } as never);
const W_AIR = sUnit("SPEC-WG-AIR", { name: "翼の的", bp: 1000, sp: 1, powerCost: 1, category: "WB", features: ["航空機"] } as never);
const W_PRINTED = sUnit("SPEC-WG-PRINTED", { name: "翼の的", bp: 1000, sp: 1, powerCost: 1, category: "WB", text: "※ウイング" } as never);
const PLAIN = sUnit("SPEC-WG-PLAIN", { name: "ただの的", bp: 1000, sp: 1, powerCost: 1, category: "WB" } as never);
const BIG = sUnit("SPEC-WG-BIG", { name: "大きい的", bp: 9000, sp: 1, powerCost: 1, category: "WB" } as never);
const MULTI_L = sUnit("SPEC-WG-ML", { name: "大きい二色", size: "L", bp: 9000, sp: 1, powerCost: 1, category: ["WB", "MA"] } as never);
const DEFS = [W, W_AIR, W_PRINTED, PLAIN, BIG, MULTI_L];

const board = (phase: GameState["phase"], active: PlayerId, p1: P, p2: P): GameState =>
  st({ phase, activePlayer: active, player1: { deck: deckCards(5), power: powerCards(8), ...p1 }, player2: { deck: deckCards(5, "e"), power: powerCards(8, "ep"), ...p2 } }, DEFS);

/** ウイングの得かた。unit は的のユニット、with は同じ軍の場に足すカード、grant は盤面に残す記録。 */
type Source = { 名前: string; ウイング: boolean; unit: () => CardInstance; with?: CardInstance[]; grant?: (s: GameState) => GameState; battleOnly?: boolean };
const t = (id = "SPEC-WG", extra: Partial<CardInstance> = {}): CardInstance => ({ ...inst(id, "t"), ...extra });
const declare = (by: PlayerId, name: string) => (s: GameState) => applyRocketBoosterDeclaredName(s, by, name);
const SOURCES: Source[] = [
  { 名前: "ウイングなし", ウイング: false, unit: () => t() },
  { 名前: "元から持つ", ウイング: true, unit: () => t("SPEC-WG-PRINTED") },
  { 名前: "ロケットブースター（player1 が宣言）", ウイング: true, unit: () => t(), grant: declare("player1", "翼の的") },
  { 名前: "ロケットブースター（player2 が宣言）", ウイング: true, unit: () => t(), grant: declare("player2", "翼の的") },
  { 名前: "ロケットブースターで別の名前", ウイング: false, unit: () => t(), grant: declare("player1", "ただの的") },
  { 名前: "RS-657 パトウイングの「航空機」", ウイング: true, unit: () => t("SPEC-WG-AIR"), with: [inst("RS-657", "aura")] },
  { 名前: "RS-623 ツバサマルに重ねた", ウイング: true, unit: () => t("SPEC-WG", { stackedCards: [inst("RS-623", "stack")] }) },
  { 名前: "XG4-065 にライドした", ウイング: true, unit: () => t("SPEC-WG", { mountedOnInstanceId: "XG4-065:veh" }), with: [inst("XG4-065", "veh")], battleOnly: true },
];
const LARGE: Source = { 名前: "ロケットブースター（Lユニットになった同名のユニット）", ウイング: false, unit: () => t("SPEC-WG", { sizeOverride: "L" }), grant: declare("player1", "翼の的") };

type FieldCase = {
  /** 的のユニットをウイング持ちとして扱ったか。u は的、put は的と一緒に置くカード、grant は記録。 */
  see: (u: CardInstance, put: CardInstance[], grant: (s: GameState) => GameState) => boolean;
  /** 的がラッシュエリアにいる盤面でしか試せない（ライドは試さない）。 */
  rushOnly?: boolean;
  /** 的が L ユニットだと別の理由で当てはまらない。 */
  sOnly?: boolean;
  /** RS-657 の「航空機」では、この効果のもう一方の条件が変わる。 */
  noAir?: boolean;
  /** 的が手札から出るので、重ねる・ライドは試せない。 */
  fromHand?: boolean;
};
const id = (u: CardInstance) => u.instanceId;

/** 場のユニットのウイングを見る全カード。 */
const FIELD: Record<string, FieldCase> = {
  "XG1-014": {
    rushOnly: true, sOnly: true,
    see: (u, put, grant) => {
      let s = grant(board("rush", "player1", { rush: [inst("XG1-014", "kr")], command: releasedCat("MA", 4) }, { rush: [{ ...u, commandHeld: true }, ...put] }));
      s = act(s, legal(s).find((a) => a.type === "activate_field_unit_ability" && a.unitInstanceId === "XG1-014:kr")!);
      s = resolveAll(s, [id(u)]);
      return s.players.player1.command.filter((c) => c.commandHeld).length === 4;
    },
  },
  "XG1-049": { see: (u, put, grant) => attackTargets(grant(board("battle", "player1", { battle: [...put, u] }, { battle: [inst("XG1-049", "d")] })), id(u)).length === 1 },
  "XG3-007": { see: (u, put, grant) => attackTargets(grant(board("battle", "player1", { battle: [...put, u] }, { battle: [held("XG3-007", "d")] })), id(u)).length === 1 },
  "XG4-013": {
    see: (u, put, grant) =>
      attackTargets(grant(board("battle", "player1", { battle: [...put, u] }, { battle: [inst("RK-058", "v"), { ...inst("XG4-013", "d"), mountedOnInstanceId: "RK-058:v" }] })), id(u)).includes("XG4-013:d"),
  },
  "XG4-040": {
    see: (u, put, grant) => {
      const parts = ["XG4-043", "XG4-045", "XG4-044", "XG4-041", "XG4-042"].map((p, i) => inst(p, `g${i}`));
      const r = rushFromHand(grant(board("rush", "player1", { hand: [inst("XG4-040", "gg")], rush: parts, command: [...releasedCat("WB", 1), ...releasedCat("MA", 1)] }, { battle: [...put, u, inst("SPEC-WG-PLAIN", "p")] })), "player1", "XG4-040:gg");
      if (r.state.pendingEffectChoice?.sourceCardId !== "XG4-040") throw new Error(`選択が開かない ${r.error}`);
      return !choiceIds(r.state).includes(id(u));
    },
  },
  "XG4-086": {
    sOnly: true,
    see: (u, put, grant) => {
      const s = settle(rcRideOff(grant(board("battle", "player1", { rush: [inst("XG4-086", "ix"), inst("RK-058", "bk")] }, { battle: [...put, u] })), "XG4-086:ix", "RK-058:bk"));
      return s.pendingEffectChoice?.sourceCardId === "XG4-086" && choiceIds(s).includes(id(u));
    },
  },
  "XG4-087": { sOnly: true, see: (u, put, grant) => bpOf(grant(board("battle", "player1", { battle: [inst("XG4-087", "sr")] }, { battle: [...put, u] })), "player2", id(u)) === bpOf(grant(board("battle", "player1", {}, { battle: [...put, u] })), "player2", id(u)) },
  "XG6-030": { see: (u, put, grant) => zoneOf(settle(attack(grant(board("battle", "player2", { battle: [inst("XG6-030", "n")], command: releasedCat("DA", 1) }, { battle: [...put, u] })), id(u), "XG6-030:n", "player2")), "player1", "XG6-030:n") === "discard" },
  "XG6-049": { see: (u, put, grant) => zoneOf(settle(attack(grant(board("battle", "player1", { battle: [inst("XG6-049", "o")] }, { battle: [...put, u] })), "XG6-049:o", id(u))), "player1", "XG6-049:o") === "discard" },
  "XG7-019": {
    rushOnly: true,
    see: (u, put, grant) => {
      let s = passEntry(resolveAll(ncEnter("XG7-019:gs", 0, { rush: [u, ...put] }, { battle: [inst("SPEC-WG-BIG", "e")] }, DEFS)));
      s = grant(s);
      const hold = legal(s).find((a) => a.type === "hold_for_wing" && a.instanceId === id(u));
      if (!hold) return false;
      const before = bpOf(s, "player1", id(u));
      return lastBattleBps(settle(attack(act(s, hold), id(u), "SPEC-WG-BIG:e")))?.attacker === before + 2000;
    },
  },
  "XG7-029": {
    see: (u, put, grant) => {
      const s = enter(grant(board("battle", "player1", { battle: [inst("XG7-029", "mm")], rush: [inst("SPEC-WG-ML", "l")] }, { battle: [...put, u, inst("SPEC-WG-PLAIN", "p")] })), "SPEC-WG-ML:l");
      if (s.pendingEffectChoice?.sourceCardId !== "XG7-029") throw new Error("選択が開かない");
      return !choiceIds(s).includes(id(u));
    },
  },
  "XG7-030": {
    see: (u, put, grant) => {
      const s = playOp(grant(board("rush", "player1", { hand: [inst("XG7-030", "op")], command: [...releasedCat("WB", 1), ...releasedCat("MA", 1)], battle: [...put, u] }, {})), "player1", "XG7-030:op").state;
      return s.pendingEffectChoice?.sourceCardId === "XG7-030" && choiceIds(s).includes(id(u));
    },
  },
  "RS-606": {
    see: (u, put, grant) => {
      const s = playOp(grant(board("rush", "player1", { hand: [inst("RS-606", "op")], command: releasedCat("MA", 1), battle: [...put, { ...u, commandHeld: true }] }, { battle: [inst("SPEC-WG-PLAIN", "p")] })), "player1", "RS-606:op").state;
      return s.pendingEffectChoice?.sourceCardId === "RS-606" && choiceIds(s).includes(id(u));
    },
  },
  "RS-619": { see: (u, put, grant) => attackTargets(grant(board("battle", "player2", { battle: [...put, u], rush: [inst("RS-619", "jm")] }, { battle: [inst("SPEC-WG-BIG", "a")] })), "SPEC-WG-BIG:a", "player2").includes(id(u)) === false },
  "RS-688": {
    see: (u, put, grant) => {
      const r = rushFromHand(grant(board("rush", "player1", { hand: [inst("RS-688", "g")], rush: [inst("RS-644", "gw")], command: releasedCat("WB", 1) }, { battle: [...put, u] })), "player1", "RS-688:g");
      const s = resolveAll(r.state);
      return [...s.players.player2.battle].some((c) => c.instanceId === id(u) && c.commandHeld);
    },
  },
  "XG3-088": {
    fromHand: true, sOnly: true,
    see: (u, put, grant) => {
      const s = rushKeepReaction(grant(board("rush", "player2", { hand: [inst("XG3-088", "bz")], command: releasedCat("DA", 1) }, { hand: [u], rush: put, command: releasedCat("WB", 1) })), "player2", id(u));
      return refsOf(s, "XG3-088:bz").length > 0;
    },
  },
  "RK-093": {
    see: (u, put, grant) => {
      const s = enterNow(grant(board("battle", "player1", { battle: [inst("SPEC-WG-PLAIN", "f1"), inst("SPEC-WG-PLAIN", "f2")], rush: [inst("RK-093", "km")] }, { battle: [...put, u] })), "RK-093:km");
      return s.pendingEffectChoice?.sourceCardId === "RK-093" && choiceIds(s).includes(id(u));
    },
  },
};

/** 場にないカードのウイングを見る全カード。cards は的のカード（同名の複数枚）、count はウイングを持つ枚数を数えた結果。 */
const cards = (cardId: string, n: number) => Array.from({ length: n }, (_, i) => inst(cardId, `w${i}`));
const OFF_FIELD: Record<string, (cardId: string, grant: (s: GameState) => GameState) => boolean> = {
  "RS-605": (cardId, grant) => {
    const s = playOp(grant(board("rush", "player1", { hand: [inst("RS-605", "op")], command: releasedCat("OT", 1), deck: cards(cardId, 1) }, {})), "player1", "RS-605:op").state;
    return s.pendingEffectChoice?.effectId === "rs605_wing_from_deck" && choiceIds(s).includes(`${cardId}:w0`);
  },
  "RS-617": (cardId, grant) => spOf(grant(board("battle", "player1", { battle: [inst("RS-617", "gi")], discard: cards(cardId, 5) }, {})), "player1", "RS-617:gi") === 2,
  "RS-618": (cardId, grant) => bpOf(grant(board("battle", "player1", { battle: [inst("RS-618", "ji")], discard: cards(cardId, 3) }, {})), "player1", "RS-618:ji") === 9000,
  "RS-626": (cardId, grant) => {
    const s = settle(attack(grant(board("battle", "player2", { battle: [inst("RS-626", "gm")], discard: cards(cardId, 2) }, { battle: [inst("TST-UNIT-7", "atk")] })), "TST-UNIT-7:atk", "RS-626:gm", "player2"));
    if (s.pendingEffectChoice?.sourceCardId !== "RS-626") throw new Error("選択が開かない");
    return choiceIds(s).includes(`${cardId}:w0`);
  },
  "RS-627": (cardId, grant) => canStartRush(grant(board("rush", "player1", { hand: [inst("RS-627", "m")], discard: cards(cardId, 5), command: releasedCat("ET", 3) }, {})), "player1", "RS-627:m"),
  "XG5-045": (cardId, grant) => {
    const s = enter(grant(board("battle", "player1", { rush: [inst("XG5-045", "g")], discard: cards(cardId, 1) }, { battle: [inst("SPEC-WG-PLAIN", "p")] })), "XG5-045:g");
    return s.pendingEffectChoice?.sourceCardId === "XG5-045" && choiceIds(s).includes("SPEC-WG-PLAIN:p");
  },
};

/** 「ウイング」と書かれているが、ほかのカード・ユニットがウイングを持つかは見ないカード。 */
const NOT_ABOUT_OTHERS: Record<string, string> = {
  "XG1-003": "自分がウイングでアタックするとき", "XG1-030": "自分がウイングでアタックするとき", "XG1-037": "自分がウイングでアタックしたとき",
  "XG4-032": "自分がウイングでアタックするとき", "XG4-033": "自分がウイングでアタックするとき", "XG4-060": "自分がウイングでアタックするとき",
  "XG7-025": "自分がウイングでアタックするとき", "XG7-052": "自分がウイングでアタックするとき",
  "XG3-103": "自分がウイングを得る", "XG4-031": "ウイングを付ける（rocketBoosterAllCards）", "XG4-065": "ウイングを付ける（SOURCES）", "RS-623": "ウイングを付ける（SOURCES）", "RS-657": "ウイングを付ける（SOURCES）",
  "RK-067": "「ダークウイング」はカード名", "RK-069": "「ブランウイング」はカード名", "RK-278": "「ダークウイング」はカード名",
};

describe("「ウイングを持つ」を見る全カード", () => {
  it("本文に「ウイング」と書かれた全カードが、このテストの表にある", () => {
    const mentions = all.filter((d) => {
      const text = (d.text ?? "").normalize("NFKC").replace(/【[^】]*】/g, " ").replace(/(^|\s)※ウイング(?=$|[\s※(])/g, " ");
      return real(d) && text.includes("ウイング");
    });
    const listed = new Set([...Object.keys(FIELD), ...Object.keys(OFF_FIELD), ...Object.keys(NOT_ABOUT_OTHERS), "RK-093"]);
    expect(mentions.filter((d) => !listed.has(d.id)).map((d) => `${d.id} ${d.name}`)).toEqual([]);
    // 逆に、表のカードはどれも本物で、「ウイング」と書かれている（RK-093 は省略表記の中身を見るので除く。atwiki/page-625 Q1）。
    expect([...listed].filter((x) => x !== "RK-093" && !mentions.some((d) => d.id === x))).toEqual([]);
  });

  for (const [cardId, c] of Object.entries(FIELD)) {
    for (const src of [...SOURCES, ...(c.sOnly ? [] : [LARGE])]) {
      if (c.fromHand && (src.名前.startsWith("RS-623") || src.battleOnly)) continue;
      if (c.rushOnly && src.battleOnly) continue;
      it(`${cardId}: ${src.名前} → ウイングを${src.ウイング ? "持つ" : "持たない"}`, () => {
        expect(c.see(src.unit(), src.with ?? [], src.grant ?? ((s) => s))).toBe(src.ウイング);
      });
    }
  }

  const CASES: [string, string, (s: GameState) => GameState, boolean][] = [
    ["ウイングなし", "SPEC-WG", (s) => s, false],
    ["元から持つ", "SPEC-WG-PRINTED", (s) => s, true],
    ["ロケットブースター（player1 が宣言）", "SPEC-WG", declare("player1", "翼の的"), true],
    ["ロケットブースター（player2 が宣言）", "SPEC-WG", declare("player2", "翼の的"), true],
    ["ロケットブースターで別の名前", "SPEC-WG", declare("player1", "ただの的"), false],
    ["ロケットブースターでLユニットの名前", "SPEC-WG-ML", declare("player1", "大きい二色"), false],
    ["RS-657 パトウイングが場にある（場のユニットだけ）", "SPEC-WG-AIR", (s) => ({ ...s, players: { ...s.players, player1: { ...s.players.player1, rush: [...s.players.player1.rush, inst("RS-657", "aura")] } } }), false],
  ];
  for (const [cardId, sees] of Object.entries(OFF_FIELD)) {
    for (const [name, target, grant, want] of CASES) {
      it(`${cardId}（場にないカード）: ${name} → ウイングを${want ? "持つ" : "持たない"}`, () => expect(sees(target, grant)).toBe(want));
    }
  }

  it("ウイングを持つかは rules/wingNow.ts だけで決める（ほかで cardHasKeyword(…, \"wing\") を使わない）", () => {
    const src = join(__dirname, "..");
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !/\.test\.ts$|\.helpers\.ts$|elpers\.ts$/.test(f));
    const users = files.filter((f) => /cardHasKeyword\([^;]*?"wing"|stackedEquipmentGrantsWing\(|xg4RiddenVehicleGrantsWing\(/.test(readFileSync(join(src, f), "utf8")));
    expect(users.map((f) => f.replace(/\\/g, "/")).sort()).toEqual(["dsl/promotedKeywordBridge.ts", "rules/wingNow.ts", "rules/xg4/xg4Fields.ts"]);
  });
});
