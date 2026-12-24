/**
 * 「〜してもよい」の確認に、同じ結果になる手が2つ並ばないかの確認。
 *
 * 2026-12-24 のユーザーの質問「ゴーブルーの効果の発動すると選択を確定の違いは？」: 違いは無く、「行う」を選ぶ手と確定の手を両方
 * 合法手に出していた。オーレンジャーロボ・ブルースローワー・ピンクエイダーも同じ形だった。片方（確定）を出さないようにした
 * （rules/singleUseConfirm.ts）。
 *
 * 「好きな枚数選ぶ」の途中の「選択を確定」と「選ぶのを終える」（XG7-051 は「決定」）も同じ形で、同じ日の指示で「選択を確定」だけにした。
 * 1枚選んだあとの「選ばない」も、押すと選んだカードに効果が出る同じ処理だったので、続けて「選ばないも消して」との指示で消した。
 * どれも、出さなくなった手は、前の記録と、窓が開いたままの対戦のために今も受け付ける。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, ownTurnBoard, type Probe, type Tweak } from "./effectBoard";
import { all, plainUnits } from "./rushBoard";
import { checkAttack, checkNumberCombo, checkTurnEnd } from "./triggerBoard";

const vehicles = all.filter((d) => d.type === "vehicle" && d.size === "S").slice(0, 2);

/** 効果の条件を満たす盤面: 自軍コマンドは3つまでで1つはホールド状態、敵軍コマンドは5つ、ライドされていないSビークルが両軍にあり、自軍捨札にカードがある。 */
const ready: Tweak = (s) => {
  const [p1, p2] = [s.players.player1, s.players.player2];
  const filler = p1.deck[0]!.cardId;
  return {
    ...s,
    players: {
      player1: { ...p1, rush: [...p1.rush, mk(vehicles[0]!.id)], discard: [...p1.discard, mk(filler), mk(filler)], command: [...p1.command.slice(0, 2), mk(filler, { commandHeld: true })] },
      player2: { ...p2, rush: [...p2.rush, mk(vehicles[1]!.id)], command: Array.from({ length: 5 }, () => mk(filler, { commandHeld: false })) },
    },
  };
};

/** ログの言葉だけは「選択：使う」の有無で違うので、盤面だけを比べる。 */
const board = (s: GameState) => JSON.stringify({ ...s, log: undefined, definitions: undefined });
const isResolve = (a: GameAction): a is Extract<GameAction, { type: "resolve_effect_choice" }> => a.type === "resolve_effect_choice";
const isSkip = (a: GameAction) => a.type === "skip_effect_choice";
const isConfirm = (a: GameAction) => a.type === "confirm_effect_choice";

/** 確定と、カードではない選択肢（"accept"・効果の id・選び終える疑似 ID）が両方あり、結果が同じ。 */
function duplicated(s: GameState): boolean {
  const actions = getLegalActions(s);
  const confirm = actions.find(isConfirm);
  const words = actions.filter(isResolve).filter((a) => /^[a-z][a-z0-9_]*$/.test(a.instanceId));
  if (!confirm || words.length === 0) return false;
  const c = applyAction(s, confirm);
  return words.some((w) => {
    const r = applyAction(s, w);
    return c.ok && r.ok && board(c.state) === board(r.state);
  });
}

const CARDS: [id: string, name: string, effectId: string, when: "rush" | "enter"][] = [
  ["RS-142", "オーレンジャーロボ", "crown_final_crush", "enter"],
  ["RS-384", "ブルースローワー", "rs384_water_discharge", "rush"],
  ["RS-387", "ピンクエイダー", "rs387_emergency_guide", "rush"],
  ["RS-389", "ゴーブルー", "rs389_life_search", "enter"],
];

/** 「好きな枚数選ぶ」の部品（xg6Common.ts nextMultiPick・XG6_DONE、xg7cEffects.ts registerPicks）を使うカード。 */
const MULTI: [id: string, name: string, effectId: string, token: string][] = [
  ["XG6-004", "フルブラスト・アクション", "xg6004_full_blast", "xg6_done"],
  ["XG6-010", "グレートタイタン", "xg6010_titan_nova", "xg6_done"],
  ["XG6-046", "仮面ライダーディエンドCF", "xg6046_gekijouban", "xg6_done"],
  ["XG6-049", "仮面ライダーオーガ", "xg6049_orphnoch_target", "xg6_done"],
  ["XG6-050", "仮面ライダーグレイブ", "xg6050_try_pick", "xg6_done"],
  ["XG6-056", "仮面ライダーオーズ・ガタキリバコンボ", "xg6056_scythe", "xg6_done"],
  ["XG7-051", "仮面ライダーオーズ・ラトラーターコンボ", "xg7051_lion", "confirm"],
];

const pickIds = (n: number, ok: (d: CardDefinition) => boolean) => {
  const names = new Set<string>();
  return all.filter((d) => ok(d) && !names.has(d.name) && !!names.add(d.name)).slice(0, n).map((d) => mk(d.id));
};
const smallUnit = (d: CardDefinition) => plainUnits.includes(d) && d.size === "S" && (d.bp ?? 0) <= 2000;
/** 選べるカードが3枚以上ある盤面: 捨札・追加条件を持つオモテのパワー・特徴「仮面ライダー」の DA の山札・敵軍バトルエリアの小さい S ユニット。 */
const plenty: Tweak = (s) => {
  const [p1, p2] = [s.players.player1, s.players.player2];
  return {
    ...s,
    players: {
      player1: {
        ...p1,
        power: [...p1.power, ...pickIds(3, (d) => d.type === "unit" && !!d.rushAdditionalCondition)],
        discard: [...p1.discard, ...pickIds(3, (d) => d.type === "unit")],
        deck: [...pickIds(3, (d) => d.type === "unit" && d.category === "DA" && !!d.features?.includes("仮面ライダー")), ...p1.deck],
      },
      player2: { ...p2, battle: pickIds(3, smallUnit), hand: [...p2.hand, ...pickIds(3, smallUnit)] },
    },
  };
};

/** 1枚選んで、まだ選べる途中の盤面。 */
function halfPicked(id: string, effectId: string): GameState {
  let found: GameState | undefined;
  const look = (s: GameState) => {
    const c = s.pendingEffectChoice;
    if (c?.effectId === effectId && c.playerId === "player1" && (c.selectedInstanceIds?.length ?? 0) > 0) found ??= s;
  };
  const probe: Probe = { see: look, afterAction: (_b, after) => look(after) };
  const d = all.find((x) => x.id === id)!;
  if (d.type === "operation") checkOperation(d, "first", undefined, plenty, probe);
  else for (const run of [checkOnRush, checkEnterBattle]) if (!found) run(d, "first", undefined, plenty, probe);
  if (!found) checkNumberCombo(d, "first", plenty, probe);
  if (!found) {
    // 発動の条件が多いカード（XG6-049 は手札のコスト、XG6-056 は RC）は、対象を選ぶ窓が開いた盤面から1体選ぶ。
    const b = plenty(ownTurnBoard("battle", { battle: [mk(id)] }, 5));
    const opened: GameState = {
      ...b,
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId,
        sourceCardId: id,
        sourceInstanceId: b.players.player1.battle[0]!.instanceId,
        kind: "select_unit",
        validInstanceIds: b.players.player2.battle.map((c) => c.instanceId),
        optional: true,
        xg6Meta: { limit: 9 },
      },
    };
    look(applyAction(opened, getLegalActions(opened).find(isResolve)!).state);
  }
  if (!found) throw new Error(`${id} で1枚選んだ途中の盤面にならない`);
  return found;
}

/** そのカードの確認が開いた盤面。 */
function opened(id: string, effectId: string, when: "rush" | "enter"): GameState {
  let found: GameState | undefined;
  const look = (s: GameState) => {
    if (s.pendingEffectChoice?.effectId === effectId) found ??= s;
  };
  const probe: Probe = { see: look, afterAction: (_b, after) => look(after) };
  const d = all.find((x) => x.id === id)!;
  (when === "rush" ? checkOnRush : checkEnterBattle)(d, "first", undefined, ready, probe);
  if (!found) throw new Error(`${id} の確認が開かない`);
  return found;
}

describe("同じ結果の手を2つ出さない", () => {
  for (const [id, name, effectId, token] of MULTI) {
    it(`${id} ${name}: 1枚選んだあとは確定だけで、選び終える手と見送りも同じ結果で受け付ける`, () => {
      const s = halfPicked(id, effectId);
      const actions = getLegalActions(s);
      expect(actions.filter(isConfirm)).toHaveLength(1);
      expect(actions.filter(isResolve).map((a) => a.instanceId)).not.toContain(token);
      expect(actions.filter(isResolve).length).toBeGreaterThan(0);
      expect(actions.filter(isSkip)).toEqual([]);
      const confirmed = applyAction(s, actions.find(isConfirm)!);
      const ended = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: token });
      expect(confirmed.ok && ended.ok).toBe(true);
      expect(board(ended.state)).toBe(board(confirmed.state));
      const skipped = applyAction(s, { type: "skip_effect_choice", playerId: "player1" });
      expect(skipped.ok).toBe(true);
      expect(board(skipped.state)).toBe(board(confirmed.state));
      expect(applyAction(s, { type: "skip_effect_choice", playerId: "player2" }).ok).toBe(false);
      // 1枚も選んでいないときの「選ばない」は残す（XG6-050 は1枚は選ぶ効果なので、ここでは任意の印だけを見る）。
      const fresh: GameState = { ...s, pendingEffectChoice: { ...s.pendingEffectChoice!, selectedInstanceIds: [], mayConfirm: undefined, validInstanceIds: actions.filter(isResolve).map((a) => a.instanceId) } };
      expect(getLegalActions(fresh).filter(isSkip)).toHaveLength(1);
      expect(applyAction(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: token }).ok).toBe(false);
    });
  }

  for (const [id, name, effectId, when] of CARDS) {
    it(`${id} ${name}: 「行う」「行わない」の2つだけで、確定も同じ結果で受け付ける`, () => {
      const s = opened(id, effectId, when);
      const actions = getLegalActions(s);
      expect(actions.map((a) => a.type).sort()).toEqual(["resolve_effect_choice", "skip_effect_choice"]);
      const used = applyAction(s, actions.find(isResolve)!);
      const confirmed = applyAction(s, { type: "confirm_effect_choice", playerId: "player1" });
      expect(used.ok && confirmed.ok).toBe(true);
      expect(board(confirmed.state)).toBe(board(used.state));
      expect(board(used.state)).not.toBe(board(applyAction(s, { type: "skip_effect_choice", playerId: "player1" }).state));
      // 相手は確定できない。
      expect(applyAction(s, { type: "confirm_effect_choice", playerId: "player2" }).ok).toBe(false);
    });
  }

  it("全カードの効果で、同じ結果の「行う」と確定が並ばない", async () => {
    const hits = new Set<string>();
    const reached = new Set<string>();
    const probe = (d: CardDefinition): Probe => {
      const look = (s: GameState) => {
        const c = s.pendingEffectChoice;
        if (!c) return;
        reached.add(c.effectId);
        if (duplicated(s)) hits.add(`${d.id} ${d.name}: ${c.sourceCardId} ${c.effectId}`);
      };
      return { see: look, afterAction: (_before, after) => look(after) };
    };
    for (const d of [...allFieldCards, ...allOperations]) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const tweak of [undefined, ready]) {
        if (d.type === "operation") {
          checkOperation(d, "first", undefined, tweak, probe(d));
          continue;
        }
        checkOnRush(d, "first", undefined, tweak, probe(d));
        checkEnterBattle(d, "first", undefined, tweak, probe(d));
        if (tweak) continue;
        checkActivations(d, "first", tweak, () => probe(d));
        if (d.type !== "unit") continue;
        await new Promise((resolve) => setImmediate(resolve));
        checkNumberCombo(d, "first", tweak, probe(d));
        checkAttack(d, "first", tweak, probe(d));
        checkTurnEnd(d, "first", "battle", tweak, probe(d));
      }
    }
    expect([...hits].sort()).toEqual([]);
    for (const [, , effectId] of CARDS) expect(reached.has(effectId), effectId).toBe(true);
    expect(reached.size).toBeGreaterThan(300);
  }, 900_000);
});
