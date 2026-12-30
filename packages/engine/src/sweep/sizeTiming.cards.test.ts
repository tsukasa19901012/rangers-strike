/**
 * サイズ・SP がその場で変わるユニットを、変わる前の値で判定していたカードを1枚ずつ（?s=KNFJqY3M の横展開 2026-12-30）。
 * 全カードの見張りは ridePreviewAllCards（ライドして出る判定）と sizeTimingRest（操作の途中で変わるサイズ）。
 */
import { beforeAll, describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { effectiveBp, unitSizeOf } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { hellSaturnGrantCount } from "../rules/hellSaturn";
import { settleUnitSizes } from "../rules/sizeSync";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { all, base, plainOperations, plainUnits, real } from "./rushBoard";

const mk = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });
type Side = { hand?: CardInstance[]; rush?: CardInstance[]; battle?: CardInstance[]; operation?: CardInstance[]; power?: number; command?: CardInstance[] };
const smallS = plainUnits.find((d) => d.category === "WB" && d.sp === undefined)!;
const plainL = all.find((d) => real(d) && d.type === "unit" && d.size === "L" && !d.text)! ?? all.find((d) => d.id === "RS-410")!;
const commands = (["OT", "ET", "MA", "WB", "DA"] as const).map((c) => mk(plainOperations.find((d) => d.category === c)!.id, `cmd-${c}`, { commandHeld: false }));

function board(phase: "rush" | "battle", p1: Side, p2: Side = {}): GameState {
  const side = (id: "player1" | "player2", s: Side) => ({
    ...base.players[id],
    hand: s.hand ?? [],
    rush: s.rush ?? [],
    battle: s.battle ?? [],
    operation: s.operation ?? [],
    command: s.command ?? [],
    power: Array.from({ length: s.power ?? 0 }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id, `${id}-pw${i}`, { faceDown: false })),
    discard: [],
    exile: [],
    deck: base.players[id].deck.slice(0, 20),
    hasChargedThisTurn: true,
  });
  return settleUnitSizes({ ...base, turn: 5, phase, activePlayer: "player1", log: [], players: { player1: side("player1", p1), player2: side("player2", p2) } } as GameState);
}
const act = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
/** 手札の id をラッシュし、支払いを済ませる（効果の選択は残す）。 */
function rush(s: GameState, id: string): GameState {
  const first = getLegalActions(s).find((a) => JSON.stringify(a).includes(`"${id}"`));
  expect(first, "ラッシュできる").toBeTruthy();
  let next = act(s, first!);
  for (let i = 0; i < 12 && (next.pendingCommandPayment || next.pendingZordSetup); i++) next = act(next, getLegalActions(next).find((a) => !/cancel/.test(a.type))!);
  return next;
}
const sizeOf = (s: GameState, id: string) => {
  const c = (["player1", "player2"] as const).flatMap((p) => [...s.players[p].rush, ...s.players[p].battle]).find((x) => x.instanceId === id)!;
  return unitSizeOf(s.definitions, c);
};
/** ライドしての出方: そのまま出られる／ホールドして出られる／出られない。 */
function rideEntry(s: GameState): "free" | "hold" | "no" {
  const acts = getLegalActions(s);
  if (acts.some((a) => a.type === "mount_ride" && a.riderInstanceId === "rider" && a.vehicleInstanceId === "v")) return "free";
  return acts.some((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "rider" && a.vehicleInstanceId === "v") ? "hold" : "no";
}

describe("ライドして出るときの判定は、ライドしたあとの性質で決まる", () => {
  const LEON = () => [mk("RS-097", "leon")];
  it("RS-528 バイオハンター・シルバ × RS-527 バルジオン: ライドすると「SP1」になるので、RS-097 ハリケンレオン【連獅子】のホールドが要る", () => {
    const own = { rush: [mk("RS-528", "rider"), mk("RS-527", "v")], command: commands };
    expect(rideEntry(board("battle", own))).toBe("free");
    expect(rideEntry(board("battle", own, { battle: LEON() }))).toBe("hold");
    // 払えるコマンドがなければ出られない。
    expect(rideEntry(board("battle", { ...own, command: [] }, { battle: LEON() }))).toBe("no");
    // 対照: SP1 にならない DA の S ユニットは求められない。
    expect(rideEntry(board("battle", { ...own, rush: [mk("RS-497", "rider"), mk("RS-527", "v")] }, { battle: LEON() }))).toBe("free");
  });

  it("XG2-029 幽魔王サラマンデス × RS-492 炎の騎馬: BP+1500 で BP8000 になり L ユニットになるので、S ユニットの制限を受けない", () => {
    const rider = [mk("XG2-029", "rider"), mk("RS-492", "v")];
    const saturn = board("battle", { rush: [...rider, mk("RS-364", "hs")], command: commands });
    expect(rideEntry(saturn), "RS-364 ヘルサターン総統").toBe("free");
    expect(rideEntry(board("battle", { rush: rider }, { battle: [mk("RS-290", "ryu")] })), "RS-290 龍星王").toBe("free");
    expect(rideEntry(board("battle", { rush: rider }, { battle: [mk("XG4-062", "bike"), mk(smallS.id, "on", { mountedOnInstanceId: "bike" })] })), "XG4-062").toBe("free");
    const on = act(saturn, { type: "mount_ride", playerId: "player1", riderInstanceId: "rider", vehicleInstanceId: "v" });
    expect(sizeOf(on, "rider")).toBe("L");
    expect(on.players.player1.command.filter((c) => c.commandHeld)).toHaveLength(0);
    // ライドしなければ BP6500 の S ユニットのままで、制限を受ける。
    expect(getLegalActions(saturn).some((a) => a.type === "move_to_battle" && a.instanceId === "rider")).toBe(false);
  });

  it("RS-364 ヘルサターン総統: ビークルとして扱っている RK-280 ダークレイダー（DA を持たない）は「自軍ユニット」に数えない", () => {
    const own = (held: boolean) => ({ rush: [mk("PK-006", "rider"), mk("RK-280", "v", { commandHeld: held }), mk("RS-364", "hs")], command: commands });
    const saturn = (s: GameState) => hellSaturnGrantCount(s, "player1", s.players.player1.rush[0]!);
    expect(saturn(board("battle", own(true)))).toBe(1);
    expect(rideEntry(board("battle", own(true)))).toBe("hold");
    // ホールドしていなければ自軍ユニットなので、「すべてDA」ではない。
    expect(saturn(board("battle", own(false)))).toBe(0);
  });
});

describe("操作の途中で L ユニットになったユニットは、その操作の効果でも L ユニット", () => {
  // RS-558 ガンマジン「※自分か相手のLユニットがあれば、これはLユニットになり、BP+4000される」。同じ※: RS-420・RS-454・RS-672・XG3-003。
  for (const id of ["RS-558", "RS-420", "RS-454", "RS-672", "XG3-003"]) {
    const card = all.find((d) => d.id === id)!;
    // XG3-003 ラジエッカーロボは追加条件の素材に「ラジエッカー」が要る。
    const material = id === "XG3-003" ? { rush: [mk("XG3-002", "mat")] } : {};
    const run = (large: boolean, own: Side, enemy: Side) =>
      rush(board("rush", { hand: [mk(id, "hand")], power: 6, command: commands, ...material, ...own }, { ...enemy, rush: large ? [mk(plainL.id, "l")] : [] }), "hand");

    it(`RS-124 超電子レーダー: L ユニットがある場に ${id} ${card.name}をラッシュしても、「Sユニットをラッシュしたとき」は発動しない`, () => {
      const radar = { operation: [mk("RS-124", "radar")] };
      const on = run(true, radar, {});
      expect(sizeOf(on, "hand")).toBe("L");
      expect(on.pendingEffectChoice?.sourceCardId).not.toBe("RS-124");
      // 対照: L ユニットがなければ S ユニットなので発動する。
      expect(run(false, radar, {}).pendingEffectChoice?.sourceCardId).toBe("RS-124");
    });

    it(`RK-053 仮面ライダーガタックMF【ガタックバルカン】: L ユニットがある場に ${id} ${card.name}をラッシュしても、「敵軍Sユニットがラッシュされたとき」は発動しない`, () => {
      const gatack = { battle: [mk("RK-053", "gatack")], power: 3 };
      const opened = (large: boolean) => {
        const s = run(large, {}, gatack);
        return s.pendingEffectChoice?.sourceCardId === "RK-053";
      };
      expect(opened(true)).toBe(false);
      expect(opened(false)).toBe(true);
    });
  }

  /** L ユニットをラッシュする（追加条件の素材は場に置く）。 */
  const rushLarge = (id: string, materials: string[], p1: Side, p2: Side) => {
    const s = board("rush", { hand: [mk(id, "hand")], power: 16, command: commands, ...p1, rush: [...materials.map((m, i) => mk(m, `mat${i}`)), ...(p1.rush ?? [])] }, p2);
    let next = rush(s, "hand");
    for (let i = 0; i < 6 && next.pendingEffectChoice && next.pendingEffectChoice.sourceCardId !== id; i++) next = act(next, getLegalActions(next).find((a) => /^skip|decline/.test(a.type)) ?? getLegalActions(next)[0]!);
    return next;
  };

  it("RS-176 ダイタンケン【大突撃】: ダイタンケンが出たことで L ユニットになった敵軍のガンマジンを選べる", () => {
    const materials = ["ゴーゴードリル", "ゴーゴーショベル", "ゴーゴーミキサー", "ゴーゴークレーン", "ゴーゴージェット"].map((n) => all.find((d) => real(d) && d.type === "unit" && d.name === n)!.id);
    const s = rushLarge("RS-176", materials, {}, { battle: [mk("RS-558", "gm"), mk(smallS.id, "s")] });
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-176");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["gm"]);
  });

  it("XG6-032 巨大邪神14: 出たことで L ユニットになった自軍のガンマジンは、重ねる S ユニットに選べない", () => {
    const s = rushLarge("XG6-032", [], { rush: [mk("RS-558", "gm"), mk(smallS.id, "s1"), mk(smallS.id, "s2")] }, {});
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG6-032");
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("s1");
    expect(s.pendingEffectChoice?.validInstanceIds).not.toContain("gm");
  });
});

describe("モーフで置き換わったユニットも、出た時点のサイズで見る", () => {
  /** 敵軍ターンに S ユニットがラッシュされ、vehicle にライドしている W・CJ（モーフ）が、パワーゾーンの W・LJ と置き換わる。両者とも DA を持つ S ユニット。 */
  function morphWhileRiding(vehicle: string): { radarAsked: boolean; size: string | undefined } {
    const s0 = board("rush", { hand: [mk(smallS.id, "hand")], power: 6, command: commands, operation: [mk("RS-124", "radar")] }, { battle: [mk(vehicle, "v"), mk("XG2-043", "w", { mountedOnInstanceId: "v" })], power: 3 });
    const p2 = s0.players.player2;
    let s = rush({ ...s0, players: { ...s0.players, player2: { ...p2, power: [mk("XG3-079", "w2", { faceDown: false }), ...p2.power] } } }, "hand");
    let radarAsked = false;
    for (let i = 0; i < 20 && (s.pendingEffectChoice || s.pendingMorph || s.pendingRush); i++) {
      const c = s.pendingEffectChoice;
      if (c?.sourceCardId === "RS-124" && c.playerId === "player2") radarAsked = true;
      const who = getActionPlayerId(s);
      const actions = getLegalActions(s).filter((a) => a.playerId === who);
      s = act(s, actions.find((a) => JSON.stringify(a).includes('"w2"')) ?? actions.find((a) => !/^skip|^pass|decline/.test(a.type)) ?? actions[0]!);
    }
    expect(s.players.player2.battle.map((x) => x.instanceId)).toContain("w2");
    return { radarAsked, size: sizeOf(s, "w2") };
  }

  it("バルジオンにライドしたまま置き換わると L ユニットなので、RS-124 超電子レーダーの「Sユニットをラッシュしたとき」は発動しない（炎の騎馬なら発動する）", () => {
    expect(morphWhileRiding("RS-527")).toEqual({ radarAsked: false, size: "L" });
    expect(morphWhileRiding("RS-492")).toEqual({ radarAsked: true, size: "S" });
  });
});

describe("サイズが互いに変え合う組でも、止まらず・繰り返さない", () => {
  /** サイズが場の状況で決まるカードと、それを変える相手。 */
  const CHANGING = ["RS-558", "RS-420", "RS-454", "RS-672", "XG3-003", "XG6-053", "XG2-029", "RS-539", "XG3-029"];
  const OTHERS = [...CHANGING, "RS-364", plainL.id, "RS-527", "RS-492"];
  let results: { name: string; steps: number; stuck: boolean; unsettled: boolean }[] = [];

  beforeAll(() => {
    results = [];
    for (const a of CHANGING) {
      for (const b of OTHERS) {
        for (const mine of [true, false]) {
          for (const phase of ["rush", "battle"] as const) {
            const other = mk(b, "b");
            const start = board(
              phase,
              { hand: phase === "rush" ? [mk(a, "a")] : [], rush: [...(phase === "battle" ? [mk(a, "a")] : []), ...(mine ? [other] : [])], power: 9, command: commands },
              { battle: mine ? [] : [other], rush: [mk(smallS.id, "e")], command: commands.map((c) => ({ ...c, instanceId: `e-${c.instanceId}` })) },
            );
            const name = `${a}×${b}（${mine ? "自軍" : "敵軍"}・${phase}）`;
            const first = getLegalActions(start).find((x) => JSON.stringify(x).includes('"a"'));
            if (!first) continue;
            let s = act(start, first);
            let steps = 0;
            let stuck = false;
            for (; steps < 60; steps++) {
              if (settleUnitSizes(s) !== s) results.push({ name, steps, stuck: false, unsettled: true });
              if (!Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))) break;
              const who = getActionPlayerId(s);
              const next = getLegalActions(s).find((x) => x.playerId === who && !/cancel/.test(x.type));
              if (!next) {
                stuck = true;
                break;
              }
              s = act(s, next);
            }
            results.push({ name, steps, stuck, unsettled: false });
          }
        }
      }
    }
  });

  it("手が無くなって止まる組・60手で終わらない組がない", () => {
    expect(results.length).toBeGreaterThan(300);
    expect(results.filter((r) => r.stuck || r.steps >= 60)).toEqual([]);
  });

  it("どの手のあとも、サイズは合わせ終わっている（もう一度合わせても変わらない）", () => {
    expect(results.filter((r) => r.unsettled)).toEqual([]);
  });
});

it("BP も、変わったあとのサイズで計算する（RS-558 ガンマジン: ラッシュした時点で L ユニットなら BP6000）", () => {
  const s = rush(board("rush", { hand: [mk("RS-558", "hand")], power: 6, command: commands }, { rush: [mk(plainL.id, "l")] }), "hand");
  expect(effectiveBp(s, "player1", s.players.player1.rush.find((c) => c.instanceId === "hand")!)).toBe(6000);
});

describe("XG7-031 新サイクロン号【サイクロンアタック】（敵軍Sユニットの効果に選ばれない）は、発生源の今のサイズで決まる", () => {
  const picks = (attacker: string) => {
    const s = settleUnitSizes(board("battle", { rush: [mk(attacker, "src")] }, { battle: [mk("XG7-031", "v"), mk("RK-096", "r", { mountedOnInstanceId: "v" }), mk(smallS.id, "e")] }));
    const after = act(s, getLegalActions(s).find((a) => JSON.stringify(a).includes('"src"') && !/cancel/.test(a.type))!);
    let next = after;
    for (let i = 0; i < 6 && next.pendingCommandPayment; i++) next = act(next, getLegalActions(next).find((a) => !/cancel/.test(a.type))!);
    const legal = getLegalActions(next).filter((a) => a.type === "resolve_effect_choice").map((a) => JSON.stringify(a)).join();
    return { size: sizeOf(next, "src"), rider: legal.includes('"r"'), other: legal.includes('"e"') };
  };
  it("L ユニットになった XG6-053 アーク【ゴー・トゥー・ヘル！】は、ライドしているユニットも選べる", () => {
    expect(picks("XG6-053")).toEqual({ size: "L", rider: true, other: true });
  });
});
