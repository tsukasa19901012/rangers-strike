/**
 * ほかの選択の後ろで待っている間に新しく条件を満たしたカードが、その選択を開いたときに候補に入るかの確認
 * （2026-12-11 全カードの確認の続き。待っている間に場から消えたカードを外すのは全効果共通で、staleChoiceAllCards.test.ts が見る。
 * 新しく候補になるカードを足すのは、作り直しを登録した効果だけ。rules/choiceRefreshers.ts registerWaitingChoiceRefresher）。
 *
 * effectsAllCards.test.ts と同じ盤面・進め方で、作り直しを登録した効果の最初の選択が開いたら、それを見張り役の選択
 * （RS-558 ガンマジンの「1枚ドローしてもよい」と同じ形）の後ろに回す。待っている間に、候補の1枚と同じカードをもう1枚
 * 同じゾーンに置き（同じ条件を満たす新しいカード）、見張り役を見送ってその選択を開いたとき、
 * - 新しく置いたカードが候補に入っている。
 * - もとの候補はそのまま残っている。
 * 作り直しを登録した効果は、一般の盤面で選択まで届けばこの確認を通る（登録を足すと、ここで一緒に確かめられる）。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import { stampWaitingChoices } from "../rules/waitingChoiceCandidates";
import { waitingRefreshEffectIds } from "../rules/choiceRefreshers";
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

const ADDED = "ADDED_WHILE_WAITING";

/** 合格なら null、不合格なら理由。 */
function examine(s: GameState): string | null {
  const c = s.pendingEffectChoice!;
  const cards = c.validInstanceIds.filter((id) => id !== c.sourceInstanceId && where(s, id));
  if (cards.length === 0) return `no card candidates (${c.effectId})`;
  const model = cards[0]!;
  const at = where(s, model)!;
  // 見張り役の後ろに回す（アクションの終わりに待っている選択へ印が付く）。
  let w = stampWaitingChoices({ ...s, pendingEffectChoice: watcher(c), activePlayer: "player1" });
  const stamped = w.pendingEffectChoice!.resumeChoice!;
  if (stamped.refreshOnOpen?.key !== c.effectId) return `waiting choice not marked for refresh (${c.effectId})`;
  // 待っている間に、候補と同じカードがもう1枚、同じゾーンに来る。
  const p = w.players[at.pid];
  const copy = { ...p[at.zone].find((x) => x.instanceId === model)!, instanceId: ADDED };
  w = { ...w, players: { ...w.players, [at.pid]: { ...p, [at.zone]: [...p[at.zone], copy] } } };
  const skip = getLegalActions(w).find((a) => a.type === "skip_effect_choice" && a.playerId === "player1");
  if (!skip) return "watcher cannot be skipped";
  const r = applyAction(w, skip);
  if (!r.ok) return `skip refused: ${r.error}`;
  const reopened = r.state!.pendingEffectChoice;
  if (!reopened || reopened.effectId !== c.effectId) return `choice did not reopen (${c.effectId})`;
  if (!reopened.validInstanceIds.includes(ADDED)) return `card added while waiting not offered (${c.effectId})`;
  const lost = cards.filter((id) => !reopened.validInstanceIds.includes(id));
  if (lost.length > 0) return `original candidates dropped (${c.effectId}: ${lost.join(",")})`;
  return null;
}

function probeFor(refreshed: Set<string>, bad: string[], checked: Set<string>, name: string): Probe {
  let done = false;
  return {
    see: (s) => {
      const c = s.pendingEffectChoice;
      if (done || !c || !refreshed.has(c.effectId)) return;
      done = true;
      checked.add(c.effectId);
      const why = examine(s);
      if (why) bad.push(`${name} ${why}`);
    },
  };
}

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

/**
 * 作り直しを登録した効果（実戦で待っている間に新しい候補が来る組み合わせがあるものだけ。cardSpec/waitingChoiceRefresh.rs2plus.test.ts）。
 * 一般の盤面で選択まで届かないものもあるので、届いたものだけをここで確かめる。
 */
/** 山札の一番上の1枚だけを選ぶ選択（下に足したカードは選べないのが正しい）。作り直しは waitingAfterTrophyAllCards.test.ts で見る。 */
const DECK_TOP_ONLY = new Set(["xg6038_spike"]);
const REGISTERED = ["shirubabureiza", "hi", "xg7028_ultimate_strike", "rk210_burning_shot", "rk211_lightning_slash", "xg7038_blast"];

describe("後ろで待つ選択は、待っている間に新しく条件を満たしたカードも候補に入れる（作り直しを登録した効果）", () => {
  it("全カードの「ラッシュしたとき」「バトルエリアに出たとき」・オペレーション", async () => {
    const refreshed = new Set(waitingRefreshEffectIds().filter((id) => !DECK_TOP_ONLY.has(id)));
    for (const id of REGISTERED) expect(refreshed.has(id), id).toBe(true);
    const bad: string[] = [];
    const checked = new Set<string>();
    for (const u of allEffectUnits.filter(hasOnRushTrigger)) {
      await breathe();
      checkOnRush(u, "first", undefined, undefined, probeFor(refreshed, bad, checked, `${u.id} ${u.name}`));
    }
    for (const u of allEffectUnits.filter(hasEnterBattleTrigger)) {
      await breathe();
      checkEnterBattle(u, "first", undefined, undefined, probeFor(refreshed, bad, checked, `${u.id} ${u.name}`));
    }
    for (const op of allOperations) {
      await breathe();
      checkOperation(op, "first", undefined, undefined, probeFor(refreshed, bad, checked, `${op.id} ${op.name}`));
    }
    expect(bad).toEqual([]);
    expect(checked.size).toBeGreaterThan(0);
  }, TIMEOUT);
});
