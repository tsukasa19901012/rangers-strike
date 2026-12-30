/**
 * 同じユニットを、同じ盤面・同じ番で、いろいろな出し方（効果のラッシュ・モーフ・置き換え）で出すための道具。
 * rushReactionsEveryRouteAllCards.test.ts（反応するカード）と handRushOnlyAllCards.test.ts（「手札からラッシュしたとき」）で使う。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { DEFS, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import { beginKamenRideMorphChoice } from "../keywords/activeMorph";
import { openMorphReactionWindow } from "../keywords/morphReaction";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";

const REAL = /^(RS|RK|RM|XG\d|XP|SR|PR|SX|PK|SK|BK)-/;
export const cards = Object.values(DEFS).filter((d) => REAL.test(d.id));
export const text = (d: CardDefinition) => String(d.text ?? "").normalize("NFKC");
const allFeatures = [...new Set(cards.flatMap((d) => d.features ?? []))].filter((f) => !/メカ|ロボ|車両|ビークル/.test(f));
const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";

export type Variant = Partial<CardDefinition> & { text?: string };
export const VARIANTS: Record<string, Variant> = {
  "S・DA": { size: "S", category: "DA", powerCost: 1 },
  "S・WB（ウイング）": { size: "S", category: "WB", powerCost: 1, text: "※ウイング" },
  "S・必要パワー「＋」": { size: "S", category: "OT", powerCost: "1+" as never },
  "M・DA": { size: "M", category: "DA", powerCost: 1 },
  "L・メカ": { size: "L", category: "WB", powerCost: 1, features: ["メカ", "激気"], name: "ゴセイ" },
};
export type Side = "own" | "foe";
export type Zone = "rush" | "battle" | "power" | "hand" | "command" | "operation";
export type Route = "基準" | "モーフ・ラッシュエリア" | "モーフ・バトルエリア" | "置き換え・ラッシュエリア" | "置き換え・バトルエリア";
export const ROUTES: Route[] = ["モーフ・ラッシュエリア", "モーフ・バトルエリア", "置き換え・ラッシュエリア", "置き換え・バトルエリア"];
/** 出すユニットの持ち主の番か、相手の番か。ターンプレイヤーはいつも player1。 */
export type When = { ownTurn: boolean; phase: "rush" | "battle" };
export const WHENS: When[] = [true, false].flatMap((ownTurn) => (["rush", "battle"] as const).map((phase) => ({ ownTurn, phase })));
const TURN: PlayerId = "player1";
const E = "TST-UNIT-0:E";
const M = "SWAP:m";
const MA_OP = cards.find((d) => d.type === "operation" && d.category === "MA")!.id;
const CATEGORIES = ["WB", "MA", "OT", "ET", "DA"] as const;

export type Entering = { id: string; variant: Variant };
export type Watcher = { id: string; side: Side; zone: Zone; held: boolean };
export function board(u: Entering, when: When, route: Route, w?: Watcher, moreHand: string[] = []): { s: GameState; X: PlayerId; uid: string } {
  const X: PlayerId = when.ownTurn ? "player1" : "player2";
  const Y: PlayerId = when.ownTurn ? "player2" : "player1";
  const side = (k: string): Partial<PlayerState> & Record<Zone, CardInstance[]> => ({
    operation: [], battle: [], rush: [],
    hand: [inst("DA-S", `${k}h1`), inst("DA-S", `${k}h2`), inst("TST-UNIT-0", `${k}h3`)],
    power: Array.from({ length: 9 }, (_, i) => ({ ...inst("TST-OP-ET", `${k}p${i}`), faceDown: false })),
    command: [released("TST-OP-ET", `${k}c1`), released("RS-374", `${k}c2`), released("RS-035", `${k}c3`), released(MA_OP, `${k}c4`)],
    deck: Array.from({ length: 10 }, (_, i) => inst(i % 2 ? "TST-UNIT-0" : "TST-OP-ET", `${k}d${i}`)),
    discard: [],
    hasChargedThisTurn: true,
  });
  const own = side("x");
  const foe = side("y");
  foe.rush.push(inst("TST-UNIT-0", "E"));
  // 5カテゴリの「忍者」（RM-007 世界忍者戦）。敵軍より多いユニット（RS-490【予言】）。
  own.rush.push(...CATEGORIES.map((c) => inst(`NINJA-${c}`, "n")));
  const entering = { ...inst(u.id, "u"), faceDown: false };
  own.power[0] = entering;
  own[route.endsWith("バトルエリア") ? "battle" : "rush"].push(inst("SWAP", "m"));
  if (w) {
    const zone = (w.side === "own" ? own : foe)[w.zone];
    const card = inst(w.id, "w");
    zone.push(w.zone === "power" ? { ...card, faceDown: false } : w.zone === "command" ? released(w.id, "w") : w.held ? { ...card, commandHeld: true } : card);
  }
  own.hand.push(...moreHand.map((id, i) => inst(id, `more${i}`)));
  const s = specState([], { phase: when.phase, activePlayer: TURN, [X]: own, [Y]: foe } as never);
  const base = DEFS["TST-UNIT-0"]!;
  const real = DEFS[u.id];
  const features = u.variant.features ?? real?.features ?? allFeatures;
  const def = { ...base, ...real, bp: real?.bp ?? 6500, ...u.variant, id: u.id, name: u.variant.name ?? real?.name ?? "出すユニット", features, text: `${real?.text ?? u.variant.text ?? ""}【アタックライド】` } as CardDefinition;
  const definitions: Record<string, CardDefinition> = {
    ...s.definitions,
    "TST-UNIT-0": { ...base, powerCost: 1 } as CardDefinition,
    SWAP: { ...base, id: "SWAP", name: "置き換えるユニット", features, bp: 1000, size: "S", text: MORPH } as CardDefinition,
    "DA-S": { ...base, id: "DA-S", name: "DA S", category: "DA", size: "S", powerCost: 1, bp: 1000 } as CardDefinition,
    ...Object.fromEntries(CATEGORIES.map((c) => [`NINJA-${c}`, { ...base, id: `NINJA-${c}`, name: `忍者${c}`, category: c, features: ["忍者"], size: "S", bp: 1000 } as CardDefinition])),
    [u.id]: def,
  };
  return { s: { ...s, turn: 6, definitions }, X, uid: entering.instanceId };
}

const isPrompt = (k: string, v: unknown) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null && !(Array.isArray(v) && v.length === 0);
/** 進め方を変える（pick。undefined なら既定）／操作ごとに前後の盤面を見る（after。出した直後は action なし）。 */
export type RouteProbe = {
  pick?: (s: GameState, legal: GameAction[]) => GameAction | undefined;
  after?: (before: GameState, after: GameState, action?: GameAction) => void;
};
/** 出して、開いた選択・窓を見送りながら最後まで進める。選択を開いたカードと、ログに出たカードを「反応した」とする。 */
export function enter(u: Entering, when: When, route: Route, w?: Watcher, use = false, moreHand: string[] = [], probe: RouteProbe = {}): { fired: Set<string>; error?: string; at?: string; end?: string } {
  const { s: start, X, uid } = board(u, when, route, w, moreHand);
  const fired = new Set<string>();
  const fail = (error: string) => ({ fired, error });
  let s: GameState;
  if (route === "基準") {
    const p = start.players[X];
    const morph = p.rush.find((c) => c.instanceId === M)!;
    const placed: GameState = {
      ...start,
      players: { ...start.players, [X]: { ...p, power: [{ ...morph, faceDown: false }, ...p.power.slice(1)], rush: p.rush.map((c) => (c.instanceId === M ? { instanceId: uid, cardId: u.id } : c)) } },
    };
    const r = finalizeEffectRush(placed, X, [uid], TURN);
    s = { ...r.state, log: [...r.state.log, ...r.logs] };
  } else {
    const opened = route.startsWith("モーフ")
      ? openMorphReactionWindow(start, X === "player1" ? "player2" : "player1", E, TURN)
      : beginKamenRideMorphChoice(start, X, M, "SWAP", "test", TURN);
    const action = opened && getLegalActions(opened).find((a) => a.type === "resolve_effect_choice" && a.instanceId === uid);
    if (!opened || !action) return fail("置き換えられない");
    const r = applyAction(opened, action);
    if (!r.ok) return fail(r.error);
    s = r.state;
  }
  probe.after?.(start, s);
  for (let i = 0; Object.entries(s).some(([k, v]) => isPrompt(k, v)); i++) {
    if (i >= 60) return fail("終わらない");
    const choice = s.pendingEffectChoice;
    if (choice && choice.effectId !== "morph_replacement") fired.add(choice.sourceCardId);
    if (s.pendingRush?.rushedInstanceId === uid) fired.add("カウンター");
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/cancel/.test(a.type));
    const skip = legal.find((a) => /^(skip|pass|decline)/.test(a.type));
    // use: 見たいカードの効果とカウンターは使う（選ぶものは先頭）。ほかは見送る。
    const using = use && (s.pendingCommandPayment || s.pendingRush?.rushedInstanceId === uid || (choice && (choice.sourceCardId === (w?.id ?? u.id) || choice.kind === "simultaneous_order")));
    const action = probe.pick?.(s, legal) ?? (using ? legal.find((a) => a !== skip) : undefined) ?? skip ?? legal[0];
    if (!action) return fail(`止まる ${choice?.effectId}`);
    const r = applyAction(s, action);
    if (!r.ok) return fail(`${action.type}: ${r.error}`);
    probe.after?.(s, r.state, action);
    s = r.state;
  }
  // 置き換えの行には出たユニット自身のカードが書かれるので、反応に数えない。
  for (const line of s.log.slice(start.log.length).filter((l) => !/\|(morph_swap|kamen_ride_morph)\|/.test(String(l)))) for (const m of String(line).matchAll(/(?:^|[|:,])([A-Z]+\d*-\d{3})(?=$|[|:,~])/g)) fired.add(m[1]!);
  const zone = (["rush", "battle", "hand", "power", "command", "discard", "deck"] as const).find((z) => s.players[X][z].some((c) => c.instanceId === uid));
  const end = (["player1", "player2"] as const).map((pid) => {
    const p = s.players[pid];
    return `場${p.rush.length + p.battle.length} 手${p.hand.length} パ${p.power.length}（ウラ${p.power.filter((c) => c.faceDown).length}） コ${p.command.length}（ホ${p.command.filter((c) => c.commandHeld).length}） 捨${p.discard.length} 山${p.deck.length}`;
  });
  return { fired, at: zone === "rush" || zone === "battle" ? "場" : zone, end: end.join(" / ") };
}

