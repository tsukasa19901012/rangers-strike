// 人と CPU の対戦の記録（apps/web-pocket/scripts/list-game-records.mjs --out の JSON）をエンジンで再生し、CPU の負けた対戦を並べる。
// 対人戦の記録（pvp: true。engine src/match/match.ts matchRecord）も同じく再生し、--nn-out の学習用の局面に入れる（CPU の負けには数えない）。
//   npx tsx scripts/replay-game-records.ts game-records.json [--log <key>] [--nn-out .cache/selfplay/human1 --positions 12]
//   --positions all: 記録の全ての盤面を使う（記録は数が少ないので、学習に足すときはこちら。2026-12-05 ユーザー「web の対戦データも学習に」）。
// 記録は種・デッキ・指した手の全部なので、同じエンジンで再生すれば同じ対戦になる（エンジンが変わって手が通らなくなったら「再生失敗」）。
// --log <key>: その対戦のログ（日本語）を全部出す。
// --nn-out: selfplay.ts と同じ形式（shard-0.f32 / .ids / .br* / .jsonl / features.json）で学習用の局面を書く（scripts/nn/train.py にそのまま渡せる）。
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { allCardsCatalog, getFullPlayableCardById, type CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../src/core/applyAction";
import { FEATURE_DIM, FEATURE_NAMES, FEATURE_VERSION, encodeState } from "../src/ai/valueFeatures";
import { CARD_ZONES, encodeCardSlots } from "../src/ai/cardSlots";
import { encodeBoardTokens, type BoardTokens } from "../src/ai/boardTokens";
import { startBoardHistory } from "../src/history/boardHistory";
import { BOARD_SCHEMA, openBoardRows } from "./boardRows";
import { allCardsCatalog as cardsForVocab } from "@rangers-strike/cards";
import { formatGameLog } from "../src/log/formatLog";
import { createStarterGame } from "../src/verticalSlice/createStarterGame";
import type { GameAction } from "../src/types/actions";
import type { GameState, PlayerId } from "../src/types/game";

type GameRecord = {
  key: string;
  /** 対人戦（player1 = 部屋を作った人、player2 = 参加した人）。 */
  pvp?: boolean;
  firstPlayer?: PlayerId;
  /**
   * 人が効果の合体の素材を選んだ記録（client-core gameRecord.ts。GameState.fusionPickPlayers = ["player1"]）。
   * 対人戦の記録では両者が選ぶ（engine match.ts matchRecord。fusionPickPlayers = ["player1", "player2"]）。
   */
  fusionPick?: true;
  reason?: string;
  at: number;
  seed: number;
  cpuLevel: number;
  humanDeck: string;
  cpuDeck: string;
  humanCards?: string[];
  cpuCards?: string[];
  winner: PlayerId | null;
  turns: number;
  actions: GameAction[];
};

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
}

const input = process.argv[2];
if (!input || input.startsWith("--")) {
  console.error("使い方: npx tsx scripts/replay-game-records.ts game-records.json [--log <key>] [--nn-out <dir>]");
  process.exit(1);
}
const records = JSON.parse(readFileSync(input, "utf8")) as GameRecord[];
const byId = new Map(allCardsCatalog.cards.map((c) => [c.id, c]));
const cards = (ids?: string[], pvp = false): CardDefinition[] | undefined =>
  ids?.map((id) => {
    // 対人戦のサーバーは自作デッキのカードを getFullPlayableCardById で作る（match.ts resolveDeck）。
    const card = pvp ? getFullPlayableCardById(id) : byId.get(id);
    if (!card) throw new Error(`unknown card ${id}`);
    return card;
  });

type Replay = { states: GameState[]; final: GameState; failedAt: number | null };

function replay(r: GameRecord): Replay {
  let state = createStarterGame({
    player1Starter: r.humanDeck as never,
    player2Starter: r.cpuDeck as never,
    player1Deck: cards(r.humanCards, r.pvp),
    player2Deck: cards(r.cpuCards, r.pvp),
    seed: r.seed,
    ...(r.firstPlayer ? { firstPlayer: r.firstPlayer } : {}),
  });
  if (r.fusionPick) state = { ...state, fusionPickPlayers: r.pvp ? ["player1", "player2"] : ["player1"] };
  // 学習用の局面には、対戦の流れ（盤面を再現できる入力）も書く。指し手の結果は変わらない。
  if (nnOut) state = startBoardHistory(state);
  const states: GameState[] = [];
  for (let i = 0; i < r.actions.length; i++) {
    states.push(state);
    const result = applyAction(state, r.actions[i]!);
    if (!result.ok) return { states, final: state, failedAt: i };
    state = result.state;
  }
  return { states, final: state, failedAt: null };
}

const deckName = (id: string) => (id.startsWith("custom:") ? "自作デッキ" : id);
const date = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

const logKey = arg("log", "");
const nnOut = arg("nn-out", "");
const positions = arg("positions", "12") === "all" ? 0 : Number(arg("positions", "12"));
// カード埋め込み用の枠（selfplay.ts と同じ形式の shard-0.ids、ai/cardSlots.ts）。
const cardVocab = [...new Set(cardsForVocab.cards.map((c) => c.id))].sort();
const vocabIndex = new Map(cardVocab.map((id, i) => [id, i + 1]));
const metas: string[] = [];
// 盤面は対戦ごとに書き出す（全部をメモリに持つと、記録が増えたときに 2 GB を超える）。
if (nnOut) mkdirSync(nnOut, { recursive: true });
const out = nnOut ? { f32: openSync(join(nnOut, "shard-0.f32"), "w"), ids: openSync(join(nnOut, "shard-0.ids"), "w"), board: openBoardRows(nnOut, 0) } : null;
let rowCount = 0;
let failed = 0;
const losses: string[] = [];

for (const [g, r] of records.entries()) {
  let rep: Replay;
  try {
    rep = replay(r);
  } catch (e) {
    failed++;
    console.log(`${r.key}\t再生失敗: ${String(e).slice(0, 200)}`);
    continue;
  }
  // 対人戦の投了・時間切れの決着は盤面の外（盤面には勝者がいない）。
  const expectedWinner = r.pvp && r.reason && r.reason !== "win" ? null : r.winner;
  if (rep.failedAt !== null || rep.final.winner !== expectedWinner) {
    failed++;
    console.log(`${r.key}\t再生失敗: ${rep.failedAt !== null ? `${rep.failedAt + 1} 手目が通らない` : "勝者が記録と違う"}`);
    continue;
  }
  if (r.key === logKey) {
    for (const entry of rep.final.log) {
      const line = formatGameLog(entry, rep.final.definitions);
      if (line) console.log(line);
    }
  }
  if (r.winner === "player1" && !r.pvp) {
    const p = rep.final.players;
    losses.push(
      `${r.key}\t${date(r.at)}\tLv${r.cpuLevel}\t人 ${deckName(r.humanDeck)} vs CPU ${deckName(r.cpuDeck)}\t${r.turns} ターン\t` +
        `ダメージ 人 ${p.player1.damage} / CPU ${p.player2.damage}\tCPU 山札 ${p.player2.deck.length}`,
    );
  }
  // 地域対抗戦のデッキは計測用のテスト用デッキなので、CPU がランダムで引いた対戦（recipe:rstournament-…）は学習に入れない。
  if (out && r.winner && !r.cpuDeck.startsWith("recipe:rstournament-")) {
    // selfplay.ts と同じく、途中の盤面から positions 個を選んで両方のプレイヤーから見た特徴と勝ち負けを書く（記録の種で決まる）。
    let s = (r.seed * 2654435761) >>> 0;
    const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    const n = Math.min(positions > 0 ? positions : rep.states.length, rep.states.length);
    const chosen = new Set<number>();
    while (chosen.size < n) chosen.add(Math.floor(rand() * rep.states.length));
    const rows: Float32Array[] = [];
    const idRows: Uint16Array[] = [];
    const boardRows: BoardTokens[] = [];
    for (const i of [...chosen].sort((a, b) => a - b)) {
      const st = rep.states[i]!;
      for (const pid of ["player1", "player2"] as const) {
        const row = new Float32Array(3 + FEATURE_DIM);
        row[0] = r.winner === pid ? 1 : 0;
        row[1] = g;
        row[2] = st.turn;
        row.set(encodeState(st, pid), 3);
        rows.push(row);
        idRows.push(encodeCardSlots(st, pid, (id) => vocabIndex.get(id) ?? 0));
        boardRows.push(encodeBoardTokens(st, pid, (id) => vocabIndex.get(id) ?? 0));
      }
    }
    const bytes = (a: readonly (Float32Array | Uint16Array)[]) => Buffer.concat(a.map((x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength)));
    writeSync(out.f32, bytes(rows));
    writeSync(out.ids, bytes(idRows));
    out.board.write(boardRows);
    rowCount += rows.length;
    metas.push(JSON.stringify({ game: g, key: r.key, d1: r.humanDeck, d2: r.cpuDeck, lv1: "human", lv2: r.pvp ? "human" : r.cpuLevel, winner: r.winner, steps: r.actions.length, turn: r.turns }));
  }
}

const cpuRecords = records.filter((r) => !r.pvp);
const cpuWins = cpuRecords.filter((r) => r.winner === "player2").length;
console.log(`記録 ${records.length} 件（うち対人戦 ${records.length - cpuRecords.length}）: CPU の勝ち ${cpuWins}、負け ${cpuRecords.length - cpuWins}、再生失敗 ${failed}`);
if (losses.length) {
  console.log("CPU の負けた対戦（--log <key> で手順を表示）:");
  for (const l of losses) console.log(l);
}
if (out) {
  closeSync(out.f32);
  closeSync(out.ids);
  out.board.close();
  writeFileSync(join(nnOut, "features.json"), JSON.stringify({ version: FEATURE_VERSION, columns: ["label", "game", "turn", ...FEATURE_NAMES], cardZones: CARD_ZONES, cardVocab, board: BOARD_SCHEMA }, null, 1));
  writeFileSync(join(nnOut, "shard-0.jsonl"), metas.map((m) => m + "\n").join(""));
  console.log(`学習用の局面 ${rowCount} 行を ${nnOut} に書いた`);
}
