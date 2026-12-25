/**
 * enterBattleEveryRoute*.test.ts の盤面と数え方（時間がかかるので出し方ごとに2ファイルに分けている）。
 *
 * どんな出し方でも、ユニットがバトルエリアに出たら「自軍ユニットがバトルエリアに出たとき」がちょうど1回発動することを全カードで見る。
 *
 * 2026-12-26 報告（share CPHFbdL6）: RK-022 ライダーパスとバトルエリアの電王を置き換えても、RS-504 獣人メレ【臨獣カメレオン拳】が
 * 発動しなかった。置き換えも、相手の効果で出されたユニットも「バトルエリアに出た」扱い（R-REPL-04・R-TIME-08）。出し方ごとに
 * 「出たとき」の処理を呼んでいたので、呼び忘れた出し方（超変身・コピーベント・モーフ・ターン終わりの置き換え・RS-049・RS-108 等）では
 * 何も発動しなかった。いまは rules/effectEnteredBattle.ts がアクションの前後を比べて拾う。
 *
 * 効果の発動確認（effectBoard.ts・triggerBoard.ts）と同じ盤面・進め方で全カードを使う。両軍のラッシュエリアに獣人メレを置き、
 * 合法手を1つ適用するたびに、新しくバトルエリアに出たユニット（獣人メレ・ビークル扱いのものを除く）と、答えた【臨獣カメレオン拳】の
 * 選択を軍ごとに数える。最後まで進めたとき、2つの数は同じになる。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { expect } from "vitest";
import { rushedCardIsVehicle } from "../rules/unitNow";
import type { GameState, PlayerId } from "../types/game";
import { mk, type DriveResult, type Probe } from "./effectBoard";

const MELE = "RS-504";
const PLAYERS = ["player1", "player2"] as const;

export function addMele(s: GameState): GameState {
  const players = { ...s.players };
  for (const pid of PLAYERS) players[pid] = { ...players[pid], rush: [...players[pid].rush, mk(MELE)] };
  return { ...s, players };
}

const onField = (s: GameState, pid: PlayerId) => [...s.players[pid].rush, ...s.players[pid].battle];
const meles = (s: GameState, pid: PlayerId) => onField(s, pid).filter((c) => c.cardId === MELE).length;

export type Count = { entered: Record<PlayerId, string[]>; answered: Record<PlayerId, number>; mixed: boolean; winner: boolean };
type Tally = { entries: number; byCard: Set<string>; problems: string[] };

export function counter(): { count: Count; probe: Probe } {
  const count: Count = { entered: { player1: [], player2: [] }, answered: { player1: 0, player2: 0 }, mixed: false, winner: false };
  const probe: Probe = {
    afterAction: (before, after) => {
      const choice = before.pendingEffectChoice;
      if (choice?.sourceCardId === MELE) count.answered[choice.playerId] += 1;
      if (after.winner) count.winner = true;
      for (const pid of PLAYERS) {
        // 獣人メレ自身が場を離れた・増えた・効果を失った回は、数を比べられない。
        if (meles(after, pid) !== 1 || meles(before, pid) !== 1) count.mixed = true;
        const p = after.players[pid];
        if (p.command.length === 0 && p.discard.length === 0) count.mixed = true;
        const was = new Set(before.players[pid].battle.map((c) => c.instanceId));
        for (const card of p.battle) {
          if (was.has(card.instanceId) || card.cardId === MELE) continue;
          if (after.definitions[card.cardId]?.type !== "unit" || rushedCardIsVehicle(after, card.instanceId)) continue;
          count.entered[pid].push(card.cardId);
        }
      }
    },
  };
  return { count, probe };
}

export const TIMEOUT = 300_000;
/** カード 1 枚ごとに処理を返す（vitest の onTaskUpdate の時間切れを避ける。offFieldMarksAllCards.test.ts と同じ）。 */
export const breathe = () => new Promise((resolve) => setImmediate(resolve));

/** 1つの describe の間の数えた結果。 */
export function enterTally() {
  const tally: Tally = { entries: 0, byCard: new Set(), problems: [] };
  const judge = (label: string, count: Count, r: DriveResult) => {
    if (r.kind === "not-offered" || count.mixed || count.winner) return;
    if (r.kind === "error") {
      if (r.why === "撃破できなかった") return;
      tally.problems.push(`${label}: ${r.why}`);
      return;
    }
    for (const pid of PLAYERS) {
      const n = count.entered[pid].length;
      if (n > 0) {
        tally.entries += n;
        tally.byCard.add(label.split(" ")[0]!);
      }
      if (n !== count.answered[pid]) tally.problems.push(`${label} ${pid}: 出た ${count.entered[pid].join("・") || "なし"} / 発動 ${count.answered[pid]}回`);
    }
  };
  type Check = (c: CardDefinition, policy: "first" | "last", probe: Probe) => DriveResult;
  const run = async (name: string, cards: CardDefinition[], check: Check) => {
    tally.problems = [];
    for (const card of cards) {
      for (const policy of ["first", "last"] as const) {
        const { count, probe } = counter();
        judge(`${card.id} ${name}/${policy}`, count, check(card, policy, probe));
      }
      await breathe();
    }
    expect(tally.problems).toEqual([]);
  };
  return { tally, judge, run };
}
