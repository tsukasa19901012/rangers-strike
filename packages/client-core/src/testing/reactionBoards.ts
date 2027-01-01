// Test-only: boards where the other side (player2) makes a move the person (player1) can answer with a counter from the hand.
// Each scene plays player2's moves through the engine up to the window, one scene per way a counter window opens.
import * as engine from "@rangers-strike/engine";
import type { CardInstance, GameAction, GameState } from "@rangers-strike/engine";

const { applyAction, createFullPromotedGame, getLegalActions } = engine;
export const REACTION_DEFINITIONS = createFullPromotedGame({ rng: () => 0.5 }).definitions;
const EMPTY = createFullPromotedGame({ rng: () => 0.5 });

/** Ids shaped like a real game's (対人戦 hides cards by that shape): the tag's letters become a number. */
const c = (cardId: string, tag: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}-${[...tag].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 1_000_003, 7)}`, cardId, ...extra });
const FILLER = ["RS-004", "RS-020", "RS-048", "RS-049", "RS-063", "RS-066", "RS-106", "RS-109", "RS-110", "RS-149", "RS-020", "RS-020"];
const power = (side: string, n = 10) => Array.from({ length: n }, (_, i) => c(FILLER[i % FILLER.length]!, `${side}p${i}`, { faceDown: false }));
const deck = (side: string) => FILLER.map((id, i) => c(id, `${side}d${i}`));
/** Released commands of every category, so any counter or rush can be paid. */
const commands = (side: string) => ["PR-004", "RS-163", "RS-324", "RK-101", "RS-020"].map((id, i) => c(id, `${side}c${i}`, { commandHeld: false }));

type Side = Partial<Record<"hand" | "rush" | "battle" | "command" | "power" | "deck" | "discard" | "operation", CardInstance[]>>;
export function reactionBoard(phase: GameState["phase"], me: Side, foe: Side, turn: "player1" | "player2" = "player2"): GameState {
  const state = structuredClone({ ...EMPTY, definitions: {} }) as GameState;
  const side = (key: "player1" | "player2", over: Side) => ({
    ...state.players[key],
    hand: [], rush: [], battle: [], discard: [], operation: [],
    command: commands(key), power: power(key), deck: deck(key),
    ...over,
  });
  return { ...state, definitions: REACTION_DEFINITIONS, phase, activePlayer: turn, turn: 6, log: [], pendingEffectChoice: undefined, players: { player1: side("player1", me), player2: side("player2", foe) } } as GameState;
}

/** Applies the first legal move `pick` accepts. */
function move(state: GameState, what: string, pick: (a: GameAction) => boolean): GameState {
  const legal = getLegalActions(state);
  const action = legal.find(pick);
  if (!action) throw new Error(`${what}: no such move (${legal.map((a) => a.type).join(", ")})`);
  const r = applyAction(state, action);
  if (!r.ok) throw new Error(`${what}: ${r.error}`);
  return r.state;
}
/** The side that made the move pays what it asks. */
function pay(state: GameState): GameState {
  const payer = state.pendingCommandPayment?.playerId;
  let next = state;
  while (payer && next.pendingCommandPayment?.playerId === payer) next = move(next, "pay", (a) => a.type === "resolve_command_payment");
  return next;
}
const has = (id: string) => (a: GameAction) => JSON.stringify(a).includes(`"${id}"`);
const use = (state: GameState, type: GameAction["type"], id: string) => pay(move(state, `${type} ${id}`, (a) => (a.type === type || a.type === "initiate_command_payment") && has(id)(a)));
const FOE = (cardId: string) => c(cardId, "foe");
const MINE = (cardId: string) => c(cardId, "mine");
const HAND = (...cards: string[]) => cards.map((cardId) => c(cardId, "hand"));

/** player2 rushes a unit. */
function rushed(hand: string[], unit = "RK-104", me: Side = { rush: [MINE("RS-163")] }): GameState {
  return use(reactionBoard("rush", { hand: HAND(...hand), ...me }, { hand: [FOE(unit)] }), "rush", FOE(unit).instanceId);
}
/** player2's unit enters the battle area and attacks player1's. */
function attacked(hand: string[], defender = "RS-163", attacker = "PR-008", me: Side = {}): GameState {
  const [a, d] = [FOE(attacker), MINE(defender)];
  const entered = use(reactionBoard("battle", { hand: HAND(...hand), battle: [d], ...me }, { rush: [a] }), "move_to_battle", a.instanceId);
  return move(entered, `attack ${d.instanceId}`, (x) => x.type === "battle" && x.attackerInstanceId === a.instanceId && x.defenderInstanceId === d.instanceId);
}
/** PR-008 has SP1 while player1 holds two OT commands. */
const OT_COMMANDS = ["RS-020", "RS-251", "PR-004", "RS-163", "RS-324"].map((cardId, i) => c(cardId, `ot${i}`, { commandHeld: false }));
function struck(hand: string[]): GameState {
  const a = FOE("PR-008");
  const entered = use(reactionBoard("battle", { hand: HAND(...hand), command: OT_COMMANDS }, { rush: [a] }), "move_to_battle", a.instanceId);
  return move(entered, "strike", (x) => x.type === "strike" && has(a.instanceId)(x));
}
function operationUsed(hand: string[]): GameState {
  return use(reactionBoard("rush", { hand: HAND(...hand), battle: [MINE("RS-163")] }, { hand: [FOE("RS-007")], rush: [FOE("PR-008")] }), "play_operation", FOE("RS-007").instanceId);
}
const battleStarted = (hand: string[]) => move(reactionBoard("rush", { hand: HAND(...hand) }, { rush: [FOE("PR-008")] }), "end rush", (a) => a.type === "end_phase");
/** player1 rushes on their own turn, player2 answers with RK-012, and player1's 第三の眼 can stop it. */
function counterUsed(): GameState {
  const unit = MINE("RK-104");
  const rush = use(reactionBoard("rush", { hand: [unit, ...HAND("RS-413", "RS-092")], operation: [c("RK-011", "eye")] }, { hand: [FOE("RK-012")] }, "player1"), "rush", unit.instanceId);
  return use(rush, "play_counter", FOE("RK-012").instanceId);
}

/** player2's rush lets player1's unit morph, and player1's counters can answer the unit that came in by it. */
function morphed(hand: string[]): GameState {
  let s = rushed(hand, "RK-104", { rush: [MINE("XG2-043")], power: [c("XG2-043", "form", { faceDown: false }), ...power("player1")] });
  s = move(s, "morph", (a) => a.type === "resolve_effect_choice" && a.instanceId === c("XG2-043", "form").instanceId);
  return s;
}

export type ReactionScene = {
  /** The state with the person's window open. */
  board: () => GameState;
  /** What the window's question starts with. */
  title: string;
  /** The cards the window shows to look at, with their captions. */
  cards: Array<[string, string]>;
};

/** One scene per way a counter window opens on player1. */
export const REACTION_SCENES: Record<string, ReactionScene> = {
  "ラッシュされたとき": { board: () => rushed(["RK-012", "RS-247"]), title: "相手が「仮面ライダークウガTF」をラッシュした: 反応するか選ぶ", cards: [["RK-104", "ラッシュ"]] },
  "モーフで出たとき": { board: () => morphed(["RK-012", "RS-247"]), title: "自分の「仮面ライダーW・CJ」がモーフで出た: 反応するか選ぶ", cards: [["XG2-043", "モーフ"]] },
  "アタックされたとき": {
    board: () => attacked(["PR-012", "RK-172"], "RS-163", "PR-008", { rush: [MINE("RS-161")] }),
    title: "相手の「バイオハンター・シルバ」が自分の「ガオブラック」にアタックした: 反応するか選ぶ",
    cards: [["PR-008", "攻撃側"], ["RS-163", "防御側"]],
  },
  "ストライクされたとき": { board: () => struck(["RS-184", "RS-432"]), title: "相手の「バイオハンター・シルバ」がストライクした（ダメージ1）: 反応するか選ぶ", cards: [["PR-008", "ストライク"]] },
  "撃破されるとき（バトル）": {
    board: () => attacked(["RS-027", "XG3-055"], "RS-161", "RK-104"),
    title: "相手の「仮面ライダークウガTF」とのバトルで自分の「ガオイエロー」が撃破される: 反応するか選ぶ",
    cards: [["RS-161", "撃破"], ["RK-104", "バトル相手"]],
  },
  "怪人が撃破されたとき": { board: () => attacked(["RS-255"], "RK-096", "RK-104"), title: "自分の「ハサミジャガー」が撃破された: 反応するか選ぶ", cards: [["RK-096", "撃破"]] },
  "オペレーションを使われたとき": { board: () => operationUsed(["RK-251"]), title: "相手がオペレーション「ダイナマイトパワー」を使った: 「ゴルゴムの仕業」で無効にするか選ぶ", cards: [["RS-007", "使用"]] },
  "カウンターを使われたとき": { board: counterUsed, title: "相手がカウンター「宏のオルゴール時計」を使った: 「第三の眼」で無効にするなら、捨札にする手札を選ぶ（任意）", cards: [["RK-012", "使用"]] },
  "バトルフェイズ開始時": { board: () => battleStarted(["XG5-064"]), title: "相手のバトルフェイズが始まった: 「コンファインベント」を使うか選ぶ", cards: [] },
  "ストライクのダメージ（アカネタカ）": { board: () => struck(["RK-086"]), title: "ダメージ支払い（相手の「バイオハンター・シルバ」のストライク）: あと1枚を裏返す", cards: [] },
};

/** Every counter card (and RK-011, which answers counters): a board where its window opens. */
export const COUNTER_BOARDS: Record<string, () => GameState> = {
  "PR-012": () => attacked(["PR-012"], "RS-163", "PR-008", { rush: [MINE("RS-161")] }),
  "RK-004": () => attacked(["RK-004"]),
  "RK-008": () => attacked(["RK-008"]),
  "RK-009": () => attacked(["RK-009"]),
  "RK-011": counterUsed,
  "RK-012": () => rushed(["RK-012"]),
  "RK-015": () => attacked(["RK-015"], "RS-161", "RK-104"),
  "RK-085": () => attacked(["RK-085"], "PK-001"),
  "RK-086": () => struck(["RK-086"]),
  "RK-172": () => attacked(["RK-172"]),
  "RK-251": () => operationUsed(["RK-251"]),
  "RM-006": () => attacked(["RM-006"], "RS-161", "RK-104"),
  "RS-026": () => rushed(["RS-026"]),
  "RS-027": () => attacked(["RS-027"], "RS-161", "RK-104"),
  "RS-184": () => struck(["RS-184"]),
  "RS-247": () => rushed(["RS-247"]),
  "RS-255": () => attacked(["RS-255"], "RK-096", "RK-104"),
  "RS-432": () => struck(["RS-432"]),
  "XG2-061": () => attacked(["XG2-061"]),
  "XG3-055": () => attacked(["XG3-055"], "RS-161", "RK-104"),
  "XG4-021": () => attacked(["XG4-021"], "PR-002"),
  "XG5-064": () => battleStarted(["XG5-064"]),
  "XG5-083": () => attacked(["XG5-083"], "RS-161", "RK-104"),
  "XG7-027": () => rushed(["XG7-027"]),
};
