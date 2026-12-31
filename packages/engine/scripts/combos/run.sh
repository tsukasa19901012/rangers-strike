#!/bin/sh
# コンボ定義一覧を最初から作り直す（4 プロセスで 40 分ほど）。出力は .cache/combos/combos.md と combos.jsonl。
#   scripts/combos/run.sh
set -e
cd "$(dirname "$0")/../.."
D=.cache/combos
N=${PROCS:-4}
mkdir -p $D
rm -f $D/light-*.jsonl $D/heavy-*.jsonl $D/self-*.jsonl $D/cond-*.jsonl $D/combos-*.jsonl $D/relations.jsonl
par() { # par <出力の名前> <スクリプト> [引数…]
  name=$1; script=$2; shift 2
  pids=""
  i=0
  while [ $i -lt "$N" ]; do
    npx tsx "scripts/combos/$script.ts" --out "$D/$name-$i.jsonl" --shard $i --shards "$N" "$@" > "$D/$name-$i.log" 2>&1 &
    pids="$pids $!"
    i=$((i + 1))
  done
  for p in $pids; do wait "$p" || { echo "失敗: $name（$D/$name-*.log）"; exit 1; }; done
  echo "$name: $(cat $D/$name-[0-9]*.jsonl | wc -l) 行"
}
npx tsx scripts/combos/relations.ts --out $D/relations.jsonl
par light-a profile --zones deck,discard,power
par light-b profile --gate --zones command,stack
par light-c profile --gate --events
par heavy-a profile --gate --zones operation,hand,rush,battle
par self-a profile --self
par cond-a conditions
# 決まった盤面で条件がそろわない効果を、CPU どうしの対戦の盤面で補う（種は下の漏れの確認と重ならない）
i=0; pids=""
while [ $i -lt "$N" ]; do
  npx tsx scripts/combos/coverage.ts --record $D/light-g-$i.jsonl --games 5000 --minutes 4 --seed $((i * 100000 + 1000)) &
  pids="$pids $!"; i=$((i + 1))
done
for p in $pids; do wait "$p"; done
par combos build --in $D
npx tsx scripts/combos/report.ts --in $D --md $D/combos.md --jsonl $D/combos.jsonl
npx tsx scripts/combos/coverage.ts --in $D --games 100
