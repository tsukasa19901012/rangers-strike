// 終わった対戦の記録（Upstash の game:<時刻>-<id>、api/share.js が保存）を全部読み出す。読むだけで、何も書き換えない。
//   node scripts/list-game-records.mjs --env <KV_REST_API_URL と KV_REST_API_READ_ONLY_TOKEN を書いたファイル> [--out game-records.json] [--since 2026-10-28] [--day 2026-11-30] [--me <ID>]
// --out: 記録（client-core app/gameRecord.ts の GameRecord に key を足したもの）を JSON の配列で書く。
//   packages/engine/scripts/replay-game-records.ts に渡すと、エンジンで再生して CPU の負けた対戦を並べる。
// --since: その日時より後に終わった対戦だけ。
// --day: その日（日本時間）に終わった対戦だけ。
// --me: 自分の端末の匿名 ID（設定画面の右上の「ID …」）。人数の集計で自分を分ける。
// 遊んだ人の数も出す（記録の player = 端末ごとの匿名 ID。対人戦は players の 2 人。ID を記録するようになる前の対戦は数えない）。
// 使ったデッキの集計も出す（CPU 戦のプレイヤー側）。自作デッキは記録のデッキ名（humanDeckName。
// 名前を記録するようになる前の対戦は名前なし）と id を並べる。名前は人が付けたものなので、
// 公開リポジトリ（arena-decks など）には書かない。
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { isGameCode } from "../api/share.js";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

/** .env 形式のファイル（KEY="value"）を読む。 */
function readEnvFile(path) {
  const env = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const env = { ...process.env, ...readEnvFile(arg("env", ".env.local")) };
const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
const token = env.KV_REST_API_READ_ONLY_TOKEN ?? env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
if (!url || !token || token === "[SENSITIVE]") {
  console.error("KV_REST_API_URL と KV_REST_API_READ_ONLY_TOKEN（または KV_REST_API_TOKEN）がありません");
  process.exit(1);
}
async function command(args) {
  const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`upstash ${res.status}`);
  return (await res.json()).result;
}

const since = arg("since", "") ? Date.parse(arg("since", "")) : 0;
const day = arg("day", "");
const dayStart = day ? Date.parse(`${day}T00:00:00+09:00`) : NaN;
if (day && Number.isNaN(dayStart)) {
  console.error(`--day は 2026-11-30 の形で: ${day}`);
  process.exit(1);
}
const inRange = (at) => at > since && (!day || (at >= dayStart && at < dayStart + 24 * 60 * 60 * 1000));
const keys = [];
let cursor = "0";
do {
  const [next, batch] = await command(["SCAN", cursor, "MATCH", "game:*", "COUNT", "1000"]);
  keys.push(...batch);
  cursor = next;
} while (cursor !== "0");

const records = [];
for (let i = 0; i < keys.length; i += 50) {
  const chunk = keys.slice(i, i + 50);
  const values = await command(["MGET", ...chunk]);
  chunk.forEach((key, k) => {
    const code = values[k];
    if (!isGameCode(code)) return;
    const record = JSON.parse(gunzipSync(Buffer.from(code.slice(4), "base64url")).toString("utf8"));
    if (inRange(record.at)) records.push({ key, ...record });
  });
}
records.sort((a, b) => a.at - b.at);

// 対人戦の記録（pvp: true、api/match.js が保存）は CPU の勝ち負けに数えない。
const cpuRecords = records.filter((r) => !r.pvp);
const cpuWins = cpuRecords.filter((r) => r.winner === "player2").length;
console.log(`対戦の記録: ${records.length} 件（うち対人戦 ${records.length - cpuRecords.length}。CPU の勝ち ${cpuWins}、負け ${cpuRecords.length - cpuWins}）`);
const byLevel = new Map();
for (const r of cpuRecords) {
  const s = byLevel.get(r.cpuLevel) ?? { games: 0, cpuWins: 0 };
  s.games++;
  if (r.winner === "player2") s.cpuWins++;
  byLevel.set(r.cpuLevel, s);
}
for (const [level, s] of [...byLevel].sort((a, b) => a[0] - b[0])) console.log(`Lv${level}\t${s.games} 戦\tCPU 勝率 ${((100 * s.cpuWins) / s.games).toFixed(1)}%`);

// 遊んだ人（端末）の数。--me <ID> を付けると、その ID（自分の端末。設定画面の右上に出る）の対戦を分けて出す。
const me = arg("me", "");
const playersOfRecord = (r) => (r.pvp ? Object.values(r.players ?? {}) : r.player ? [r.player] : []);
const byPlayer = new Map();
let withId = 0;
for (const r of records) {
  const ids = playersOfRecord(r);
  if (ids.length > 0) withId++;
  for (const id of ids) byPlayer.set(id, (byPlayer.get(id) ?? 0) + 1);
}
if (withId > 0) {
  const others = [...byPlayer].filter(([id]) => id !== me);
  console.log(`遊んだ人（端末）: ${byPlayer.size} 人（ID のある対戦 ${withId} / ${records.length} 件${me ? `。自分 ${byPlayer.get(me) ?? 0} 戦、ほかの人 ${others.length} 人で ${others.reduce((n, [, g]) => n + g, 0)} 戦` : ""}）`);
  for (const [id, games] of [...byPlayer].sort((a, b) => b[1] - a[1])) console.log(`  ${games} 戦\t${id}${id === me ? "（自分）" : ""}`);
}

// 使ったデッキ（プレイヤー側）。同じ id で名前が変わっていれば、いちばん新しい名前で出す。
const decks = new Map();
for (const r of cpuRecords) {
  const d = decks.get(r.humanDeck) ?? { name: "", games: 0, wins: 0 };
  if (r.humanDeckName) d.name = r.humanDeckName;
  d.games++;
  if (r.winner === "player1") d.wins++;
  decks.set(r.humanDeck, d);
}
if (decks.size > 0) {
  console.log(`使ったデッキ（プレイヤー側、${decks.size} 種類）`);
  for (const [id, d] of [...decks].sort((a, b) => b[1].games - a[1].games || a[0].localeCompare(b[0]))) {
    console.log(`${d.games} 戦\t${d.wins} 勝\t${d.name ? `${d.name}\t` : ""}${id}`);
  }
}

const out = arg("out", "");
if (out) writeFileSync(out, JSON.stringify(records) + "\n");
