// CPU 戦のタイトルで選べる「みんなのデッキからランダム」のデッキ一覧を、arena-decks の全部のデッキから作る。
// ファイルを足せばそのまま入るので、毎朝の取り込み（daily-deck-intake.sh）のデッキも、マージされて本番に出た時点で対象になる。
// apps/web-pocket/scripts/build.mjs が dist/recipes.json に書き、アプリは CPU のデッキに「ランダム」を選んだときだけ読む。
// デッキの名前は入れない（2026-12-25 ユーザー判断: 対戦後に出すのはデッキレシピだけ）。人が付けた名前も配られない。
// エンジンにもビルドにも依存しない素の Node（.mjs）なので、ビルドとテストの両方から使える。
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARENA_DECKS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../arena-decks");

/** @returns {{ id: string, entries: { cardId: string, count: number }[] }[]} */
export function loadCpuRecipes() {
  return readdirSync(ARENA_DECKS_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const deck = JSON.parse(readFileSync(join(ARENA_DECKS_DIR, file), "utf8"));
      return { id: deck.id, entries: deck.entries.map(({ cardId, count }) => ({ cardId, count })) };
    });
}

/** dist/recipes.json の中身: [id, "RS-001*3,RS-002"] の配列（client-core app/recipeDecks.ts の parseRecipes が読む）。 */
export function packCpuRecipes(recipes) {
  return JSON.stringify(recipes.map((d) => [d.id, d.entries.map((e) => (e.count === 1 ? e.cardId : `${e.cardId}*${e.count}`)).join(",")]));
}
