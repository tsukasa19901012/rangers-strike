/**
 * 置き換え・相手の効果でバトルエリアに出たユニットの「バトルエリアに出たとき」（2026-12-26 報告 share CPHFbdL6
 * 「ライダーパスとバトルエリアの電王を入れ替えさせてもメレの効果が発動しない」）。
 *  - 置き換えた後の場所に「出た」扱い（R-REPL-04・atwiki/page-1413）、並び順の確定後に置き換えで出ても発動（R-TIME-08・atwiki/page-1828）
 *  - RK-022 は何度でも置き換えられ、置き換えはラッシュ扱い（grnrngr/faq-rider-1 RK-022 Q3・Q5・Q6）
 * 全カードは sweep/enterBattleEveryRouteAllCards.*.test.ts・sweep/swapEntersBattleAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_DRIVERS, freezeProblems } from "../testing/noFreeze";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { act, deckCards, inst, legal, powerCards, raw, st, zoneOf } from "./RK2-022-042.helpers";
import { morphRush, released } from "./XG2-042-061.helpers";
import { beltUsed, faceUp } from "./XG5-061-080.helpers";

type Side = Partial<PlayerState>;
const mele = (id = "mele") => inst("RS-504", id);
const commands = (n: number) => Array.from({ length: n }, (_, i) => inst("TST-OP-ET", `c${i}`));

function board(phase: GameState["phase"], p1: Side, p2: Side = {}, activePlayer: PlayerId = "player1"): GameState {
  return st({
    phase,
    activePlayer,
    player1: { deck: deckCards(8), command: commands(3), power: powerCards(8), ...p1 },
    player2: { deck: deckCards(8, "e"), power: powerCards(8), ...p2 },
  });
}

/** 選択を、picks にあるカードならそれを選び、無ければ見送って（見送れなければ先頭）最後まで進める。開いた選択の「持ち主:カード」を順に返す。 */
function settleSeen(start: GameState, picks: string[] = []): { s: GameState; seen: string[] } {
  let s = start;
  const left = [...picks];
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    const c = s.pendingEffectChoice;
    if (!c && !s.pendingCommandPayment && !s.pendingMorph && !s.pendingRushCounter) return { s, seen };
    if (c) seen.push(`${c.playerId === "player1" ? "自" : "敵"}:${c.sourceCardId}`);
    const actions = legal(s);
    const next: GameAction | undefined =
      actions.find((a) => a.type === "resolve_effect_choice" && !!a.instanceId && left.includes(a.instanceId)) ??
      actions.find((a) => a.type === "skip_effect_choice" || a.type === "skip_morph_reaction" || a.type === "skip_rush_counter") ??
      actions[0];
    if (!next) throw new Error(`手がない: ${c?.effectId}`);
    if (next.type === "resolve_effect_choice" && left.includes(next.instanceId!)) left.splice(left.indexOf(next.instanceId!), 1);
    s = raw(s, next);
  }
  throw new Error(`終わらない: ${seen.join(" ")}`);
}
const count = (seen: string[], who: string) => seen.filter((x) => x === who).length;

const swapResident = (s: GameState, unit: string): GameState => {
  const a = legal(s).find((x) => x.type === "activate_resident_operation" && x.targetInstanceId === unit);
  if (!a) throw new Error(`置き換えられない: ${unit}`);
  return act(s, a);
};
const pass = (stack: CardInstance[], op = "RK-022"): CardInstance => ({ ...inst(op, "op"), stackedCards: stack });

describe("置き換えの常駐（RK-022・RK-080・RK-082）でバトルエリアに出る", () => {
  it.each([
    ["RK-022", "RK-061", "RK-066"],
    ["RK-080", "RK-103", "RK-029"],
    ["RK-082", "RK-105", "XG1-053"],
  ])("%s: バトルエリアのユニットを置き換えると、RS-504 獣人メレ【臨獣カメレオン拳】で自軍コマンドを捨札にできる", (op, out, into) => {
    const s0 = board("rush", { operation: [pass([inst(into, "in")], op)], battle: [inst(out, "out")], rush: [mele()] });
    const { s, seen } = settleSeen(swapResident(s0, `${out}:out`), [`${into}:in`, "TST-OP-ET:c1"]);
    expect(zoneOf(s, "player1", `${into}:in`)).toBe("battle");
    expect(count(seen, "自:RS-504")).toBe(1);
    expect(zoneOf(s, "player1", "TST-OP-ET:c1")).toBe("discard");
    expect([s.phase, s.activePlayer]).toEqual(["rush", "player1"]);
  });

  it("RK-022: 何度置き換えても、そのたびに発動する（コマンドが0枚になったら捨札からコマンドに戻す効果になる）", () => {
    let s = board("rush", { operation: [pass([inst("RK-066", "sf"), inst("RK-072", "gf")])], battle: [inst("RK-061", "rf")], rush: [mele()], command: commands(2), power: powerCards(10) });
    const step = (unit: string, picks: string[]) => {
      const r = settleSeen(swapResident(s, unit), picks);
      s = r.s;
      expect(count(r.seen, "自:RS-504")).toBe(1);
    };
    step("RK-061:rf", ["RK-066:sf", "TST-OP-ET:c0"]);
    step("RK-066:sf", ["RK-072:gf", "TST-OP-ET:c1"]);
    expect(s.players.player1.command).toHaveLength(0);
    step("RK-072:gf", ["RK-061:rf", "TST-OP-ET:c0"]);
    expect(s.players.player1.command.map((c) => [c.instanceId, !!c.commandHeld])).toEqual([["TST-OP-ET:c0", false]]);
    expect(zoneOf(s, "player1", "RK-061:rf")).toBe("battle");
  });

  it("RK-022: 獣人メレが2体なら2回、バトルエリアにいる獣人メレでも発動する", () => {
    const s0 = board("rush", { operation: [pass([inst("RK-066", "sf")])], battle: [mele("m2"), inst("RK-061", "rf")], rush: [mele()] });
    expect(count(settleSeen(swapResident(s0, "RK-061:rf"), ["RK-066:sf"]).seen, "自:RS-504")).toBe(2);
  });

  it("RK-022: ラッシュエリアの電王と置き換えたときは、バトルエリアに出ていないので発動しない", () => {
    const s0 = board("rush", { operation: [pass([inst("RK-066", "sf")])], battle: [inst("RK-072", "gf")], rush: [mele(), inst("RK-061", "rf")] });
    const { s, seen } = settleSeen(swapResident(s0, "RK-061:rf"), ["RK-066:sf"]);
    expect(zoneOf(s, "player1", "RK-066:sf")).toBe("rush");
    expect(count(seen, "自:RS-504")).toBe(0);
  });

  it("RK-022: RS-029 勇気の魔法で、置き換えで出た S ユニットでもコマンドをリリースできる", () => {
    const held = commands(1).map((c) => ({ ...c, commandHeld: true }));
    const s0 = board("rush", { operation: [pass([inst("RK-066", "sf")]), inst("RS-029", "magic")], battle: [inst("RK-061", "rf")], command: held });
    const { s, seen } = settleSeen(swapResident(s0, "RK-061:rf"), ["RK-066:sf", "TST-OP-ET:c0"]);
    expect(seen).toContain("自:RS-029");
    expect(s.players.player1.command[0]!.commandHeld).toBeFalsy();
  });

  it("RK-022: 出たユニット自身の「バトルエリアに出たとき」（XG2-067 電王GF【邪魔するなら撃つよ】）も発動する", () => {
    const s0 = board("rush", { operation: [pass([inst("XG2-067", "gf")])], battle: [inst("RK-061", "rf")], rush: [mele()] }, { battle: [inst("RS-108", "bp3000")] });
    const { s, seen } = settleSeen(swapResident(s0, "RK-061:rf"), ["XG2-067:gf", "RS-108:bp3000"]);
    expect(zoneOf(s, "player2", "RS-108:bp3000")).toBe("discard");
    expect(count(seen, "自:RS-504")).toBe(1);
  });

  it("RK-080: 自軍ラッシュフェイズの置き換えでは、並び順が番号どおりでもナンバーコンビネーションは発動しない（R-CN-04 自軍バトルフェイズのみ。XG4-052 クウガUF【空我】NC1）", () => {
    const s0 = board("rush", { operation: [pass([inst("XG4-052", "uf")], "RK-080")], battle: [inst("RK-103", "pf")], rush: [mele()], power: powerCards(9) }, { battle: [inst("RS-001", "e1")] });
    const { s, seen } = settleSeen(swapResident(s0, "RK-103:pf"), ["XG4-052:uf"]);
    expect(zoneOf(s, "player1", "XG4-052:uf")).toBe("battle");
    expect(count(seen, "自:RS-504")).toBe(1);
    expect(zoneOf(s, "player2", "RS-001:e1")).toBe("battle");
    expect(s.pendingBattleEntry).toBeUndefined();
    expect(s.phase).toBe("rush");
  });
});

describe("ほかの置き換えでバトルエリアに出る", () => {
  it("XG5-066【コピーベント】: 自軍ラッシュフェイズにバトルエリアのベルデを置き換えると発動する", () => {
    const s0 = board("rush", { battle: [inst("XG5-066", "v")], rush: [mele()], power: [faceUp("XG5-067", "n"), ...powerCards(6)] });
    const open = legal(s0).find((a) => a.type === "activate_field_unit_ability" && a.unitInstanceId === "XG5-066:v")!;
    const { s, seen } = settleSeen(act(s0, open), ["XG5-067:n"]);
    expect(zoneOf(s, "player1", "XG5-067:n")).toBe("battle");
    expect(count(seen, "自:RS-504")).toBe(1);
  });

  // 止まるのは「ラッシュしたとき」だけ（R-RUSH-24。grnrngr/faq-card-6 RS-386 の Q・faq-card-1 RS-050 の Q、atwiki/page-1764 XG2-055 Q1「それ以外の効果は有効です」）。
  it("XG5-078 ファイナルフォームライド: 出たユニット自身の「バトルエリアに出たとき」（XG2-067 電王GF）も、ほかのカード（獣人メレ）の効果も発動する", () => {
    const s1 = beltUsed("XG5-078", "OT", 7, { battle: [inst("TST-UNIT-0", "u")], rush: [mele()], power: [faceUp("XG2-067", "gf"), ...powerCards(6)] }, { battle: [inst("RS-108", "bp3000")] });
    const { s, seen } = settleSeen(s1, ["TST-UNIT-0:u", "XG2-067:gf", "RS-108:bp3000"]);
    expect(zoneOf(s, "player1", "XG2-067:gf")).toBe("battle");
    expect(count(seen, "自:XG2-067")).toBe(1);
    expect(zoneOf(s, "player2", "RS-108:bp3000")).toBe("discard");
    expect(count(seen, "自:RS-504")).toBe(1);
  });

  // 2026-12-31 報告（share 3AGdxA5j）: レッドレーサーをコーカサスに置き換えても【ハイパーライダーキック】が発動しなかった。
  describe("XG5-078 で RS-090 レッドレーサーを RK-233 仮面ライダーコーカサスに置き換える", () => {
    /** 置き換え、【ハイパーライダーキック】の選択は「する」で進める。 */
    const kick = (where: "battle" | "rush") => {
      let s = beltUsed("XG5-078", "OT", 7, { [where]: [inst("RS-090", "racer")], power: [faceUp("RK-233", "cau"), ...powerCards(9)] }, { battle: [inst("RS-108", "enemy")], hand: [inst("RS-108", "high")] });
      const picks = ["RS-090:racer", "RK-233:cau", "RS-108:high", "RS-108:enemy"];
      const seen: string[] = [];
      for (let i = 0; i < 20 && s.pendingEffectChoice; i++) {
        seen.push(`${s.pendingEffectChoice.playerId === "player1" ? "自" : "敵"}:${s.pendingEffectChoice.sourceCardId}`);
        const actions = legal(s);
        s = raw(s, actions.find((a) => a.type === "resolve_effect_choice" && picks.includes(a.instanceId ?? "")) ?? actions.find((a) => !/^skip/.test(a.type)) ?? actions[0]!);
      }
      return { s, seen };
    };

    it("バトルエリアなら【ハイパーライダーキック】が発動し、敵軍ユニットをパワーゾーンに送れる。番とフェイズは変わらない", () => {
      const { s, seen } = kick("battle");
      expect(zoneOf(s, "player1", "RK-233:cau")).toBe("battle");
      // 発動する → 相手が手札から1枚置く → 送るユニットを選ぶ
      expect(seen.filter((x) => x.endsWith("RK-233"))).toEqual(["自:RK-233", "敵:RK-233", "自:RK-233"]);
      expect(zoneOf(s, "player2", "RS-108:high")).toBe("power");
      expect(zoneOf(s, "player2", "RS-108:enemy")).toBe("power");
      expect([s.phase, s.activePlayer]).toEqual(["rush", "player1"]);
      expect(s.pendingBattleEntry).toBeUndefined();
      // このあと最後まで進めても固まらない（【ハイパーライダーキック】は、次のターンからバトルエリアに出るたびに開く）。
      expect(freezeProblems(() => s)).toEqual([]);
    });

    it("ラッシュエリアなら、バトルエリアに出ていないので発動しない", () => {
      const { s, seen } = kick("rush");
      expect(zoneOf(s, "player1", "RK-233:cau")).toBe("rush");
      expect(seen).not.toContain("自:RK-233");
      expect(zoneOf(s, "player2", "RS-108:enemy")).toBe("battle");
    });
  });

  it.each([
    ["XG3-045", "XG3-044", "discard"],
    ["XG3-095", "XG3-094", "command"],
  ] as const)("%s: ターンを終えるときの置き換えでも発動し、ターンは1回だけ相手に移る", (sm, base, zone) => {
    const s0 = board("battle", { battle: [inst(sm, "sm")], rush: [mele()], [zone]: [inst(base, "b"), ...(zone === "command" ? commands(2) : [])] });
    const end = legal(s0).find((a) => a.type === "end_phase")!;
    let s = raw(s0, end);
    const seen: string[] = [];
    for (let i = 0; i < 6 && s.turn === s0.turn; i++) {
      const r = settleSeen(s, [`${base}:b`]);
      s = r.s;
      seen.push(...r.seen);
      const next = legal(s).find((a) => a.type === "end_phase");
      if (s.turn === s0.turn && s.activePlayer === "player1" && next) s = raw(s, next);
      else break;
    }
    const last = settleSeen(s, [`${base}:b`]);
    s = last.s;
    seen.push(...last.seen);
    expect(zoneOf(s, "player1", `${base}:b`)).toBe("battle");
    expect(count(seen, "自:RS-504")).toBe(1);
    expect(s.activePlayer).toBe("player2");
    expect(s.players.player1.battle.some((c) => c.instanceId === `${base}:b`)).toBe(true);
  });
});

describe("相手の効果でバトルエリアに出される", () => {
  const second = (id: string, n: number, p1: Side, p2: Side) => {
    const s0 = board("battle", { battle: Array.from({ length: n - 1 }, (_, i) => ({ ...inst("TST-UNIT-0", `f${i}`), battleActed: true })), ...p1, rush: [inst(id, "x")] }, p2);
    return act(s0, { type: "move_to_battle", playerId: "player1", instanceId: `${id}:x` });
  };

  it.each([
    ["RS-108", 3],
    ["RS-658", 3],
    ["RS-049", 4],
  ] as const)("%s: 出されたユニット1体につき1回、持ち主の獣人メレが発動する（ターンは移らない）", (id, n) => {
    const s1 = second(id, n, {}, { rush: [inst("TST-UNIT-0", "a"), inst("TST-UNIT-0", "b"), ...(id === "RS-049" ? [] : [mele()])], battle: id === "RS-049" ? [mele()] : [], command: commands(3) });
    const picks = ["TST-UNIT-0:a", "TST-UNIT-0:b"];
    const { s, seen } = settleSeen(s1, picks);
    expect(picks.map((x) => zoneOf(s, "player2", x))).toEqual(["battle", "battle"]);
    expect(count(seen, "敵:RS-504")).toBe(2);
    expect([s.phase, s.activePlayer]).toEqual(["battle", "player1"]);
  });

  it("RS-141 紐男爵【紐拳】で出されたユニットでも発動する", () => {
    const s1 = second("RS-141", 3, {}, { battle: [inst("TST-UNIT-0", "back"), mele()], rush: [inst("TST-UNIT-0", "b")], command: commands(2) });
    const { s, seen } = settleSeen(s1, ["TST-UNIT-0:back", "TST-UNIT-0:b"]);
    expect(zoneOf(s, "player2", "TST-UNIT-0:b")).toBe("battle");
    expect(count(seen, "敵:RS-504")).toBe(1);
  });

  it("モーフ: 敵軍ターン中にバトルエリアで置き換わったときも発動し、ターンは敵軍のまま続く", () => {
    const s0 = morphRush({ battle: [inst("XG2-043", "me")], rush: [mele()], command: [released("XG2-043", "in"), ...commands(2)] });
    const { s, seen } = settleSeen(s0, ["XG2-043:in"]);
    expect(zoneOf(s, "player1", "XG2-043:in")).toBe("battle");
    expect(count(seen, "自:RS-504")).toBe(1);
    expect([s.phase, s.activePlayer]).toEqual(["rush", "player2"]);
  });
});

describe("止まらない・繰り返さない（RK-022 は何度でも置き換えられる）", () => {
  it.each([
    ["獣人メレ", { rush: [mele()] } as Side, [] as CardInstance[]],
    ["勇気の魔法", {} as Side, [inst("RS-029", "magic")]],
    ["獣人メレ2体と勇気の魔法", { rush: [mele(), mele("m2")] } as Side, [inst("RS-029", "magic")]],
  ])("%s がいても、CPU 全レベルで同じ局面を繰り返さない", (_name, side, ops) => {
    const s = board("rush", { operation: [pass([inst("RK-066", "sf"), inst("RK-072", "gf"), inst("XG2-067", "g2")]), ...ops], battle: [inst("RK-061", "rf")], hand: [inst("RS-001", "h")], power: powerCards(12), ...side }, { battle: [inst("RS-001", "e")], hand: [inst("RS-002", "eh")] });
    expect(freezeProblems(() => s, { drivers: DEFAULT_DRIVERS.filter((d) => d.kind === "cpu") })).toEqual([]);
  }, 60_000);
});
