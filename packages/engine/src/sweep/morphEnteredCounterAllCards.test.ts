/**
 * モーフで出る全ユニットの「ラッシュされたとき」のカウンター（R-REPL-04・R-TIME-04）。
 *
 * 2026-12-29 報告（?s=PpAAhnZk）: 敵軍ターン中にモーフで BP4000 の S ユニットを出しても RK-012 宏のオルゴール時計が使えなかった。
 * 全カードのユニットについて、特徴が完全一致するモーフ持ちを自軍のラッシュエリアかバトルエリアに置き、敵軍の BP1000 のラッシュに反応して
 * 置き換える。出たユニットに対して、文面どおりに次のカウンターが使えるかを見る（条件は印刷された BP・大きさから決める）。
 *  - RK-012 宏のオルゴール時計: BP4000 以上の S ユニットなら使える。それ以外は使えない。
 *  - RS-026 疾風流超忍法: BP8000 以下のユニットなら使える。それ以外は使えない。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { openMorphReactionWindow } from "../keywords/morphReaction";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { allEffectUnits, mk } from "./effectBoard";
import { base, plainOperations, plainUnits } from "./rushBoard";

const MORPH_TEXT = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";
const MORPH_ID = "SWEEP-MORPH";
const RUSHED = plainUnits.find((d) => d.size === "S" && Number(d.bp) === 1000)!;
const FILLER = plainUnits.find((d) => d.size === "S")!;
const released = (category: string) => mk(plainOperations.find((d) => d.category === category)!.id, { commandHeld: false });
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");

/** BP・大きさ・種類を自分で変えるユニット（印刷された値からは決められない）は、窓が開くかを決めつけない。 */
const plainStats = (d: CardDefinition) => !/BP|ビークルとして|Mユニット|Lユニット|Sユニットとして|サイズ/.test(text(d));

function board(unit: CardDefinition, zone: "rush" | "battle", counter: string): { s: GameState; entering: CardInstance; card: CardInstance } {
  const entering = mk(unit.id, { faceDown: false });
  const card = mk(counter);
  const rushed = mk(RUSHED.id);
  const morph = { ...FILLER, id: MORPH_ID, name: MORPH_ID, text: MORPH_TEXT, features: unit.features ?? [], bp: 1000, size: "S" } as CardDefinition;
  const s: GameState = {
    ...base,
    turn: 6,
    phase: "rush",
    activePlayer: "player2",
    log: [],
    definitions: { ...base.definitions, [MORPH_ID]: morph },
    players: {
      player1: {
        ...base.players.player1,
        hand: [card],
        power: [...Array.from({ length: 6 }, () => mk(FILLER.id, { faceDown: false })), entering],
        command: [released("ET"), released("ET"), released("ET"), released("MA"), released("MA")],
        rush: [],
        battle: [],
        discard: [],
        operation: [],
        deck: Array.from({ length: 10 }, () => mk(FILLER.id)),
        [zone]: [mk(MORPH_ID)],
      },
      player2: { ...base.players.player2, hand: [], power: [], command: [], rush: [rushed], battle: [], discard: [], operation: [], deck: Array.from({ length: 10 }, () => mk(FILLER.id)), hasChargedThisTurn: true },
    },
  };
  return { s: openMorphReactionWindow(s, "player2", rushed.instanceId, "player2"), entering, card };
}

/** 置き換えて、出たユニットの効果の選択を見送りながら進める。窓が開いて、そのカウンターが合法手にあれば true。 */
function usable(unit: CardDefinition, zone: "rush" | "battle", counter: string): { offered: boolean; error?: string } {
  const { s: opened, entering, card } = board(unit, zone, counter);
  let s = opened;
  let action: GameAction | undefined = getLegalActions(s).find((a) => a.type === "resolve_effect_choice" && a.instanceId === entering.instanceId);
  if (!action) return { offered: false, error: "置き換えられない" };
  for (let i = 0; i < 40; i++) {
    const r = applyAction(s, action);
    if (!r.ok) return { offered: false, error: `${action.type}: ${r.error}` };
    s = r.state!;
    if (s.pendingRush) {
      // 出たユニットへの窓のあとに開く、元のラッシュへの窓
      if (s.pendingRush.rushedInstanceId !== entering.instanceId) return { offered: false };
      return { offered: getLegalActions(s).some((a) => a.playerId === "player1" && JSON.stringify(a).includes(`"${card.instanceId}"`)) };
    }
    if (!Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))) {
      return { offered: false, ...(s.activePlayer === "player2" ? {} : { error: "手番が戻らない" }) };
    }
    const actor = getActionPlayerId(s);
    const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel/.test(a.type));
    action = legal.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? legal[0];
    if (!action) return { offered: false, error: `止まる ${s.pendingEffectChoice?.effectId ?? ""}` };
  }
  return { offered: false, error: "終わらない" };
}

/** 自身の効果で、カウンターに使うカードやコマンドが無くなるもの（窓は「ラッシュしたとき」のあとに開く）。 */
const LOSES_COUNTER = new Set([
  "RK-209", // バトルエリアに出るために自軍コマンドをホールドする数が多く、残りで払えない
  "RS-092", // 【天の災】手札をすべてパワーゾーンに置く
  "RS-169", // 【地球資源吸収】リリース状態の自軍コマンドをすべて山札に戻す
  "XG7-041", // 【黄金の希望】自軍コマンドをすべて捨札にする（特徴が完全一致するモーフ持ちは実在しない）
]);
const units = allEffectUnits.filter((d) => (d.features ?? []).length > 0 && plainStats(d) && !LOSES_COUNTER.has(d.id) && Number.isFinite(Number(d.bp)));

describe("モーフで出た全ユニットに「ラッシュされたとき」のカウンターを使える", () => {
  const cases = [
    { name: "RK-012 宏のオルゴール時計", counter: "RK-012", can: (d: CardDefinition) => d.size === "S" && Number(d.bp) >= 4000 },
    { name: "RS-026 疾風流超忍法", counter: "RS-026", can: (d: CardDefinition) => Number(d.bp) <= 8000 },
  ];
  for (const { name, counter, can } of cases) {
    it(name, async () => {
      const wrong: string[] = [];
      const seen = { yes: 0, no: 0 };
      for (const unit of units) {
        for (const zone of ["rush", "battle"] as const) {
          const r = usable(unit, zone, counter);
          if (r.error === "置き換えられない") continue;
          const expected = can(unit);
          seen[expected ? "yes" : "no"] += 1;
          if (r.error || r.offered !== expected) wrong.push(`${unit.id} ${unit.name} ${unit.size} BP${unit.bp} ${zone}: ${r.error ?? (r.offered ? "使える" : "使えない")}`);
        }
        await yieldToEventLoop();
      }
      console.log(`${name}: 使える ${seen.yes} / 使えない ${seen.no}`);
      expect(wrong).toEqual([]);
      expect(seen.yes).toBeGreaterThan(100);
      expect(seen.no).toBeGreaterThan(20);
    }, 300_000);
  }
});
