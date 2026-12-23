/**
 * 全カードの効果で、場（ラッシュ・バトルエリア）を離れたユニットの「このターン」の印が消えるかの確認（R-ZONE-04）。
 *
 * 2026-12-09 報告（share zw6HQXoX）: XG4-077 仮面ライダーZX を同じターンに出し直すと、1回目の「ラッシュ済み」の印が
 * 残っていて RS-433 ネコマルが発動しなかった（修正: rules/turnModifiers.ts dropUnitTurnMarksOffField）。
 * ここでは、効果の発動確認（effectsAllCards.test.ts）と同じ盤面・進め方で全カードを使い、場のユニット全部に
 * ユニット用の印（ラッシュ済み等）と「ラッシュフェイズに1度」の使用記録を付けておく。合法手を1つ適用するたびに、
 * 場にいないカードに印・記録が残っていないかを見る。あわせて、どの行き先（手札・山札・捨札・パワー・コマンド・除外・
 * 重ねる）に離れたかを数え、主な行き先がすべて一度は通ったことを確かめる。
 * 2026-12-24 X の報告（12/22: RK-203 のあとウラ向きのカードがコマンドに置かれた）の横展開で、カードそのものに付く印（ウラ向き・
 * 「BPが500になる」等の値・このターンだけの付与。rules/resist.ts stripAreaState）も同じように見る。
 * 出し直す側（手札からのラッシュ・ゾーンからのラッシュ・効果ラッシュ）は src/unitReentryAllPaths.test.ts で見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId, PlayerState, ScopedModifier } from "../types/game";
import { RESTRICTION_IDS } from "../types/scopedModifiers";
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

const UNIT_MARKS = [
  RESTRICTION_IDS.RUSHED_THIS_TURN,
  RESTRICTION_IDS.CANNOT_ENTER_BATTLE,
  RESTRICTION_IDS.BAKI_BAKI_EXTRA_ATTACK,
  RESTRICTION_IDS.WING_TURN_NO_STRIKE,
  RESTRICTION_IDS.NO_STRIKE_AFTER_RIDEOFF,
] as const;
const MARK_SET: ReadonlySet<string> = new Set(UNIT_MARKS);
const PLAYERS = ["player1", "player2"] as const;

/** 場のユニットに付く値・付与（効果の確認の邪魔にならない値にしておく）。 */
const CARD_MARKS: Partial<CardInstance> = { spUntilLeave: 1, electroBeamTurn: 99, xg7Turn: { cross: 0 }, battleCommandReleaseCost: 0, activatedNcEffects: ["mark"] };
/** 場を離れたカードに残っていてはいけないもの（全部）。 */
const AREA_FIELDS = [
  ...Object.keys(CARD_MARKS), "bpSetValue", "sizeOverride", "sizeFromSync", "tempDiscardAtTurnEnd", "bpModifier", "spModifier", "spOverride",
  "registerHeld", "battleActed", "jointComboGrants", "jointComboGrantsKept", "mountedOnInstanceId", "ridePausedOnInstanceId",
] as const;
const OFF_FIELD = ["hand", "deck", "discard", "power", "command", "exile"] as const;

const fieldIds = (p: PlayerState) => new Set([...p.rush, ...p.battle].map((c) => c.instanceId));
const mark = (instanceId: string, restriction: string): ScopedModifier => ({ kind: "restriction", instanceId, restriction, scope: "turn" });

/**
 * 場のユニット全部に印を付ける。自軍（player1）の印は効果の確認の邪魔にならないものだけにする
 * （バトルエリアに出られない印・起動効果の使用記録を付けると、出す・起動する手が無くなる）。
 */
function markField(s: GameState): GameState {
  const players = { ...s.players };
  for (const pid of PLAYERS) {
    const p = players[pid];
    const ids = [...fieldIds(p)];
    const marks = pid === "player1"
      ? [RESTRICTION_IDS.RUSHED_THIS_TURN, RESTRICTION_IDS.WING_TURN_NO_STRIKE, RESTRICTION_IDS.NO_STRIKE_AFTER_RIDEOFF]
      : UNIT_MARKS;
    players[pid] = {
      ...p,
      modifiers: [...(p.modifiers ?? []), ...ids.flatMap((id) => marks.map((m) => mark(id, m)))],
      rush: p.rush.map((c) => ({ ...c, ...CARD_MARKS })),
      battle: p.battle.map((c) => ({ ...c, ...CARD_MARKS })),
      // ダメージのカード（ウラ向き）を、オモテ向きのパワーの前に足しておく。
      damage: p.damage + 2,
      power: [mk("RS-001", { faceDown: true }), mk("RS-029", { faceDown: true }), ...p.power],
      ...(pid === "player2" ? { fieldAbilityUsedThisRush: ids } : {}),
    };
  }
  return { ...s, players };
}

/** 場を離れたカードの行き先。 */
function whereIs(s: GameState, instanceId: string, from: PlayerId): string {
  for (const pid of PLAYERS) {
    const p = s.players[pid];
    // 持ち主のゾーンなら行き先だけ、もう一方のプレイヤーのゾーンなら「相手の」を付ける。
    const side = pid === from ? "" : "相手の";
    if (p.hand.some((c) => c.instanceId === instanceId)) return `${side}手札`;
    const deckAt = p.deck.findIndex((c) => c.instanceId === instanceId);
    if (deckAt >= 0) return `${side}山札`;
    if (p.discard.some((c) => c.instanceId === instanceId)) return `${side}捨札`;
    const power = p.power.find((c) => c.instanceId === instanceId);
    if (power) return `${side}パワー${power.faceDown ? "（ウラ）" : "（オモテ）"}`;
    const command = p.command.find((c) => c.instanceId === instanceId);
    if (command) return `${side}コマンド${command.commandHeld ? "（ホールド）" : "（リリース）"}`;
    if ((p.exile ?? []).some((c) => c.instanceId === instanceId)) return `${side}除外`;
    if (p.operation.some((c) => c.instanceId === instanceId)) return `${side}オペレーション`;
    if ([...p.rush, ...p.battle].some((c) => c.instanceId === instanceId)) return "相手のエリア";
    for (const holder of [...p.rush, ...p.battle, ...p.operation, ...p.power, ...p.command]) {
      if ((holder.stackedCards ?? []).some((c: CardInstance) => c.instanceId === instanceId)) return `${side}重ねる`;
    }
  }
  return "その他";
}

type Tally = { leaves: Map<string, number>; problems: string[] };

function staleProblems(s: GameState): string[] {
  const out: string[] = [];
  for (const pid of PLAYERS) {
    const p = s.players[pid];
    const onField = fieldIds(p);
    for (const m of p.modifiers ?? []) {
      if (m.kind === "restriction" && m.scope === "turn" && MARK_SET.has(m.restriction) && !onField.has(m.instanceId)) {
        out.push(`${pid} ${m.restriction} ${m.instanceId}`);
      }
    }
    for (const zone of OFF_FIELD) {
      for (const c of p[zone] ?? []) {
        for (const f of AREA_FIELDS) if ((c as Record<string, unknown>)[f] !== undefined) out.push(`${pid} ${zone} ${c.instanceId} に ${f} が残っている`);
        // 捨札をウラ向きにしてシャッフルする効果（RS-475・XG3-049）の選択の間は除く。
        if (c.faceDown && zone !== "power" && zone !== "exile" && !(zone === "discard" && s.pendingEffectChoice)) out.push(`${pid} ${zone} ${c.instanceId} がウラ向き`);
      }
    }
    for (const id of p.fieldAbilityUsedThisRush ?? []) if (!onField.has(id)) out.push(`${pid} fieldAbilityUsedThisRush ${id}`);
  }
  return out;
}

function makeProbe(tally: Tally, label: string): Probe {
  return {
    afterAction: (before: GameState, after: GameState, action: GameAction) => {
      for (const pid of PLAYERS) {
        const now = new Set([...fieldIds(after.players.player1), ...fieldIds(after.players.player2)]);
        for (const id of fieldIds(before.players[pid])) {
          if (now.has(id)) continue;
          const to = `${pid === "player1" ? "自軍" : "敵軍"}ユニット→${whereIs(after, id, pid)}`;
          tally.leaves.set(to, (tally.leaves.get(to) ?? 0) + 1);
        }
      }
      for (const problem of staleProblems(after)) {
        if (tally.problems.length < 30) tally.problems.push(`${label} after ${action.type}: ${problem}`);
      }
    },
  };
}

const TIMEOUT = 300_000;
/**
 * 何秒もイベントループを止めると、vitest のワーカーの通信（onTaskUpdate）が時間切れになり「Unhandled Error」で落ちる
 * （CI で起きた）。2 通りの選び方で進めるので、カード 1 枚ごとに処理を返す。
 */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

/** 全カードを通して、少なくとも一度は通るはずの行き先（自軍・敵軍のユニットのどちらかで）。 */
const EXPECTED_DESTINATIONS = [
  "手札",
  "山札",
  "捨札",
  "パワー（オモテ）",
  "パワー（ウラ）",
  "コマンド（リリース）",
  "コマンド（ホールド）",
  "除外",
  "重ねる",
];

describe("全カードの効果で場を離れたユニットの印（R-ZONE-04）", () => {
  const tally: Tally = { leaves: new Map(), problems: [] };
  const run = async (cards: CardDefinition[], check: (c: CardDefinition, probe: Probe) => void) => {
    for (const card of cards) {
      check(card, makeProbe(tally, card.id));
      await breathe();
    }
  };

  it("「ラッシュしたとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasOnRushTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOnRush(c, policy, undefined, markField, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasEnterBattleTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkEnterBattle(c, policy, undefined, markField, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    await run(allOperations, (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOperation(c, policy, undefined, markField, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("起動効果", async () => {
    await run(allFieldCards, (c) => {
      for (const policy of ["first", "last"] as const) checkActivations(c, policy, markField, () => makeProbe(tally, c.id));
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("主な行き先（手札・山札・捨札・パワーのオモテ/ウラ・コマンドのリリース/ホールド・除外・重ねる）をすべて一度は通った", () => {
    const seen = [...tally.leaves.entries()].sort((a, b) => b[1] - a[1]);
    // 失敗したときに、どこへ何回離れたかが分かるように出す。
    const missing = EXPECTED_DESTINATIONS.filter((d) => !seen.some(([to]) => to.endsWith(`→${d}`)));
    expect({ missing, seen: Object.fromEntries(seen) }).toMatchObject({ missing: [] });
  });
});
