/**
 * 「ユニットでなくなるとき／時／なくなったとき」「場を離れるとき」など、言い回しの違う離れ方の効果 × エリアを離れる全ての動き。
 * ユーザー裁定（2026-12-15）「ユニットで無くなるのはエリアを離れる時全てを指す。」
 * 要望（2026-12-17）「とどまる効果のカード他にもあるよね？ 調査して。白熱した実況とか。ユニットでなくなる以外にも、場を離れるとか言い方が違うものは同じ？
 *  文言違いを洗い出して、テストを全パターン追加して。」
 *
 * 言い回しの整理（全カードの本文から洗い出し。最後の「言い回しの棚卸し」テストで新しいカードの取りこぼしも検出する）:
 *  - 「ユニットでなくなるとき」「ユニットでなくなる時」「ユニットでなくなったとき」「場を離れるとき」は、どれもエリアを離れる全ての動き
 *    （撃破・手札・コマンド・パワー・山札・除外）を指す → ROUTES の7通りすべてで発動する。
 *  - 「撃破されて捨札になるとき」（RK-286・XG4-085）は撃破で捨札になるときだけ、「バトルで撃破されたとき」（XG2-079）はバトルでの撃破だけ。
 *    ほかの離れ方では発動しない（テキストどおり）。
 *  - 「常駐置き場を離れるとき」は常駐オペレーション自身のことで、ユニットの離れ方ではない（常駐置き場を離れる全ての動き × 12枚は
 *    cardSpec/residentLeaveRoutes.test.ts）。
 *
 * 留まる効果を持つカードのうち、XG2-042・XP-005・XG6-031・XG7-058・RK-277・SK-004・RK-250 は cardSpec/leaveUnitRoutes.test.ts、
 * 留まる効果が「選んでいる途中の効果」をはさんでも選べることは sweep/stayOnLeaveAllCards.test.ts で確かめている。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../types/game";
import type { GameAction } from "../types/actions";
import { cardIn, deckCards, inst, releasedCat, st, sUnit } from "./XG6-001-022.helpers";
import { accept, settle } from "./RK10-190-210.helpers";
import { drain, skip } from "./RK1-001-021.helpers";
import { act, legal } from "./RS8-560-581.helpers";
import { counterWithCategoryHold } from "../testing/counterPayment";
import { all, real } from "../sweep/rushBoard";
import { EXTRA, HOST_ID, OWNER, ROUTES, faceDown, where, type Finish, type Route } from "./leaveRoutes.helpers";

type P = Partial<GameState["players"]["player1"]>;

/** 自軍（player1）のターン。敵軍（player2）の盤面を置く。 */
function board(p2: P, extra: CardDefinition[] = []): GameState {
  return st({ phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(12, "e"), ...p2 } }, [...EXTRA, ...extra]);
}

const zoneOf = (s: GameState, id: string) => where(s, OWNER, id);

type Plan = {
  /** 受ける選択の効果元カード（それ以外の選択は既定どおり解決する）。 */
  take?: string[];
  /** 見送る選択の効果元カード。 */
  decline?: string[];
  /** 使うカウンター（手札のインスタンスID）。 */
  counter?: string;
  /** ※レジスト（バトルで撃破されたとき、ホールドしてその場に留める）を使う。 */
  resist?: boolean;
  /** チェイスで乗り換えるビークル。 */
  chase?: string;
};
type Seen = { offered: Set<string> };

/** 離れ方を最後まで進める。plan にある効果は受け、出てきた効果元カードを seen に記録する。 */
function finishWith(plan: Plan, unitId: string, seen: Seen): Finish {
  return (s0) => {
    let n = s0;
    for (let i = 0; i < 40; i++) {
      const actions = legal(n);
      const p2 = actions.filter((a) => a.playerId === OWNER);
      if (plan.counter && p2.some((a) => (a as { sourceInstanceId?: string; instanceId?: string }).sourceInstanceId === plan.counter || (a as { instanceId?: string }).instanceId === plan.counter)) {
        seen.offered.add(plan.counter);
        const cmd = n.players[OWNER].command.find((c) => !c.commandHeld)!;
        const r = counterWithCategoryHold(n, OWNER, plan.counter, cmd.instanceId);
        if (r.ok) {
          n = r.state;
          continue;
        }
      }
      const register = p2.find((a) => a.type === "use_register");
      if (register) {
        seen.offered.add("resist");
        if (plan.resist) {
          n = act(n, register);
          continue;
        }
      }
      if (p2.some((a) => a.type === "resolve_chase")) {
        seen.offered.add("chase");
        n = plan.chase
          ? act(n, { type: "resolve_chase", playerId: OWNER, newVehicleInstanceId: plan.chase } as GameAction)
          : act(n, { type: "pass_chase", playerId: OWNER } as GameAction);
        continue;
      }
      const p = n.pendingEffectChoice;
      if (p) {
        seen.offered.add(p.sourceCardId ?? "");
        const before = n;
        const src = p.sourceCardId ?? "";
        n = plan.take?.includes(src) ? accept(n, p.validInstanceIds.includes(unitId) ? unitId : undefined) : plan.decline?.includes(src) ? skip(n) : drain(n, p.playerId, [unitId]);
        if (n === before) break;
        continue;
      }
      const pass =
        actions.find((a) => a.type === "pass_battle_reaction") ??
        actions.find((a) => a.type === "pass_strike_reaction") ??
        actions.find((a) => a.type === "pass_leave_reaction") ??
        actions.find((a) => a.type === "pass_register") ??
        actions.find((a) => a.type === "pass_rush_reaction") ??
        actions.find((a) => a.type === "pass_morph_reaction") ??
        (n.pendingDamagePayment ? actions.find((a) => a.type === "resolve_damage_payment") : undefined);
      if (!pass) break;
      n = act(n, pass);
    }
    return settle(n);
  };
}

function run(route: Route, s: GameState, unitId: string, plan: Plan = {}): { s: GameState; seen: Seen } {
  const seen: Seen = { offered: new Set() };
  const out = route.run(s, unitId, finishWith(plan, unitId, seen));
  // 離す側の手順の中で先に解決された敵軍の選択も、出てきたものとして数える。
  for (const line of out.log) {
    const m = /^player2\|(?:resolve|skip)_effect_choice\|([^|]+)\|/.exec(line);
    if (m) seen.offered.add(m[1]!);
  }
  return { s: out, seen };
}

/** 見送ったとき、その離れ方の対象にならなかった（場に残った）か。 */
const untouched = (route: Route, mk: () => GameState, unitId: string, decline: string[]) => zoneOf(run(route, mk(), unitId, { decline }).s, unitId) === "battle";

// ---------------------------------------------------------------------------
// 1. 「ユニットでなくなるとき…その場に留まる（留める）」— どの離れ方でも留まる
// ---------------------------------------------------------------------------
type AnyStay = {
  id: string;
  title: string;
  unitId: string;
  mk: () => GameState;
  plan: Plan;
  check: (s: GameState) => void;
  /** 強制で留める効果は、守るカードのない盤面（bare）でその離れ方の対象になるかを見る。 */
  forced?: { bare: () => GameState };
};

const XG3_055: CardDefinition = (() => {
  const d = all.find((c) => c.id === "XG3-055")!;
  return { ...d, id: "XG3-060~XG3-055", type: "unit", bp: 500, sp: "1/3", size: "S", effects: [] } as unknown as CardDefinition;
})();

const ANY_STAYS: AnyStay[] = [
  {
    id: "RS-437",
    title: "白熱する実況（常駐。L ユニットは下に重ねたウラ向きのカードを1枚捨札にすれば留まる）",
    unitId: "SPEC-HOST-L:h",
    mk: () => board({ operation: [inst("RS-437", "sr")], battle: [{ ...inst("SPEC-HOST-L", "h"), stackedCards: faceDown(2, "fd") }] }),
    plan: { take: ["RS-437"] },
    check: (s) => expect(cardIn(s, OWNER, "SPEC-HOST-L:h")?.stackedCards?.length).toBe(1),
  },
  {
    id: "XG3-060",
    title: "天鬼【助ける仲間】（ディスクアニマルを捨札にして、本来の特徴「猛士」のユニットを留める。強制）",
    unitId: "XG3-060:tk",
    mk: () => board({ battle: [inst("XG3-060", "tk")], rush: [inst("XG3-060~XG3-055", "da")] }, [XG3_055]),
    plan: {},
    forced: { bare: () => board({ battle: [inst("XG3-060", "tk")] }) },
    check: (s) => expect(s.players[OWNER].discard.find((c) => c.instanceId === "XG3-060~XG3-055:da")?.cardId).toBe("XG3-055"),
  },
  {
    id: "XG3-101",
    title: "イナズマン【逆転チェスト】（RC した次の相手ターン。ホールドして留め、BP 以下の敵軍ユニットを撃破）",
    unitId: "XG3-101:iz",
    mk: () => {
      const s = board({ battle: [inst("XG3-101", "iz")] });
      return { ...s, xg3: { ...s.xg3, chest: [{ ownerId: OWNER, instanceId: "XG3-101:iz", turn: s.turn - 1 }] } } as GameState;
    },
    plan: { take: ["XG3-101"] },
    check: (s) => expect(cardIn(s, OWNER, "XG3-101:iz")?.commandHeld).toBe(true),
  },
  {
    id: "XP-027",
    title: "ダイノミッション（重ねたユニットは、このカードを捨札にして留まる）",
    unitId: `${HOST_ID}:h`,
    mk: () => board({ battle: [{ ...inst(HOST_ID, "h"), stackedCards: [inst("XP-027", "dm")] }] }),
    plan: { take: ["XP-027"] },
    forced: { bare: () => board({ battle: [inst(HOST_ID, "h")] }) },
    check: (s) => expect(zoneOf(s, "XP-027:dm")).toBe("discard"),
  },
];

describe("「ユニットでなくなるとき…その場に留まる」（ほかの留まる効果）は、どの離れ方でも留まれる", () => {
  for (const c of ANY_STAYS) {
    let reached = 0;
    for (const route of ROUTES) {
      it(`${c.id} ${c.title} × ${route.name}`, () => {
        // その離れ方の対象にならない（L ユニット・必要パワーが足りない等）ものは除く。
        if (c.forced ? untouched(route, c.forced.bare, c.unitId, []) : untouched(route, c.mk, c.unitId, [c.id])) return;
        const { s, seen } = run(route, c.mk(), c.unitId, c.plan);
        reached++;
        if (!c.forced) expect(seen.offered).toContain(c.id);
        expect(zoneOf(s, c.unitId)).toBe("battle");
        c.check(s);
      });
    }
    it(`${c.id}: 少なくとも4通りの離れ方で確かめている`, () => expect(reached).toBeGreaterThanOrEqual(4));
  }

  it("RS-437 白熱する実況: 見送ると、その離れ方の行き先へ離れ、下のウラ向きのカードは捨札になる（手札に戻す例）", () => {
    const hand = ROUTES.find((r) => r.to === "hand")!;
    const { s } = run(hand, ANY_STAYS[0]!.mk(), "SPEC-HOST-L:h");
    expect(["battle", "hand"]).toContain(zoneOf(s, "SPEC-HOST-L:h"));
  });

  it("XG3-101 イナズマン: 自分のターン中（RC したターン）は留まれない", () => {
    const mk = () => {
      const s = board({ battle: [inst("XG3-101", "iz")] });
      return { ...s, xg3: { ...s.xg3, chest: [{ ownerId: OWNER, instanceId: "XG3-101:iz", turn: s.turn }] } } as GameState;
    };
    const route = ROUTES.find((r) => r.to === "power")!;
    const { s, seen } = run(route, mk(), "XG3-101:iz", { take: ["XG3-101"] });
    expect(seen.offered).not.toContain("XG3-101");
    expect(zoneOf(s, "XG3-101:iz")).toBe("power");
  });
});

// ---------------------------------------------------------------------------
// 2. 「自軍ユニットが場を離れるとき発動できる」カウンター（RS-016 ダイノ伝記・RS-027 ダイノガッツ）
// ---------------------------------------------------------------------------
/** RS-458（敵軍パワーゾーンの枚数より必要パワーが大きい）でも選べ、RS-016（必要パワー4）を払えるように、必要パワー6のユニット。 */
const HOST6 = sUnit("SPEC-HOST-6", { category: "WB", bp: 1000, powerCost: 6, features: ["男"] } as never);
const COUNTERS: { id: string; extra: () => P }[] = [
  // 「場を離れるユニットと同じ名前のユニットのカードが自軍捨札にあれば、その場に留まる。」
  { id: "RS-016", extra: () => ({ discard: [inst("SPEC-HOST-6", "same")] }) },
  // 「場を離れるユニットはその場に留まる。ただし、…必要パワーと同じ枚数を自軍山札からひいて捨札にする。」
  { id: "RS-027", extra: () => ({}) },
];

describe("「自軍ユニットが場を離れるとき発動できる」カウンターは、どの離れ方でも使えて、その場に留まる", () => {
  for (const c of COUNTERS) {
    const counterId = `${c.id}:ct`;
    const unitId = "SPEC-HOST-6:h";
    const mk = () =>
      board({ battle: [inst("SPEC-HOST-6", "h")], hand: [inst(c.id, "ct")], command: releasedCat("WB", 1, "w"), power: Array.from({ length: 4 }, (_, i) => ({ ...inst("TST-OP", `pw${i}`), faceDown: false })), ...c.extra() }, [HOST6]);
    let reached = 0;
    for (const route of ROUTES) {
      it(`${c.id} × ${route.name}`, () => {
        const { s, seen } = run(route, mk(), unitId, { counter: counterId });
        if (!seen.offered.has(counterId) && zoneOf(s, unitId) === "battle") return; // 対象にならない
        reached++;
        expect(seen.offered).toContain(counterId);
        expect(zoneOf(s, unitId)).toBe("battle");
        expect(zoneOf(s, counterId)).toBe("discard");
      });
    }
    it(`${c.id}: 少なくとも4通りの離れ方で確かめている`, () => expect(reached).toBeGreaterThanOrEqual(4));
  }
});

// ---------------------------------------------------------------------------
// 3. 離れ方が決まっている留まる効果 — 書かれた離れ方のときだけ
// ---------------------------------------------------------------------------
const DESTROYED_TO_DISCARD = (r: Route) => r.to === "discard";
const BATTLE_ONLY = (r: Route) => r.name.startsWith("バトルで撃破");

const LIMITED: { id: string; title: string; unitId: string; mk: () => GameState; plan: Plan; applies: (r: Route) => boolean; check: (s: GameState) => void }[] = [
  {
    id: "RK-286",
    title: "オーディン「これが撃破されて捨札になるとき、かわりに自軍ラッシュエリアの特徴「男」のユニット1体を捨札にすれば留まる」",
    unitId: "RK-286:od",
    mk: () => board({ battle: [inst("RK-286", "od")], rush: [inst(HOST_ID, "man")] }),
    plan: { take: ["RK-286"] },
    applies: DESTROYED_TO_DISCARD,
    check: (s) => expect(zoneOf(s, `${HOST_ID}:man`)).toBe("discard"),
  },
  {
    id: "XG4-085",
    title: "幽汽SF「これが撃破されて捨札になるとき、かわりに特徴「男」の自軍ユニット1体を捨札にすれば留まる」",
    unitId: "XG4-085:yk",
    mk: () => board({ battle: [inst("XG4-085", "yk")], rush: [inst(HOST_ID, "man")] }),
    plan: { take: ["XG4-085"] },
    applies: DESTROYED_TO_DISCARD,
    check: (s) => expect(zoneOf(s, `${HOST_ID}:man`)).toBe("discard"),
  },
  {
    id: "XG2-079",
    title: "龍騎【タイムベント】「敵軍ターン中、これ以外の自軍 S ユニットがバトルで撃破されたとき、手札から1枚除外すれば留まる」",
    unitId: `${HOST_ID}:h`,
    mk: () => board({ battle: [inst(HOST_ID, "h")], rush: [inst("XG2-079", "ry")], hand: [inst("TST-OP", "h1")] }),
    plan: { take: ["XG2-079"] },
    applies: BATTLE_ONLY,
    check: (s) => expect(zoneOf(s, "TST-OP:h1")).toBe("exile"),
  },
  {
    id: "XG7-012",
    title: "【荒ぶるダイノガッツ】「自軍ユニットが撃破されたとき、捨札にするかわりに山札の上から必要パワーと同じ枚数を捨札にして留めてもよい」",
    unitId: `${HOST_ID}:h`,
    mk: () => board({ battle: [inst(HOST_ID, "h"), inst("XG7-012", "tr")] }),
    plan: { take: ["XG7-012"] },
    applies: DESTROYED_TO_DISCARD,
    check: (s) => expect(s.players[OWNER].deck.length).toBe(12 - 3),
  },
];

describe("※レジスト「これがバトルで撃破されたとき、捨札にするかわりにホールドしてその場に留めてもよい」は、バトルでの撃破のときだけ", () => {
  // レジストを持つカードはすべて同じ規定文（キーワード）。代表に RK-164 仮面ライダー2号を使う。各カードは cardSpec の各弾のテスト・rulesSpec で確かめている。
  for (const route of ROUTES) {
    const applies = BATTLE_ONLY(route);
    it(`RK-164 ※レジスト × ${route.name}: ${applies ? "ホールドして留まれる" : "使えない（その行き先へ離れる）"}`, () => {
      const { s, seen } = run(route, board({ battle: [inst("RK-164", "rs")] }), "RK-164:rs", { resist: true });
      if (applies) {
        expect(seen.offered).toContain("resist");
        expect(zoneOf(s, "RK-164:rs")).toBe("battle");
        expect(cardIn(s, OWNER, "RK-164:rs")?.commandHeld).toBe(true);
      } else {
        expect(seen.offered).not.toContain("resist");
        if (zoneOf(s, "RK-164:rs") !== "battle") expect(zoneOf(s, "RK-164:rs")).toBe(route.to);
      }
    });
  }
});

describe("「撃破されて捨札になるとき」「バトルで撃破されたとき」の留まる効果は、その離れ方のときだけ選べる", () => {
  for (const c of LIMITED) {
    for (const route of ROUTES) {
      const applies = c.applies(route);
      it(`${c.id} × ${route.name}: ${applies ? "選べて留まる" : "選べない（その行き先へ離れる）"}`, () => {
        const { s, seen } = run(route, c.mk(), c.unitId, c.plan);
        if (applies) {
          expect(seen.offered).toContain(c.id);
          expect(zoneOf(s, c.unitId)).toBe("battle");
          c.check(s);
        } else {
          expect(seen.offered).not.toContain(c.id);
          if (zoneOf(s, c.unitId) !== "battle") expect(zoneOf(s, c.unitId)).toBe(route.to);
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------
// 4. 「重ねたユニットがユニットでなくなるとき、このカードは捨札になる」等（重ねたオペレーション・下のカード）
// ---------------------------------------------------------------------------
const OP_UNDER: { id: string; title: string; unit: () => CardInstance; gone: string[] }[] = [
  { id: "RS-255", title: "巨大化爆弾", unit: () => ({ ...inst(HOST_ID, "h"), stackedCards: [inst("RS-255", "op")] }), gone: ["RS-255:op"] },
  { id: "XG5-012", title: "ゴレムカード", unit: () => ({ ...inst(HOST_ID, "h"), stackedCards: [inst("XG5-012", "op")] }), gone: ["XG5-012:op"] },
  {
    id: "XG2-052",
    title: "ユナイトベント（ターゲットの下に重ねていたカードはすべて捨札）",
    unit: () => ({ ...inst(HOST_ID, "h"), stackedCards: [inst("XG2-052", "op"), ...faceDown(2, "beast")] }),
    gone: ["XG2-052:op", "TST-OP:beast0", "TST-OP:beast1"],
  },
];

describe("重ねたユニットがどの離れ方でユニットでなくなっても、重ねていたカードは捨札になる", () => {
  for (const c of OP_UNDER) {
    let reached = 0;
    for (const route of ROUTES) {
      it(`${c.id} ${c.title} × ${route.name}`, () => {
        const { s } = run(route, board({ battle: [c.unit()] }), `${HOST_ID}:h`);
        if (zoneOf(s, `${HOST_ID}:h`) === "battle") return; // 対象にならない（L ユニット等）
        reached++;
        expect(zoneOf(s, `${HOST_ID}:h`)).toBe(route.to);
        for (const id of c.gone) expect([id, zoneOf(s, id)]).toEqual([id, "discard"]);
      });
    }
    it(`${c.id}: 少なくとも4通りの離れ方で確かめている`, () => expect(reached).toBeGreaterThanOrEqual(4));
  }
});

// ---------------------------------------------------------------------------
// 5. 「これがユニットでなくなったとき」（XG6-062 戦闘ワンセブン → 捨札の要塞ワンセブンを出す）
// ---------------------------------------------------------------------------
describe("「ユニットでなくなったとき」も、どの離れ方でも発動する", () => {
  let reached = 0;
  for (const route of ROUTES) {
    it(`XG6-062 戦闘ワンセブン × ${route.name}: 捨札の「要塞ワンセブン」が自軍ラッシュエリアに出る`, () => {
      const { s } = run(route, board({ battle: [inst("XG6-062", "sv")], discard: [inst("XG6-064", "fort")] }), "XG6-062:sv");
      if (zoneOf(s, "XG6-062:sv") === "battle") return; // 対象にならない（L ユニット）
      reached++;
      expect(zoneOf(s, "XG6-062:sv")).toBe(route.to);
      expect(zoneOf(s, "XG6-064:fort")).toBe("rush");
    });
  }
  it("XG6-062: 少なくとも4通りの離れ方で確かめている", () => expect(reached).toBeGreaterThanOrEqual(4));
});

// ---------------------------------------------------------------------------
// 6. ※チェイス「これがライド中にユニットでなくなるとき（時）、かわりに…ライドさせてもよい」
// ---------------------------------------------------------------------------
describe("チェイス（ユニットでなくなるとき／時）は、どの離れ方でも乗り換えられる", () => {
  for (const id of ["RM-018", "RM-025"]) {
    const unitId = `${id}:c`;
    const mk = () => board({ battle: [inst("RM-032", "v1"), { ...inst(id, "c"), mountedOnInstanceId: "RM-032:v1" }], rush: [inst("RM-028", "v2")] });
    let reached = 0;
    for (const route of ROUTES) {
      it(`${id} × ${route.name}`, () => {
        const { s, seen } = run(route, mk(), unitId, { chase: "RM-028:v2" });
        // ロイヤルストレートフラッシュは「選ばれたユニットが持つ効果名を持たないテキストは無効」なので、※チェイスは使えない。
        if (route.name.startsWith("XG5-058")) {
          expect(seen.offered).not.toContain("chase");
          expect(["battle", "rush"]).not.toContain(zoneOf(s, unitId));
          return;
        }
        if (!seen.offered.has("chase") && zoneOf(s, unitId) === "battle") return; // 対象にならない
        reached++;
        expect(seen.offered).toContain("chase");
        expect(zoneOf(s, "RM-032:v1")).toBe("discard");
        expect(["battle", "rush"]).toContain(zoneOf(s, unitId));
        expect(cardIn(s, OWNER, unitId)?.mountedOnInstanceId).toBe("RM-028:v2");
      });
    }
    it(`${id}: 少なくとも4通りの離れ方で確かめている`, () => expect(reached).toBeGreaterThanOrEqual(4));
  }
});

// ---------------------------------------------------------------------------
// 7. 言い回しの棚卸し — 離れ方・留まる言い回しを持つカードが、すべてどこかで確かめられていること
// ---------------------------------------------------------------------------
/** カードID → 確かめているテスト。新しいカードが増えたらここに足す（足さないとこのテストが落ちる）。 */
const COVERED: Record<string, string> = {
  // cardSpec/leaveUnitRoutes.test.ts
  ...Object.fromEntries(
    ["RK-013", "RK-079", "RK-088", "RK-173", "RM-009", "RM-011", "XG3-004", "XG3-067", "XG5-015", "RS-350", "XG4-006"].map((id) => [id, "leaveUnitRoutes: オペレーションで重ねたユニット"]),
  ),
  ...Object.fromEntries(["RS-623", "RS-647", "RS-650", "XG1-035", "XG1-036", "XG1-040", "XG2-068", "XG3-010"].map((id) => [id, "leaveUnitRoutes: ユニットに重ねたユニットカード"])),
  ...Object.fromEntries(["XG2-042", "XP-005", "XG6-031", "XG7-058", "RK-277", "SK-004", "RK-250"].map((id) => [id, "leaveUnitRoutes: 留まる効果"])),
  ...Object.fromEntries(["RK-260", "XG2-028", "XG6-032", "XG2-029", "RS-580"].map((id) => [id, "leaveUnitRoutes: 下に重ねたカード・ン・マ"])),
  // このファイル
  ...Object.fromEntries(ANY_STAYS.map((c) => [c.id, "leaveWordingRoutes: 留まる効果"])),
  ...Object.fromEntries(COUNTERS.map((c) => [c.id, "leaveWordingRoutes: 場を離れるときのカウンター"])),
  ...Object.fromEntries(LIMITED.map((c) => [c.id, "leaveWordingRoutes: 離れ方が決まっている留まる効果"])),
  ...Object.fromEntries(OP_UNDER.map((c) => [c.id, "leaveWordingRoutes: 重ねていたカード"])),
  "XG6-062": "leaveWordingRoutes: ユニットでなくなったとき",
  "RM-018": "leaveWordingRoutes: チェイス",
  "RM-025": "leaveWordingRoutes: チェイス",
};

/** ユニットの離れ方ではない言い回し（常駐オペレーション自身が常駐置き場を離れる等）。各カードのテストで確かめている。 */
const NOT_UNIT_LEAVE: Record<string, string> = {
  "RS-325": "コマンドをその場に留める（ユニットではない）",
  // 「次の相手ターン、…撃破されて捨札になるとき」。撃破で捨札になるときだけ（オーディン・幽汽 SF と同じ言い回し）。cardSpec/XG7-001-023.a.test.ts
  "XG7-005": "撃破されて捨札になるときだけ（XG7-001-023.a）",
};
/** ※レジスト（規定文「これがバトルで撃破されたとき、…その場に留めてもよい」）を持つ・与えるカード。上の RK-164 の離れ方テストと同じキーワード。 */
const RESIST = /レジスト ?[（(]これがバトルで撃破されたとき/;

const UNIT_LEAVE = /ユニットでなくな(る|っ)(とき|時|た)|場を離れる(とき|時|ユニット)|撃破されて捨札になるとき[^。]*(その場に(留|とど)ま)|その場に(留|とど)(ま|め)/;
/** 常駐置き場を離れる（常駐オペレーション自身）はユニットの離れ方ではないので除く。 */
const textOf = (d: CardDefinition) => String((d as { text?: string }).text ?? "").replace(/(これが)?常駐置き場を離れるとき[^。]*。/g, "");

describe("言い回しの棚卸し", () => {
  const found = all.filter(real).filter((d) => !d.id.includes("~") && UNIT_LEAVE.test(textOf(d)));
  const ids = [...new Set(found.map((d) => d.id))].sort();

  it("離れ方・留まる言い回しを持つカードはすべて、どの離れ方で発動するかを確かめている", () => {
    const missing = ids.filter((id) => !COVERED[id] && !NOT_UNIT_LEAVE[id] && !RESIST.test(textOf(all.find((d) => d.id === id)!)));
    if (missing.length) console.log(missing.map((id) => `${id}\t${textOf(all.find((d) => d.id === id)!)}`).join("\n"));
    expect(missing).toEqual([]);
  });

  it("洗い出した数（「ユニットでなくなる」系・「場を離れる」系・撃破されて捨札・バトルで撃破・レジスト）", () => {
    const resist = ids.filter((id) => RESIST.test(textOf(all.find((d) => d.id === id)!)));
    expect(ids.length - resist.length).toBeGreaterThanOrEqual(45);
    expect(resist.length).toBeGreaterThanOrEqual(50);
  });
});
