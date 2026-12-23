/**
 * XG の「○○フェイズ中、…してもよい／発動できる」を、どのゾーンから・どのフェイズ・どちらのターンに使えるか（2026-12-23 全カード確認）。
 *
 * 下の表は文面から書いた「使える場所とフェイズ」。条件（特徴・コマンド・手札等）を満たした盤面に、そのカードを全ゾーン
 * （手札・ラッシュ・バトル・コマンド・パワー・捨札・常駐・山札・ダメージ・除外）× 全フェイズ × 自軍／敵軍ターン で1枚ずつ置き、
 * 合法手に出る場所が表と過不足なく一致するかを見る。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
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
const noL: Side = { battle: [joker()], rush: [joker()] };
const ROWS: Row[] = [
  { id: "XG1-012", at: ["battle"], phase: battle },
  { id: "XG1-014", at: AREA, phase: rush },
  { id: "XG1-028", at: AREA, phase: rush },
  { id: "XG1-035", at: AREA, phase: rush },
  { id: "XG1-036", at: AREA, phase: rush },
  { id: "XG1-040", at: AREA, phase: rush },
  { id: "XG1-044", at: ["command"], phase: rush, me: { discard: [k("XG1-041"), u({ name: "仮面ライダー1号" }), u({ name: "仮面ライダー2号" })] } },
  { id: "XG1-099", at: AREA, phase: battle },
  { id: "XG2-019", at: ["operation"], phase: battle },
  { id: "XG2-054", at: ["discard"], phase: rush, me: { damage: 8 } },
  { id: "XG2-068", at: ["rush"], phase: rush, why: "ラッシュフェイズの前にバトルエリアのユニットは必ず戻る（R-START-01）" },
  { id: "XG2-082", at: ["rush"], phase: rush },
  { id: "XG3-002", at: ["power"], phase: rush },
  { id: "XG3-010", at: AREA, phase: rush },
  { id: "XG3-024", at: AREA, phase: rush },
  { id: "XG3-025", at: AREA, phase: rush },
  { id: "XG3-028", at: ["hand"], phase: rush },
  { id: "XG3-033", at: ["power", "command"], phase: rush },
  { id: "XG3-043", at: AREA, phase: rush },
  { id: "XG3-058", at: [...AREA, "discard"], phase: rush },
  { id: "XG3-068", at: AREA, phase: rush },
  { id: "XG3-069", at: AREA, phase: rush },
  { id: "XG3-074", at: ["hand"], phase: rush, me: noL },
  { id: "XG3-078", at: ["hand"], phase: rush, me: { command: [joker(), cmd()] } },
  { id: "XG3-083", at: ["power"], phase: rush },
  { id: "XG3-103", at: ["rush"], phase: battle },
  { id: "XG4-035", at: AREA, phase: rush },
  { id: "XG4-051", at: AREA, phase: rush },
  { id: "XG4-077", at: ["command"], phase: rush },
  { id: "XG4-102", at: AREA, phase: rush },
  { id: "XG5-006", at: ["hand"], phase: rush },
  { id: "XG5-042", at: AREA, phase: rush },
  { id: "XG5-066", at: AREA, phase: rush },
  { id: "XG5-094", at: AREA, phase: rush },
  { id: "XG6-009", at: ["hand"], phase: rush },
  { id: "XG6-014", at: ["power"], phase: rush, me: { power: many(6, () => op({}, DOWN)) } },
  { id: "XG6-017", at: ["hand"], phase: rush },
  { id: "XG6-037", at: ["rush"], phase: battle },
  { id: "XG6-047", at: ["discard"], phase: rush },
  { id: "XG6-048", at: ["hand", "discard"], phase: rush },
  { id: "XG6-061", at: AREA, phase: rush },
  { id: "XG6-064", at: AREA, phase: rush },
  { id: "XG7-006", at: ["hand"], phase: rush },
  { id: "XG7-036", at: AREA, phase: rush },
  { id: "XG7-039", at: ["operation"], phase: rush },
  { id: "XG7-045", at: ["command"], phase: rush },
  { id: "XG7-052", at: AREA, phase: battle },
  { id: "XG7-063", at: AREA, phase: rush },
  { id: "XG7-068", at: ["power"], phase: rush, me: { command: many(3, cmd) } },
];

/** ふつうのラッシュ・チャージ・移動・アタック・ストライク・ライド・カテゴリで使うだけの手は、このカード固有の効果ではない。 */
const COMMON = new Set(["rush_unit", "rush", "move_to_battle", "strike", "battle", "set_command", "charge", "charge_power", "charge_command", "mount_ride", "hold_for_wing", "begin_zord_setup", "return_battle_to_rush", "return_all_battle_to_rush", "play_operation", "discard_from_hand"]);
const offered = (s: GameState, x: CardInstance) =>
  L(s).filter((a) => !COMMON.has(a.type) && (a.driverCommandInstanceId === x.instanceId || !(a.type === "initiate_command_payment" && a.kind !== "effect_hold")) && JSON.stringify(a).includes(x.instanceId)).map((a) => a.type);

describe("XG: 起動できる効果は、文面のゾーン・フェイズ・ターンでだけ使える", () => {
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
