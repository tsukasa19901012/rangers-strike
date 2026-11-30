// 本番の対戦記録（list-game-records.mjs --out の JSON）から、プレイヤーがデッキビルダーで組んだデッキ（custom:<id>）を
// 対戦台・自己対戦用の arena-decks/record-<id>.json にする。
//   node apps/web-pocket/scripts/list-game-records.mjs --env <kv-readonly.env> --out packages/engine/.cache/game-records.json
//   cd packages/engine && npx tsx scripts/import-record-decks.ts .cache/game-records.json
// 書くのは次を満たすものだけ: デッキの決まり（40 枚以上・同名 3 枚まで・カタログのカード）を満たす、
// スターター・ほかの arena-decks（共有デッキも含む）・ほかの記録のデッキと中身（カードと枚数）が同じでない。
// 記録にはデッキ名がないので、多く入っているカード 3 種を名前にする。--dry-run なら書かずに数だけ出す。
import { writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { allCardsCatalog, validateDeckEntries, type CardDefinition } from "@rangers-strike/cards";
import { buildAnyStarterDeck, ALL_STARTER_DECK_IDS } from "../src/verticalSlice/createStarterGame";
import { ARENA_DECKS_DIR, arenaDeck, arenaDeckIds } from "./arenaDecks";

type GameRecord = { at: number; humanDeck: string; cpuDeck: string; humanCards?: string[]; cpuCards?: string[] };

const file = process.argv[2];
if (!file) {
  console.error("使い方: npx tsx scripts/import-record-decks.ts <list-game-records の --out の JSON> [--dry-run]");
  process.exit(1);
}
const dryRun = process.argv.includes("--dry-run");
const records = JSON.parse(readFileSync(file, "utf8")) as GameRecord[];

// custom:<id> ごとに、いちばん新しい記録のカードを使う（同じ id でも組み直されていることがある）。
const decks = new Map<string, { at: number; cards: string[] }>();
for (const r of records) {
  for (const [id, cards] of [
    [r.humanDeck, r.humanCards],
    [r.cpuDeck, r.cpuCards],
  ] as const) {
    if (!id?.startsWith("custom:") || !Array.isArray(cards)) continue;
    const key = id.slice("custom:".length);
    if (!/^[0-9a-z]+$/.test(key)) continue;
    // 対人戦の記録は両方のデッキが custom:pvp なので、id では見分けられない（取り込むと毎回別のデッキで上書きされる）。
    if (key === "pvp") continue;
    const prev = decks.get(key);
    if (!prev || prev.at < r.at) decks.set(key, { at: r.at, cards: [...cards] });
  }
}

const signature = (cards: readonly CardDefinition[]) => cards.map((c) => c.id).sort().join(",");
const known = new Map<string, string>();
for (const id of ALL_STARTER_DECK_IDS) known.set(signature(buildAnyStarterDeck(id as never)), id);
for (const id of arenaDeckIds()) {
  if (id.startsWith("record-")) continue;
  known.set(signature(arenaDeck(id)!), id);
}
const nameOf = new Map(allCardsCatalog.cards.map((c) => [c.id, c.name] as const));

let written = 0;
const skipped: string[] = [];
for (const [key, { cards }] of [...decks].sort(([a], [b]) => a.localeCompare(b))) {
  const counts = new Map<string, number>();
  for (const c of cards) counts.set(c, (counts.get(c) ?? 0) + 1);
  const entries = [...counts].map(([cardId, count]) => ({ cardId, count }));
  const errors = validateDeckEntries(entries, allCardsCatalog).errors;
  if (errors.length > 0) {
    skipped.push(`${key}\t${cards.length} 枚\t決まりを満たさない: ${errors[0]}`);
    continue;
  }
  const sig = [...cards].sort().join(",");
  const same = known.get(sig);
  if (same) {
    skipped.push(`${key}\t${cards.length} 枚\t${same} と同じ中身`);
    continue;
  }
  known.set(sig, `record-${key}`);
  written++;
  const top = entries
    .slice()
    .sort((a, b) => b.count - a.count || a.cardId.localeCompare(b.cardId))
    .slice(0, 3)
    .map((e) => nameOf.get(e.cardId) ?? e.cardId);
  if (!dryRun) {
    const deck = { id: `record-${key}`, name: `対戦記録のデッキ（${top.join("・")}）`, source: `本番の対戦記録 custom:${key}`, entries };
    writeFileSync(resolve(ARENA_DECKS_DIR, `record-${key}.json`), JSON.stringify(deck, null, 2) + "\n");
  }
}
console.log(`対戦記録のデッキ ${decks.size} 個のうち ${written} 個を${dryRun ? "書ける（--dry-run）" : " arena-decks に書いた"}。使わなかったもの ${skipped.length} 個:`);
for (const s of skipped) console.log(`  ${s}`);
