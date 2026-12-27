/**
 * バトルエリアに出る・アタックする・ラッシュするのに、ほかのカードがホールドや捨札を求める制限は、同じカードが並べばその枚数分求める。
 *
 * 2026-12-26 報告（share nXwrbPtb）: RK-177 蜂女が2体いても【催眠音波】の選択が1回だけで、1回ホールドした S ユニットがバトルエリアに出られた。
 * 公式の裁定: 同じ書き出しの RS-030 アドベンチャーは「はい、重複します」（grnrngr/faq-card-1 RS-030 Q1）、「制限はすべてひとつずつ解決します」
 * （同 RS-069 Q3）。R-CONT-01・R-ADD-07。例外は「…と書かれているかのように扱う」制限で、何枚あっても1つ（grnrngr/faq-card-6 RS-364 Q5）。
 *
 * 対象のカードは本文から拾い、下の表と照合する（同じ書き方のカードが増えたら落ちるので、表に足す）。
 */
import { fullPlayableCatalog } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import {
  act,
  attackTargets,
  canEnter,
  canSkip,
  cardIn,
  choiceIds,
  deckCards,
  enter,
  enterHold,
  fillers,
  inst,
  legal,
  pick,
  powerCards,
  released,
  releasedCat,
  releasedN,
  resident,
  resolveAll,
  ridingPair,
  rushFromHand,
  settle,
  skip,
  st,
  sUnit,
  toPhase,
  withStacked,
} from "../cardSpec/RK14-274-294.helpers";
import type { CardInstance, GameState, PlayerId } from "../types/game";

type Player = Partial<GameState["players"]["player1"]>;

const NEW = sUnit("SPEC-NEW-S", { category: "WB", bp: 1000, sp: undefined, features: ["男"] });
const NEW2 = sUnit("SPEC-NEW-S2", { category: "WB", bp: 1000, sp: undefined, features: ["男"] });
const PLAIN_S = sUnit("SPEC-S", { category: "WB", bp: 1000, sp: undefined });
const DA_S = sUnit("SPEC-DA-S", { category: "DA", bp: 1000, sp: undefined });
const SP1_S = sUnit("SPEC-SP1-S", { category: "WB", bp: 1000, sp: 1 });
const CAR_S = sUnit("SPEC-CAR-S", { category: "WB", bp: 1000, sp: undefined, features: ["車両"] });
const PLAIN_M = sUnit("SPEC-M", { category: "WB", bp: 1000, sp: undefined, size: "M" });
const HOLD_M = sUnit("SPEC-HOLD-M", { category: "WB", bp: 1000, sp: 1, size: "M" });
const EXTRA = [NEW, NEW2, PLAIN_S, DA_S, SP1_S, CAR_S, PLAIN_M, HOLD_M];

const board = (phase: GameState["phase"], p1: Player, p2: Player = {}): GameState =>
  st({ phase, activePlayer: "player1", player1: { deck: deckCards(5), power: powerCards(6), ...p1 }, player2: { deck: deckCards(5, "e"), power: powerCards(6, "ep"), ...p2 } }, EXTRA);
const copies = (id: string, n: number, tag = "c"): CardInstance[] => Array.from({ length: n }, (_, i) => inst(id, `${tag}${i}`));
const heldCommands = (s: GameState, pid: PlayerId = "player1") => s.players[pid].command.filter((c) => c.commandHeld).length;

/** リリース状態のコマンドが need-1 個では出られず、need 個なら出られて、ちょうど need 個ホールドする。 */
function expectEntryHolds(build: (commands: CardInstance[]) => GameState, unit: string, need: number): void {
  if (need > 0) expect(canEnter(build(releasedN(need - 1)), unit), `${need - 1}つで出られた`).toBe(false);
  const s = build(releasedN(need + 1));
  expect(canEnter(s, unit), `${need}つあれば出られる`).toBe(true);
  const entered = need > 0 ? enterHold(s, unit) : enter(s, unit);
  expect(entered.players.player1.battle.map((c) => c.instanceId)).toContain(unit);
  expect(heldCommands(entered)).toBe(need);
}

/** 自軍ラッシュフェイズに SPEC-NEW-S をラッシュする。 */
function rushNew(p1: Player = {}, p2: Player = {}): GameState {
  const r = rushFromHand(board("rush", { hand: [inst("SPEC-NEW-S", "new")], command: releasedCat("WB", 1), ...p1 }, p2), "player1", "SPEC-NEW-S:new");
  expect(r.ok, r.error).toBe(true);
  return settle(r.state);
}
const endRush = (s: GameState): GameState => settle(act(s, legal(s).find((a) => a.type === "end_phase" && a.playerId === "player1")!));

/** カードごとの、n 枚並べたときの確かめ方。 */
const CARDS: Record<string, (n: number) => void> = {
  "RS-069": (n) => {
    // 両軍の常駐置き場に分けて置く。
    const mine = copies("RS-069", Math.ceil(n / 2), "m");
    const theirs = copies("RS-069", Math.floor(n / 2), "t");
    expectEntryHolds((command) => board("battle", { rush: [inst("SPEC-M", "u")], command, operation: mine }, { operation: theirs }), "SPEC-M:u", n);
  },
  "RS-097": (n) => expectEntryHolds((command) => board("battle", { rush: [inst("SPEC-SP1-S", "u")], command }, { battle: copies("RS-097", n) }), "SPEC-SP1-S:u", n),
  "XG4-062": (n) =>
    expectEntryHolds(
      (command) => board("battle", { rush: [inst("SPEC-S", "u")], command }, { battle: copies("XG4-062", n).flatMap((v, i) => [{ ...inst("TST-UNIT-0", `r${i}`), mountedOnInstanceId: v.instanceId }, v]) }),
      "SPEC-S:u",
      n,
    ),
  // 「…と書かれているかのように扱う」（何枚あっても1つ）。
  "RS-364": (n) => expectEntryHolds((command) => board("battle", { rush: [inst("SPEC-DA-S", "u"), ...copies("RS-364", n)], command }), "SPEC-DA-S:u", 1),
  "RS-468": (n) =>
    expectEntryHolds(
      (command) => board("battle", { rush: [inst("SPEC-CAR-S", "u")], command }, { battle: copies("RS-468", n).flatMap((v, i) => [{ ...inst("TST-UNIT-0", `r${i}`), mountedOnInstanceId: v.instanceId }, v]) }),
      "SPEC-CAR-S:u",
      1,
    ),
  "RK-177": (n) => {
    // 1体ならホールドすれば出られる。2体以上なら、1回しかホールドできないので出られない。
    const s = endRush(rushNew({ rush: copies("RK-177", n) }));
    expect(choiceIds(s)).toEqual(["SPEC-NEW-S:new"]);
    const held = toPhase(pick(s, "SPEC-NEW-S:new"), "player1", "battle");
    expect(cardIn(held, "player1", "SPEC-NEW-S:new")?.commandHeld).toBe(true);
    expect(canEnter(held, "SPEC-NEW-S:new")).toBe(n === 1);
  },
  "RK-293": (n) => {
    // 相手のセンチピード1体ごとに相手がコマンドを1つホールドし、そのたびに自分も1つホールドする。
    const rushed = (command: number) => rushNew({ command: releasedCat("WB", 1 + command) }, { battle: copies("RK-293", n), command: releasedN(n, "TST-OP", "ec") });
    const answer = (s: GameState): GameState => {
      let next = s;
      for (let i = 0; i < 2 * n && next.pendingEffectChoice?.sourceCardId === "RK-293"; i += 1) next = pick(next, choiceIds(next)[0]!);
      return toPhase(settle(next), "player1", "battle");
    };
    const paid = answer(rushed(n));
    expect(heldCommands(paid, "player2")).toBe(n);
    expect(heldCommands(paid)).toBe(1 + n);
    expect(canEnter(paid, "SPEC-NEW-S:new")).toBe(true);
    expect(canEnter(answer(rushed(n - 1)), "SPEC-NEW-S:new")).toBe(false);
  },
  "RM-014": (n) => {
    const mine = copies("RM-014", Math.ceil(n / 2), "m");
    const theirs = copies("RM-014", Math.floor(n / 2), "t");
    const rush = (command: number) =>
      rushFromHand(board("rush", { hand: [inst("SPEC-NEW-S", "new")], discard: [inst("SPEC-NEW-S", "d")], command: releasedCat("WB", command), operation: mine }, { operation: theirs }), "player1", "SPEC-NEW-S:new");
    expect(rush(2 * n).ok).toBe(false);
    const r = rush(1 + 2 * n);
    expect(r.ok, r.error).toBe(true);
    expect(heldCommands(r.state)).toBe(1 + 2 * n);
  },
  "RK-016": (n) => mirrorWorld("RK-016", n),
  "RK-075": (n) => mirrorWorld("RK-075", n),
  // 「このユニットにアタックすることができない」— そのマッドギャラン自身への制限なので、ほかに何体いても手札1枚。
  "XG1-084": (n) => {
    const s = board("battle", { battle: [inst("SPEC-S", "a")], hand: fillers(3, "h") }, { battle: copies("XG1-084", n) });
    const after = act(s, { type: "battle", playerId: "player1", attackerInstanceId: "SPEC-S:a", defenderInstanceId: "XG1-084:c0" });
    expect(resolveAll(after).players.player1.hand).toHaveLength(2);
  },
};

/** ミラーワールドを重ねた枚数 n: アタックには3つずつ、コマンドが要る（grnrngr/faq-rider-1 RK-016 Q3）。 */
function mirrorWorld(id: string, n: number): void {
  const mirrored = resident(id, "mw", copies("SPEC-S", n, "under"));
  const s = (command: number) => board("battle", { battle: [inst("SPEC-SP1-S", "a")], command: releasedN(command) }, { battle: [inst("SPEC-S", "t")], operation: [mirrored] });
  expect(attackTargets(s(3 * n - 1), "SPEC-SP1-S:a")).toEqual([]);
  expect(attackTargets(s(3 * n), "SPEC-SP1-S:a")).toEqual(["SPEC-S:t"]);
}

/** そのカード自身が出るときの※（「これは…しなければバトルエリアに出られない」）を除いた本文に、ほかのユニットへ支払いを求める文があるか。 */
const PAYMENT =
  /(ユニットは[^。]*ホールドしなければバトルエリアに出られない|ホールドするかしないかを選ぶ|ホールドしなければ、(このユニットを選べない|そのユニットカードはラッシュできない)|捨札にしなければ、このユニットにアタック|「?これは自軍コマンドを1つホールドしなければバトルエリアに出られない。?」?と書かれているかのように)/;
const targets = fullPlayableCatalog.cards.filter((c) => {
  const text = (c.text ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/※これは[^※【]*?バトルエリアに出られない。?/g, "").replace(/「これは[^」]*出られない」?と書かれていても/g, "");
  return PAYMENT.test(text);
});

describe("支払いを求める制限は枚数分重なる（全カード）", () => {
  it("表のカードが、文面に当てはまる全カードと一致する", () => {
    expect(targets.map((c) => c.id).sort()).toEqual(Object.keys(CARDS).sort());
  });
  for (const [id, check] of Object.entries(CARDS)) {
    for (const n of [1, 2, 3]) it(`${id} が${n}枚`, () => check(n));
  }
});
