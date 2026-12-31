/**
 * バトルエリアのユニットとの置き換えで、「自軍コマンドをNつホールドしなければバトルエリアに出られない」等を払う（rules/battleEntryInPlace.ts）。
 * 全カードの表は sweep/battleEntryInPlaceAllCards.test.ts。ここは報告の盤面と、表に入らない決まり。
 * 出典: RK-104 クウガTF・RK-330 クウガRT の本文、atwiki/page-1365 Q2・page-1346 Q1（モーフで置き換わる RK-312「はい、コマンドをホールドしてください。」）、
 * atwiki/page-1370 Q2（バトルエリアに出られないカードとは置き換えられない）。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../index";
import type { GameState } from "../types/game";
import { DEFAULT_DRIVERS, freezeProblems, watchedOpened } from "../testing/noFreeze";
import { MORPH_RUSHER } from "./XG2-042-061.helpers";
import { endTurnKeep } from "./XG3-043-062.helpers";
import { act, beltUsed, choiceIds, deckCards, enemyRushes, inst, pick, powerCards, resolveAll, st, sUnit, zoneOf } from "./XG6-045-065.helpers";

const commands = (free: number, total = 5) => Array.from({ length: total }, (_, i) => ({ ...inst("TST-OP-ET", `c${i}`), commandHeld: i >= free }));
const held = (s: GameState) => s.players.player1.command.filter((c) => c.commandHeld).length;
const skip = (s: GameState) => act(s, { type: "skip_effect_choice", playerId: "player1" });

/** RK-080 超変身に クウガ3種を重ね、クウガ（RK-103）がバトルエリアにいる自軍ラッシュフェイズ。 */
const ultra = (free: number, area: "battle" | "rush" = "battle", total = 5) =>
  st({
    phase: "rush",
    player1: {
      [area]: [inst("RK-103", "me")],
      operation: [{ ...inst("RK-080", "op"), stackedCards: [inst("RK-102", "mf"), inst("RK-104", "tf"), inst("RK-330", "rt")] }],
      power: powerCards(12),
      command: commands(free, total),
      deck: deckCards(5),
    },
    player2: { deck: deckCards(5, "e") },
  });
const opened = (s: GameState, target = "RK-103:me") => {
  const a = getLegalActions(s).find((x) => x.type === "activate_resident_operation" && x.targetInstanceId === target);
  expect(a).toBeTruthy();
  return act(s, a!);
};

describe("RK-080 超変身（2026-12-31 報告 ?s=cYk8XAjf）", () => {
  it.each([
    [0, ["RK-102:mf"]],
    [1, ["RK-102:mf"]],
    [2, ["RK-102:mf", "RK-104:tf"]],
    [3, ["RK-102:mf", "RK-104:tf", "RK-330:rt"]],
  ])("バトルエリアのクウガ: リリース状態のコマンドが%iつなら %j を選べる", (free, ids) => {
    expect(choiceIds(opened(ultra(free))).sort()).toEqual([...ids].sort());
  });

  it("ラッシュエリアのクウガとは、コマンドがなくても3枚とも置き換えられ、ホールドもしない", () => {
    const s = opened(ultra(0, "rush"));
    expect(choiceIds(s).sort()).toEqual(["RK-102:mf", "RK-104:tf", "RK-330:rt"]);
    const after = resolveAll(pick(s, "RK-104:tf"));
    expect(zoneOf(after, "player1", "RK-104:tf")).toBe("rush");
    expect(held(after)).toBe(5);
  });

  it("ちょうど足りるなら、そのままホールドして出る（クウガTF 2つ・クウガRT 3つ）", () => {
    for (const [id, n] of [["RK-104:tf", 2], ["RK-330:rt", 3]] as const) {
      const s = pick(opened(ultra(n, "battle", n)), id);
      expect(zoneOf(s, "player1", id)).toBe("battle");
      expect(zoneOf(s, "player1", "RK-103:me")).not.toBe("battle");
      expect(held(s)).toBe(n);
    }
  });

  it("余っているなら、どのコマンドをホールドするか1枚ずつ選ぶ", () => {
    let s = pick(opened(ultra(4, "battle", 4)), "RK-104:tf");
    expect(s.pendingEffectChoice?.effectId).toBe("rider_pass_entry_hold");
    expect(choiceIds(s).sort()).toEqual([0, 1, 2, 3].map((i) => `TST-OP-ET:c${i}`));
    s = pick(s, "TST-OP-ET:c3");
    expect(choiceIds(s)).not.toContain("TST-OP-ET:c3");
    s = pick(s, "TST-OP-ET:c1");
    expect(zoneOf(s, "player1", "RK-104:tf")).toBe("battle");
    expect(s.players.player1.command.filter((c) => c.commandHeld).map((c) => c.instanceId)).toEqual(["TST-OP-ET:c1", "TST-OP-ET:c3"]);
  });

  it("ホールドを選ぶ途中でやめると、何もホールドせず、置き換えも起きない", () => {
    let s = pick(opened(ultra(4, "battle", 4)), "RK-104:tf");
    s = pick(s, "TST-OP-ET:c3");
    s = skip(s);
    expect(s.pendingEffectChoice).toBeFalsy();
    expect(held(s)).toBe(0);
    expect(zoneOf(s, "player1", "RK-103:me")).toBe("battle");
  });

  it("ホールドを選ぶ窓から、CPU（Lv1/3/5）・いつも最後の手で進めても止まらない", () => {
    const start = () => pick(opened(ultra(4, "battle", 4)), "RK-104:tf");
    // 「いつも最初の手」は、超変身を使い続ける（公式Q&A Q6「ラッシュフェイズ中なら何度でも使える」）ので除く。
    expect(freezeProblems(start, { drivers: DEFAULT_DRIVERS.filter((d) => d.kind !== "first") })).toEqual([]);
    expect(watchedOpened(() => ultra(5), ["rider_pass_entry_hold"])).toBe(true);
  });
});

describe("モーフ", () => {
  const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選びこれと置き換えてもよい）";
  const morph = (features: string[], id: string, own: Partial<GameState["players"]["player1"]>) =>
    enemyRushes({ battle: [inst("SPEC-HOST", "me")], power: [...powerCards(8), inst(id, "in")], ...own }, "SPEC-MORPH-RUSHER:e", [MORPH_RUSHER, sUnit("SPEC-HOST", { features, text: MORPH })]);

  it("RK-330 クウガRT は「（モーフで出るときは除く）」なので、コマンドがなくても出られる", () => {
    const s = morph(["仮面ライダー", "男", "アマダム", "ライジング"], "RK-330", { command: commands(0, 2) });
    expect(zoneOf(pick(s, "RK-330:in"), "player1", "RK-330:in")).toBe("battle");
  });

  it("RS-165 狼鬼「自分の手札からカードを2枚選んで捨札にしなければバトルエリアに出られない」: 手札2枚を捨札にして出る。1枚なら選べない", () => {
    const feats = st({ phase: "rush" }).definitions["RS-165"]!.features!;
    const two = pick(morph(feats, "RS-165", { hand: [inst("RS-001", "h1"), inst("RS-001", "h2")] }), "RS-165:in");
    expect(zoneOf(two, "player1", "RS-165:in")).toBe("battle");
    expect(["RS-001:h1", "RS-001:h2"].map((id) => zoneOf(two, "player1", id))).toEqual(["discard", "discard"]);
    expect(morph(feats, "RS-165", { hand: [inst("RS-001", "h1")] }).pendingEffectChoice?.effectId).not.toBe("morph_replacement");
  });

  it("RS-146 ドグランダー「自軍ターン中、…コンビネーションしなければバトルエリアに出られない」は、敵軍ターンのモーフなら出られる", () => {
    const feats = st({ phase: "rush" }).definitions["RS-146"]!.features!;
    expect(zoneOf(pick(morph(feats, "RS-146", {}), "RS-146:in"), "player1", "RS-146:in")).toBe("battle");
  });
});

describe("ターン終了時の置き換え（XG3-045 チャージアップストロンガー・XG3-095 カブタックSM）", () => {
  // XG4-062【アクセルメモリ】: 特徴「加速」を持たない敵軍Sユニットは、コマンドを1つホールドしなければバトルエリアに出られない。
  const accel = { battle: [inst("XG4-062", "bike"), { ...inst("TST-UNIT-0", "biker"), mountedOnInstanceId: "XG4-062:bike" }] };
  for (const [self, partner] of [["XG3-045", "XG3-044"], ["XG3-095", "XG3-094"]] as const)
    for (const area of ["battle", "rush"] as const)
      it.each([0, 1])(`${self}（${area === "battle" ? "バトル" : "ラッシュ"}エリア）: 出るのに1つホールドが要る盤面で、リリース状態のコマンドが%iつ`, (free) => {
        const s = resolveAll(
          endTurnKeep(st({ phase: "battle", player1: { [area]: [inst(self, "me")], discard: [inst(partner, "d")], command: commands(free, 1), deck: deckCards(5) }, player2: { ...accel, deck: deckCards(5, "e") } })),
          [`${partner}:d`],
        );
        const swaps = area === "rush" || free === 1;
        expect(zoneOf(s, "player1", `${partner}:d`)).toBe(swaps ? area : "discard");
        // 「置き換えられなければこれを捨札にする」
        expect(zoneOf(s, "player1", `${self}:me`)).toBe("discard");
      });
});

describe("XG5-078 ファイナルフォームライド", () => {
  // RK-032「※これは自軍ラッシュエリアの特徴「仮面ライダー」を持つユニットを1体捨札にしなければバトルエリアに出られない。」
  const used = (area: "battle" | "rush", rush: string[]) =>
    pick(
      beltUsed("XG5-078", "OT", 6, {
        ...(area === "battle" ? { battle: [inst("TST-UNIT-0", "u")] } : {}),
        rush: [...(area === "rush" ? [inst("TST-UNIT-0", "u")] : []), ...rush.map((id, i) => inst(id, `r${i}`))],
        power: [inst("RK-032", "aa"), inst("RK-102", "mf"), ...powerCards(8)],
      }),
      "TST-UNIT-0:u",
    );

  it("RK-032 アナザーアギト: バトルエリアに出すときは、捨札にする「仮面ライダー」を選んでから出る", () => {
    let s = pick(used("battle", ["RK-103", "RK-105"]), "RK-032:aa");
    expect(s.pendingEffectChoice?.effectId).toBe("xg5_078_entry_discard");
    expect(choiceIds(s).sort()).toEqual(["RK-103:r0", "RK-105:r1"]);
    s = pick(s, "RK-105:r1");
    expect(zoneOf(s, "player1", "RK-105:r1")).toBe("discard");
    expect(zoneOf(s, "player1", "RK-103:r0")).toBe("rush");
    expect(zoneOf(s, "player1", "RK-032:aa")).toBe("battle");
  });

  it("RK-032: 捨札にするユニットがいなければバトルエリアには選べない。ラッシュエリアなら何も捨札にせず出る", () => {
    expect(choiceIds(used("battle", []))).toEqual(["RK-102:mf"]);
    const s = pick(used("rush", ["RK-103"]), "RK-032:aa");
    expect(zoneOf(s, "player1", "RK-032:aa")).toBe("rush");
    expect(zoneOf(s, "player1", "RK-103:r0")).toBe("rush");
  });

  it("捨札を選ぶ窓から進めても止まらない", () => {
    expect(freezeProblems(() => pick(used("battle", ["RK-103", "RK-105"]), "RK-032:aa"))).toEqual([]);
  });
});
