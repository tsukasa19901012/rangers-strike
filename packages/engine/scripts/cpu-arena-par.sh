#!/usr/bin/env bash
# cpu-arena.ts を 4 プロセスに分けて回し、結果を合算する。引数は cpu-arena.ts と同じ。
cd "$(dirname "$0")/.."
N=${ARENA_PROCS:-4}
tmp=$(mktemp -d)
for k in $(seq 0 $((N-1))); do npx tsx scripts/cpu-arena.ts "$@" --shard $k --shards $N --json > "$tmp/$k" 2>"$tmp/$k.err" & done
wait
cat "$tmp"/*.err | grep -v "^$" | grep -v "^{\"slow\"" | head -5
node -e '
const fs=require("fs");const d=process.argv[1];const byDeck={};const sa=[0,0,0,0,0],sb=[0,0,0,0,0];let a=0,b=0,dr=0,ma=0,mb=0,xa=0,xb=0,na=0,nb=0,da=0,db=0,tt=0;
for(const f of fs.readdirSync(d).filter(f=>/^\d+$/.test(f))){const r=JSON.parse(fs.readFileSync(d+"/"+f,"utf8").trim().split("\n").pop());a+=r.a;b+=r.b;dr+=r.draws;ma+=r.msA;mb+=r.msB;xa=Math.max(xa,r.maxA||0);xb=Math.max(xb,r.maxB||0);na+=r.movesA||0;nb+=r.movesB||0;da+=r.deckOutA||0;db+=r.deckOutB||0;tt+=r.turns||0;(r.slowA||[]).forEach((v,i)=>sa[i]+=v);(r.slowB||[]).forEach((v,i)=>sb[i]+=v);for(const[k,[w,g]]of Object.entries(r.byDeck||{})){const t=(byDeck[k]??=[0,0]);t[0]+=w;t[1]+=g;}}
const n=a+b,p=n?a/n:0,se=n?Math.sqrt(p*(1-p)/n):0;
console.log(`A ${a} - ${b} B, draws ${dr}; A ${(p*100).toFixed(1)}% ±${(se*196).toFixed(1)}; think A ${(ma/1000).toFixed(0)}s B ${(mb/1000).toFixed(0)}s; per move A avg ${(ma/Math.max(1,na)).toFixed(1)}ms max ${xa.toFixed(0)}ms, B avg ${(mb/Math.max(1,nb)).toFixed(1)}ms max ${xb.toFixed(0)}ms; deck-out losses A ${da} B ${db}; avg turns ${(tt/Math.max(1,a+b)).toFixed(1)}`);
const sl=(x)=>`>=100ms ${x[1]+x[2]+x[3]+x[4]}, >=1s ${x[2]+x[3]+x[4]}, >=5s ${x[3]+x[4]}, >=20s ${x[4]}`;
if(sa.some(Boolean)||sb.some(Boolean))console.log(`slow moves A: ${sl(sa)}; B: ${sl(sb)}`);
if(process.env.ARENA_BY_DECK)console.log("by deck (A wins/games): "+Object.entries(byDeck).sort((x,y)=>x[1][0]/x[1][1]-y[1][0]/y[1][1]).map(([k,[w,g]])=>`${k} ${w}/${g}`).join(", "));' "$tmp"
# SLOW_MOVE_MS を付けたときは、長くかかった手（cpu-arena.ts が標準エラーに書いたもの）も出す。
cat "$tmp"/*.err | grep "^{\"slow\"" || true
rm -rf "$tmp"
