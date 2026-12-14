/**
 * 全カードの効果で、コマンドゾーンから別のゾーンへ動いたカードにホールド（横向き）の状態が残らないかの確認（R-HOLD-02・R-ZONE-04）。
 *
 * 2026-12-14 報告（share Kxtz4AoX）: RS-121 ゴーゴードーザー【遺跡発掘】で、相手がホールド状態のコマンドゾーンから選んだ
 * 仮面ライダーアクセルが、ホールド状態のままラッシュエリアに出ていた（修正: core/helpers.ts leaveCommandZone）。
 * ここでは、効果の発動確認（effectsAllCards.test.ts）と同じ盤面・進め方で全カードを使い、両軍のコマンドゾーンのユニットのカードを
 * ホールド状態にし、ホールド状態のコマンドすべてに「支払いでホールドした」印（paymentHeld）を付けておく。paymentHeld は
 * コマンドゾーンの中だけの印なので、コマンドゾーンから動いたカードに残っていれば、コマンドゾーンの状態を持ち込んだことになる
 * （「ホールド状態で置く」効果は新しくホールドするので paymentHeld は付かない）。相手（player2）も、自分のコマンドゾーンの
 * カードを選べる選択では選ぶ（RS-121 等「相手は自分自身のコマンドゾーンから…選び」）。
 * 手札・山札・捨札・パワー等へ動いたものは applyAction の後処理（rules/resist.ts clearRegisterHoldOffField）でも消えるが、
 * ここでは行き先を問わず見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { getDefinition } from "../core/catalog";
import { COMMAND_ZONE_MAX, type CardInstance, type GameState, type PlayerState } from "../types/game";
import type { GameAction } from "../types/actions";
import {
  allEffectUnits,
  allFieldCards,
  allOperations,
  checkActivations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
  mk,
  type Probe,
} from "./effectBoard";

const PLAYERS = ["player1", "player2"] as const;
const ZONES = ["deck", "hand", "discard", "power", "rush", "battle", "operation", "exile"] as const;

/** ホールド状態のユニットのカード（「SユニットかMユニットのカード」「ユニットのカード」の対象）を両軍のコマンドゾーンに足す。 */
function holdCommandUnits(s: GameState): GameState {
  const unitIdsOfSize = (size: string) =>
    Object.values(s.definitions).filter((d) => d.type === "unit" && d.size === size && !/^TST/.test(d.id) && !(d.effects ?? []).length).map((d) => d.id);
  const extraS = unitIdsOfSize("S")[0];
  const extraM = unitIdsOfSize("M")[0];
  const players = { ...s.players };
  for (const pid of PLAYERS) {
    const p = players[pid];
    const isUnit = (c: CardInstance) => getDefinition(s.definitions, c.cardId)?.type === "unit";
    const extra = [extraM, extraS].filter((id): id is string => !!id).map((id) => mk(id));
    const command = [...p.command, ...extra.slice(0, Math.max(0, COMMAND_ZONE_MAX - p.command.length))].map((c) =>
      isUnit(c) || c.commandHeld ? { ...c, commandHeld: true, paymentHeld: true } : c,
    );
    players[pid] = { ...p, command };
  }
  return { ...s, players };
}

/** 相手（player2）は、自分のコマンドゾーンのカードを選べる手があれば選ぶ。 */
function pickOwnCommand(s: GameState, actions: GameAction[]): GameAction | undefined {
  const ids = new Set(s.players.player2.command.map((c) => c.instanceId));
  return actions.find((a) => a.type === "resolve_effect_choice" && "instanceId" in a && typeof a.instanceId === "string" && ids.has(a.instanceId));
}

function staleIn(p: PlayerState, fromCommand: Set<string>): CardInstance[] {
  const out: CardInstance[] = [];
  const visit = (c: CardInstance) => {
    if (fromCommand.has(c.instanceId) && c.paymentHeld) out.push(c);
    for (const st of c.stackedCards ?? []) visit(st);
  };
  for (const zone of ZONES) for (const c of p[zone] ?? []) visit(c);
  // コマンドゾーンのカードに重ねたカード
  for (const c of p.command) for (const st of c.stackedCards ?? []) visit(st);
  return out;
}

type Tally = { moved: Map<string, number>; problems: string[] };

function makeProbe(tally: Tally, label: string): Probe {
  return {
    react: pickOwnCommand,
    afterAction: (before: GameState, after: GameState, action: GameAction) => {
      const inCommand = new Set(PLAYERS.flatMap((pid) => before.players[pid].command.filter((c) => c.commandHeld).map((c) => c.instanceId)));
      const stillInCommand = new Set(PLAYERS.flatMap((pid) => after.players[pid].command.map((c) => c.instanceId)));
      const left = new Set([...inCommand].filter((id) => !stillInCommand.has(id)));
      if (left.size === 0) return;
      for (const pid of PLAYERS) {
        const p = after.players[pid];
        for (const zone of ZONES) {
          const n = (p[zone] ?? []).filter((c) => left.has(c.instanceId)).length;
          if (n > 0) tally.moved.set(zone, (tally.moved.get(zone) ?? 0) + n);
        }
        for (const c of staleIn(p, left)) {
          if (tally.problems.length < 40) tally.problems.push(`${label} after ${action.type}: ${pid} ${c.cardId} ${c.instanceId} held=${c.commandHeld} paymentHeld=${c.paymentHeld}`);
        }
      }
    },
  };
}

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

describe("全カードの効果でコマンドゾーンを離れたカードのホールド（R-HOLD-02・R-ZONE-04）", () => {
  const tally: Tally = { moved: new Map(), problems: [] };
  const run = async (cards: CardDefinition[], check: (c: CardDefinition, probe: Probe) => void) => {
    tally.problems = [];
    for (const card of cards) {
      check(card, makeProbe(tally, card.id));
      await breathe();
    }
  };

  it("「ラッシュしたとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasOnRushTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOnRush(c, policy, undefined, holdCommandUnits, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasEnterBattleTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkEnterBattle(c, policy, undefined, holdCommandUnits, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    await run(allOperations, (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOperation(c, policy, undefined, holdCommandUnits, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("起動効果", async () => {
    tally.problems = [];
    await run(allFieldCards, (c) => {
      for (const policy of ["first", "last"] as const) checkActivations(c, policy, holdCommandUnits, () => makeProbe(tally, c.id));
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("ホールド状態のコマンドがラッシュエリア・手札・捨札・山札・パワーへ動く効果を一度は通った", () => {
    const seen = Object.fromEntries([...tally.moved.entries()].sort((a, b) => b[1] - a[1]));
    const missing = ["rush", "hand", "discard", "deck", "power"].filter((z) => !(z in seen));
    expect({ missing, seen }).toMatchObject({ missing: [] });
  });
});
