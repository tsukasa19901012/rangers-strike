// CPU 戦のタイトルで選べる「ランダム（デッキレシピ）」のデッキ一覧を、arena-decks の全部のデッキから作る。
// ファイルを足せばそのまま入るので、毎朝の取り込み（daily-deck-intake.sh）のデッキも、マージされて本番に出た時点で対象になる。
// apps/web-pocket/scripts/build.mjs が dist/recipes.json に書き、アプリは CPU のデッキに「ランダム」を選んだときだけ読む。
// エンジンにもビルドにも依存しない素の Node（.mjs）なので、ビルドとテストの両方から使える。
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ARENA_DECKS_DIR = resolve(HERE, "../arena-decks");
const CATALOG = resolve(HERE, "../../cards/src/generated/catalog/full-playable/cards.json");

/**
 * 共有デッキ（shared-*）に人が付けた名前を画面に出すか。出さないときは、多く入っているカードの名前で呼ぶ。
 * 対戦記録のデッキ（record-*）の名前は、このリポジトリに入れていないので、どちらでもカードの名前になる。
 */
export const SHOW_SHARED_DECK_NAMES = false;

/** レンストを遊んだ人が組んだデッキ。 */
const PLAYER_DECK = /^(shared|record)-/;

let cardNames = null;
function playerDeckName(deck) {
  cardNames ??= new Map(JSON.parse(readFileSync(CATALOG, "utf8")).cards.map((c) => [c.id, c.name]));
  const top = [...deck.entries].sort((a, b) => b.count - a.count || a.cardId.localeCompare(b.cardId)).slice(0, 2);
  return `プレイヤーのデッキ（${top.map((e) => cardNames.get(e.cardId) ?? e.cardId).join("・")}）`;
}

/**
 * 画面に出す名前。元の名前から、記事の日付や組み方の注記（末尾の「（2009-05-16）」など）と、大会のデッキの前に付いた
 * 使った人の名前（「名前「デッキ名」（日付）」）を外す。
 * @param {{ id: string, name: string, entries: { cardId: string, count: number }[] }} deck
 */
export function recipeName(deck, { showSharedNames = SHOW_SHARED_DECK_NAMES } = {}) {
  if (PLAYER_DECK.test(deck.id) && !(showSharedNames && deck.id.startsWith("shared-"))) return playerDeckName(deck);
  let name = deck.name.trim();
  // 末尾の注記は、中にもう一段の括弧があることがある（「（2007-10-20 大会(6名)2位）」「（2010-02-27（原文41枚））」）。
  const note = /（(?:\d{4}-\d{2}-\d{2}|atwiki |キーカード指定).*）$/.exec(name);
  if (note && note.index > 0) name = name.slice(0, note.index).trim();
  if (deck.id.startsWith("rstournament-")) {
    const quoted = /「(.+)」$/.exec(name);
    if (quoted) name = quoted[1].trim();
  }
  // レンスト魂の運営デッキ「黒単（NOVA）（CCRS大会 運営デッキ）」も、使った人の名前だけ外す。
  return name.replace(/（[^（）]+）(?=（CCRS大会)/, "");
}

/** @returns {{ id: string, name: string, entries: { cardId: string, count: number }[] }[]} */
export function loadCpuRecipes() {
  return readdirSync(ARENA_DECKS_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const deck = JSON.parse(readFileSync(join(ARENA_DECKS_DIR, file), "utf8"));
      return { id: deck.id, name: recipeName(deck), entries: deck.entries.map(({ cardId, count }) => ({ cardId, count })) };
    });
}

/** dist/recipes.json の中身: [id, 名前, "RS-001*3,RS-002"] の配列（client-core app/recipeDecks.ts の parseRecipes が読む）。 */
export function packCpuRecipes(recipes) {
  return JSON.stringify(recipes.map((d) => [d.id, d.name, d.entries.map((e) => (e.count === 1 ? e.cardId : `${e.cardId}*${e.count}`)).join(",")]));
}
