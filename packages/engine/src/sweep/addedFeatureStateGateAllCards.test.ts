/**
 * 追加条件「特徴「X」を持つ自軍ユニットがある」（state_gate）と、効果・フェイズで追加された特徴の網羅テスト。
 *
 * 2026-12-20 報告（共有盤面 ?s=NEzMTEaC）: ゲキバイオレット（RS-499「※このユニットは、自軍ラッシュフェイズ中、特徴に「レッド」「ブルー」
 * 「イエロー」を追加される。」）がいるのに、ゲキタイガー（XG2-018「特徴「レッド」を持つ自軍ユニットがある」）をラッシュできなかった。
 * 追加条件の判定（rules/zordExtended.ts evaluateStateGate）が、場のユニットのカードに書かれた特徴だけを見ていた。
 *
 * 追加条件が場のユニットの特徴を見るすべてのカード（自軍ユニット・自軍Sユニット・2つの特徴・敵軍ユニット・自軍ユニットまたは自軍コマンド）
 * について、条件を満たす本物の盤面（sweep/rushBoard.ts）から、特徴を満たすユニットを特徴の無いユニットに置き換え、
 *   - そのままではラッシュの候補に出ない（対照）
 *   - 効果で特徴を追加する（RS-203【デウス遺伝子】と同じ「このターン、すべてのユニットの特徴に追加」）とラッシュできる
 *   - 「レッド」「ブルー」「イエロー」の条件は、ゲキバイオレットを置くと自軍ラッシュフェイズにラッシュできる。敵軍のラッシュフェイズには数えない
 * を確かめる。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { addTurnFeatureModifier, DEUS_GENE_RULE_ID } from "../rules/addedFeatures";
import { evaluateStateGate } from "../rules/zordExtended";
import { all, buildRushBoard, plainUnits, real, rushThroughLegalActions } from "./rushBoard";

const FIELD_GATE = /特徴(?:[「｢][^」｣]+[」｣](?:と)?)+を持つ(?:、)?(?:自軍S?ユニット|敵軍ユニット)/;
const GATES = all
  .filter((d) => real(d) && d.type === "unit" && d.rushAdditionalCondition?.conditionId === "state_gate" && FIELD_GATE.test((d.rushAdditionalCondition.text ?? "").normalize("NFKC")))
  .sort((a, b) => a.id.localeCompare(b.id));

const featuresOf = (d: CardDefinition) => [...(d.rushAdditionalCondition!.text ?? "").normalize("NFKC").matchAll(/「([^」]+)」/g)].map((m) => m[1]!);
const enemyGate = (d: CardDefinition) => /敵軍ユニット/.test(d.rushAdditionalCondition!.text ?? "");

const template = plainUnits.find((d) => d.size === "S") ?? plainUnits[0]!;
const NOFEAT: CardDefinition = { ...template, id: "SPEC-NOFEAT-S", name: "SPEC-NOFEAT-S", text: "", keywords: [], features: [], size: "S", rushAdditionalCondition: undefined } as unknown as CardDefinition;

/** 条件を満たす盤面から、特徴を満たすユニット（追加条件のために置いたもの）を特徴の無い S ユニットに置き換える。 */
function strippedBoard(unit: CardDefinition): GameState {
  const s = buildRushBoard(unit, { commands: "unit", extraPower: 0 });
  const swap = (cards: CardInstance[]) => cards.map((c, i) => ({ instanceId: `nofeat-${i}-${c.instanceId}`, cardId: NOFEAT.id }));
  const p1 = s.players.player1;
  const p2 = s.players.player2;
  return {
    ...s,
    definitions: { ...s.definitions, [NOFEAT.id]: NOFEAT },
    players: enemyGate(unit)
      ? { ...s.players, player2: { ...p2, battle: swap(p2.battle) } }
      : { ...s.players, player1: { ...p1, battle: swap(p1.battle) } },
  };
}

const handId = (s: GameState) => s.players.player1.hand[0]!.instanceId;

describe("追加条件の「特徴を持つユニット」は、効果やフェイズで追加された特徴も数える（2026-12-20 報告 ?s=NEzMTEaC）", () => {
  it("対象のカード（ゲキタイガー XG2-018 を含む）", () => {
    expect(GATES.map((d) => d.id)).toContain("XG2-018");
    expect(GATES.length).toBeGreaterThanOrEqual(15);
  });

  for (const unit of GATES) {
    const feats = featuresOf(unit);
    it(`${unit.id} ${unit.name}（${unit.rushAdditionalCondition!.text}）: 特徴の無いユニットだけならラッシュできず、効果で特徴を追加するとラッシュできる`, () => {
      const s = strippedBoard(unit);
      expect(rushThroughLegalActions(s, handId(s))).toEqual({ ok: false, why: "not offered" });
      const pid = enemyGate(unit) ? "player2" : "player1";
      const added: GameState = {
        ...s,
        players: { ...s.players, [pid]: addTurnFeatureModifier(s.players[pid], DEUS_GENE_RULE_ID, { features: feats }, "RS-203") },
      };
      expect(rushThroughLegalActions(added, handId(added))).toEqual({ ok: true });
    });
  }

  const VIOLET_GATES = GATES.filter((d) => !enemyGate(d) && featuresOf(d).length === 1 && ["レッド", "ブルー", "イエロー"].includes(featuresOf(d)[0]!));
  it("ゲキバイオレットで満たせる追加条件（レッド・ブルー・イエロー）", () => {
    expect(VIOLET_GATES.map((d) => d.id)).toEqual(expect.arrayContaining(["XG2-018", "XG5-030", "XG5-031", "XG5-032"]));
  });
  for (const unit of VIOLET_GATES) {
    it(`${unit.id} ${unit.name}: ゲキバイオレット（RS-499）がいれば自軍ラッシュフェイズにラッシュでき、敵軍のラッシュフェイズには数えない`, () => {
      const s0 = strippedBoard(unit);
      const s: GameState = { ...s0, players: { ...s0.players, player1: { ...s0.players.player1, battle: [{ instanceId: "violet", cardId: "RS-499" }] } } };
      expect(rushThroughLegalActions(s, handId(s))).toEqual({ ok: true });
      const cond = unit.rushAdditionalCondition!;
      expect(evaluateStateGate(s, "player1", cond)).toBe(true);
      expect(evaluateStateGate({ ...s, activePlayer: "player2" }, "player1", cond)).toBe(false);
      expect(evaluateStateGate({ ...s, phase: "battle" }, "player1", cond)).toBe(false);
    });
  }
});

/** 「特徴「X」を持つ自軍ユニット1体をパワーゾーンに送る」（XG2-042・XP-005。rules/zord.ts）も、追加された特徴で素材にできる。 */
describe("追加条件「特徴「X」を持つ自軍ユニット1体をパワーゾーンに送る」の素材も、追加された特徴で数える（同じ報告の横展開）", () => {
  const POWER_FEATURE = all
    .filter((d) => real(d) && d.type === "unit" && /^特徴[「｢][^」｣]+[」｣]を持つ自軍ユニット1体をパワーゾーンに送る/.test((d.rushAdditionalCondition?.text ?? "").normalize("NFKC")))
    .sort((a, b) => a.id.localeCompare(b.id));
  it("対象のカード", () => {
    expect(POWER_FEATURE.length).toBeGreaterThan(0);
  });
  for (const unit of POWER_FEATURE) {
    it(`${unit.id} ${unit.name}（${unit.rushAdditionalCondition!.text}）`, () => {
      const s0 = buildRushBoard(unit, { commands: "unit", extraPower: 0 });
      const feats = featuresOf(unit);
      const p1 = s0.players.player1;
      const strip = (cards: CardInstance[]) => cards.map((c, i) => ((s0.definitions[c.cardId]?.features ?? []).some((f) => feats.includes(f)) ? { instanceId: `nofeat-p-${i}`, cardId: NOFEAT.id } : c));
      const s: GameState = { ...s0, definitions: { ...s0.definitions, [NOFEAT.id]: NOFEAT }, players: { ...s0.players, player1: { ...p1, rush: strip(p1.rush), battle: strip(p1.battle) } } };
      expect(rushThroughLegalActions(s, handId(s))).toEqual({ ok: false, why: "not offered" });
      const added: GameState = { ...s, players: { ...s.players, player1: addTurnFeatureModifier(s.players.player1, DEUS_GENE_RULE_ID, { features: feats }, "RS-203") } };
      expect(rushThroughLegalActions(added, handId(added))).toEqual({ ok: true });
    });
  }
});
