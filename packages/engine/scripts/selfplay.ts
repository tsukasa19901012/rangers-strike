// 学習用の自己対戦データを作る（docs: CPU 学習ロードマップ Phase 0・2）。
//   npx tsx scripts/selfplay.ts --games 1000 --out .cache/selfplay/run1 [--shard 0 --shards 1] [--decks starters,arena]
//   --decks は既定でスターター 46 個。arena-decks/<id>.json の id や、まとめた名前（starters, arena, wiki, blog, livedoor, blog2）も使える。
//   「名前=重み」と書くとグループごとの割合を決められる（--decks starters=1,arena=1,livedoor=1,blog2=1 なら各 1/4）。
// 並列で回すときは scripts/selfplay-par.sh を使う。
//
// 1 試合ごとに、途中の盤面から --positions 個を無作為に選び、両方のプレイヤーから見た特徴（ai/valueFeatures.ts）と
// そのプレイヤーが最後に勝ったか（1/0）を書く。決着しなかった試合は捨てる。
// 出力（シャードごと）:
//   <out>/shard-<k>.f32   Float32 の行。1 行 = [label, game, turn, ...features]（列名は features.json）
//   <out>/shard-<k>.jsonl 1 試合 1 行のメタ情報（デッキ・レベル・勝者・手数）
//   <out>/shard-<k>.ids   行ごとのカードの枠（ai/cardSlots.ts）
//   <out>/shard-<k>.br{n,g,p,f,e}  行ごとの、盤面を再現できる入力（ai/boardTokens.ts、scripts/boardRows.ts）。--no-board で書かない
//   <out>/features.json   列名と FEATURE_VERSION
// --policy-out を付けると、読みの決定ごとに、比べた候補を書く（方策ネットワーク p2 の教師データ、scripts/nn/train_policy.py）:
//   <out>/shard-<k>.pol2.f32  1 行 = [group, game, turn, score, chosen, ...手の特徴（ai/actionFeatures.ts）, ...盤面の特徴]
//                             決定ごとに、まず指す前の盤面の行（chosen = -1、手の特徴は 0）、続けて候補ごとに指した直後の盤面の行
//                             （score は読みの点、chosen は選んだ手なら 1）。特徴は手番の側から見たもの。
//   <out>/shard-<k>.pol2.ids  その行のカードの枠（.ids と同じ形）+ 動かすカード・対象のカードの語彙番号（2 個）
//
// --distill-out <dir>（蒸留、2026-12-17）: 深い読みの決定ごとに、読みの筋の盤面と「その筋の先（相手のターンの終わり）の勝つ確率」を
//   価値ネットワークの学習データと同じ形（label が 0〜1 の小数）で書く。label は読みの終わりの盤面の価値ネットワーク（同梱 v2）の
//   確率（決着していれば 1/0）で、train.py にそのまま run として渡せる。
//   <dir>/after/   候補を指した直後の盤面（label は配り直しの平均）
//   <dir>/own-end/ 読みの筋で自分のターンを終えた盤面（配り直しごと。Lv6 のターン単位の読みが評価するのと同じ時点）
//   --policy-source deep（既定）: 深い読み（deepPlan）の決定。turn: ターン単位の読み（turnPlanSteps）の決定（安い教師）。
//   --policy-rate r: 決定をこの割合だけ書く（turn は決定が多いので間引く。既定 1）。
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { applyAction } from "../src/core/applyAction";
import { getLegalActions, isLegalAction } from "../src/core/legalActions";
import { createValueNet, pickCpuAction, setCpuLevelOverrides, setValueEvaluator } from "../src/ai/index";
import { setDeepPlanObserver, setTurnPlanObserver, type DeepPlanCandidate } from "../src/ai/simulation";
import { VALUE_NET_V2 } from "../src/ai/weights/valueNetV2";
import { ACTION_EXTRA_COLUMNS, ACTION_FEATURE_DIM, ACTION_TYPES, encodeAction } from "../src/ai/actionFeatures";
import type { CpuLevel } from "../src/ai/types";
import { FEATURE_DIM, FEATURE_NAMES, FEATURE_VERSION, encodeState } from "../src/ai/valueFeatures";
import { CARD_SLOT_COUNT, CARD_ZONES, encodeCardSlots } from "../src/ai/cardSlots";
import { encodeBoardTokens, type BoardTokens } from "../src/ai/boardTokens";
import { startBoardHistory } from "../src/history/boardHistory";
import { BOARD_SCHEMA, openBoardRows, type BoardRowWriter } from "./boardRows";
import { allCardsCatalog } from "@rangers-strike/cards";
import { createStarterGame } from "../src/verticalSlice/createStarterGame";
import { arenaDeck, resolveDeckPool } from "./arenaDecks";
import type { GameState, PlayerId } from "../src/types/game";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
}

const games = Number(arg("games", "100"));
const seed0 = Number(arg("seed", "1"));
const shard = Number(arg("shard", "0"));
const shards = Number(arg("shards", "1"));
const outDir = arg("out", ".cache/selfplay/run");
const positions = Number(arg("positions", "12"));
const deckPool = resolveDeckPool(arg("decks", "starters"));
// 試合ごとに JSON を読み直さないよう、arena-decks のデッキは最初に展開しておく。
const deckCards = new Map(deckPool.ids.map((id) => [id, arenaDeck(id)]));
// --mix: 「先手側Lv:後手側Lv=重み」のカンマ区切り。既定は Lv2 中心に Lv3 と Lv5 を混ぜる（ロードマップ Phase 2）。
const mix = arg("mix", "2:2=45,3:2=20,3:3=20,5:5=15")
  .split(",")
  .map((s) => {
    const [pair, w] = s.split("=");
    const [a, b] = pair!.split(":").map(Number) as [CpuLevel, CpuLevel];
    return { a, b, w: Number(w) };
  });
const mixTotal = mix.reduce((s, m) => s + m.w, 0);
// --explore: この確率で CPU の手のかわりに無作為な合法手を指す（似た局面ばかりになるのを防ぐ）。
const explore = Number(arg("explore", "0"));
// --only g: その試合番号だけを回す（落ちた試合の再現用。同じ --seed なら同じ試合になる）。
const only = process.argv.includes("--only") ? Number(arg("only", "0")) : null;

// --nn: 両方の CPU の盤面評価に学習した価値ネットワークを使う（ロードマップ Phase 5 の、学習版同士で集め直すサイクル）。
if (process.argv.includes("--nn")) setValueEvaluator(createValueNet(JSON.parse(readFileSync(arg("nn", ""), "utf8"))).evaluate);

// --o5 '{json}': Lv5 の設定の上書き（例: 試作 Lv6 の教師データ {"deepPlan":{"samples":2,"candidates":16,"steps":200,"charge":true}}）。
// --o6 '{json}': Lv6 の設定の上書き（方策ネットワークの教師: Lv6 の深い読み）。
setCpuLevelOverrides({
  ...(process.argv.includes("--o5") ? { 5: JSON.parse(arg("o5", "{}")) } : {}),
  ...(process.argv.includes("--o6") ? { 6: JSON.parse(arg("o6", "{}")) } : {}),
});
const policyOut = process.argv.includes("--policy-out");
const policySource = arg("policy-source", "deep");
const policyRate = Number(arg("policy-rate", "1"));
/** 盤面を再現できる入力（と、そのための対戦の流れの記録）を書く。 */
const boardOut = !process.argv.includes("--no-board");
const distillOut = process.argv.includes("--distill-out") ? arg("distill-out", "") : "";

// 決着した試合は長くても 2,200 手ほど（11 万戦の実測）。それより長いのは、どちらも攻めきれずに続く試合なので打ち切る。
const MAX_STEPS = 2_500;

/** 試合番号から決まる乱数（mulberry32）。同じ --seed なら同じ組み合わせになる。 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Result = { winner: PlayerId | null; steps: number; states: GameState[] };

function play(seed: number, d1: string, d2: string, levels: Record<PlayerId, CpuLevel>, rand: () => number): Result {
  let state = createStarterGame({
    player1Starter: d1 as never,
    player2Starter: d2 as never,
    player1Deck: deckCards.get(d1),
    player2Deck: deckCards.get(d2),
    seed,
    firstPlayer: rand() < 0.5 ? "player1" : "player2",
  });
  if (boardOut) state = startBoardHistory(state);
  const states: GameState[] = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    if (state.winner) return { winner: state.winner, steps: step, states };
    const actions = getLegalActions(state);
    if (actions.length === 0) break;
    states.push(state);
    const actor = actions[0]!.playerId;
    const mine = actions.filter((a) => a.playerId === actor);
    const picked = explore > 0 && rand() < explore ? mine[Math.floor(rand() * mine.length)]! : pickCpuAction(state, actor, levels[actor]);
    // cpu-arena と同じく、選んだ手が適用できなければ他の合法手を順に試す。
    let result = picked && isLegalAction(state, picked) ? applyAction(state, picked) : null;
    for (const candidate of mine) {
      if (result?.ok) break;
      result = applyAction(state, candidate);
    }
    if (!result?.ok) break;
    state = result.state;
  }
  return { winner: null, steps: MAX_STEPS, states };
}

mkdirSync(outDir, { recursive: true });
// カード埋め込み用（ai/cardSlots.ts）: 行ごとに見えているカードの語彙番号（1 始まり、0 は空き）を shard-<k>.ids（uint16、CARD_SLOT_COUNT 個）に書く。
const cardVocab = [...new Set(allCardsCatalog.cards.map((c) => c.id))].sort();
const vocabIndex = new Map(cardVocab.map((id, i) => [id, i + 1]));
const indexOf = (id: string) => vocabIndex.get(id) ?? 0;
const featuresJson = JSON.stringify({ version: FEATURE_VERSION, columns: ["label", "game", "turn", ...FEATURE_NAMES], cardZones: CARD_ZONES, cardVocab, actionTypes: ACTION_TYPES, actionExtra: ACTION_EXTRA_COLUMNS, ...(boardOut ? { board: BOARD_SCHEMA } : {}) }, null, 1);
writeFileSync(join(outDir, "features.json"), featuresJson);
const deepObservers: ((before: GameState, playerId: PlayerId, candidates: DeepPlanCandidate[], chosen: number) => void)[] = [];
const binFd = openSync(join(outDir, `shard-${shard}.f32`), "w");
const idsFd = openSync(join(outDir, `shard-${shard}.ids`), "w");
const boardRows = boardOut ? openBoardRows(outDir, shard) : null;
const metaFd = openSync(join(outDir, `shard-${shard}.jsonl`), "w");
const width = 3 + FEATURE_DIM;
const polWidth = 5 + ACTION_FEATURE_DIM + FEATURE_DIM;
const polIdsWidth = CARD_SLOT_COUNT + 2;
const polFd = policyOut ? openSync(join(outDir, `shard-${shard}.pol2.f32`), "w") : -1;
const polIdsFd = policyOut ? openSync(join(outDir, `shard-${shard}.pol2.ids`), "w") : -1;
let polGroup = 0, polRows = 0;
/** 今の試合の読みの決定（試合が終わってから書く）。 */
let pending: { f: Float32Array; ids: Uint16Array }[] = [];
let currentGame = 0;
/** 決定を間引く乱数（試合の乱数とは別。指し手には影響しない）。 */
const polRand = rng(seed0 * 7_919 + shard + 17);
if (policyOut) {
  const observer = (before: GameState, playerId: PlayerId, candidates: { action: import("../src/types/actions").GameAction; after: GameState; score: number }[], chosen: number) => {
    if (policyRate < 1 && polRand() >= policyRate) return;
    const group = polGroup++;
    const row = (state: GameState, score: number, pick: number, act: Float32Array | null, actor: string, target: string) => {
      const f = new Float32Array(polWidth);
      f[0] = group;
      f[1] = currentGame;
      f[2] = state.turn;
      f[3] = score;
      f[4] = pick;
      if (act) f.set(act, 5);
      f.set(encodeState(state, playerId), 5 + ACTION_FEATURE_DIM);
      const ids = new Uint16Array(polIdsWidth);
      ids.set(encodeCardSlots(state, playerId, indexOf), 0);
      ids[CARD_SLOT_COUNT] = actor ? indexOf(actor) : 0;
      ids[CARD_SLOT_COUNT + 1] = target ? indexOf(target) : 0;
      pending.push({ f, ids });
    };
    row(before, 0, -1, null, "", "");
    for (let c = 0; c < candidates.length; c++) {
      const { action, after, score } = candidates[c]!;
      const enc = encodeAction(before, action, playerId);
      row(after, score, c === chosen ? 1 : 0, enc.features, enc.actorCardId, enc.targetCardId);
    }
  };
  if (policySource === "turn") setTurnPlanObserver(observer);
  else deepObservers.push(observer);
}

// 蒸留（--distill-out）: 読みの筋の盤面に、筋の先の勝つ確率をつけて書く。
type DistillRow = { f: Float32Array; ids: Uint16Array; board: BoardTokens | null };
const distill = distillOut
  ? (["after", "own-end"] as const).map((kind) => {
      const dir = join(distillOut, kind);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "features.json"), featuresJson);
      return { kind, fd: openSync(join(dir, `shard-${shard}.f32`), "w"), idsFd: openSync(join(dir, `shard-${shard}.ids`), "w"), board: (boardOut ? openBoardRows(dir, shard) : null) as BoardRowWriter | null, pending: [] as DistillRow[], rows: 0 };
    })
  : [];
if (distillOut) {
  const net = createValueNet(VALUE_NET_V2);
  const winProb = (end: GameState, playerId: PlayerId) =>
    end.winner ? (end.winner === playerId ? 1 : 0) : 1 / (1 + Math.exp(-net.evaluate(end, playerId) / 5_000));
  const push = (k: number, state: GameState, playerId: PlayerId, label: number) => {
    const f = new Float32Array(width);
    f[0] = label;
    f[1] = currentGame;
    f[2] = state.turn;
    f.set(encodeState(state, playerId), 3);
    distill[k]!.pending.push({ f, ids: encodeCardSlots(state, playerId, indexOf), board: boardOut ? encodeBoardTokens(state, playerId, indexOf) : null });
  };
  deepObservers.push((_before: GameState, playerId: PlayerId, candidates: DeepPlanCandidate[]) => {
    for (const c of candidates) {
      if (!c.samples?.length) continue;
      const probs = c.samples.map((x) => winProb(x.end, playerId));
      if (!c.after.winner) push(0, c.after, playerId, probs.reduce((a, b) => a + b, 0) / probs.length);
      c.samples.forEach((x, k) => {
        if (x.ownEnd && !x.ownEnd.winner) push(1, x.ownEnd, playerId, probs[k]!);
      });
    }
  });
}
if (deepObservers.length > 0) setDeepPlanObserver((...a) => deepObservers.forEach((o) => o(...a)));

const started = performance.now();
let played = 0, decided = 0, rows = 0;
for (let g = 0; g < games; g++) {
  if (only !== null ? g !== only : g % shards !== shard) continue;
  const rand = rng(seed0 * 1_000_003 + g);
  const d1 = deckPool.pick(rand);
  const d2 = deckPool.pick(rand);
  let pick = rand() * mixTotal;
  const m = mix.find((x) => (pick -= x.w) < 0) ?? mix[mix.length - 1]!;
  // どちらの席が強い側になるかも散らす。
  const swap = rand() < 0.5;
  const levels: Record<PlayerId, CpuLevel> = { player1: swap ? m.b : m.a, player2: swap ? m.a : m.b };
  const t = performance.now();
  currentGame = g;
  pending = [];
  for (const d of distill) d.pending = [];
  let r: Result;
  try {
    r = play(seed0 + g, d1, d2, levels, rand);
  } catch (e) {
    // エンジンの例外で 1 試合落ちても、そのシャードの残りは続ける（再現は --only g）。
    writeSync(metaFd, JSON.stringify({ game: g, d1, d2, lv1: levels.player1, lv2: levels.player2, winner: null, error: String(e).slice(0, 300) }) + "\n");
    console.error(`game ${g} failed: ${String(e)}`);
    played++;
    continue;
  }
  played++;
  const meta = { game: g, d1, d2, lv1: levels.player1, lv2: levels.player2, winner: r.winner, steps: r.steps, turn: r.states.at(-1)?.turn ?? 0, ms: Math.round(performance.now() - t) };
  writeSync(metaFd, JSON.stringify(meta) + "\n");
  // 決着しなかった試合（同じ局面を繰り返して手数の上限に届いたものが多い）の決定は、似た決定ばかりになるので書かない。
  if (policyOut && pending.length > 0 && r.winner) {
    const fb = new Float32Array(pending.length * polWidth);
    const ib = new Uint16Array(pending.length * polIdsWidth);
    pending.forEach((p, i) => {
      fb.set(p.f, i * polWidth);
      ib.set(p.ids, i * polIdsWidth);
    });
    writeSync(polFd, new Uint8Array(fb.buffer));
    writeSync(polIdsFd, new Uint8Array(ib.buffer));
    polRows += pending.length;
    pending = [];
  }
  // 蒸留の行も、決着した試合のものだけ書く（決着しなかった試合は同じ局面の繰り返しが多い）。
  if (r.winner) {
    for (const d of distill) {
      if (d.pending.length === 0) continue;
      const fb = new Float32Array(d.pending.length * width);
      const ib = new Uint16Array(d.pending.length * CARD_SLOT_COUNT);
      d.pending.forEach((p, i) => {
        fb.set(p.f, i * width);
        ib.set(p.ids, i * CARD_SLOT_COUNT);
      });
      writeSync(d.fd, new Uint8Array(fb.buffer));
      writeSync(d.idsFd, new Uint8Array(ib.buffer));
      d.board?.write(d.pending.map((p) => p.board!));
      d.rows += d.pending.length;
      d.pending = [];
    }
  }
  if (!r.winner || r.states.length === 0) continue;
  decided++;
  const n = Math.min(positions, r.states.length);
  const chosen = new Set<number>();
  while (chosen.size < n) chosen.add(Math.floor(rand() * r.states.length));
  const buf = new Float32Array(n * 2 * width);
  const ids = new Uint16Array(n * 2 * CARD_SLOT_COUNT);
  const board: BoardTokens[] = [];
  let o = 0;
  let io = 0;
  for (const i of [...chosen].sort((a, b) => a - b)) {
    const s = r.states[i]!;
    for (const pid of ["player1", "player2"] as const) {
      buf[o] = r.winner === pid ? 1 : 0;
      buf[o + 1] = g;
      buf[o + 2] = s.turn;
      buf.set(encodeState(s, pid), o + 3);
      ids.set(encodeCardSlots(s, pid, indexOf), io);
      if (boardOut) board.push(encodeBoardTokens(s, pid, indexOf));
      o += width;
      io += CARD_SLOT_COUNT;
      rows++;
    }
  }
  writeSync(binFd, new Uint8Array(buf.buffer));
  writeSync(idsFd, new Uint8Array(ids.buffer));
  boardRows?.write(board);
  if (process.argv.includes("--verbose")) console.log(JSON.stringify(meta));
}
closeSync(binFd);
closeSync(idsFd);
boardRows?.close();
closeSync(metaFd);
if (policyOut) {
  closeSync(polFd);
  closeSync(polIdsFd);
}
for (const d of distill) {
  closeSync(d.fd);
  closeSync(d.idsFd);
  d.board?.close();
}
const sec = (performance.now() - started) / 1000;
console.log(JSON.stringify({ shard, played, decided, rows, width, ...(policyOut ? { polGroups: polGroup, polRows, polWidth } : {}), ...(distillOut ? { distillRows: Object.fromEntries(distill.map((d) => [d.kind, d.rows])) } : {}), sec: Math.round(sec), secPerGame: +(sec / Math.max(1, played)).toFixed(2) }));
