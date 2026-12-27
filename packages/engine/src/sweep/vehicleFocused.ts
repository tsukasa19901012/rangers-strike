/**
 * 「ユニット」を選ぶ効果でビークルを選べない — カードごとに組んだ盤面からのランダムな進行（R-TGT-01）。
 * 2026-12-14、ユーザーの「ユニットを対象にする全効果に対してビークルを選ぶテストで確認できないか」から。
 * vehicleNotUnitAllCards（タイミングごとの決め打ち）で選択画面まで届かないカード（RC・ライド・「Xからコンビネーション」・
 * 敵軍ターン中・ホールド等の条件つき）のため、カード 1 枚ごとに、そのカードを手札・ラッシュエリア・バトルエリアに置き、
 * 本文に「」で出てくるカード・特徴のユニットを両軍に置き、両軍の場にビークルを置いた盤面から、両軍ランダムな合法手で
 * 数ターン進め、そのカードの効果の選択・使うときの対象にビークルが入らないかを見る。
 * 時間がかかるので 4 つのファイル（vehicleNotUnitFocused.partN.test.ts）に分け、npm run test:sim:vehicle（CI の engine-sim）で回す。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyAction, getLegalActions } from "../index";
import { getDefinition } from "../core/catalog";
import { DECK_LOOK_EFFECT_ID } from "../rules/deckLook";
import { enrichBoard, mk } from "./effectBoard";
import { all, buildRushBoard, real } from "./rushBoard";

const SEEDS = Number(process.env.VEHICLE_FOCUSED_SEEDS ?? 6);
const STEPS = Number(process.env.VEHICLE_FOCUSED_STEPS ?? 160);

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const norm = (x: string) => x.normalize("NFKC").replace(/\s/g, "");
const unitLike = (x: CardDefinition) => real(x) && (x.type === "unit" || x.type === "vehicle");

/** 本文に「」で出てくる名前・特徴のカード（ユニット・ビークル・オペレーション）。 */
function partnersOf(d: CardDefinition): CardDefinition[] {
  const names = [...new Set([...(d.text ?? "").normalize("NFKC").matchAll(/「([^」]+)」/g)].map((m) => m[1]!))];
  const out: CardDefinition[] = [];
  for (const n of names) {
    const exact = all.filter((x) => real(x) && x.id !== d.id && norm(x.name) === norm(n));
    const partial = exact.length ? [] : all.filter((x) => unitLike(x) && x.id !== d.id && norm(x.name).includes(norm(n)));
    const feature = all.filter((x) => x.type === "unit" && real(x) && x.id !== d.id && (x.features ?? []).includes(n));
    out.push(...exact.slice(0, 2), ...partial.slice(0, 1), ...feature.filter((x) => x.size === "S").slice(0, 2), ...feature.filter((x) => x.size !== "S").slice(0, 1));
  }
  return [...new Map(out.map((x) => [x.id, x])).values()].slice(0, 8);
}

const VEHICLES = ["RK-045", "RM-024"];
let seq = 0;
const inst = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}~F${seq++}`, cardId, ...extra });
const veh = (cardId: string, tag: string): CardInstance => mk(cardId, { instanceId: `${cardId}~V${tag}` });

/** そのカードを試す盤面。turn: ターンプレイヤー、phase: フェイズ。 */
function boardFor(d: CardDefinition, turn: PlayerId, phase: "rush" | "battle"): GameState | undefined {
  let b: GameState;
  try {
    b = buildRushBoard(d, { commands: "operation", extraPower: 3 });
  } catch {
    return undefined;
  }
  const partners = partnersOf(d);
  const pUnits = partners.filter((x) => x.type !== "operation");
  const pOps = partners.filter((x) => x.type === "operation");
  const s = enrichBoard({ ...b, activePlayer: turn, phase, log: [] }, "variety");
  const p1 = s.players.player1;
  const p2 = s.players.player2;
  const self = d.type === "operation" ? [] : [inst(d.id), inst(d.id, { commandHeld: true })];
  return {
    ...s,
    players: {
      player1: {
        ...p1,
        hand: [...p1.hand, inst(d.id), ...partners.map((x) => inst(x.id))],
        rush: [...p1.rush, self[0] ?? inst(VEHICLES[0]!), ...pUnits.map((x) => inst(x.id)), veh("RK-045", "ora"), veh("RM-024", "orb")],
        battle: [...p1.battle, ...(self[1] ? [self[1]] : []), ...pUnits.slice(0, 3).map((x) => inst(x.id)), veh("RK-045", "ob")],
        command: p1.command.slice(0, 4).concat(pOps.slice(0, 1).map((x) => inst(x.id, { commandHeld: false }))).slice(0, 5),
        deck: [...[d, ...partners].flatMap((x) => [inst(x.id), inst(x.id)]), ...p1.deck],
        discard: [...p1.discard, inst(d.id), ...partners.map((x) => inst(x.id))],
      },
      player2: {
        ...p2,
        hand: [...p2.hand, ...pUnits.slice(0, 2).map((x) => inst(x.id))],
        battle: [...p2.battle, veh("RK-045", "eb"), veh("RM-024", "ec"), ...pUnits.slice(0, 2).map((x) => inst(x.id))],
        rush: [...p2.rush, veh("RM-024", "er"), ...pUnits.slice(0, 2).map((x) => inst(x.id))],
      },
    },
  };
}

const TARGETING = /^(resolve_|play_counter|play_operation|initiate_command_payment|activate_)/;
const SKIP_KEYS = /^(commandInstanceIds|powerInstanceIds|paymentInstanceIds|sourceInstanceId|unitInstanceId|instanceId)$/;

function fieldVehicles(s: GameState): Map<string, string> {
  const out = new Map<string, string>();
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = s.players[pid];
    for (const c of [...p.battle, ...p.rush]) if (getDefinition(s.definitions, c.cardId)?.type === "vehicle") out.set(c.instanceId, c.cardId);
  }
  return out;
}

/** 手の発生源のカード id（効果の選択ならその効果のカード、使うカードなら手札・場のそのカード）。 */
function sourceOf(s: GameState, a: GameAction): string | undefined {
  if (a.type.startsWith("resolve_") && s.pendingEffectChoice) return s.pendingEffectChoice.sourceCardId;
  const x = a as { instanceId?: string; sourceInstanceId?: string; operationInstanceId?: string; counterInstanceId?: string };
  const id = x.sourceInstanceId ?? x.operationInstanceId ?? x.counterInstanceId ?? x.instanceId;
  if (!id) return undefined;
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = s.players[pid];
    const c = [...p.hand, ...p.battle, ...p.rush, ...p.command, ...p.operation].find((c) => c.instanceId === id);
    if (c) return c.cardId;
  }
  return undefined;
}

const namesIn = (id: string, s: GameState) =>
  new Set([...(getDefinition(s.definitions, id)?.text ?? "").normalize("NFKC").matchAll(/「([^」]+)」/g)].map((m) => norm(m[1]!)));
const mayPickVehicle = (id: string, s: GameState) => /ビークル/.test((getDefinition(s.definitions, id)?.text ?? "").normalize("NFKC"));

/** 既定の乱数では、いまの進み方でその選択まで届かないカード（届く乱数の番号から始める）。 */
const SEED_OFFSET: Record<string, number> = {
  "RK-308": 200,
  // 特徴「女」の相手役に蜂女（RK-177）が並び、ホールドを選ぶ窓が1体ごとに出るので、既定の乱数では戦闘での撃破まで進まない
  "XG5-075": 8,
};

function runFocused(d: CardDefinition, hits: Set<string>, covered: Set<string>) {
  // 届いたら、その選択の続き（2つ目の選択等）を見るため少し進めてから次のカードへ（全体の時間を抑える）
  let after = -1;
  for (const [turn, phase] of [
    ["player1", "rush"],
    ["player1", "battle"],
    ["player2", "battle"],
  ] as const) {
    const start = boardFor(d, turn, phase);
    if (!start) return;
    const offset = SEED_OFFSET[d.id] ?? 0;
    for (let seed = 1 + offset; seed <= SEEDS + offset; seed++) {
      const rng = mulberry32(seed * 7919 + d.id.length);
      let state = start;
      if (after === 0) return;
      for (let step = 0; step < STEPS && !state.winner && after !== 0; step++) {
        if (after > 0) after--;
        else if (covered.has(d.id)) after = 40;
        let actions: GameAction[];
        try {
          actions = getLegalActions(state);
        } catch {
          break;
        }
        if (actions.length === 0) break;
        if (state.pendingEffectChoice?.sourceCardId === d.id) covered.add(d.id);
        // 山札を見るだけの窓（rules/deckLook.ts）は閉じるだけなので、乱数も手数も使わずに閉じる（乱数の進み方を変えない）。
        if (state.pendingEffectChoice?.effectId === DECK_LOOK_EFFECT_ID) {
          const closed = applyAction(state, actions[0]!);
          if (!closed.ok) break;
          state = closed.state;
          step--;
          continue;
        }
        const vehicles = fieldVehicles(state);
        for (const a of actions) {
          if (!TARGETING.test(a.type)) continue;
          const src = sourceOf(state, a);
          if (!src || mayPickVehicle(src, state)) continue;
          const target = (a as { targetInstanceId?: string }).targetInstanceId;
          if (src === d.id && (a.type.startsWith("resolve_") || target)) covered.add(d.id);
          for (const [k, v] of Object.entries(a)) {
            if (SKIP_KEYS.test(k) && !(k === "instanceId" && a.type.startsWith("resolve_"))) continue;
            for (const id of Array.isArray(v) ? v : [v]) {
              // 本文に「名前」で出てくるビークル（XG2-074 クウガゴウラム「「クウガゴウラム」があれば…手札に戻す」）は選べる
              if (typeof id === "string" && vehicles.has(id) && !namesIn(src, state).has(norm(getDefinition(state.definitions, vehicles.get(id)!)?.name ?? "")))
                hits.add(`${src} ${getDefinition(state.definitions, src)?.name} (${a.type}${state.pendingEffectChoice ? `, ${state.pendingEffectChoice.effectId}` : ""}) → ${vehicles.get(id)}`);
            }
          }
        }
        // そのカード（または同じ名前のカード）の手を優先し、ターンを終える手は他に無いときだけ
        const mine = actions.filter((a) => sourceOf(state, a) === d.id);
        const moves = actions.filter((x) => !/^end_(phase|turn)$/.test(x.type));
        const pool = mine.length > 0 && rng() < 0.6 ? mine : moves.length > 0 && rng() < 0.9 ? moves : actions;
        let r;
        try {
          r = applyAction(state, pool[Math.floor(rng() * pool.length)]!);
        } catch {
          break;
        }
        if (!r.ok) break;
        state = r.state;
      }
    }
  }
}

/** 対象カード（vehicleTargets.ts）の part 番目（1 始まり）/ parts。届いたカードと見つかった手を返す。 */
export async function runFocusedPart(targets: CardDefinition[], part: number, parts: number) {
  const hits = new Set<string>();
  const covered = new Set<string>();
  const mine = targets.filter((_, i) => i % parts === part - 1);
  for (const d of mine) {
    // カード 1 枚ごとに処理を返す（vitest の onTaskUpdate の時間切れを避ける）
    await new Promise((resolve) => setImmediate(resolve));
    runFocused(d, hits, covered);
  }
  return { hits: [...hits].sort(), covered, count: mine.length };
}
