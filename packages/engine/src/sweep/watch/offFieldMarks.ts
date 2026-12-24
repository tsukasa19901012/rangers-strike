/** 場を離れたユニットに「このターン」の印・場だけの値が残らないかの見張り（offFieldMarksAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import type { GameAction } from "../../types/actions";
import type { CardInstance, GameState, PlayerId, PlayerState, ScopedModifier } from "../../types/game";
import { RESTRICTION_IDS } from "../../types/scopedModifiers";
import { mk, type Probe } from "../effectBoard";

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
export function markField(s: GameState): GameState {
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

export type OffFieldTally = { leaves: Map<string, number>; problems: string[] };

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

export function offFieldMarksProbe(tally: OffFieldTally, label: string): Probe {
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
