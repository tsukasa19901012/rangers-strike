/**
 * 追加条件の「自軍「X」…」「自軍エリアに「X」がある」の X は、場（ラッシュ・バトルエリア）にいるときだけ数える（全カード）。
 *
 * PR #30（XG2-066 で手札のカブトMFがパワーに送られる）を、追加条件を持つ全部のユニットに広げたもの。2026-12-24: RM-023 スクーパー・
 * XG6-011 タイタンボーイは、X がコマンドゾーン・パワーゾーン・常駐置き場にあるだけでラッシュできた（修正: rules/zordExtended.ts selfFieldCards）。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { allFieldCards } from "./effectBoard";
import { buildRushBoard } from "./rushBoard";

/** 本文で、場ではない場所のカードを追加条件に使えると書いてあるカード（場所 → 理由）。 */
const OTHER_PLACE_OK: Record<string, Record<string, string>> = {
  "RM-020": { 捨札: "RM-019 ドルギランの※（捨札にある間、追加条件を満たさなくてもよい）" },
  "RM-021": { 捨札: "RM-019 ドルギランの※（捨札にある間、追加条件を満たさなくてもよい）" },
  "SR-007": { 敵軍ラッシュエリア: "「ユニットが7体以上ある」は両軍を数える", 敵軍バトルエリア: "「ユニットが7体以上ある」は両軍を数える" },
  "XG3-027": { コマンドゾーン: "「自軍ユニットまたは自軍コマンド」" },
  "XG4-039": { 捨札: "※「自軍捨札に合体ユニットと同名のカードがあれば、そのユニットは捨札にしなくてもよい」" },
};

function canStart(s: GameState, id: string): boolean {
  return getLegalActions(s).some((a) => a.playerId === "player1" && (("sourceInstanceId" in a && a.sourceInstanceId === id) || ("zordInstanceId" in a && a.zordInstanceId === id) || (a.type === "rush" && a.instanceId === id)));
}

describe("追加条件のカードは、場にいなければ数えない", () => {
  it("素材・条件のカードを場から別の場所に移すと、ラッシュできなくなる", async () => {
    const problems: string[] = [];
    let checked = 0;
    for (const card of allFieldCards) {
      if (card.type !== "unit" || !card.rushAdditionalCondition) continue;
      await yieldToEventLoop();
      const s = buildRushBoard(card, { commands: "operation", extraPower: 0, minimalCommands: true });
      const p1 = s.players.player1;
      const p2 = s.players.player2;
      const id = p1.hand[0]!.instanceId;
      const materials = [...p1.rush, ...p1.battle];
      if (materials.length === 0 || !canStart(s, id)) continue;
      // 必要パワーだけでも出せる「－」のカードは、パワーを 0 にして追加条件だけを見る。
      const zordDown = String(card.rushAdditionalCondition.conditionId).startsWith("zord_down");
      const base: PlayerState = { ...p1, rush: [], battle: [], power: zordDown ? [] : p1.power };
      const board = (own: Partial<PlayerState>, enemy: Partial<PlayerState> = {}): GameState => ({ ...s, players: { ...s.players, player1: { ...base, ...own }, player2: { ...p2, ...enemy } } });
      // 素材が無くても出せる（追加条件が場のカードを見ない）ものは対象外。
      if (canStart(board({}), id)) continue;
      checked += 1;
      const held = (c: CardInstance): CardInstance => ({ ...c, commandHeld: true });
      const places: Record<string, GameState> = {
        手札: board({ hand: [...base.hand, ...materials] }),
        捨札: board({ discard: [...base.discard, ...materials] }),
        コマンドゾーン: board({ command: [...base.command, ...materials.map(held)] }),
        常駐置き場: board({ operation: [...base.operation, ...materials] }),
        山札: board({ deck: [...materials, ...base.deck] }),
        敵軍ラッシュエリア: board({}, { rush: [...p2.rush, ...materials] }),
        敵軍バトルエリア: board({}, { battle: [...p2.battle, ...materials] }),
      };
      if (!zordDown) places.パワーゾーン = board({ power: [...base.power, ...materials.map((c) => ({ ...c, faceDown: false }))] });
      for (const [place, state] of Object.entries(places)) {
        if (canStart(state, id) && !OTHER_PLACE_OK[card.id]?.[place]) problems.push(`${card.id} ${card.name}: ${place}（${card.rushAdditionalCondition.text ?? ""}）`);
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(problems).toEqual([]);
  }, 600_000);
});
