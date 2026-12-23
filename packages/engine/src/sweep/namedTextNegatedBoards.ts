/**
 * RS-497 冥獣人ニンジャキリカゲ【変身の妨害】× 効果名を持つテキスト の網羅テストの盤面（sweep/namedTextNegatedAllCards*.test.ts）。
 *
 * 2026-12-23 報告 ?s=4cQ5YaQJ: キリカゲがバトルエリアにいるのに、XG7-047 タカキリーター【カマキリソード】の BP+5000 が付いた。カード ID を直接見る
 * 処理が無効の判定（rules/namedTextLive.ts）を通っていなかった。
 *
 * 【】のテキストだけを持つ対象のユニット（※は無効にならないので、※等のテキストも持つカードは入れない）を、
 *   A: そのまま
 *   B: 同じ数字・特徴・カテゴリで本文の無いユニットに置き換えて
 * 同じ盤面・同じ手順で並べて進め、キリカゲがバトルエリアにいる間は、合法手・BP・SP・置き場・開いた選択が同じになることを確かめる。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { getLegalActions } from "../core/legalActions";
import { legend3EffectiveSp } from "../rules/legend3/fieldEffects";
import { enrichBoard, mk } from "./effectBoard";
import { all, buildRushBoard, real } from "./rushBoard";

const HINDRANCE = "RS-497";
const TWIN = "SPEC-TW-";
const text = (d: CardDefinition): string => (d.text ?? "").normalize("NFKC").trim();
const featuresOf = (d: CardDefinition): string[] => (d as { features?: string[] }).features ?? [];

/** 【変身の妨害】を受け、本文が【】のテキストだけのユニット。 */
export const HINDERED: CardDefinition[] = all.filter(
  (d) =>
    real(d) &&
    d.type === "unit" &&
    d.size === "S" &&
    ![d.category].flat().includes("DA") &&
    featuresOf(d).some((f) => f === "男" || f === "女") &&
    text(d).startsWith("【") &&
    !text(d).includes("※"),
);

/** 本文に名前・特徴が出てくるカード（コンビネーションの相手等）。 */
function partnersOf(d: CardDefinition): CardDefinition[] {
  const names = [...new Set([...text(d).matchAll(/「([^」]+)」/g)].map((m) => m[1]!))];
  const out = names.flatMap((name) => {
    const others = all.filter((x) => real(x) && x.id !== d.id && x.id !== HINDRANCE);
    const named = others.filter((x) => x.name.normalize("NFKC") === name).slice(0, 2);
    const featured = others.filter((x) => x.type === "unit" && featuresOf(x).includes(name)).slice(0, 2);
    return [...named, ...featured];
  });
  return [...new Map(out.map((x) => [x.id, x])).values()].slice(0, 5);
}

function boardOf(d: CardDefinition, turn: PlayerId, phase: GameState["phase"], hindrance: PlayerId): GameState {
  const base = enrichBoard({ ...buildRushBoard(d, { commands: "operation", extraPower: 3 }), activePlayer: turn, phase, log: [] }, "variety");
  const { player1: p1, player2: p2 } = base.players;
  const partners = partnersOf(d);
  const units = partners.filter((x) => x.type !== "operation");
  const operations = partners.filter((x) => x.type === "operation");
  const kirikage = (pid: PlayerId): CardInstance[] => (pid === hindrance ? [mk(HINDRANCE)] : []);
  const others = (cards: CardInstance[]) => cards.filter((c) => c.cardId !== d.id);
  return {
    ...base,
    players: {
      player1: {
        ...p1,
        hand: [...others(p1.hand), ...partners.map((x) => mk(x.id))].slice(0, 6),
        rush: [...p1.rush, mk(d.id), ...units.slice(0, 2).map((x) => mk(x.id))],
        battle: [...kirikage("player1"), ...units.slice(0, 1).map((x) => mk(x.id)), mk(d.id)],
        operation: operations.slice(0, 1).map((x) => mk(x.id)),
        discard: [...others(p1.discard), ...partners.map((x) => mk(x.id))],
      },
      player2: { ...p2, battle: [...kirikage("player2"), ...p2.battle], rush: [...p2.rush, ...units.slice(0, 1).map((x) => mk(x.id))] },
    },
  };
}

/** d のカードをすべて、本文の無い同じ数字のユニットに置き換えた盤面（instanceId はそのまま）。 */
function twinOf(s: GameState, d: CardDefinition): GameState {
  const id = `${TWIN}${d.id}`;
  const swap = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(swap)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "cardId" && x === d.id ? id : swap(x)]))
        : v;
  const plain = { ...d, id, text: "", rawText: "", effects: [], unnamedRules: undefined, keywords: undefined } as unknown as CardDefinition;
  return { ...s, players: swap(s.players) as GameState["players"], definitions: { ...s.definitions, [id]: plain } };
}

const PLAYERS = ["player1", "player2"] as const;
const ZONES = ["hand", "deck", "battle", "rush", "power", "command", "discard", "operation"] as const;

/** 比べるもの: 置き場・向き・BP・SP・開いている選択。 */
function look(s: GameState): Record<string, string> {
  const out: Record<string, string> = { winner: String(s.winner ?? ""), phase: s.phase, choice: s.pendingEffectChoice?.effectId ?? "" };
  for (const pid of PLAYERS) {
    for (const zone of ZONES) out[`${pid}.${zone}`] = s.players[pid][zone].map((c) => `${c.instanceId}${c.commandHeld ? "H" : ""}${c.faceDown ? "D" : ""}`).join(",");
    for (const zone of ["battle", "rush"] as const) {
      out[`${pid}.${zone} の BP/SP`] = s.players[pid][zone].map((c) => `${effectiveBp(s, pid, c)}/${legend3EffectiveSp(s, pid, c)}`).join(",");
    }
  }
  return out;
}

const actionsOf = (s: GameState) => new Map<string, GameAction>(getLegalActions(s).map((a) => [JSON.stringify(a).replaceAll(TWIN, ""), a]));
const hindered = (s: GameState) => PLAYERS.some((pid) => s.players[pid].battle.some((c) => c.cardId === HINDRANCE));

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** d とその本文の無い写しを同じ手順で進め、最初に違ったところを返す（違わなければ null）。 */
export function hindranceDifference(d: CardDefinition, turn: PlayerId, phase: GameState["phase"], hindrance: PlayerId, seed = 1, steps = 14): string | null {
  const next = rng(seed * 7919 + [...d.id].reduce((n, c) => n * 31 + c.charCodeAt(0), 7));
  let a = boardOf(d, turn, phase, hindrance);
  let b = twinOf(a, d);
  let last = "最初の盤面";
  for (let step = 0; step < steps && hindered(a) && hindered(b) && !a.winner && !b.winner; step++) {
    const la = look(a);
    const lb = look(b);
    const key = Object.keys(la).find((k) => la[k] !== lb[k]);
    if (key) return `${last} → ${key}: ${la[key]} ／ 本文なし ${lb[key]}`;
    const aa = actionsOf(a);
    const ab = actionsOf(b);
    const extra = [...aa.keys()].find((k) => !ab.has(k)) ?? [...ab.keys()].find((k) => !aa.has(k));
    if (extra) return `${last} → 合法手: ${extra}`;
    const keys = [...aa.keys()];
    if (keys.length === 0) return null;
    const mine = keys.filter((k) => k.includes(`"${d.id}~`));
    const moves = keys.filter((k) => !/"type":"(end_phase|end_turn|surrender)/.test(k));
    const pool = mine.length > 0 && next() < 0.7 ? mine : moves.length > 0 && next() < 0.9 ? moves : keys;
    const pick = pool[Math.floor(next() * pool.length)]!;
    const ra = applyAction(a, aa.get(pick)!);
    const rb = applyAction(b, ab.get(pick)!);
    if (ra.ok !== rb.ok) return `${last} → 結果: ${pick}`;
    if (!ra.ok || !rb.ok) return null;
    a = ra.state;
    b = rb.state;
    last = pick;
  }
  return null;
}

/** HINDERED を of 等分した part 番目を確かめ、違いのあったカードを返す。 */
export function hindranceProblems(part: number, of: number): string[] {
  const cases: Array<[PlayerId, GameState["phase"], PlayerId]> = [
    ["player1", "battle", "player2"],
    ["player1", "rush", "player2"],
    ["player2", "battle", "player2"],
  ];
  return HINDERED.filter((_, i) => i % of === part).flatMap((d) => {
    for (const [turn, phase, hindrance] of cases) {
      const diff = hindranceDifference(d, turn, phase, hindrance);
      if (diff) return [`${d.id} ${d.name}（${turn} の ${phase}）: ${diff}`];
    }
    return [];
  });
}
