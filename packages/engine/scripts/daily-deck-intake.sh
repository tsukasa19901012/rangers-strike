#!/usr/bin/env bash
# 本番の共有デッキ（deck:*）と対戦記録の自作デッキ（game:*）を読み、新しいものを arena-decks に取り込む。
# .github/workflows/daily-deck-intake.yml が毎朝これを動かし、増えたデッキを PR にする。手元でも同じように動く:
#   packages/engine/scripts/daily-deck-intake.sh <KV_REST_API_URL と KV_REST_API_READ_ONLY_TOKEN を書いた .env ファイル> [作業用ディレクトリ]
# 読むだけで、本番のデータは何も書き換えない。取り込みの決まり（デッキの決まりを満たす・既存デッキと中身が同じでない）は
# scripts/import-shared-decks.ts と scripts/import-record-decks.ts のとおり。
# 増えた・変わったデッキがあれば、それだけで短い自己対戦（Lv2 同士）を回して、エンジンが落ちないかを確かめる。
# SKIP_FETCH=1 のときは env ファイルを読まない（- を渡せばよい）。
# 結果は <作業用ディレクトリ>/summary.md（PR の本文）と changed・ok（true / false。ok は確認が全部通ったか）に書く。
set -euo pipefail

env_file="${1:?使い方: daily-deck-intake.sh <env ファイル> [作業用ディレクトリ]}"
work="${2:-$(mktemp -d)}"
mkdir -p "$work"
[ "$env_file" != - ] && env_file="$(cd "$(dirname "$env_file")" && pwd)/$(basename "$env_file")"
work="$(cd "$work" && pwd)"
root="$(cd "$(dirname "$0")/../../.." && pwd)"
engine="$root/packages/engine"

cd "$root"
# SKIP_FETCH=1 なら読み出しを飛ばし、作業用ディレクトリに置いた shared-decks.json と game-records.json を使う（試すとき用）。
if [ "${SKIP_FETCH:-}" != 1 ]; then
node apps/web-pocket/scripts/list-shared-decks.mjs --env "$env_file" --out "$work/shared-decks.json" > "$work/list-shared.log"
node apps/web-pocket/scripts/list-game-records.mjs --env "$env_file" --out "$work/game-records.json" > "$work/list-records.log"
fi

cd "$engine"
npx tsx scripts/import-shared-decks.ts "$work/shared-decks.json" > "$work/import-shared.log"
npx tsx scripts/import-record-decks.ts "$work/game-records.json" > "$work/import-records.log"

# 増えた（??）・変わった（M）デッキの id。消えたものは作らないので出ない。
mapfile -t ids < <(git status --porcelain -- arena-decks | grep "\.json$" | sed -E 's#^.. ##; s#.*/##; s#\.json$##' | sort)

shared_total=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$work/shared-decks.json")
records_total=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$work/game-records.json")

if [ "${#ids[@]}" -eq 0 ]; then
  echo false > "$work/changed"
  echo false > "$work/ok"
  echo "新しいデッキはない（共有デッキ ${shared_total} 個・対戦記録 ${records_total} 戦を確認）"
  exit 0
fi
echo true > "$work/changed"

# デッキの決まりのテスト（arena-decks の全ファイル）。
npx vitest run src/ai/arenaDecks.test.ts > "$work/test.log" 2>&1 && test_ok=1 || test_ok=0

# 新しいデッキだけで自己対戦。1 デッキあたり 4 試合ほど（最大 200 試合）。
deck_list=$(IFS=,; echo "${ids[*]}")
games=$(( ${#ids[@]} * 4 )); [ "$games" -gt 200 ] && games=200
npx tsx scripts/selfplay.ts --games "$games" --decks "$deck_list" --mix "2:2=1" --positions 1 --out "$work/smoke" \
  > "$work/smoke.log" 2>&1 && smoke_run=1 || smoke_run=0
smoke=$(node -e '
const fs = require("fs");
const lines = fs.existsSync(process.argv[1]) ? fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const failed = lines.filter((g) => g.error);
const undecided = lines.filter((g) => !g.error && !g.winner);
console.log(`${lines.length} 試合: 決着 ${lines.length - failed.length - undecided.length}・エンジンの例外 ${failed.length}・決着なし ${undecided.length}`);
for (const g of failed) console.log(`  - 例外 ${g.d1} vs ${g.d2}（--only ${g.game}）: ${g.error.slice(0, 120)}`);
for (const g of undecided) console.log(`  - 決着なし ${g.d1} vs ${g.d2}（--only ${g.game}）`);
' "$work/smoke/shard-0.jsonl")
smoke_bad=$(node -e '
const fs = require("fs");
const p = process.argv[1];
const lines = fs.existsSync(p) ? fs.readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
console.log(lines.length === 0 ? 1 : lines.filter((g) => g.error || !g.winner).length);
' "$work/smoke/shard-0.jsonl")
# 自動でマージしてよいか: デッキの決まりのテストが通り、自己対戦が最後まで動き、例外も決着なしも 0。
if [ "$test_ok" = 1 ] && [ "$smoke_run" = 1 ] && [ "$smoke_bad" = 0 ]; then echo true > "$work/ok"; else echo false > "$work/ok"; fi

{
  echo "本番に保存されたデッキから、新しい・組み直されたデッキを \`packages/engine/arena-decks\` に取り込みます（毎朝の自動実行）。"
  echo
  echo "- 確認したもの: 共有デッキ ${shared_total} 個、対戦記録 ${records_total} 戦"
  echo "- 取り込むデッキ: ${#ids[@]} 個（\`shared-*\` は \`shared\` グループ、\`record-*\` は \`records\` グループ）"
  echo
  echo "| id | 名前 | 枚数 |"
  echo "|---|---|---|"
  for id in "${ids[@]}"; do
    node -e '
const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const n = d.entries.reduce((s, e) => s + e.count, 0);
const status = process.argv[2];
console.log(`| ${d.id}${status === "M" ? "（組み直し）" : ""} | ${d.name.replace(/\|/g, "／")} | ${n} |`);
' "arena-decks/$id.json" "$(git status --porcelain -- "arena-decks/$id.json" | cut -c2)"
  done
  echo
  echo "## 確認"
  echo
  if [ "$test_ok" = 1 ]; then echo "- デッキの決まり（\`src/ai/arenaDecks.test.ts\`）: 通った"; else echo "- デッキの決まり（\`src/ai/arenaDecks.test.ts\`）: **失敗**"; fi
  if [ "$smoke_run" = 1 ]; then echo "- 新しいデッキだけの自己対戦（Lv2 同士）: ${smoke}"; else echo "- 新しいデッキだけの自己対戦: **途中で止まった**"; fi
  echo
  echo "<details><summary>取り込みのログ</summary>"
  echo
  echo '```'
  cat "$work/import-shared.log" "$work/import-records.log"
  echo '```'
  echo
  echo "</details>"
  echo
  echo "学習には、次に自己対戦をするときに \`--decks\` へ \`shared\` と \`records\` を入れると使われます（packages/engine/scripts/nn/README.md）。"
} > "$work/summary.md"

cat "$work/summary.md"
