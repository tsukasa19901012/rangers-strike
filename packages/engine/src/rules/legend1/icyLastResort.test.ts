/**
 * RS-359 デンジ犬アイシー【最後の手段】と、合体の素材を選ぶ窓（rules/fusionMaterialPick.ts）。
 * どの素材を補うかの全カードの網羅は sweep/icyMaterialChoiceAllCards.test.ts。ここは窓の開け閉め・効果のラッシュ・補えない追加条件。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../../core/applyAction";
import { getFusionPickActions, getLegalActions } from "../../core/legalActions";
import type { GameAction } from "../../types/actions";
import type { CardInstance, GameState } from "../../types/game";
import { DEFS, canStartRush, choiceIds, inst, pick, playOp, powerCards, releasedCat, rushBoard, zoneOf } from "../../cardSpec/XG6-001-022.helpers";

const P = "player1" as const;
const act = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  expect(r.ok, `${JSON.stringify(a)} ${r.ok ? "" : r.error}`).toBe(true);
  return (r as { state: GameState }).state;
};
const open = (s: GameState, id: string) => act(s, { type: "pick_fusion_materials", playerId: P, instanceId: id });
const confirm = (s: GameState) => act(s, { type: "confirm_effect_choice", playerId: P });
const pay = (s: GameState) => {
  const p = s.pendingCommandPayment!;
  return act(s, { type: "resolve_command_payment", playerId: P, commandInstanceIds: p.validInstanceIds.slice(0, p.totalNeeded) });
};
const ids = (cards: CardInstance[]) => cards.map((c) => c.instanceId);

/** 報告の形: 場にバイオジェット1号とアイシー2体、山札に1号・2号、手札にバイオロボ。 */
const report = (icy = 2, rush: CardInstance[] = [inst("RS-128", "f1")]) =>
  rushBoard({
    hand: [inst("RS-127", "bio")],
    rush: [...rush, ...Array.from({ length: icy }, (_, i) => inst("RS-359", `i${i}`))],
    deck: [inst("RS-110", "a"), inst("RS-128", "d1"), inst("RS-110", "b"), inst("RS-129", "d2"), inst("RS-110", "c")],
    command: releasedCat("OT", 1),
    power: powerCards(7),
  });

describe("RS-359【最後の手段】: 合体の素材を選ぶ窓", () => {
  it("報告（2026-12-26 ?s=MrWobbMk）: 場のバイオジェット1号を残し、アイシー2体で山札の1号・2号を補える", () => {
    let s = open(report(), "RS-127:bio");
    expect(choiceIds(s).sort()).toEqual(["RS-128:d1", "RS-128:f1", "RS-129:d2"]);
    s = pick(s, "RS-128:d1");
    // 1号の枠は埋まったので、残りは2号だけ。
    expect(choiceIds(s)).toEqual(["RS-129:d2"]);
    s = pay(confirm(pick(s, "RS-129:d2")));
    expect(zoneOf(s, P, "RS-127:bio")).toBe("rush");
    expect(zoneOf(s, P, "RS-128:f1")).toBe("rush");
    for (const id of ["RS-359:i0", "RS-359:i1", "RS-128:d1", "RS-129:d2"]) expect(zoneOf(s, P, id)).toBe("discard");
    expect(ids(s.players[P].deck).sort()).toEqual(["RS-110:a", "RS-110:b", "RS-110:c"]);
  });

  it("場のバイオジェット1号を選べば、使うアイシーは1体だけ（2体目と、選ばなかった山札の1号は動かない）", () => {
    let s = confirm(pick(pick(open(report(), "RS-127:bio"), "RS-128:f1"), "RS-129:d2"));
    // 確定した時点で、選ばなかった候補は山札に戻っている。
    expect(ids(s.players[P].deck)).toContain("RS-128:d1");
    s = pay(s);
    expect(zoneOf(s, P, "RS-128:f1")).toBe("discard");
    expect(zoneOf(s, P, "RS-128:d1")).toBe("deck");
    expect(s.players[P].rush.filter((c) => c.cardId === "RS-359")).toHaveLength(1);
  });

  it("アイシーが1体なら、山札から補えるのは1枚だけ（組み合わせが1通りなので、窓を出さずに自動で決まる）", () => {
    expect(getFusionPickActions(report(1))).toEqual([]);
    expect(canStartRush(report(1), P, "RS-127:bio")).toBe(true);
  });

  it("素材が場にそろっていても、アイシーで補うかを選べる。CPU の合法手は変わらない（場の素材だけで自動）", () => {
    const s = report(1, [inst("RS-128", "f1"), inst("RS-129", "f2")]);
    expect(choiceIds(open(s, "RS-127:bio")).sort()).toEqual(["RS-128:d1", "RS-128:f1", "RS-129:d2", "RS-129:f2"]);
    expect(getLegalActions(s).some((a) => a.type === "pick_fusion_materials")).toBe(false);
    const auto = pay(act(s, getLegalActions(s).find((a) => a.type === "initiate_command_payment")!));
    expect(zoneOf(auto, P, "RS-359:i0")).toBe("rush");
    expect(auto.players[P].deck).toHaveLength(5);
  });

  it("窓を閉じる・支払いをやめると、山札の並びもアイシーも元のまま。やめたあとも、別の素材で出し直せる（何度でも）", () => {
    const start = report();
    let s = start;
    const same = () => {
      expect(ids(s.players[P].deck)).toEqual(ids(start.players[P].deck));
      expect(ids(s.players[P].rush)).toEqual(ids(start.players[P].rush));
      expect(JSON.stringify(s.players)).toBe(JSON.stringify(start.players));
    };
    for (let i = 0; i < 3; i++) {
      s = act(open(s, "RS-127:bio"), { type: "skip_effect_choice", playerId: P });
      same();
      s = confirm(pick(pick(open(s, "RS-127:bio"), "RS-128:d1"), "RS-129:d2"));
      s = act(s, { type: "cancel_command_payment", playerId: P });
      same();
    }
    s = pay(confirm(pick(pick(open(s, "RS-127:bio"), "RS-128:f1"), "RS-129:d2")));
    expect(zoneOf(s, P, "RS-127:bio")).toBe("rush");
  });

  it("効果で合体ユニットを出すとき（RS-605 異次元からの翼 → セイクウオー）も、素材が場にそろっていればアイシーで補うかを選べる", () => {
    const base = rushBoard({
      hand: [inst("RS-605", "op")],
      rush: [inst("RS-359", "i0"), inst("RS-668", "ft"), inst("RS-666", "fk"), inst("RS-667", "fj")],
      deck: [inst("RS-686", "sk"), inst("RS-667", "dj"), inst("RS-110", "x")],
      command: releasedCat("OT", 1),
      power: powerCards(9),
    });
    const play = (s: GameState) => {
      const r = playOp(s, P, "RS-605:op");
      expect(r.ok, r.error).toBe(true);
      return choiceIds(r.state).includes("RS-686:sk") ? pick(r.state, "RS-686:sk") : r.state;
    };
    let s = play({ ...base, fusionPickPlayers: [P] });
    expect(choiceIds(s).sort()).toEqual(["RS-666:fk", "RS-667:dj", "RS-667:fj", "RS-668:ft"]);
    s = confirm(pick(pick(pick(s, "RS-668:ft"), "RS-666:fk"), "RS-667:dj"));
    expect(zoneOf(s, P, "RS-686:sk")).toBe("rush");
    expect(zoneOf(s, P, "RS-667:fj")).toBe("rush");
    for (const id of ["RS-359:i0", "RS-667:dj", "RS-668:ft", "RS-666:fk"]) expect(zoneOf(s, P, id)).toBe("discard");
    expect(JSON.stringify(s.players)).not.toContain("icyPhantomDeckIndex");
    // 選ばない側（CPU）は今までどおり、場の素材で自動。
    const auto = play(base);
    expect(zoneOf(auto, P, "RS-686:sk")).toBe("rush");
    expect(zoneOf(auto, P, "RS-359:i0")).toBe("rush");
  });
});

describe("RS-359【最後の手段】で補えない追加条件", () => {
  // 「必要なユニットの1体を捨札にしたことにできる」— パワーゾーンに送る追加条件は満たせない（atwiki/page-549 のカード評価。使えるカードの一覧も
  // 「エンジンオーG9（追加条件変更時）」）。直す前は、山札のカードがパワーゾーンに置かれ、アイシーは捨札にもならなかった。
  for (const [unit, material] of [["RS-569", "RS-042"], ["RS-592", "RS-591"], ["XG2-035", "RS-042"]] as const) {
    it(`${unit} ${(DEFS[unit] as { name: string }).name}（合体ユニットをパワーゾーンに送る）は、足りない素材を補えない`, () => {
      const others: Record<string, string> = { "RS-569": "RS-571", "RS-592": "RS-515", "XG2-035": Object.keys(DEFS).find((id) => (DEFS[id] as { name: string }).name === "ブラストバギー")! };
      const full = (deck: CardInstance[], rush: CardInstance[]) =>
        rushBoard({ hand: [inst(unit, "u")], rush: [inst("RS-359", "i0"), inst("RS-359", "i1"), ...rush], deck, command: releasedCat("OT", 2), power: powerCards(15) });
      expect(canStartRush(full([inst(material, "m")], [inst(others[unit]!, "o")]), P, `${unit}:u`)).toBe(false);
      expect(canStartRush(full([], [inst(others[unit]!, "o"), inst(material, "m")]), P, `${unit}:u`)).toBe(true);
    });
  }

  it("RS-571 デカバイクロボの「デカバイク」はビークルなので補えない（「必要なユニットのカード」。atwiki/page-1214 のカード評価）", () => {
    const bike = Object.keys(DEFS).find((id) => (DEFS[id] as { name: string }).name === "デカバイク")!;
    const s = (deck: CardInstance[], rush: CardInstance[]) =>
      rushBoard({ hand: [inst("RS-571", "u")], rush: [inst("RS-359", "i0"), ...rush], deck, command: releasedCat("OT", 2), power: powerCards(12) });
    expect(canStartRush(s([inst(bike, "b")], []), P, "RS-571:u")).toBe(false);
    expect(canStartRush(s([], [inst(bike, "b")]), P, "RS-571:u")).toBe(true);
  });
});

describe("素材を選ぶ窓と、変更された追加条件・やめたラッシュ", () => {
  const engine = Object.keys(DEFS).filter((id) => /^RS-/.test(id) && (DEFS[id] as { features?: string[] }).features?.includes("炎神"));
  const flames = (n: number) => Array.from({ length: n }, (_, i) => inst(engine[i % engine.length]!, `p${i}`));

  // 合体の素材も2組そろっていると、変更後の追加条件なのに「合体の素材を選ぶ」窓だけが出て、開けず、ラッシュできなかった。
  it("RS-663 エンジンオーG12: 追加条件が「炎神のLユニット1体」に変わっていれば、合体の素材が2組あっても、その1体を選んで出せる", () => {
    const s = rushBoard({
      hand: [inst("RS-663", "u")],
      rush: [inst("RS-515", "a"), inst("RS-515", "b"), inst("RS-591", "c"), inst("RS-686", "d"), inst("RS-665", "e")],
      command: releasedCat("OT", 1),
      power: flames(13),
    });
    expect(getFusionPickActions(s)).toEqual([]);
    const begun = act(s, { type: "begin_zord_setup", playerId: P, zordInstanceId: "RS-663:u" });
    expect([...begun.pendingZordSetup!.validInstanceIds].sort()).toEqual(["RS-515:a", "RS-515:b", "RS-591:c", "RS-665:e", "RS-686:d"]);
    // 炎神のパワーが足りなければ、合体の素材を選ぶ窓。
    const plain = { ...s, players: { ...s.players, [P]: { ...s.players[P], power: powerCards(13) } } };
    expect(getFusionPickActions(plain)).toHaveLength(1);
  });

  it("XG6-019 ダイボウケン: 捨札7枚以上で追加条件が「イエローのSユニット1体」に変わっているときも、合体の素材の窓は出ない", () => {
    const parts = ["ゴーゴーダンプ", "ゴーゴーフォーミュラ", "ゴーゴージャイロ", "ゴーゴードーザー", "ゴーゴーマリン"].map((n) => Object.keys(DEFS).find((id) => (DEFS[id] as { name: string }).name === n)!);
    const board = (discard: number) =>
      rushBoard({
        hand: [inst("XG6-019", "u")],
        rush: [...parts.map((id, i) => inst(id, `m${i}`)), inst(parts[0]!, "n0"), inst("RS-150", "s"), inst("RS-356", "yellow")],
        discard: Array.from({ length: discard }, (_, i) => inst("RS-110", `x${i}`)),
        command: releasedCat("ET", 1),
        power: powerCards(12),
      });
    expect(getFusionPickActions(board(6))).toHaveLength(1);
    expect(getFusionPickActions(board(7))).toEqual([]);
    expect(canStartRush(board(7), P, "XG6-019:u")).toBe(true);
  });

  it("素材を選んだあと支払いをやめ、選んだ素材が場からいなくなっても、残った素材で出せる", () => {
    const s0 = report(0, [inst("RS-128", "f1"), inst("RS-128", "g1"), inst("RS-129", "f2")]);
    let s = confirm(pick(pick(open(s0, "RS-127:bio"), "RS-128:g1"), "RS-129:f2"));
    s = act(s, { type: "cancel_command_payment", playerId: P });
    expect(s.players[P].fusionMaterialPick).toBeUndefined();
    s = { ...s, players: { ...s.players, [P]: { ...s.players[P], rush: s.players[P].rush.filter((c) => c.instanceId !== "RS-128:g1") } } };
    expect(canStartRush(s, P, "RS-127:bio")).toBe(true);
  });
});
