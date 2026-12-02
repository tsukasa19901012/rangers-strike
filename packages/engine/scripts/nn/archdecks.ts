// デッキごとのデッキタイプの列（ai/archetype.ts の archetypeVector）を JSON に書く。
// FEATURE_VERSION 2 の自己対戦データに、後から列を足して学習するため（scripts/nn/train.py --arch-decks）。
//   npx tsx scripts/nn/archdecks.ts > .cache/nn/arch-decks.json
import { arenaDeck, resolveDeckList } from "../arenaDecks";
import { createStarterGame } from "../../src/verticalSlice/createStarterGame";
import { ARCHETYPE_FEATURE_NAMES, archetypeVector } from "../../src/ai/archetype";

const ids = [...new Set(resolveDeckList("starters,arena,livedoor,blog2,rstournament,shared,records,custom"))];
const decks: Record<string, number[]> = {};
for (const d of ids) {
  const s = createStarterGame({ player1Starter: d as never, player2Starter: d as never, player1Deck: arenaDeck(d), player2Deck: arenaDeck(d), seed: 1 });
  decks[d] = Array.from(archetypeVector(s, "player1"), (x) => Math.round(x * 1e4) / 1e4);
}
console.log(JSON.stringify({ columns: ARCHETYPE_FEATURE_NAMES, decks }));
