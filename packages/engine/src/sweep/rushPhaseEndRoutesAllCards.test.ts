/**
 * 「バトルフェイズ開始時」「ラッシュフェイズを終えるとき」の効果が、ラッシュフェイズを終える道のどれを通っても失われないことを全カードで見る。
 *
 * 2026-12-24 横展開（XG2-009 コンピュータードラゴンの報告から）: ラッシュフェイズの終わりに別のカードの選択が挟まると、そのあとの効果が
 * 抜けていた。
 * - RK-177 蜂女【催眠音波】の選択のあと: XG4-059 オートバジンVM・XG5-046 データス・XG5-050 装甲響鬼・RS-470 ギンガットの※（バトルフェイズを
 *   行えないターン）が発動しなかった。
 * - RS-470 ギンガット【花の星獣】の確認のあと: XG4-059 が発動せず、XG2-009・XG5-064 はチャージフェイズにしても開いていた。
 *
 * 対象のカードは本文から拾い、下の表と照合する（同じ書き方のカードが増えたら落ちるので、表に足す）。
 */
import { fullPlayableCatalog } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import {
  accept,
  act,
  bpOf,
  canCounter,
  deckCards,
  inst,
  legal,
  released,
  releasedCat,
  rushFromHand,
  settle,
  skip,
  st,
  sUnit,
} from "../cardSpec/XG2-001-020.helpers";
import { MUSIC_BOX_SKIP_BATTLE_RULE } from "../rules/operationCounters";
import { addTurnRuleModifier } from "../core/scopedModifiers";
import type { GameState } from "../types/game";

type Player = Partial<GameState["players"]["player1"]>;
type Route = { hachi: boolean; gingat: "none" | "battle" | "charge" };

const NEW = sUnit("SPEC-NEW-S", { category: "WB", bp: 1000, sp: undefined });
const SP1 = sUnit("SPEC-SP1-S", { category: "WB", bp: 1000, sp: 1 });
const EXTRA = [NEW, SP1];

/** player2（敵軍）がターンプレイヤー。ラッシュフェイズに S ユニットを1体ラッシュして、ラッシュフェイズを終えるところ。 */
function board(route: Route, mine: Player, enemy: Player = {}): GameState {
  const gingat = route.gingat === "none" ? [] : [{ ...inst("TST-UNIT-0", "rider"), mountedOnInstanceId: "RS-470:v" }, inst("RS-470", "v")];
  const s = st(
    {
      phase: "rush",
      activePlayer: "player2",
      player1: { deck: deckCards(5), ...mine },
      player2: {
        deck: deckCards(5, "e"),
        hand: [inst("SPEC-NEW-S", "new")],
        command: releasedCat("WB", 1, "ec"),
        ...enemy,
        rush: [...gingat, ...(route.hachi ? [inst("RK-177", "hb")] : []), inst("TST-UNIT-0", "e"), ...(enemy.rush ?? [])],
      },
    },
    EXTRA,
  );
  const r = rushFromHand(s, "player2", "SPEC-NEW-S:new");
  expect(r.ok, r.error).toBe(true);
  return settle(r.state);
}

/** ラッシュフェイズを終え、蜂女・ギンガットの選択に route のとおり答える。 */
function endRush(s: GameState, route: Route): GameState {
  let next = act(s, legal(s).find((a) => a.type === "end_phase")!);
  if (route.hachi) {
    expect(next.pendingEffectChoice?.sourceCardId).toBe("RK-177");
    next = skip(next);
  }
  if (route.gingat !== "none") {
    expect(next.pendingEffectChoice?.sourceCardId).toBe("RS-470");
    next = route.gingat === "charge" ? accept(next) : skip(next);
  }
  return next;
}

/** 開いた選択を順に見送って、選択の出たカードを並べる。 */
function askedCards(s: GameState): string[] {
  const asked: string[] = [];
  let next = s;
  for (let i = 0; i < 10 && next.pendingEffectChoice; i += 1) {
    asked.push(next.pendingEffectChoice.sourceCardId!);
    next = skip(next);
  }
  return asked;
}

const ROUTES: Route[] = [
  { hachi: false, gingat: "none" },
  { hachi: true, gingat: "none" },
  { hachi: false, gingat: "battle" },
  { hachi: true, gingat: "battle" },
];
const CHARGE_ROUTES: Route[] = [
  { hachi: false, gingat: "charge" },
  { hachi: true, gingat: "charge" },
];
const label = (r: Route) => `蜂女${r.hachi ? "あり" : "なし"}・ギンガット${{ none: "なし", battle: "でバトルフェイズを行う", charge: "でチャージフェイズにする" }[r.gingat]}`;

/** 選択を見送りながら、そのカードの選択が何回開くか数える（2度開いても不具合）。 */
const timesAsked = (s: GameState, cardId: string) => askedCards(s).filter((id) => id === cardId).length;

/** 「敵軍バトルフェイズ開始時」: 発動の窓が開く回数。 */
const AT_BATTLE_START: Record<string, (route: Route) => number> = {
  "XG4-059": (r) => timesAsked(endRush(board(r, { rush: [inst("XG4-059", "vm")], command: [released("XG4-058", "bm")] }), r), "XG4-059"),
  "XG2-009": (r) => timesAsked(endRush(board(r, { battle: [inst("XG2-009", "cd")] }), r), "XG2-009"),
  "XG5-064": (r) => {
    const s = endRush(board(r, { hand: [inst("XG5-064", "cv")], command: releasedCat("WB", 1) }), r);
    return canCounter(s, "XG5-064:cv") ? timesAsked(s, "XG5-064") : 0;
  },
};

/** 「ラッシュフェイズを終えるとき」: チャージフェイズにしても、ラッシュフェイズは終えている。 */
const AT_RUSH_END: Record<string, (route: Route) => number> = {
  "XG5-046": (r) => {
    const four = Array.from({ length: 4 }, (_, i) => inst("TST-UNIT-0", `f${i}`));
    return timesAsked(endRush(board(r, {}, { rush: [inst("XG5-046", "d"), ...four, inst("TST-UNIT-7", "L")] }), r), "XG5-046");
  },
  // 発動のたびに BP＋3000（本来の BP は4000）。
  "XG5-050": (r) => (bpOf(endRush(board(r, { battle: [inst("XG5-050", "hb")] }, { rush: [inst("SPEC-SP1-S", "sp")] }), r), "player1", "XG5-050:hb") - 4000) / 3000,
};

/** ラッシュフェイズの終わりに割り込む側（道そのもの）。 */
const INTERRUPTERS = ["RK-177"];

describe("ラッシュフェイズの終わりとバトルフェイズの開始の効果は、どの道でも発動する", () => {
  it("本文に「バトルフェイズ開始時」「ラッシュフェイズを終えるとき」と書かれた全カードが表にある", () => {
    const written = fullPlayableCatalog.cards.filter((c) => /バトルフェイズ開始時|ラッシュフェイズを終えるとき/.test(c.text ?? "")).map((c) => c.id);
    expect([...written].sort()).toEqual([...Object.keys(AT_BATTLE_START), ...Object.keys(AT_RUSH_END), ...INTERRUPTERS].sort());
  });

  for (const [cardId, fires] of Object.entries({ ...AT_BATTLE_START, ...AT_RUSH_END })) {
    for (const route of ROUTES) it(`${cardId}: ${label(route)} — 1回だけ発動する`, () => expect(fires(route)).toBe(1));
  }
  for (const [cardId, fires] of Object.entries(AT_BATTLE_START)) {
    for (const route of CHARGE_ROUTES) it(`${cardId}: ${label(route)} — バトルフェイズは始まらないので発動しない`, () => expect(fires(route)).toBe(0));
  }
  for (const [cardId, fires] of Object.entries(AT_RUSH_END)) {
    for (const route of CHARGE_ROUTES) it(`${cardId}: ${label(route)} — ラッシュフェイズは終えているので1回だけ発動する`, () => expect(fires(route)).toBe(1));
  }

  it("3枚が同時にあれば、選択を1つずつ開く（どれも失われない）", () => {
    for (const route of ROUTES) {
      const mine: Player = { rush: [inst("XG4-059", "vm")], battle: [inst("XG2-009", "cd"), inst("XG2-009", "cd2")], hand: [inst("XG5-064", "cv")], command: [released("XG4-058", "bm"), ...releasedCat("WB", 1)] };
      expect(askedCards(endRush(board(route, mine), route)), label(route)).toEqual(["XG4-059", "XG2-009", "XG2-009", "XG5-064"]);
    }
  });

  it("選択が済んだら、敵軍はそのままバトルフェイズを続けられる", () => {
    for (const route of ROUTES) {
      let s = endRush(board(route, { rush: [inst("XG4-059", "vm")], battle: [inst("XG2-009", "cd")], command: [released("XG4-058", "bm")] }), route);
      for (let i = 0; i < 10 && s.pendingEffectChoice; i += 1) s = skip(s);
      expect([s.phase, s.activePlayer], label(route)).toEqual(["battle", "player2"]);
      expect(s.battlePhaseStartWaiting).toBeUndefined();
      expect(legal(s).some((a) => a.type === "move_to_battle" && a.playerId === "player2")).toBe(true);
    }
  });

  it("バトルフェイズを行えないターンも、蜂女の選択のあとに RS-470【花の星獣】を確かめる", () => {
    for (const hachi of [false, true]) {
      const route: Route = { hachi, gingat: "charge" };
      const s = board(route, {});
      const skipped: GameState = { ...s, players: { ...s.players, player2: addTurnRuleModifier(s.players.player2, MUSIC_BOX_SKIP_BATTLE_RULE, { sourceCardId: "XG2-060" }) } };
      expect(endRush(skipped, route).phase, label(route)).toBe("charge");
    }
  });
});
