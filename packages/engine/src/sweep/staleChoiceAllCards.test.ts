/**
 * ほかの選択の後ろで待っている間に場から消えたカードが、その選択を開いたときに候補に残らないかの確認
 * （2026-12-11 ユーザー報告の横展開: RM-017 オメデトロフィーの後に開いた XG5-020 ボウケンレッドの選択の候補が、
 * 待っている間の盤面の変化を見ていなかった。全カードで試すと、選択を開く効果はどれも待っている間の変化を見ていなかった）。
 *
 * effectsAllCards.test.ts と同じ盤面・進め方で、そのカードの効果の最初の選択（カードを選ぶもの）が開いたら、
 * それを見張り役の選択（RS-558 ガンマジンの「1枚ドローしてもよい」と同じ形）の後ろに回す。待っている間に候補の
 * 1枚を別のゾーンへ移し、見張り役を見送ってその選択を開いたとき、
 * - 移したカードは候補に入っていない。
 * - ほかの候補はそのまま残っている（場所の変わらないカードを外さない）。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import { stampWaitingChoices } from "../rules/waitingChoiceCandidates";
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import {
  allEffectUnits,
  allOperations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
  type Probe,
} from "./effectBoard";

const CARD_PICK = /^(select_unit|select_unit_step|select_units_bp_budget|select_command|select_commands|select_hand|select_power|select_discard|scry_keep_one)$/;
const ZONES = ["rush", "battle", "command", "hand", "power", "discard", "deck", "operation"] as const;
type Zone = (typeof ZONES)[number];

function where(s: GameState, id: string): { pid: PlayerId; zone: Zone } | null {
  for (const pid of ["player1", "player2"] as const) for (const zone of ZONES) if (s.players[pid][zone].some((c) => c.instanceId === id)) return { pid, zone };
  return null;
}

const watcher = (c: PendingEffectChoice): PendingEffectChoice => ({
  playerId: "player1",
  phasePlayerId: c.phasePlayerId,
  effectId: "rs558_key_holder_wish",
  sourceCardId: "RS-558",
  sourceInstanceId: "WATCHER",
  kind: "optional_deck_draw",
  validInstanceIds: ["draw"],
  selectedInstanceIds: [],
  optional: true,
  resumeChoice: { ...c, selectedInstanceIds: [] },
});

/** 合格なら null、不合格なら理由。調べられない選択（候補が 2 枚未満等）は "skip"。 */
function examine(s: GameState): string | null | "skip" {
  const c = s.pendingEffectChoice!;
  if (!CARD_PICK.test(c.kind)) return "skip";
  const cards = c.validInstanceIds.filter((id) => id !== c.sourceInstanceId && where(s, id));
  if (cards.length < 2) return "skip";
  const moved = cards[cards.length - 1]!;
  const from = where(s, moved)!;
  const to: Zone = from.zone === "discard" ? "deck" : "discard";
  // 見張り役の後ろに回す（アクションの終わりに候補の場所が書かれる）。
  let w = stampWaitingChoices({ ...s, pendingEffectChoice: watcher(c), activePlayer: "player1" });
  // 待っている間に、候補の1枚が別のゾーンへ移る。
  const p = w.players[from.pid];
  const card = p[from.zone].find((x) => x.instanceId === moved)!;
  w = { ...w, players: { ...w.players, [from.pid]: { ...p, [from.zone]: p[from.zone].filter((x) => x !== card), [to]: [...p[to], card] } } };
  const skip = getLegalActions(w).find((a) => a.type === "skip_effect_choice" && a.playerId === "player1");
  if (!skip) return "skip";
  const r = applyAction(w, skip);
  if (!r.ok) return `skip refused: ${r.error}`;
  const reopened = r.state!.pendingEffectChoice;
  if (!reopened || reopened.effectId !== c.effectId) return "skip";
  if (reopened.validInstanceIds.includes(moved)) return `moved card still offered (${c.effectId})`;
  const lost = cards.filter((id) => id !== moved && !reopened.validInstanceIds.includes(id));
  if (lost.length > 0) return `unmoved candidates dropped (${c.effectId}: ${lost.join(",")})`;
  return null;
}

function probeFor(bad: string[], name: string, counts: { checked: number }): Probe {
  let done = false;
  return {
    see: (s) => {
      if (done) return;
      done = true;
      const why = examine(s);
      if (why === "skip") return;
      counts.checked += 1;
      if (why) bad.push(`${name} ${why}`);
    },
  };
}

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

describe("後ろで待つ選択は、待っている間に場から消えたカードを候補に残さない", () => {
  it("「ラッシュしたとき」", async () => {
    const bad: string[] = [];
    const counts = { checked: 0 };
    for (const u of allEffectUnits.filter(hasOnRushTrigger)) {
      await breathe();
      checkOnRush(u, "first", undefined, undefined, probeFor(bad, `${u.id} ${u.name}`, counts));
    }
    expect(counts.checked).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」", async () => {
    const bad: string[] = [];
    const counts = { checked: 0 };
    for (const u of allEffectUnits.filter(hasEnterBattleTrigger)) {
      await breathe();
      checkEnterBattle(u, "first", undefined, undefined, probeFor(bad, `${u.id} ${u.name}`, counts));
    }
    expect(counts.checked).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    const bad: string[] = [];
    const counts = { checked: 0 };
    for (const op of allOperations) {
      await breathe();
      checkOperation(op, "first", undefined, undefined, probeFor(bad, `${op.id} ${op.name}`, counts));
    }
    expect(counts.checked).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  }, TIMEOUT);
});
