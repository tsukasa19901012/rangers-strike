/**
 * CPU が同じことをくり返して対戦が進まなくなるのを、arena-decks の全デッキで見る。
 *
 * これまでの直し（#43 払えないカテゴリ使用・#56 パワーを戻すだけの常駐・#158 ゾードの手順の探索・#240 深い読みの RS-386）は、
 * 見つかったデッキと seed だけをテストにしていた。同じ形はデッキのカードが変わればどこでも起きうるので、全デッキを同じデッキ同士で
 * 指させ、次を見る。
 *  - CPU の手をエンジンが断らない・勝者がいないのに手がなくならない
 *  - 決着する（手数の上限まで続かない）
 *  - 同じカードの支払い・ゾードの手順を「始めては取り消す」を1ターンにくり返さない
 *  - 同じターンに同じ局面に戻ってこない
 *  - 1手の読みが終わらないことがない
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allCardsCatalog, expandDeck, type DeckDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai";
import type { CpuLevel } from "../ai/types";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameState } from "../types/game";
import { createStarterGame } from "../verticalSlice/createStarterGame";

const DIR = fileURLToPath(new URL("../../arena-decks", import.meta.url));
export const DECK_IDS = readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
const MAX_STEPS = 6000;
/** 1手の読みの上限（ミリ秒）。ふつうは Lv6 でも 1 秒かからない。CI の遅さに当たらないように大きく取る。 */
const MAX_THINK = 30_000;

const position = (s: GameState): string =>
  JSON.stringify([
    s.phase,
    s.activePlayer,
    s.pendingEffectChoice ? [s.pendingEffectChoice.effectId, s.pendingEffectChoice.playerId, s.pendingEffectChoice.sourceInstanceId, s.pendingEffectChoice.validInstanceIds, s.pendingEffectChoice.selectedInstanceIds] : 0,
    // 途中の手順（ゾードの素材選び・支払い・選択）は、どこまで進んだかも含める。
    Object.entries(s).filter(([k, v]) => k.startsWith("pending") && k !== "pendingEffectChoice" && v),
    (["player1", "player2"] as const).map((p) => (["hand", "rush", "battle", "command", "power", "discard", "operation"] as const).map((z) => s.players[p][z].map((c) => `${c.instanceId}${c.commandHeld ? "*" : ""}${c.faceDown ? "-" : ""}`).join())),
    (["player1", "player2"] as const).map((p) => s.players[p].deck.length),
  ]);

function play(deckId: string, level: CpuLevel, seed: number): string[] {
  const deck = expandDeck(JSON.parse(readFileSync(`${DIR}/${deckId}.json`, "utf8")) as DeckDefinition, allCardsCatalog);
  let s = createStarterGame({ player1Deck: deck, player2Deck: deck, seed, firstPlayer: seed % 2 ? "player1" : "player2" });
  const problems = new Set<string>();
  let turn = "";
  let cancels = new Map<string, number>();
  let seen = new Map<string, number>();
  for (let step = 0; ; step++) {
    if (s.winner) break;
    if (step >= MAX_STEPS) {
      problems.add(`${MAX_STEPS}手で決着しない（ターン${s.turn}）`);
      break;
    }
    const now = `${s.turn}${s.activePlayer}`;
    if (now !== turn) {
      turn = now;
      cancels = new Map();
      seen = new Map();
    }
    const at = position(s);
    seen.set(at, (seen.get(at) ?? 0) + 1);
    if (seen.get(at) === 4) problems.add(`ターン${s.turn}に同じ局面に4回戻った（${s.pendingEffectChoice?.effectId ?? s.phase}・最後の行 ${s.log.at(-1)}）`);
    const legal = getLegalActions(s);
    if (legal.length === 0) {
      problems.add(`手がなくなった（ターン${s.turn}・${s.phase}）`);
      break;
    }
    const started = Date.now();
    const action = pickCpuAction(s, legal[0]!.playerId, level) ?? legal[0]!;
    const took = Date.now() - started;
    if (took > MAX_THINK) problems.add(`1手に${Math.round(took / 1000)}秒かかった（ターン${s.turn}・${action.type}）`);
    if (/^cancel_/.test(action.type)) {
      const source = s.pendingCommandPayment?.sourceInstanceId ?? s.pendingZordSetup?.zordInstanceId ?? action.type;
      cancels.set(source, (cancels.get(source) ?? 0) + 1);
      if (cancels.get(source) === 3) problems.add(`${source} の手順を1ターンに3回始めて取り消した（ターン${s.turn}）`);
    }
    const r = applyAction(s, action);
    if (!r.ok) {
      problems.add(`CPU の手を断られた: ${JSON.stringify(action)}（${r.error}）`);
      break;
    }
    s = r.state;
  }
  return [...problems];
}

export function coverageCpuSuite(level: CpuLevel, decks: readonly string[], label: string): void {
  describe(`CPU Lv${level} 同士（${label}）`, () => {
    it(`${decks.length}デッキが、くり返さず・止まらず決着する`, async () => {
      const wrong: string[] = [];
      for (const [i, id] of decks.entries()) {
        await yieldToEventLoop();
        for (const p of play(id, level, 100 + i)) wrong.push(`${id}: ${p}`);
      }
      expect(wrong).toEqual([]);
      expect(decks.length).toBeGreaterThan(10);
    }, 1_800_000);
  });
}
