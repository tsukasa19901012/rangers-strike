// 配り替えていない CPU 同士の対戦で、「このターンに勝てたのに勝たなかった」盤面がどれだけあるかを数える。
//   npx tsx scripts/puzzles/natural.ts --out .cache/puzzles/natural-0.jsonl --seed 1 --minutes 8
// 自分のラッシュフェイズの始まりごとに、相手の手札を山札に戻した盤面（カウンターなし）で、手順の探索と Lv7 の両方に指させる。
import { appendFileSync } from "node:fs";
import { resolveDeckList } from "../arenaDecks";
import { clearEnemyHand, cpuTurn, harvest, replay, reshuffle, rng, solveTurn } from "./lib";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const seed0 = Number(arg("seed", "1"));
const rand = rng(seed0 * 104_729);
const decks = resolveDeckList(arg("decks", "starters,rstournament,records,shared"));
const pick = () => decks[Math.floor(rand() * decks.length)]!;
const end = performance.now() + Number(arg("minutes", "8")) * 60_000;
for (let g = 0; performance.now() < end; g++) {
  const [deck, foe, seed] = [pick(), pick(), seed0 * 100_000 + g];
  const boards = harvest(deck, foe, seed, 5, 60);
  for (const b of boards) {
    const root = { ...clearEnemyHand(b, "player1"), log: [] as string[] };
    const damage = root.players.player2.damage;
    if (damage < 2) continue;
    const lv7 = [11, 12, 13].filter((k) => cpuTurn(reshuffle(root, k), "player1", 7).end.winner === "player1").length;
    // Lv7 が勝てるなら探すまでもない。
    let found = lv7 === 3;
    if (!found) {
      const line = solveTurn(root, "player1", { budgetMs: 5000, seed, stopAt: 1e6 }).best;
      found = line?.end.winner === "player1" && [11, 12, 13].every((k) => replay(reshuffle(root, k), line.actions).end.winner === "player1");
    }
    appendFileSync(arg("out", ""), JSON.stringify({ deck, foe, seed, turn: root.turn, damage, lv7, found }) + "\n");
  }
}
