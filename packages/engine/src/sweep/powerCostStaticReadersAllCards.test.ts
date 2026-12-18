/**
 * 必要パワーを変えるカード × 必要パワーを読む「常時の効果」（BP・SP を変える効果）の網羅テスト。
 *
 * 2026-12-18 報告: 花忍者ラン【忍法花爆弾】で数字を宣言しても、相手のロボタフ（RS-430【獣拳トレーナー】「必要パワーの数字2ごとに BP+1000」）の
 * 効果で相手の WB ユニットの BP が上がらなかった。sweep/powerCostChangeAllCards.test.ts（2026-12-16）は効果を使ったときの選択の候補と
 * 最後の盤面（置き場）だけを比べていたので、BP・SP のように常に効いている効果の読み違いは拾えなかった。
 *
 * 本文に「必要パワー」を持つすべてのカード（ユニット・ビークル・常駐のオペレーション）を、自軍・敵軍のラッシュエリア・バトルエリア
 * （オペレーションは常駐置き場）に置き、両軍のエリアに本文の無い S・M ユニット（WB・ET、いろいろな必要パワー）を並べて、
 *   A: 必要パワーを変える効果（RS-460・XG5-003・XG1-099）を発動した盤面
 *   B: 変わったあとの数字が印刷されたカードに置き換えた盤面（読むカード自身は置き換えない）
 * で、エリアのすべてのユニット（読むカード自身を除く）の BP と SP が同じになることを確かめる。
 * 違いを調べるときは PC_DEBUG=1 で、食い違ったユニットを表示する。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyFlowerBombDeclaredNumber } from "../rules/legend1/coreGapEffects";
import { effectiveBp, parsePowerCost } from "../core/catalog";
import { strikeDamageFor } from "../rules/combo";
import { allFieldCards, allOperations, mk } from "./effectBoard";
import { base, plainUnits } from "./rushBoard";

const TEXT = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const READERS = [...allFieldCards, ...allOperations].filter((d) => TEXT(d).includes("必要パワー")).sort((a, b) => a.id.localeCompare(b.id));
const DEBUG = process.env.PC_DEBUG === "1";

const template = plainUnits.find((d) => !/BP|SP|必要パワー|ユニット|カテゴリ/.test(d.text ?? "")) ?? plainUnits[0]!;
/** 本文の無いユニット（ID・カテゴリ・サイズ・必要パワー）。 */
const NEUTRAL: Array<[string, string, "S" | "M", number]> = [
  ["SPEC-PS-WB1", "WB", "S", 1],
  ["SPEC-PS-WB3", "WB", "S", 3],
  ["SPEC-PS-WB4", "WB", "S", 4],
  ["SPEC-PS-ET2", "ET", "S", 2],
  ["SPEC-PS-WBM5", "WB", "M", 5],
];
const neutralDefs = Object.fromEntries(
  NEUTRAL.map(([id, category, size, cost]) => [
    id,
    { ...template, id, name: id, text: "", keywords: [], category, size, powerCost: String(cost), bp: 3000, sp: 1, features: [], rushAdditionalCondition: undefined } as unknown as CardDefinition,
  ]),
);

type Place = { pid: PlayerId; zone: "rush" | "battle" | "operation" };
const PLACES_FIELD: Place[] = [
  { pid: "player1", zone: "rush" },
  { pid: "player1", zone: "battle" },
  { pid: "player2", zone: "rush" },
  { pid: "player2", zone: "battle" },
];
const PLACES_OP: Place[] = [
  { pid: "player1", zone: "operation" },
  { pid: "player2", zone: "operation" },
];

const READER_ID = "reader~0";

function board(reader: CardDefinition, place: Place): GameState {
  const units = (pid: PlayerId, zone: "rush" | "battle") =>
    NEUTRAL.map(([id]) => ({ instanceId: `${pid}-${zone}-${id}`, cardId: id }) as CardInstance);
  const players = { ...base.players };
  for (const pid of ["player1", "player2"] as const) {
    players[pid] = {
      ...players[pid],
      hand: [],
      command: [],
      discard: [],
      exile: [],
      power: Array.from({ length: 6 }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id, { faceDown: false })),
      rush: units(pid, "rush"),
      battle: units(pid, "battle"),
      operation: [],
      modifiers: [],
    };
  }
  const r: CardInstance = { instanceId: READER_ID, cardId: reader.id };
  players[place.pid] = { ...players[place.pid], [place.zone]: [r, ...players[place.pid][place.zone]] };
  return { ...base, turn: 5, phase: "battle", activePlayer: "player1", log: [], definitions: { ...base.definitions, ...neutralDefs }, players } as GameState;
}

function rule(s: GameState, pid: PlayerId, ruleId: string, payload: Record<string, unknown>, sourceCardId: string): GameState {
  const p = s.players[pid];
  return { ...s, players: { ...s.players, [pid]: { ...p, modifiers: [...(p.modifiers ?? []), { kind: "rule", ruleId, scope: "turn", sourceCardId, payload }] } } } as GameState;
}

type Scenario = { name: string; effect: (s: GameState) => GameState; costFor: (s: GameState) => Map<string, number> };
const field = (s: GameState, pid: PlayerId) => [...s.players[pid].rush, ...s.players[pid].battle];
const isUnit = (s: GameState, c: CardInstance) => s.definitions[c.cardId]?.type === "unit";
const isS = (s: GameState, c: CardInstance) => isUnit(s, c) && s.definitions[c.cardId]?.size === "S";
const printed = (s: GameState, c: CardInstance) => parsePowerCost(s.definitions[c.cardId]?.powerCost);
const notReader = (c: CardInstance) => c.instanceId !== READER_ID;

const flowerBomb = (n: number): Scenario => ({
  name: `RS-460 花忍者ラン「${n}」を宣言`,
  effect: (s) => applyFlowerBombDeclaredNumber(s, "player1", "RS-460", n),
  costFor: (s) => new Map(field(s, "player2").filter((c) => notReader(c) && isS(s, c)).map((c) => [c.instanceId, n])),
});
const gogglesBlue: Scenario = {
  name: "XG5-003 ゴーグルブルー（敵軍ユニット -1）",
  effect: (s) => rule(s, "player1", "enemy_power_cost_minus", {}, "XG5-003"),
  costFor: (s) => new Map(field(s, "player2").filter((c) => notReader(c) && isUnit(s, c)).map((c) => [c.instanceId, Math.max(0, printed(s, c) - 1)])),
};
const saitenTargets = (s: GameState): Array<[string, number]> => [
  ["player2-battle-SPEC-PS-WB1", 6],
  ["player1-rush-SPEC-PS-WB4", 0],
];
const saiten: Scenario = {
  name: "XG1-099 ガンツ先生【採点】（敵軍ユニットを6、自軍ユニットを0）",
  effect: (s) => saitenTargets(s).reduce((acc, [instanceId, cost]) => rule(acc, "player1", "xg1_099_saiten", { instanceId, cost }, "XG1-099"), s),
  costFor: (s) => new Map(saitenTargets(s)),
};
const SCENARIOS: Scenario[] = [flowerBomb(1), flowerBomb(6), gogglesBlue, saiten];

function printedEquivalent(sc: Scenario, s: GameState): GameState {
  const costs = sc.costFor(s);
  const definitions = { ...s.definitions } as Record<string, CardDefinition>;
  const swap = (c: CardInstance): CardInstance => {
    const n = costs.get(c.instanceId);
    if (n === undefined) return c;
    const def = definitions[c.cardId]!;
    const id = `${c.cardId}@pc${n}`;
    definitions[id] ??= { ...def, id, powerCost: String(n) as never } as CardDefinition;
    return { ...c, cardId: id };
  };
  const players = { ...s.players };
  for (const pid of ["player1", "player2"] as const) players[pid] = { ...players[pid], battle: players[pid].battle.map(swap), rush: players[pid].rush.map(swap) };
  return { ...s, definitions, players } as GameState;
}

function stats(s: GameState): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pid of ["player1", "player2"] as const) {
    for (const c of field(s, pid)) {
      if (!notReader(c) || !isUnit(s, c)) continue;
      out[c.instanceId] = `BP${effectiveBp(s, pid, c)} SP${strikeDamageFor(s.definitions, c, s, pid)}`;
    }
  }
  return out;
}

describe("必要パワーを変える効果 × 必要パワーを読む常時の効果（BP・SP）の網羅", () => {
  it(`対象: 本文に「必要パワー」を持つカード ${READERS.length} 枚（ユニット・ビークル・オペレーション）`, () => {
    expect(READERS.length).toBeGreaterThan(50);
    expect(READERS.map((d) => d.id)).toContain("RS-430");
  });

  const mismatches: string[] = [];
  for (const reader of READERS) {
    const places = reader.type === "operation" ? PLACES_OP : PLACES_FIELD;
    it(`${reader.id} ${reader.name}`, () => {
      for (const place of places) {
        const s0 = board(reader, place);
        for (const sc of SCENARIOS) {
          const a = stats(sc.effect(s0));
          const b = stats(printedEquivalent(sc, s0));
          const diff = Object.keys(a).filter((k) => a[k] !== (b[k] ?? b[k.replace(/@pc\d+$/, "")]));
          if (diff.length > 0) {
            const msg = `${reader.id} @${place.pid}.${place.zone} / ${sc.name}: ${diff.map((k) => `${k} A=${a[k]} B=${b[k]}`).join("; ")}`;
            if (DEBUG) console.log(msg);
            mismatches.push(msg);
          }
          expect(diff, `${place.pid}.${place.zone} / ${sc.name}`).toEqual([]);
        }
      }
    });
  }

  it("RS-430 ロボタフが自軍・敵軍どちらのラッシュエリアにあっても、宣言した数字で敵軍 WB の S ユニットの BP が変わる（RS-460 で 6 → BP+3000）", () => {
    for (const pid of ["player1", "player2"] as const) {
      const s = applyFlowerBombDeclaredNumber(board(allFieldCards.find((d) => d.id === "RS-430")!, { pid, zone: "rush" }), "player1", "RS-460", 6);
      const wb1 = s.players.player2.battle.find((c) => c.cardId === "SPEC-PS-WB1")!;
      // 本文の無い BP3000 の WB・必要パワー1 → 宣言した 6 の 2ごとに +1000（ロボタフ1体）
      expect(effectiveBp(s, "player2", wb1), pid).toBe(3000 + 3000);
      // ET のユニットは変わらない
      const et = s.players.player2.battle.find((c) => c.cardId === "SPEC-PS-ET2")!;
      expect(effectiveBp(s, "player2", et), pid).toBe(3000);
    }
  });
});
