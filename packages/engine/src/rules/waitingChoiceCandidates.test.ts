import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import type { GameState, PendingEffectChoice } from "../types/game";
import { inst, st } from "../cardSpec/RS8-516-537.helpers";
import { stampWaitingChoices } from "./waitingChoiceCandidates";

/** 見張り役（見送れる「1枚ドローしてもよい」）の後ろで、waiting が待つ。 */
const behindWatcher = (waiting: PendingEffectChoice): PendingEffectChoice => ({
  playerId: "player1",
  phasePlayerId: "player1",
  effectId: "rs558_key_holder_wish",
  sourceCardId: "RS-558",
  sourceInstanceId: "WATCHER",
  kind: "optional_deck_draw",
  validInstanceIds: ["draw"],
  selectedInstanceIds: [],
  optional: true,
  resumeChoice: waiting,
});

const pick = (ids: string[], over: Partial<PendingEffectChoice> = {}): PendingEffectChoice => ({
  playerId: "player1",
  phasePlayerId: "player1",
  effectId: "rs035_probe_pick",
  sourceCardId: "RS-035",
  kind: "select_unit",
  validInstanceIds: ids,
  selectedInstanceIds: [],
  optional: true,
  ...over,
});

function board(): GameState {
  return st({
    turn: 5,
    phase: "rush",
    player1: { rush: [inst("RS-048", "a"), inst("RS-049", "b")], battle: [], hand: [], deck: [inst("RS-063", "d1"), inst("RS-066", "d2")] },
    player2: { rush: [inst("RS-106", "e")], deck: [inst("RS-109", "d3")] },
  });
}

/** 見張り役の後ろに回し（候補の場所を書く）、move で盤面を変えてから見張り役を見送る。 */
function reopen(waiting: PendingEffectChoice, move: (s: GameState) => GameState): GameState {
  const s0 = board();
  const queued = stampWaitingChoices({ ...s0, pendingEffectChoice: behindWatcher(waiting), activePlayer: "player1" });
  const moved = move(queued);
  const skip = getLegalActions(moved).find((a) => a.type === "skip_effect_choice" && a.playerId === "player1")!;
  const r = applyAction(moved, skip);
  expect(r.ok).toBe(true);
  return r.state!;
}

const toDiscard = (id: string) => (s: GameState): GameState => {
  const p = s.players.player1;
  const card = [...p.rush, ...p.battle].find((c) => c.instanceId === id)!;
  return { ...s, players: { ...s.players, player1: { ...p, rush: p.rush.filter((c) => c !== card), battle: p.battle.filter((c) => c !== card), discard: [...p.discard, card] } } };
};
const toBattle = (id: string) => (s: GameState): GameState => {
  const p = s.players.player1;
  const card = p.rush.find((c) => c.instanceId === id)!;
  return { ...s, players: { ...s.players, player1: { ...p, rush: p.rush.filter((c) => c !== card), battle: [...p.battle, card] } } };
};

describe("後ろで待つ選択の候補（rules/waitingChoiceCandidates.ts）", () => {
  it("待っている間に捨札へ移ったカードは、開いたときの候補から外れる", () => {
    const s = reopen(pick(["RS-048:a", "RS-049:b", "RS-106:e"]), toDiscard("RS-049:b"));
    expect(s.pendingEffectChoice?.effectId).toBe("rs035_probe_pick");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RS-048:a", "RS-106:e"]);
    expect(s.pendingEffectChoice?.waitingFrom).toBeUndefined();
  });

  it("ラッシュエリアからバトルエリアへの移動（場の中）では外さない", () => {
    const s = reopen(pick(["RS-048:a", "RS-049:b"]), toBattle("RS-049:b"));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RS-048:a", "RS-049:b"]);
  });

  it("盤面にないもの（言葉の答え）と発生源は見ない", () => {
    const s = reopen(pick(["RS-048:a", "yes", "RS-049:b"], { sourceInstanceId: "RS-049:b" }), toDiscard("RS-049:b"));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RS-048:a", "yes", "RS-049:b"]);
  });

  it("カードを選ぶ選択でない（処理の順番等）は見ない", () => {
    const s = reopen(pick(["RS-048:a", "RS-049:b"], { kind: "confirm" }), toDiscard("RS-049:b"));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RS-048:a", "RS-049:b"]);
  });

  it("候補が全部消えたら開かずに、その後ろで待つ選択を開く", () => {
    const next = pick(["RS-048:a"], { effectId: "rs035_probe_next" });
    const s = reopen(pick(["RS-049:b"], { resumeChoice: next }), toDiscard("RS-049:b"));
    expect(s.pendingEffectChoice?.effectId).toBe("rs035_probe_next");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RS-048:a"]);
  });

  it("開いている選択には印を付けない（開いたまま候補が変わる選択を外さない）", () => {
    const s0 = board();
    const open = pick(["RS-048:a", "RS-049:b"]);
    const s = stampWaitingChoices({ ...s0, pendingEffectChoice: open });
    expect(s.pendingEffectChoice).toBe(open);
  });
});
