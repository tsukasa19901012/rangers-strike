/**
 * RK-022 ライダーパス・RK-080 超変身・RK-082 オルタフォースの置き換えで、追加条件を持つ重ねたカードを選ぶ（2026-11-30）。
 *
 * 文言「重ねたカードから1枚選び、本来の特徴に「X」を持つ自軍ユニットと置き換えてもよい（必要パワーと追加条件は満たすこと）。」
 * 以前は追加条件を持つカード（「－」も）を候補から外していた。効果のラッシュと同じ手順（R-RUSH-21: 必要パワー確認 →
 * 追加条件の実行 → 出す。rules/effectRush.ts planEffectRush）で満たせば選べる。
 *
 * 置き換える場のユニット自身は追加条件の素材にできない（2026-11-30 利用者の判断。公式Q&Aなし。atwiki/page-128 コメント欄
 * 「入れ替える対象以外に追加条件満たす用の電王SFがないといけない」とも合う）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { pickEffectChoice } from "../ai/helpers";
import { DEFAULT_DRIVERS, freezeProblems } from "../testing/noFreeze";
import { act, cardIn, deckCards, inst, legal, pick, powerCards, skip, st, zoneIds, zoneOf } from "./RK2-022-042.helpers";

type P1 = Partial<GameState["players"]["player1"]>;

/** 置き換えの常駐 opId（stack を重ねて）を置いた、自軍ラッシュフェイズ。 */
const swapBoard = (opId: string, rush: CardInstance[], stack: CardInstance[], power: number, p1: P1 = {}) =>
  st({
    phase: "rush",
    player1: { rush, operation: [{ ...inst(opId, "op"), stackedCards: stack }], power: powerCards(power), deck: deckCards(5), ...p1 },
    player2: { deck: deckCards(5, "e") },
  });

const opIdOf = (s: GameState) => s.players.player1.operation[0]!.instanceId;

/** 起動の合法手で並ぶ、置き換えられる場のユニット。 */
const swapTargets = (s: GameState): string[] =>
  legal(s)
    .filter((a) => a.type === "activate_resident_operation" && a.operationInstanceId === opIdOf(s))
    .map((a) => (a.type === "activate_resident_operation" ? a.targetInstanceId ?? "" : ""));

/** 場のユニット unit を押して起動し、重ねたカード card を選ぶ。 */
const swap = (s: GameState, unit: string, card: string): GameState => {
  const opened = act(s, { type: "activate_resident_operation", playerId: "player1", operationInstanceId: opIdOf(s), targetInstanceId: unit });
  expect(opened.pendingEffectChoice?.effectId).toBe("rider_pass_card");
  expect(opened.pendingEffectChoice?.validInstanceIds).toContain(card);
  return pick(opened, card);
};

const cardChoices = (s: GameState, unit: string): string[] => {
  const opened = act(s, { type: "activate_resident_operation", playerId: "player1", operationInstanceId: opIdOf(s), targetInstanceId: unit });
  return opened.pendingEffectChoice?.effectId === "rider_pass_card" ? opened.pendingEffectChoice.validInstanceIds : [];
};

describe("置き換えの常駐: 追加条件を持つ重ねたカード（「＋」: 自軍ユニットを送る・捨札にする）", () => {
  // RK-140 仮面ライダー電王LF（5＋）: 自軍「仮面ライダー電王PF」1体をパワーゾーンに送る。
  it("RK-022 → RK-140: 置き換えるユニットとは別の電王PFをパワーゾーンに送って置き換える（素材が1体なら自動）", () => {
    const s = swap(swapBoard("RK-022", [inst("RK-152", "pf"), inst("RK-061", "rf")], [inst("RK-140", "lf")], 5), "RK-061:rf", "RK-140:lf");
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneIds(s, "player1", "rush")).toEqual(["RK-140:lf"]);
    expect(zoneOf(s, "player1", "RK-152:pf")).toBe("power");
    expect(s.players.player1.operation[0]!.stackedCards?.map((c) => c.instanceId)).toEqual(["RK-061:rf"]);
  });

  it("RK-022 → RK-140: 置き換える電王PF自身は素材にできない — 電王PFが1体だけなら、そのPFとは置き換えられない（2026-11-30 利用者の判断）", () => {
    const s = swapBoard("RK-022", [inst("RK-152", "pf")], [inst("RK-140", "lf")], 5);
    expect(swapTargets(s)).toEqual([]);
    // 別のユニットがいれば、そのユニットとは置き換えられる（PF を送る）。
    const two = swapBoard("RK-022", [inst("RK-152", "pf"), inst("RK-061", "rf")], [inst("RK-140", "lf")], 5);
    expect(swapTargets(two)).toEqual(["RK-061:rf"]);
    expect(cardChoices(two, "RK-061:rf")).toEqual(["RK-140:lf"]);
  });

  it("RK-022 → RK-140: 素材の候補が2体以上なら選ぶ。見送ると置き換えない", () => {
    const base = swapBoard("RK-022", [inst("RK-152", "pf1"), inst("RK-152", "pf2"), inst("RK-061", "rf")], [inst("RK-140", "lf")], 5);
    const opened = swap(base, "RK-061:rf", "RK-140:lf");
    expect(opened.pendingEffectChoice?.effectId).toBe("rider_pass_material");
    expect(opened.pendingEffectChoice?.validInstanceIds).toEqual(["RK-152:pf1", "RK-152:pf2"]);
    const done = pick(opened, "RK-152:pf2");
    expect(zoneOf(done, "player1", "RK-152:pf2")).toBe("power");
    expect(zoneOf(done, "player1", "RK-152:pf1")).toBe("rush");
    expect(zoneOf(done, "player1", "RK-140:lf")).toBe("rush");
    const skipped = skip(opened);
    expect(zoneIds(skipped, "player1", "rush")).toEqual(["RK-152:pf1", "RK-152:pf2", "RK-061:rf"]);
    expect(skipped.players.player1.power).toHaveLength(5);
  });

  it("RK-022 → RK-140: 必要パワーが足りなければ選べない（必要パワー確認が先）", () => {
    const s = swapBoard("RK-022", [inst("RK-152", "pf"), inst("RK-061", "rf")], [inst("RK-140", "lf")], 4);
    expect(swapTargets(s)).toEqual([]);
  });

  it("RK-022: 置き換えたユニットがライドしていれば、ライド状態を引き継ぐ（追加条件を満たしてから置き換える）", () => {
    const rider = { ...inst("RK-061", "rf"), mountedOnInstanceId: "RK-058:v" };
    const s = swap(swapBoard("RK-022", [inst("RK-152", "pf"), rider, inst("RK-058", "v")], [inst("RK-140", "lf")], 5), "RK-061:rf", "RK-140:lf");
    expect(cardIn(s, "player1", "RK-140:lf")?.mountedOnInstanceId).toBe("RK-058:v");
  });

  // XG1-054 仮面ライダーアギトSHF（5＋）: 自軍「仮面ライダーアギトBF」1体を捨札にする。
  it("RK-082 → XG1-054: 別のアギトBFを捨札にして置き換える", () => {
    const s = swap(swapBoard("RK-082", [inst("XG1-053", "bf"), inst("RK-105", "sf")], [inst("XG1-054", "shf")], 5), "RK-105:sf", "XG1-054:shf");
    expect(zoneOf(s, "player1", "XG1-054:shf")).toBe("rush");
    expect(zoneOf(s, "player1", "XG1-053:bf")).toBe("discard");
    // アギトBF を置き換えるときは、そのBF自身を素材にできない。
    expect(swapTargets(swapBoard("RK-082", [inst("XG1-053", "bf")], [inst("XG1-054", "shf")], 5))).toEqual([]);
  });

  // SX-002 仮面ライダークウガRU（7＋）: カード名に「クウガ」を含む自軍ユニット1体を捨札にする。
  it("RK-080 → SX-002: 置き換えるクウガ以外の「クウガ」を捨札にする", () => {
    const s = swap(swapBoard("RK-080", [inst("RK-029", "mf"), inst("RK-103", "pf")], [inst("SX-002", "ru")], 7), "RK-103:pf", "SX-002:ru");
    expect(zoneOf(s, "player1", "SX-002:ru")).toBe("rush");
    expect(zoneOf(s, "player1", "RK-029:mf")).toBe("discard");
    expect(s.players.player1.operation[0]!.stackedCards?.map((c) => c.instanceId)).toEqual(["RK-103:pf"]);
  });
});

describe("置き換えの常駐: 必要パワー「－」（捨札にすれば必要パワー0）", () => {
  // RK-334 仮面ライダー電王LF（7－）: 特徴「DEN-O」を持つ自軍ユニット1体を捨札にすれば必要パワー0になる。
  it("RK-022 → RK-334: パワーが7未満でも、別の「DEN-O」ユニットを捨札にすれば置き換えられる", () => {
    const s = swap(swapBoard("RK-022", [inst("RK-061", "rf"), inst("RK-066", "sf")], [inst("RK-334", "lf")], 2), "RK-066:sf", "RK-334:lf");
    expect(zoneOf(s, "player1", "RK-334:lf")).toBe("rush");
    expect(zoneOf(s, "player1", "RK-061:rf")).toBe("discard");
  });

  it("RK-022 → RK-334: パワーが7未満で、置き換えるユニットしか「DEN-O」がいなければ選べない", () => {
    expect(swapTargets(swapBoard("RK-022", [inst("RK-066", "sf")], [inst("RK-334", "lf")], 2))).toEqual([]);
  });

  it("RK-022 → RK-334: パワーが7なら、追加条件を使うか選べる（使わなければ何も捨札にしない）", () => {
    expect(swapTargets(swapBoard("RK-022", [inst("RK-066", "sf")], [inst("RK-334", "lf")], 7))).toEqual(["RK-066:sf"]);
    const base = swapBoard("RK-022", [inst("RK-061", "rf"), inst("RK-066", "sf")], [inst("RK-334", "lf")], 7);
    const opened = swap(base, "RK-066:sf", "RK-334:lf");
    expect(opened.pendingEffectChoice?.effectId).toBe("rider_pass_pay_mode");
    expect(opened.pendingEffectChoice?.validInstanceIds).toEqual(["zord_down", "pay_power"]);
    const power = pick(opened, "pay_power");
    expect(zoneIds(power, "player1", "rush")).toEqual(["RK-061:rf", "RK-334:lf"]);
    const down = pick(opened, "zord_down");
    expect(zoneOf(down, "player1", "RK-061:rf")).toBe("discard");
    expect(zoneOf(down, "player1", "RK-334:lf")).toBe("rush");
  });

  // RK-271 仮面ライダークウガRM（7－）: 特徴「アマダム」を持つ自軍ユニット1体を捨札にすれば必要パワー0になる。
  it("RK-080 → RK-271: 別の「アマダム」ユニットを捨札にして置き換える", () => {
    const s = swap(swapBoard("RK-080", [inst("RK-029", "mf"), inst("RK-103", "pf")], [inst("RK-271", "rm")], 0), "RK-029:mf", "RK-271:rm");
    expect(zoneOf(s, "player1", "RK-271:rm")).toBe("rush");
    expect(zoneOf(s, "player1", "RK-103:pf")).toBe("discard");
  });

  // XG1-052 仮面ライダーアギトTF（7－）: 自軍「仮面ライダーアギトGF」1体を捨札にすれば必要パワー0になる。
  it("RK-082 → XG1-052: アギトGFを置き換えるときは、そのGF自身を捨札にできない", () => {
    expect(swapTargets(swapBoard("RK-082", [inst("RK-162", "gf")], [inst("XG1-052", "tf")], 0))).toEqual([]);
    const s = swap(swapBoard("RK-082", [inst("RK-162", "gf"), inst("RK-105", "sf")], [inst("XG1-052", "tf")], 0), "RK-105:sf", "XG1-052:tf");
    expect(zoneOf(s, "player1", "RK-162:gf")).toBe("discard");
    expect(zoneOf(s, "player1", "XG1-052:tf")).toBe("rush");
  });
});

describe("置き換えの常駐: そのほかの追加条件", () => {
  // XG7-040 仮面ライダー電王LF×モモタロス（6＋）: 追加で自軍コマンドを1つホールドする。
  it("RK-022 → XG7-040: リリース状態のコマンドを1つホールドして置き換える。無ければ選べない", () => {
    const cmd = inst("RK-061", "cmd");
    const s = swap(swapBoard("RK-022", [inst("RK-066", "sf")], [inst("XG7-040", "mo")], 6, { command: [cmd] }), "RK-066:sf", "XG7-040:mo");
    expect(zoneOf(s, "player1", "XG7-040:mo")).toBe("rush");
    expect(s.players.player1.command[0]?.commandHeld).toBe(true);
    expect(swapTargets(swapBoard("RK-022", [inst("RK-066", "sf")], [inst("XG7-040", "mo")], 6))).toEqual([]);
    expect(swapTargets(swapBoard("RK-022", [inst("RK-066", "sf")], [inst("XG7-040", "mo")], 6, { command: [{ ...cmd, commandHeld: true }] }))).toEqual([]);
  });

  it("RK-022 → XG7-040: ホールドできるコマンドが2つ以上なら選ぶ", () => {
    const s = swapBoard("RK-022", [inst("RK-066", "sf")], [inst("XG7-040", "mo")], 6, { command: [inst("RK-061", "c1"), inst("RK-061", "c2")] });
    const opened = swap(s, "RK-066:sf", "XG7-040:mo");
    expect(opened.pendingEffectChoice?.effectId).toBe("rider_pass_material");
    expect(opened.pendingEffectChoice?.kind).toBe("select_command");
    const done = pick(opened, "RK-061:c2");
    expect(done.players.player1.command.map((c) => !!c.commandHeld)).toEqual([false, true]);
    expect(zoneOf(done, "player1", "XG7-040:mo")).toBe("rush");
  });

  // XP-016 仮面ライダークウガRU・レッドアイ（7＋）: 特徴「仮面ライダー」を持つ捨札が自軍と敵軍で合計8枚以上ある。
  it("RK-080 → XP-016: 「仮面ライダー」の捨札が8枚以上なら置き換えられる。7枚なら選べない", () => {
    const riders = (n: number) => Array.from({ length: n }, (_, i) => inst("RK-061", `d${i}`));
    const stack = [inst("XP-016", "re")];
    expect(swapTargets(swapBoard("RK-080", [inst("RK-103", "pf")], stack, 7, { discard: riders(7) }))).toEqual([]);
    const s = swap(swapBoard("RK-080", [inst("RK-103", "pf")], stack, 7, { discard: riders(8) }), "RK-103:pf", "XP-016:re");
    expect(zoneOf(s, "player1", "XP-016:re")).toBe("rush");
  });

  // SK-004 仮面ライダークウガUF（7＋）: 自軍常駐置き場のカードを4枚選び捨札にする。
  it("RK-080 → SK-004: 超変身に重ねた、置き換えて出すカード以外のカード4枚を捨札にする（超変身自身と SK-004 は素材にしない）", () => {
    const others = (n: number) => Array.from({ length: n }, (_, i) => inst("RK-104", `x${i}`));
    // 重ねたほかのカード（クウガTF）とは置き換えられるが、SK-004 は素材が3枚しかないので選べない。
    expect(cardChoices(swapBoard("RK-080", [inst("RK-103", "pf")], [inst("SK-004", "uf"), ...others(3)], 7), "RK-103:pf")).toEqual(others(3).map((c) => c.instanceId));
    let s = swap(swapBoard("RK-080", [inst("RK-103", "pf")], [inst("SK-004", "uf"), ...others(4)], 7), "RK-103:pf", "SK-004:uf");
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    expect(s.players.player1.operation.map((c) => c.instanceId)).toEqual(["RK-080:op"]);
    expect(s.players.player1.operation[0]!.stackedCards?.map((c) => c.instanceId)).toEqual(["RK-103:pf"]);
    // 置き換えはラッシュ（atwiki/page-1413）なので【凄まじき戦士】で、この追加条件で捨札にした4枚をウラ向きで重ねる
    // （2026-12-16 不具合報告: 0枚として扱い、何も重ねなかった）。
    expect(s.pendingEffectChoice?.sourceCardId).toBe("SK-004");
    for (const c of others(4)) if (s.pendingEffectChoice?.validInstanceIds.includes(c.instanceId)) s = pick(s, c.instanceId);
    const uf = s.players.player1.rush.find((c) => c.instanceId === "SK-004:uf")!;
    expect(uf.stackedCards?.map((c) => c.instanceId).sort()).toEqual(others(4).map((c) => c.instanceId).sort());
    expect(uf.stackedCards?.every((c) => c.faceDown)).toBe(true);
    expect(s.players.player1.discard).toEqual([]);
  });
});

describe("置き換えの常駐: 追加条件で選んだカードに重なっていたカード（2026-12-19 報告 ?s=DPbVXsqb の横展開）", () => {
  // 選んだ別の超変身に重なっていたカードは、その超変身の「重ねたカードはすべて捨札になる」で捨札になるだけで、
  // 「この追加条件で捨札にしたカード」ではない。【凄まじき戦士】で重ねるのは選んだ4枚だけ。
  it("RK-080 → SK-004: 素材に別の超変身を選んでも、その下のカードは重ねない", () => {
    const others = Array.from({ length: 3 }, (_, i) => inst("RK-104", `x${i}`));
    const s0 = st({
      phase: "rush",
      player1: {
        rush: [inst("RK-103", "pf")],
        operation: [
          { ...inst("RK-080", "op"), stackedCards: [inst("SK-004", "uf"), ...others] },
          { ...inst("RK-080", "r2"), stackedCards: [inst("RK-103", "y0"), inst("RK-103", "y1")] },
        ],
        power: powerCards(7),
        deck: deckCards(5),
      },
      player2: { deck: deckCards(5, "e") },
    });
    let s = swap(s0, "RK-103:pf", "SK-004:uf");
    // 候補（常駐置き場のカード）が4枚より多いので選ぶ。以前は場のユニットでないため選べず、見送るしかなかった。
    expect(s.pendingEffectChoice?.effectId).toBe("rider_pass_material");
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("RK-080:r2");
    expect(legal(s).filter((a) => a.type === "resolve_effect_choice")).toHaveLength(6);
    for (const id of [...others.map((c) => c.instanceId), "RK-080:r2"]) s = pick(s, id);
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    for (const id of ["RK-080:r2", ...others.map((c) => c.instanceId)]) {
      if (s.pendingEffectChoice?.sourceCardId === "SK-004" && s.pendingEffectChoice.validInstanceIds.includes(id)) s = pick(s, id);
    }
    const uf = s.players.player1.rush.find((c) => c.instanceId === "SK-004:uf")!;
    expect(uf.stackedCards?.map((c) => c.instanceId).sort()).toEqual(["RK-080:r2", ...others.map((c) => c.instanceId)].sort());
    expect(zoneOf(s, "player1", "RK-103:y0")).toBe("discard");
    expect(zoneOf(s, "player1", "RK-103:y1")).toBe("discard");
  });
});

describe("置き換えの常駐: CPU とフリーズ・ループの回帰", () => {
  const lfBoard = () => swapBoard("RK-022", [inst("RK-152", "pf1"), inst("RK-152", "pf2"), inst("RK-061", "rf")], [inst("RK-140", "lf")], 5);

  it("CPU: 素材の選択の先まで読んで、電王LFに置き換える", () => {
    const s = lfBoard();
    const a = legal(s).find((x) => x.type === "activate_resident_operation" && x.targetInstanceId === "RK-061:rf");
    let state = act(s, a!);
    for (let i = 0; i < 4 && state.pendingEffectChoice; i += 1) {
      const choice = pickEffectChoice(state, state.pendingEffectChoice, legal(state));
      expect(choice?.type).toBe("resolve_effect_choice");
      state = act(state, choice!);
    }
    expect(zoneOf(state, "player1", "RK-140:lf")).toBe("rush");
  });

  it("どの選び方でも止まる（フリーズ・ループの回帰: CPU Lv1/Lv3/Lv5・いつも最初の手・いつも最後の手）", () => {
    const watch = ["rider_pass_unit", "rider_pass_card", "rider_pass_material", "rider_pass_pay_mode", "rider_pass_destination"];
    // 「いつも最初の手」は、追加条件のない重ねたカードとの置き換えを何度でも選び続ける（Q6「ラッシュフェイズ中なら何度でも使える」。
    // 選ぶ側がやめればいつでも止まるので、フリーズではない）。ここでは CPU と「いつも最後の手」（見送り・ターンを進める）で確かめる。
    const drivers = DEFAULT_DRIVERS.filter((d) => d.kind !== "first");
    expect(freezeProblems(lfBoard, { watch, maxOpen: 6, steps: 200, drivers })).toEqual([]);
    const mixed = () =>
      swapBoard("RK-022", [inst("RK-061", "rf"), inst("RK-066", "sf")], [inst("RK-334", "lf"), inst("XG7-040", "mo"), inst("RK-062", "af")], 7, {
        command: [inst("RK-061", "c1"), inst("RK-061", "c2")],
      });
    expect(freezeProblems(mixed, { watch, maxOpen: 8, steps: 200, drivers })).toEqual([]);
  }, 120_000);
});
