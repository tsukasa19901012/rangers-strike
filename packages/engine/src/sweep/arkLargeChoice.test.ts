/**
 * XG6-053 仮面ライダーアークが2体以上同時に L ユニットになれるとき、どれを L ユニットにするかをターンプレイヤーが選ぶ。
 *
 * 出典: atwiki/page-2308 Q1（公式Q&A）「まず、ターンプレイヤーの任意の選択で1体目の「XG6-053 仮面ライダーアーク」の「これ以外のユニットが
 * Sユニットだけなら、これはLユニットになり、BP＋2000される」のテキストを解決します。この時点で、場にはLユニットがあるので、2体目以降の
 * 「XG6-053 仮面ライダーアーク」はSユニットのままになります。」 以前は、先に並んでいるほうが自動で L ユニットになっていた（2026-12-30）。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { effectiveBp, unitSizeOf } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { pickCpuAction } from "../ai";
import { ARK_LARGE_CHOICE_KEY } from "../rules/loopPriority";
import { settleUnitSizes } from "../rules/sizeSync";
import { freezeProblems, watchedOpened } from "../testing/noFreeze";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, base, plainOperations, plainUnits, real } from "./rushBoard";

const ARK = "XG6-053";
const mk = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });
type Side = { hand?: CardInstance[]; rush?: CardInstance[]; battle?: CardInstance[] };
const small = plainUnits.find((d) => d.sp === undefined && d.category === "WB")!;
/** アーク（BP7000）に負ける M ユニット。 */
const medium = all.find((d) => real(d) && d.type === "unit" && d.size === "M" && (d.bp ?? 0) < 5000 && !d.text)!;
const large = all.find((d) => d.id === "RS-410")!;
const commands = (p: string) => (["OT", "ET", "MA", "WB", "DA"] as const).map((c) => mk(plainOperations.find((d) => d.category === c)!.id, `${p}-${c}`, { commandHeld: false }));

function board(phase: "rush" | "battle", p1: Side, p2: Side = {}, active: PlayerId = "player1"): GameState {
  const side = (id: PlayerId, s: Side) => ({
    ...base.players[id],
    hand: s.hand ?? [],
    rush: s.rush ?? [],
    battle: s.battle ?? [],
    operation: [],
    command: commands(id),
    power: Array.from({ length: 10 }, (_, i) => mk(plainUnits[i + (id === "player1" ? 0 : 20)]!.id, `${id}-pw${i}`, { faceDown: false })),
    discard: [],
    exile: [],
    deck: base.players[id].deck.slice(0, 20),
    hasChargedThisTurn: true,
  });
  return settleUnitSizes({ ...base, turn: 5, phase, activePlayer: active, log: [], players: { player1: side("player1", p1), player2: side("player2", p2) } } as GameState);
}
const act = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
const find = (s: GameState, id: string) => {
  for (const p of ["player1", "player2"] as const) {
    const card = [...s.players[p].rush, ...s.players[p].battle].find((c) => c.instanceId === id);
    if (card) return { p, card };
  }
  throw new Error(`${id} が場にない`);
};
const size = (s: GameState, id: string) => unitSizeOf(s.definitions, find(s, id).card);
const bp = (s: GameState, id: string) => effectiveBp(s, find(s, id).p, find(s, id).card);
const choosing = (s: GameState) => s.pendingEffectChoice?.effectId === "loop_priority";
const choose = (s: GameState, id: string) => act(s, { type: "resolve_effect_choice", playerId: s.pendingEffectChoice!.playerId, instanceId: id });
/** 手札の id を使い（出し）、target を選べるなら選んで、アークの選択か終わりまで進める。 */
function play(s: GameState, first: (a: GameAction) => boolean, target?: string): GameState {
  let next = act(s, getLegalActions(s).find(first)!);
  for (let i = 0; i < 20 && !choosing(next); i++) {
    if (!Object.entries(next).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))) break;
    const who = getActionPlayerId(next);
    const acts = getLegalActions(next).filter((a) => a.playerId === who && !/cancel/.test(a.type));
    next = act(next, (target && acts.find((a) => JSON.stringify(a).includes(`"${target}"`))) || (acts.find((a) => /^skip|^pass|decline/.test(a.type)) ?? acts[0]!));
  }
  return next;
}
const names = (id: string) => (a: GameAction) => JSON.stringify(a).includes(`"${id}"`);
const attack = (from: string, to: string) => (a: GameAction) => a.type === "battle" && a.attackerInstanceId === from && a.defenderInstanceId === to;

describe("XG6-053 仮面ライダーアーク2体: L ユニットになるほうをターンプレイヤーが選ぶ", () => {
  /** 相手の M ユニットがいる間は、どちらのアークも S ユニット。それを撃破すると、2体が同時に条件を満たす。 */
  const beforeKill = () => board("battle", { battle: [mk(ARK, "a"), mk(ARK, "b")], rush: [mk("RS-364", "hs")] }, { battle: [mk(medium.id, "m"), mk(small.id, "e")] });
  const afterKill = () => play(beforeKill(), attack("a", "m"));

  it("相手の M ユニットをアタックで撃破したら選択が開き、選んだほうだけが L ユニットになる（?s=gyx3FTz5 の流れ）", () => {
    expect([size(beforeKill(), "a"), size(beforeKill(), "b")]).toEqual(["S", "S"]);
    const s = afterKill();
    expect(choosing(s)).toBe(true);
    expect(s.pendingEffectChoice?.playerId).toBe("player1");
    expect(s.pendingEffectChoice?.sourceCardId).toBe(ARK);
    expect(s.pendingEffectChoice?.optional).toBe(false);
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["a", "b"]);
    for (const [picked, other] of [["a", "b"], ["b", "a"]] as const) {
      const t = choose(s, picked);
      expect(t.pendingEffectChoice).toBeUndefined();
      expect([size(t, picked), size(t, other)], picked).toEqual(["L", "S"]);
      // L は 7000 + 2000（自分の※）、S は 7000 + 3000（ヘルサターン総統）。
      expect([bp(t, picked), bp(t, other)], picked).toEqual([9000, 10000]);
    }
  });

  it("選んだあとは、ほかの行動をしても選び直さず、選んだほうが L ユニットのまま", () => {
    let s = choose(afterKill(), "b");
    s = play(s, attack("b", "e"));
    expect(choosing(s)).toBe(false);
    expect([size(s, "a"), size(s, "b")]).toEqual(["S", "L"]);
  });

  it("ターンが変わっても選び直さず、選んだほうが L ユニットのまま", () => {
    let s = choose(afterKill(), "b");
    const turn = s.turn;
    for (let i = 0; i < 30 && s.turn < turn + 2; i++) {
      expect(choosing(s)).toBe(false);
      const who = getActionPlayerId(s);
      const acts = getLegalActions(s).filter((a) => a.playerId === who);
      s = act(s, acts.find((a) => /^skip|^pass/.test(a.type)) ?? acts.find((a) => a.type === "end_phase") ?? acts[0]!);
    }
    expect(s.turn).toBe(turn + 2);
    expect([size(s, "a"), size(s, "b")]).toEqual(["S", "L"]);
  });

  it("オペレーションで L ユニットを撃破したときも選ぶ", () => {
    const s = play(board("rush", { hand: [mk("RS-009", "bazooka")], rush: [mk(ARK, "a"), mk(ARK, "b")] }, { battle: [mk(large.id, "l")] }), names("bazooka"), "l");
    expect(choosing(s)).toBe(true);
    expect(size(choose(s, "b"), "b")).toBe("L");
  });

  it("両軍に1体ずつでも、選ぶのはターンプレイヤー（相手のアークも選べる）", () => {
    for (const active of ["player1", "player2"] as const) {
      const other = active === "player1" ? "player2" : "player1";
      const sides: Record<PlayerId, Side> = { player1: {}, player2: {} };
      sides[active] = { battle: [mk(ARK, "mine")] };
      sides[other] = { battle: [mk(medium.id, "m")], rush: [mk(ARK, "theirs")] };
      const s = play(board("battle", sides.player1, sides.player2, active), attack("mine", "m"));
      expect(choosing(s), active).toBe(true);
      expect(s.pendingEffectChoice?.playerId).toBe(active);
      expect([...s.pendingEffectChoice!.validInstanceIds].sort()).toEqual(["mine", "theirs"]);
      const t = choose(s, "theirs");
      expect([size(t, "theirs"), size(t, "mine")]).toEqual(["L", "S"]);
    }
  });

  it("3体なら3体から1体を選ぶ。選んだアークがいなくなれば、残りの2体から選び直す", () => {
    const s = play(board("battle", { battle: [mk(ARK, "a"), mk(ARK, "b")] }, { battle: [mk(medium.id, "m")], rush: [mk(ARK, "c")] }), attack("a", "m"));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["a", "b", "c"]);
    const t = choose(s, "c");
    expect(["a", "b", "c"].map((id) => size(t, id))).toEqual(["S", "S", "L"]);
    // 相手のアーク（L ユニット）をパワーバズーカで撃破する。
    const again = play({ ...t, phase: "rush", players: { ...t.players, player1: { ...t.players.player1, hand: [mk("RS-009", "bazooka")] } } }, names("bazooka"), "c");
    expect(again.pendingEffectChoice?.validInstanceIds).toEqual(["a", "b"]);
    expect(["a", "b"].map((id) => size(choose(again, "b"), id))).toEqual(["S", "L"]);
  });

  it("もう L ユニットのアークがいるところに2体目をラッシュしても、選ばない（1体目が L ユニットのまま）", () => {
    const s = play(board("rush", { hand: [mk(ARK, "b")], rush: [mk(ARK, "a")] }), names("b"));
    expect(choosing(s)).toBe(false);
    expect([size(s, "a"), size(s, "b")]).toEqual(["L", "S"]);
  });

  it("条件を満たすアークが1体だけなら選ばない。ほかに L・M ユニットがいれば、どれも L ユニットにならない", () => {
    const one = play(board("battle", { battle: [mk(ARK, "a")] }, { battle: [mk(medium.id, "m")] }), attack("a", "m"));
    expect(choosing(one)).toBe(false);
    expect(size(one, "a")).toBe("L");
    const none = play(board("battle", { battle: [mk(ARK, "a"), mk(ARK, "b")], rush: [mk(large.id, "l")] }, { battle: [mk(medium.id, "m")] }), attack("a", "m"));
    expect(choosing(none)).toBe(false);
    expect([size(none, "a"), size(none, "b")]).toEqual(["S", "S"]);
  });

  it("バルジオンにライドしているアークは L ユニットなので選ばない。ライドオフしたら、2体から選ぶ", () => {
    const start = board("battle", { rush: [mk(ARK, "a"), mk("RS-527", "v"), mk(ARK, "b"), mk(medium.id, "own")] });
    const on = act(start, { type: "mount_ride", playerId: "player1", riderInstanceId: "a", vehicleInstanceId: "v" });
    expect([size(on, "a"), size(on, "b")]).toEqual(["L", "S"]);
    expect(choosing(on)).toBe(false);
    // M ユニットがいない盤面でライドオフする。
    const alone = act(board("battle", { rush: [mk(ARK, "a"), mk("RS-527", "v"), mk(ARK, "b")] }), { type: "mount_ride", playerId: "player1", riderInstanceId: "b", vehicleInstanceId: "v" });
    expect([size(alone, "a"), size(alone, "b")]).toEqual(["S", "L"]);
    let off = act(alone, { type: "resolve_ride_off_choice", playerId: "player1", rideOff: true });
    for (let i = 0; i < 5 && !choosing(off) && (off.pendingEffectChoice || off.pendingBattleEntry); i++) {
      const acts = getLegalActions(off);
      off = act(off, acts.find((a) => /^skip|^pass/.test(a.type)) ?? acts[0]!);
    }
    expect(choosing(off)).toBe(true);
    expect(size(choose(off, "a"), "a")).toBe("L");
  });

  it("RS-558 ガンマジンもいるとき: アークを選んでからガンマジンとの優先を選び、ガンマジンを優先したらどのアークも L ユニットにならない（atwiki/page-1186 Q6）", () => {
    const s = play(board("battle", { battle: [mk(ARK, "a"), mk(ARK, "b")], rush: [mk("RS-558", "gm")] }, { battle: [mk(medium.id, "m")] }), attack("a", "m"));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["a", "b"]);
    const loop = choose(s, "b");
    expect(choosing(loop)).toBe(true);
    expect(loop.pendingEffectChoice?.validInstanceIds).toEqual(["b", "gm"]);
    const ark = choose(loop, "b");
    expect(["a", "b", "gm"].map((id) => size(ark, id))).toEqual(["S", "L", "S"]);
    expect(choosing(ark)).toBe(false);
    const gm = choose(loop, "gm");
    expect(["a", "b", "gm"].map((id) => size(gm, id))).toEqual(["S", "S", "L"]);
    expect(choosing(gm)).toBe(false);
  });

  it("対戦を最後まで進めても、アークの選択が開くのは、直前に L ユニットのアークがいないときだけ（決めたあとに選び直させない）", () => {
    let opened = 0;
    for (const level of [1, 3] as const) {
      let s = beforeKill();
      for (let i = 0; i < 400 && !s.winner; i++) {
        const legal = getLegalActions(s);
        const next = act(s, pickCpuAction(s, legal[0]!.playerId, level) ?? legal[0]!);
        const opens = (x: GameState) => x.pendingEffectChoice?.loopPriorityMeta?.key === ARK_LARGE_CHOICE_KEY;
        if (opens(next) && !opens(s)) {
          opened++;
          const arks = (["player1", "player2"] as const).flatMap((p) => [...s.players[p].rush, ...s.players[p].battle]).filter((c) => c.cardId === ARK);
          const undecided = next.arkLargeChoice!.every((id) => arks.some((c) => c.instanceId === id));
          expect(undecided && arks.some((c) => c.sizeOverride === "L" && next.arkLargeChoice!.includes(c.instanceId)) && !s.arkLargeChoice, `Lv${level} ${i}手目`).toBe(false);
        }
        s = next;
      }
    }
    expect(opened).toBeGreaterThan(0);
  }, 120_000);

  it("選択が開き直さず、止まらない（フリーズ・ループの回帰: CPU Lv1/Lv3/Lv5・いつも最初の手・いつも最後の手）", () => {
    const own = () => afterKill();
    const withGm = () => play(board("battle", { battle: [mk(ARK, "a"), mk(ARK, "b")], rush: [mk("RS-558", "gm")] }, { battle: [mk(medium.id, "m")] }), attack("a", "m"));
    const enemyTurn = () => play(board("battle", { rush: [mk(ARK, "x")], battle: [mk(medium.id, "m")] }, { battle: [mk(ARK, "y"), mk(ARK, "z")] }, "player2"), attack("y", "m"));
    expect(watchedOpened(own, ["loop_priority"])).toBe(true);
    expect(freezeProblems(own, { watch: ["loop_priority"], maxOpen: 12 })).toEqual([]);
    expect(freezeProblems(enemyTurn, { watch: ["loop_priority"], maxOpen: 12 })).toEqual([]);
    expect(freezeProblems(withGm, { watch: ["loop_priority"], maxOpen: 12 })).toEqual([]);
  }, 120_000);

  it("選ぶ前・選んだあとのどの盤面でも、サイズは合わせ終わっている", () => {
    const s = afterKill();
    for (const t of [s, choose(s, "a"), choose(s, "b")]) expect(settleUnitSizes(t)).toBe(t);
  });
});
