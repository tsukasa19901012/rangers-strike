/**
 * RS・RK・RM・プロモの「○○フェイズ中、…してもよい／発動できる」を、どのゾーンから・どのフェイズ・どちらのターンに使えるか（2026-12-23 全カード確認）。XG は xgActivationTiming.test.ts。
 *
 * 下の表は文面から書いた「使える場所とフェイズ」。条件（特徴・コマンド・手札等）を満たした盤面に、そのカードを全ゾーン
 * （手札・ラッシュ・バトル・コマンド・パワー・捨札・常駐・山札・ダメージ・除外）× 全フェイズ × 自軍／敵軍ターン で1枚ずつ置き、
 * 合法手に出る場所が表と過不足なく一致するかを見る。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId } from "../core/legalActions";
import { DOWN, H, L, S, k, many, op, u, v, type Side } from "./xgBoard";

type Zone = "hand" | "rush" | "battle" | "command" | "power" | "discard" | "operation" | "deck" | "damage" | "exile";
type Phase = Exclude<GameState["phase"], undefined>;
const ZONES: Zone[] = ["hand", "rush", "battle", "command", "power", "discard", "operation", "deck", "exile"];
const PHASES = ["start", "charge", "rush", "battle", "end"] as unknown as Phase[];
const ALL = ["OT", "ET", "MA", "WB", "DA"];
const FEATS = ["メカ", "人型", "男", "女", "レッド", "ブルー", "イエロー", "ピンク", "ブラック", "ホワイト", "仮面ライダー", "恐竜", "獣", "魔法", "警察", "激気", "炎神", "侍", "折神獣", "ダブルドライバー", "ロストドライバー", "ミラーライダー", "ディスクアニマル", "加速", "昆虫", "母艦", "車両"];
const joker = (over = {}, at: Partial<CardInstance> = {}) => u({ features: FEATS, category: ALL, powerCost: 2, sp: 1, ...over }, at);
const cmd = () => op({ category: ALL });

function rich(over: Side = {}): Side {
  return {
    battle: [joker(), joker({ size: "L", category: "WB" })],
    rush: [joker(), u({ category: "WB" }, H), joker({ size: "L", category: "WB" }), v({ features: FEATS, category: ALL }), v({ features: FEATS, size: "M" })],
    command: [cmd(), cmd(), cmd()],
    power: [...many(6, cmd), joker(), op({}, DOWN)],
    discard: [...many(6, cmd), joker(), joker({ size: "M" }), joker({ size: "L" }), v({ features: FEATS })],
    hand: [joker(), joker({ size: "M" }), cmd(), v({ features: FEATS })],
    operation: [op({ category: ALL, text: "※常駐" })],
    ...over,
  };
}

type Row = { id: string; at: Zone[]; phase: Phase; me?: Side; foe?: Side; card?: Partial<CardInstance>; why?: string };
const rush = "rush" as Phase;
const battle = "battle" as Phase;
const AREA: Zone[] = ["rush", "battle"];
const start = "start" as Phase;
const ROWS: Row[] = [
  { id: "PK-011", at: ["operation"], phase: rush },
  { id: "PR-005", at: ["battle"], phase: battle },
  { id: "RK-016", at: ["operation"], phase: rush },
  { id: "RK-022", at: ["operation"], phase: rush, me: { rush: [k("RK-062")] }, card: { stackedCards: [k("RK-061")] } },
  { id: "RK-043", at: AREA, phase: rush },
  { id: "RK-075", at: ["operation"], phase: rush },
  { id: "RK-180", at: ["hand"], phase: rush, me: { command: [cmd(), cmd(), cmd()], rush: [u({ name: "仮面ライダーアマゾン" })] } },
  { id: "RK-197", at: ["hand"], phase: rush },
  { id: "RK-242", at: ["operation"], phase: rush },
  { id: "RK-244", at: ["operation"], phase: rush },
  { id: "RK-248", at: ["operation"], phase: rush },
  { id: "RK-249", at: ["operation"], phase: rush },
  { id: "RK-253", at: ["operation"], phase: rush },
  { id: "RK-280", at: AREA, phase: rush },
  { id: "RK-281", at: AREA, phase: rush },
  { id: "RK-320", at: ["command"], phase: rush, me: { command: [op({ powerCost: 1 }), op({ powerCost: 9 }), op({ powerCost: 3 })] } },
  { id: "RK-326", at: AREA, phase: rush },
  { id: "RK-327", at: AREA, phase: rush },
  { id: "RK-328", at: AREA, phase: rush },
  { id: "RM-012", at: ["operation"], phase: rush },
  { id: "RM-038", at: AREA, phase: rush },
  { id: "RS-013", at: ["operation"], phase: rush },
  { id: "RS-042", at: ["battle"], phase: battle },
  { id: "RS-094", at: ["battle"], phase: battle },
  { id: "RS-271", at: ["rush"], phase: start },
  { id: "RS-366", at: ["rush"], phase: rush, me: { rush: [u({ features: ["戦闘員"] })] } },
  { id: "RS-440", at: ["battle"], phase: battle },
  { id: "RS-446", at: AREA, phase: rush },
  { id: "RS-447", at: ["command"], phase: rush },
  { id: "RS-455", at: ["hand"], phase: rush, me: { damage: 8, power: many(8, () => op({}, DOWN)) } },
  { id: "RS-474", at: ["power"], phase: rush },
  { id: "RS-519", at: ["operation"], phase: rush, me: { rush: ["男", "女", "男", "女", "男", "女"].map((f) => u({ features: [f] })) } },
  { id: "RS-522", at: ["operation"], phase: rush },
  { id: "RS-524", at: ["operation"], phase: battle },
  { id: "RS-525", at: ["operation"], phase: rush, me: { hand: [k("RS-559")], power: many(6, () => op()), deck: [k("RS-560"), k("RS-561")] } },
  { id: "RS-559", at: ["hand"], phase: rush },
  { id: "RS-568", at: AREA, phase: rush, me: { hand: [k("RS-565"), k("RS-568"), k("RS-095"), k("RS-309")] } },
  { id: "RS-608", at: ["operation"], phase: rush },
  { id: "RS-609", at: ["operation"], phase: battle },
  { id: "RS-623", at: AREA, phase: rush },
  { id: "RS-647", at: AREA, phase: rush },
  { id: "RS-650", at: AREA, phase: rush },
  { id: "SX-009", at: AREA, phase: rush },
  { id: "XP-001", at: ["operation"], phase: rush },
  { id: "XP-002", at: ["operation"], phase: battle },
  { id: "XP-015", at: ["command"], phase: rush },
  { id: "XP-031", at: AREA, phase: rush },
];

/** ふつうのラッシュ・チャージ・移動・アタック・ストライク・ライド・カテゴリで使うだけの手は、このカード固有の効果ではない。 */
const COMMON = new Set(["rush_unit", "rush", "move_to_battle", "strike", "battle", "set_command", "charge", "charge_power", "charge_command", "mount_ride", "hold_for_wing", "begin_zord_setup", "return_battle_to_rush", "return_all_battle_to_rush", "play_operation", "discard_from_hand"]);
const offered = (s: GameState, x: CardInstance) =>
  L(s).filter((a) => !COMMON.has(a.type) && (a.driverCommandInstanceId === x.instanceId || !(a.type === "initiate_command_payment" && a.kind !== "effect_hold")) && JSON.stringify(a).includes(x.instanceId)).map((a) => a.type);

describe("XG以外: 起動できる効果は、文面のゾーン・フェイズ・ターンでだけ使える", () => {
  for (const row of ROWS)
    it(`${row.id}: ${row.at.join("・")} / ${row.phase}`, () => {
      const got: string[] = [];
      const types = new Set<string>();
      for (const zone of ZONES)
        for (const phase of PHASES)
          for (const turn of ["自軍", "敵軍"] as const) {
            const x = k(row.id, row.card);
            const me = rich(row.me);
            me[zone as keyof Side] = [x, ...(me[zone as keyof Side] ?? [])] as never;
            const s = S(me, rich(row.foe), { phase, turn: turn === "敵軍" ? turn : undefined });
            const acts = offered(s, x);
            acts.forEach((t) => types.add(t));
            if (acts.length > 0) got.push(`${zone}/${phase}/${turn}`);
          }
      expect(got.sort(), [...types].join()).toEqual(row.at.map((z) => `${z}/${row.phase}/自軍`).sort());
    }, 30000);
});

// ---------------------------------------------------------------- 「1度だけ」
const ONCE = ["PK-011", "RK-242", "RK-244", "RK-248", "RK-249", "RK-253", "RM-012", "RS-013", "RS-519", "RS-522", "RS-524", "RS-525", "RS-608", "RS-609", "SX-009", "XP-001", "XP-002", "XP-031"];
const NO = /^skip_|^pass_|decline|cancel|undo/;
const step = (s: GameState, a: ReturnType<typeof L>[number]): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state!;
};
/** 止まっている選択を、見送らずに最後まで選ぶ。 */
function settle(s: GameState): GameState {
  for (let i = 0; i < 40 && s.pendingEffectChoice; i++) {
    const legal = L(s).filter((a) => a.playerId === getActionPlayerId(s));
    s = step(s, legal.find((a) => !NO.test(a.type)) ?? legal[0]!);
  }
  return s;
}

describe("XG以外: 「1度だけ」の効果は、使ったカードではそのフェイズにもう使えず、もう1枚と次の自軍ターンでは使える", () => {
  for (const id of ONCE)
    it(id, () => {
      const row = ROWS.find((r) => r.id === id)!;
      const [x, y] = [k(id), k(id)];
      const zone = row.at[0]!;
      const me = rich(row.me);
      const rest = (me[zone as keyof Side] as CardInstance[] | undefined) ?? [];
      const deck = many(20, () => joker());
      const hand = [...((me.hand as CardInstance[] | undefined) ?? []), ...(row.me?.hand ? [k("RS-559")] : [])];
      const s0 = S({ ...me, hand, deck: [...((me.deck as CardInstance[] | undefined) ?? []), ...deck], [zone]: [x, y, ...(zone === "operation" ? [] : rest)] } as Side, { ...rich(row.foe), deck: many(20, () => op()) }, { phase: row.phase });
      const use = (s: GameState) => settle(step(s, L(s).find((a) => !COMMON.has(a.type) && a.type !== "initiate_command_payment" && JSON.stringify(a).includes(x.instanceId))!));
      const s1 = use(s0);
      expect(L(s1).length, "選択が残っている").toBeGreaterThan(0);
      expect(offered(s1, x), "同じカードをもう一度").toEqual([]);
      expect(offered(s1, y).length, "もう1枚").toBeGreaterThan(0);
      let s = s1;
      for (let i = 0; i < 80 && !(s.turn !== s1.turn && s.activePlayer === "player1" && s.phase === row.phase); i++) {
        const legal = L(s).filter((a) => a.playerId === getActionPlayerId(s));
        const next = ["return_all_battle_to_rush", "draw", "skip_bonus_draw", "release_start_commands", "end_phase"].map((t) => legal.find((a) => a.type === t)).find(Boolean) ?? legal.find((a) => NO.test(a.type)) ?? legal[0]!;
        s = step(s, next);
      }
      expect(s.phase).toBe(row.phase);
      expect(offered(s, x).length, "次の自軍ターン").toBeGreaterThan(0);
    }, 30000);
});
