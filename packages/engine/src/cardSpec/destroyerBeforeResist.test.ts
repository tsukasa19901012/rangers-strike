/**
 * 「バトルで撃破したとき、行き先を変える」効果は、撃破された側のレジストより先（2026-12-26 報告: XG5-052 電王CF × レジスト）。
 *
 * 出典:
 * - R-TIME-01・R-KW-RESIST-05（docs/rules/06・07）: 「撃破したとき」→「撃破されたとき」（レジスト等）→ 捨札 →「撃破されて捨札になったとき」。
 * - atwiki/page-1289（レジスト）「発動タイミングが「撃破されたとき」なので、「撃破したとき」の効果を先に処理してから発動する」。
 * - atwiki/page-2226（XG5-052）・page-2103（XG4-010）・page-335（RS-133）のカード評価: レジストを使わせずに行き先を変えられる。
 *   「ユニットでなくなるとき」その場に留まる効果は使えて、留まれば「そうしたとき」以降は行わない。
 *
 * 全カードの「撃破したとき」がレジストより先に出ることは sweep/destroyInTieAllCards.test.ts が見る。
 */
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { act, attack, damageOf, deckCards, enter, inst, legal, releasedN, resolveAll, st, sUnit, zoneOf } from "./RS9-670-690.helpers";

const RESIST_TEXT = "※レジスト(これがバトルで撃破されたとき、捨札にするかわりにこれをホールドしてその場に留めてもよい)";
const RESIST = sUnit("SPEC-RESIST", { bp: 500, sp: undefined, powerCost: 2, features: ["女"], text: RESIST_TEXT } as never);
const RIDER = sUnit("SPEC-RIDER", { bp: 500, sp: undefined, powerCost: 2, features: ["仮面ライダー"] } as never);
const OP_MA = { ...sUnit("SPEC-MA"), category: "MA" } as never;
const DEFS = [RESIST, RIDER, OP_MA];

const E = "SPEC-RESIST:e";

/** 自軍ターンのバトルフェイズ。source でアタックして target を撃破したところ（選べるものが出るまで進める）。 */
function defeat(source: string, target: CardInstance, opts: { p1?: Partial<GameState["players"]["player1"]>; p2?: Partial<GameState["players"]["player2"]>; prepare?: (s: GameState) => GameState } = {}): GameState {
  let s = st(
    {
      phase: "battle",
      turn: 3,
      player1: { deck: deckCards(6), battle: [inst(source, "a")], ...opts.p1 },
      player2: { deck: deckCards(6, "e"), battle: [target], ...opts.p2 },
    },
    DEFS,
  );
  if (opts.prepare) s = opts.prepare(s);
  return advance(attack(s, `${source}:a`, target.instanceId));
}

/** カウンター等の反応だけをパスで進める（レジスト・効果の選択では止まる）。 */
function advance(s: GameState): GameState {
  let next = s;
  for (let i = 0; i < 20; i += 1) {
    const pass = legal(next).find((a) => a.type === "pass_battle_reaction" || a.type === "pass_strike_reaction" || (next.pendingDamagePayment && a.type === "resolve_damage_payment"));
    if (!pass) return next;
    next = act(next, pass);
  }
  return next;
}

const use = (s: GameState): GameState => {
  const p = s.pendingEffectChoice!;
  const a = legal(s).find((x) => (x.type === "resolve_effect_choice" || x.type === "confirm_effect_choice") && x.playerId === p.playerId);
  expect(a, `使う手がない: ${p.effectId}`).toBeDefined();
  return advance(act(s, a!));
};
const decline = (s: GameState): GameState => advance(act(s, { type: "skip_effect_choice", playerId: s.pendingEffectChoice!.playerId }));
const useResist = (s: GameState): GameState => advance(act(s, legal(s).find((a) => a.type === "use_register")!));
const passResist = (s: GameState): GameState => advance(act(s, legal(s).find((a) => a.type === "pass_register")!));

function where(s: GameState, playerId: PlayerId, id: string): string | null {
  return s.players[playerId].exile?.some((c) => c.instanceId === id) ? "exile" : zoneOf(s, playerId, id);
}
const enemyCard = (s: GameState, id: string) => Object.values(s.players.player2).flatMap((z) => (Array.isArray(z) ? (z as CardInstance[]) : [])).find((c) => c?.instanceId === id);

/** XG4-010 は 2番目に出て NC を成立させてから。 */
const senko = { p1: { battle: [inst("TST-UNIT-1", "x")], rush: [inst("XG4-010", "a")], command: releasedN(4) }, prepare: (s: GameState) => resolveAll(enter(s, "XG4-010:a")) };
const cjx = { p1: { battle: [inst("SX-005", "a")], command: [{ ...inst("SPEC-MA", "m"), commandHeld: false }] } };

const CHOOSERS: { name: string; id: string; effectId: string; to: string; opts: Parameters<typeof defeat>[2]; source: string }[] = [
  { name: "仮面ライダー電王CF【俺達の必殺技】", id: "XG5-052", effectId: "xg5_052_oretachi", to: "power", opts: {}, source: "atwiki/page-2226" },
  { name: "獣装光ギンガブルー【閃光星獣剣】", id: "XG4-010", effectId: "xg4010_senko_exile", to: "exile", opts: senko, source: "atwiki/page-2103" },
  { name: "仮面ライダーW・CJX【ビッカーファイナリュージョン】", id: "SX-005", effectId: "sx005_finalization_damage", to: "power", opts: cjx, source: "atwiki/page-2267" },
];

describe("撃破した相手の行き先を選ぶ効果 × レジスト", () => {
  for (const c of CHOOSERS) {
    it(`${c.id} ${c.name}: レジストより先に選べて、使うとレジストはできない（出典: ${c.source}、R-KW-RESIST-05）`, () => {
      const s = defeat(c.id, inst("SPEC-RESIST", "e"), c.opts);
      expect(s.pendingRegister ?? null).toBe(null);
      expect(s.pendingEffectChoice?.effectId).toBe(c.effectId);
      expect(s.pendingEffectChoice?.playerId).toBe("player1");
      expect(where(s, "player2", E)).toBe("battle");
      const after = use(s);
      expect(after.pendingRegister ?? null).toBe(null);
      expect(where(after, "player2", E)).toBe(c.to);
      expect(after.activePlayer).toBe("player1");
      expect(after.battleDestroyFx).toBeUndefined();
    });

    it(`${c.id} ${c.name}: 使わなければ、そのあと相手がレジストを選べる（出典: R-KW-RESIST-05）`, () => {
      const asked = decline(defeat(c.id, inst("SPEC-RESIST", "e"), c.opts));
      expect(asked.pendingRegister?.instanceId).toBe(E);
      const kept = useResist(asked);
      expect(where(kept, "player2", E)).toBe("battle");
      expect(enemyCard(kept, E)?.commandHeld).toBe(true);
      expect(kept.pendingEffectChoice ?? null).toBe(null);
      const gone = passResist(asked);
      expect(where(gone, "player2", E)).toBe("discard");
      expect(gone.pendingEffectChoice ?? null).toBe(null);
      expect(damageOf(gone, "player2")).toBe(damageOf(asked, "player2"));
    });

    it(`${c.id} ${c.name}: 「ユニットでなくなるとき」に留まる XG2-042 ディケイドCF は、使われても留まれる（出典: atwiki/page-2226）`, () => {
      const weak = { ...inst("XG2-042", "e") };
      const base = c.opts ?? {};
      const s = defeat(c.id, weak, {
        ...base,
        p2: { power: [{ ...inst("SPEC-RIDER", "r"), faceDown: false }] },
        prepare: (x) => {
          const y = base.prepare ? base.prepare(x) : x;
          return { ...y, definitions: { ...y.definitions, "XG2-042": { ...y.definitions["XG2-042"]!, bp: 100 } } };
        },
      });
      expect(s.pendingEffectChoice?.effectId).toBe(c.effectId);
      const before = damageOf(s, "player2");
      const hand = s.players.player1.hand.length;
      const asked = use(s);
      expect(asked.pendingLeave?.instanceId ?? asked.pendingEffectChoice?.validInstanceIds[0]).toBeDefined();
      const stay = legal(asked).find((a) => a.playerId === "player2" && JSON.stringify(a).includes("SPEC-RIDER:r"));
      expect(stay, legal(asked).map((a) => a.type).join(",")).toBeDefined();
      const kept = advance(act(asked, stay!));
      expect(where(kept, "player2", "XG2-042:e")).toBe("battle");
      // 留まったので「そうしたとき」（ダメージ・ドロー）はない
      expect(damageOf(kept, "player2")).toBe(before);
      expect(kept.players.player1.hand.length).toBe(hand);
      const leave = legal(asked).find((a) => a.playerId === "player2" && a.type === "pass_leave_reaction") ?? legal(asked).find((a) => a.playerId === "player2" && a.type.startsWith("skip"));
      if (leave) expect(where(advance(act(asked, leave)), "player2", "XG2-042:e")).toBe(c.to);
    });

    it(`${c.id} ${c.name}: CPU どうしでも、レジスト持ちを撃破したあと止まらずに進む`, () => {
      let s = defeat(c.id, inst("SPEC-RESIST", "e"), c.opts);
      for (let i = 0; i < 10 && (s.pendingEffectChoice || s.pendingRegister || s.pendingLeave || s.pendingDamagePayment); i += 1) {
        const a = pickCpuAction(s, s.activePlayer);
        expect(a).toBeTruthy();
        s = act(s, a!);
      }
      expect(s.battleDestroyFx).toBeUndefined();
      expect(["power", "exile", "discard", "battle"]).toContain(where(s, "player2", E));
    });
  }

  it("XG5-052: パワーゾーンに送るとオモテ向きで、相手に1点ダメージを与える。使わずにレジストされたらダメージはない（出典: atwiki/page-2226）", () => {
    const s = defeat("XG5-052", inst("SPEC-RESIST", "e"), { p2: { power: [{ ...inst("SPEC-RIDER", "p"), faceDown: false }] } });
    const before = damageOf(s, "player2");
    const sent = use(s);
    expect(damageOf(sent, "player2")).toBe(before + 1);
    expect(sent.players.player2.power.find((c) => c.instanceId === E)?.faceDown ?? false).toBe(false);
    expect(damageOf(useResist(decline(s)), "player2")).toBe(before);
  });

  it("XG4-010: 除外すると1枚ドローする（出典: atwiki/page-2103）", () => {
    const s = defeat("XG4-010", inst("SPEC-RESIST", "e"), senko);
    expect(use(s).players.player1.hand.length).toBe(s.players.player1.hand.length + 1);
  });

  it("SX-005: パワーゾーンにダメージ（ウラ向き）で置く（出典: atwiki/page-2267）", () => {
    const s = defeat("SX-005", inst("SPEC-RESIST", "e"), cjx);
    expect(use(s).players.player2.power.find((c) => c.instanceId === E)?.faceDown).toBe(true);
  });
});

describe("選ばずに行き先が変わる効果 × レジスト", () => {
  it("RS-133 副官ブーバ【ブルバドス活人剣】: 特徴「女」のレジスト持ちを、レジストさせずに山札の上に戻す（出典: atwiki/page-335「撃破したときなのでレジストも関係なく戻せる」）", () => {
    const s = defeat("RS-133", inst("SPEC-RESIST", "e"));
    expect(s.pendingRegister ?? null).toBe(null);
    expect(s.players.player2.deck[0]?.instanceId).toBe(E);
  });

  it("XG7-008 黒騎士ヒュウガ×獣装光ギンガレッド【アースの戦士】: BP7000以上なら、レジストさせずに除外する（出典: カード本文「捨札にするかわりにゲームから除外する」）", () => {
    const s = defeat("XG7-008", inst("SPEC-RESIST", "e"), { p1: { battle: [inst("XG7-008", "a")], command: releasedN(3) } });
    expect(s.pendingRegister ?? null).toBe(null);
    expect(where(s, "player2", E)).toBe("exile");
  });

  it("RS-212 オーグリーン: 「捨札になるなら捨札にしたあとで選ぶ」ので、レジストが先（出典: カード本文のかっこ書き）", () => {
    const s = defeat("RS-212", inst("SPEC-RESIST", "e"), { p2: { discard: [inst("SPEC-RIDER", "d")] } });
    expect(s.pendingRegister?.instanceId).toBe(E);
  });
});

describe("相打ち", () => {
  it("XG5-052: レジスト持ちと相打ちでも、先に送るかを選べる（出典: R-TIME-01、ユーザー判断 12/13「相打ちでも出る」）", () => {
    const same = (s: GameState): GameState => ({ ...s, definitions: { ...s.definitions, "XG5-052": { ...s.definitions["XG5-052"]!, bp: 500 } } });
    const s = defeat("XG5-052", inst("SPEC-RESIST", "e"), { prepare: same });
    expect(s.pendingEffectChoice?.effectId).toBe("xg5_052_oretachi");
    const before = damageOf(s, "player2");
    const sent = use(s);
    expect(where(sent, "player2", E)).toBe("power");
    expect(where(sent, "player1", "XG5-052:a")).toBe("discard");
    expect(damageOf(sent, "player2")).toBe(before + 1);
    const kept = useResist(decline(s));
    expect(where(kept, "player2", E)).toBe("battle");
    expect(where(kept, "player1", "XG5-052:a")).toBe("discard");
  });
});

/** 敵軍ターン。相手の target が SX-005 W・CJX にアタックしてきて、返り討ち（または相打ち）になったところ。 */
function attackedCjx(target: string, command: CardInstance[], bp = 500): GameState {
  const s = st(
    {
      phase: "battle",
      turn: 4,
      activePlayer: "player2",
      player1: { deck: deckCards(6), battle: [inst("SX-005", "a")], command },
      player2: { deck: deckCards(6, "e"), battle: [inst(target, "e")], command: releasedN(1) },
    },
    [...DEFS.slice(0, 1).map((d) => ({ ...(d as typeof RESIST), bp })), ...DEFS.slice(1).map((d) => ({ ...(d as typeof RIDER), bp }))],
  );
  return advance(attack(s, `${target}:e`, "SX-005:a", "player2"));
}
const ma = () => cjx.p1.command;

describe("SX-005 仮面ライダーW・CJX: 敵軍ターンにアタックされて撃破したとき（出典: atwiki/page-2267。本文に「自軍ターン中」がない）", () => {
  it("撃破したユニットを、捨札にするかわりに持ち主のパワーゾーンにダメージとして置ける。そのあとも敵軍ターンのまま", () => {
    const s = attackedCjx("SPEC-RIDER", ma());
    expect(s.pendingEffectChoice?.effectId).toBe("sx005_finalization_damage");
    expect(s.pendingEffectChoice?.playerId).toBe("player1");
    expect(s.pendingEffectChoice?.optional).toBe(true);
    const after = use(s);
    expect(after.players.player2.power.find((c) => c.instanceId === "SPEC-RIDER:e")?.faceDown).toBe(true);
    expect(damageOf(after, "player2")).toBe(damageOf(s, "player2") + 1);
    expect(after.players.player2.discard).toEqual([]);
    expect(after.activePlayer).toBe("player2");
    expect(legal(after).some((a) => a.type === "end_phase" && a.playerId === "player2")).toBe(true);
  });

  it("使わなければ捨札になり、ダメージはない", () => {
    const s = attackedCjx("SPEC-RIDER", ma());
    const after = decline(s);
    expect(where(after, "player2", "SPEC-RIDER:e")).toBe("discard");
    expect(damageOf(after, "player2")).toBe(damageOf(s, "player2"));
    expect(after.activePlayer).toBe("player2");
  });

  it("自軍コマンドゾーンに MA がなければ発動しない", () => {
    const s = attackedCjx("SPEC-RIDER", []);
    expect(s.pendingEffectChoice ?? null).toBe(null);
    expect(where(s, "player2", "SPEC-RIDER:e")).toBe("discard");
  });

  it("相打ちでも発動する（出典: R-BTL-02）", () => {
    const s = attackedCjx("SPEC-RIDER", ma(), 4000);
    expect(where(s, "player1", "SX-005:a")).toBe("discard");
    expect(s.pendingEffectChoice?.effectId).toBe("sx005_finalization_damage");
    const after = use(s);
    expect(where(after, "player2", "SPEC-RIDER:e")).toBe("power");
    expect(after.activePlayer).toBe("player2");
  });

  for (const [how, bp] of [["返り討ち", 500], ["相打ち", 4000]] as const) {
    it(`${how}: アタックしてきたユニットのレジストより先に選べて、使うとレジストはできない。使わなければレジストできる（出典: R-KW-RESIST-05）`, () => {
      const s = attackedCjx("SPEC-RESIST", ma(), bp);
      expect(s.pendingRegister ?? null).toBe(null);
      expect(s.pendingEffectChoice?.effectId).toBe("sx005_finalization_damage");
      const after = use(s);
      expect(after.pendingRegister ?? null).toBe(null);
      expect(where(after, "player2", E)).toBe("power");
      expect(after.battleDestroyFx).toBeUndefined();
      const asked = decline(s);
      expect(asked.pendingRegister?.instanceId).toBe(E);
      expect(where(useResist(asked), "player2", E)).toBe("battle");
    });
  }

  it("CPU が W・CJX の持ち主でも、止まらずに進む", () => {
    let s = attackedCjx("SPEC-RESIST", ma());
    for (let i = 0; i < 10 && (s.pendingEffectChoice || s.pendingRegister || s.pendingLeave || s.pendingDamagePayment); i += 1) s = act(s, pickCpuAction(s, s.activePlayer)!);
    expect(s.pendingEffectChoice ?? null).toBe(null);
    expect(s.battleDestroyFx).toBeUndefined();
    expect(s.activePlayer).toBe("player2");
  });
});
