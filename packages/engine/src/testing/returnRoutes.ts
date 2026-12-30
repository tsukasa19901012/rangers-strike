/**
 * ユニットをバトルエリアからラッシュエリアに移すカードの、実際に戻すところまで進める盤面（sweep/returnToRushAllCards・
 * client-core のオンライン対戦のテストで使う）。戻るユニットは差し替えられる（「これが…戻るとき」の効果を持つカードを戻して確かめる）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import {
  act,
  attackUntilRegister,
  attackedInEnemyTurn,
  confirm,
  deckCards,
  enemyRushes,
  enter,
  inst,
  legal,
  ncAt,
  passEntry,
  pick,
  releasedCat,
  resolveAll,
  returnAll,
  rcAt,
  rushFromHand,
  sUnit,
  st,
  strike,
  powerCards,
} from "../cardSpec/XG1-041-060.helpers";
import { playCounter } from "../cardSpec/RS1-001-023.helpers";
import { toTurnEnd as toEnd } from "../cardSpec/RK5-085-105.helpers";
import type { CardInstance, GameState, PlayerId } from "../types/game";

/** 戻されるユニット（どの効果の条件も満たす、文面のない S ユニット）。 */
export const RETURNEE = sUnit("RET-UNIT", { bp: 2000, category: "WB", features: ["仮面ライダー", "獣", "女", "メカ"], text: "※スクラム（これの次に並ぶ自軍ユニットは、アタックされない）" } as Partial<CardDefinition>);
const OTHER = sUnit("RET-OTHER", { bp: 1000, category: "ET" } as Partial<CardDefinition>);
const EXTRA = [RETURNEE, OTHER];
const defs = (ids: string[]): CardDefinition[] => [...EXTRA, ...ids.filter((id) => !id.startsWith("RET-")).map((id) => getFullPlayableCardById(id)!)];

export type ReturnRoute = {
  name: string;
  /** 戻るユニットの持ち主。 */
  owner: PlayerId;
  /** unit（`カードID:u`）を戻したところまで進める（戻した効果の残りの選択は残る）。player1 が戻すカードを使う側。 */
  run: (unit: string) => GameState;
  /** 戻るユニットを差し替えられない（自分自身を戻す）。 */
  self?: string;
};

/** 出たときの処理（アタック・ストライクしない）を済ませて、sourceCardId の「ターンを終えるとき」の選択まで進める。 */
const toTurnEnd = (s: GameState, sourceCardId: string): GameState => toEnd(s.pendingBattleEntry ? passEntry(s) : s, sourceCardId);
const card = (id: string): CardInstance => inst(id.split(":")[0]!, id.split(":")[1]!);
const cid = (id: string) => id.split(":")[0]!;
/** 相手（player2）のバトルエリアに unit、ラッシュエリアにもう1体。 */
const enemyWith = (unit: string) => ({ battle: [card(unit)], rush: [inst("RET-OTHER", "o")], deck: deckCards(6, "e"), command: releasedCat("OT", 3, "eOT"), power: powerCards(3, "epw") });
const own = (unit: string, more: CardInstance[] = []) => ({ battle: [card(unit), ...more], deck: deckCards(6), command: releasedCat("OT", 3) });
/** 選択が続くあいだ unit を選び、unit がバトルエリアを離れたところで止める。 */
function until(s: GameState, owner: PlayerId, unit: string): GameState {
  let next = s;
  for (let i = 0; i < 12 && next.players[owner].battle.some((c) => c.instanceId === unit); i++) {
    const c = next.pendingEffectChoice;
    if (!c) break;
    const want = c.validInstanceIds.includes(unit) ? { type: "resolve_effect_choice" as const, playerId: c.playerId, instanceId: unit } : undefined;
    const ls = legal(next);
    const chosen = want && ls.some((a) => a.type === want.type && "instanceId" in a && a.instanceId === unit) ? want : (ls.find((a) => a.type === "confirm_effect_choice") ?? ls.find((a) => a.type === "resolve_effect_choice"));
    if (!chosen) break;
    next = act(next, chosen);
  }
  // 複数を選ぶ効果（RK-055 等）は、選んだあとに決める。
  if (next.players[owner].battle.some((c) => c.instanceId === unit) && legal(next).some((a) => a.type === "confirm_effect_choice")) next = confirm(next);
  return next;
}
const enemyNc = (id: string, cn: number) => (unit: string) => until(ncAt(`${id}:me`, cn, { command: releasedCat("OT", 3) }, enemyWith(unit), defs([cid(unit)])), "player2", unit);
const battleBoard = (unit: string, rush: string, p1: Partial<GameState["players"]["player1"]> = {}) =>
  st({ player1: { ...own(unit), rush: [card(rush)], ...p1 }, player2: { deck: deckCards(6, "e"), rush: [inst("RET-OTHER", "o")] } }, defs([cid(unit)]));

export const RETURN_ROUTES: Record<string, ReturnRoute> = {
  "RS-141": { name: "紐男爵", owner: "player2", run: enemyNc("RS-141", 3) },
  "RS-221": { name: "タイムイエロー", owner: "player2", run: enemyNc("RS-221", 3) },
  "RS-313": { name: "クワガライジャー", owner: "player2", run: enemyNc("RS-313", 2) },
  "RK-055": { name: "仮面ライダーパンチホッパー", owner: "player2", run: enemyNc("RK-055", 1) },
  "RK-234": {
    name: "仮面ライダーケタロス",
    owner: "player2",
    run: (unit) => until(enter(st({ player1: { rush: [inst("RK-234", "me")], deck: deckCards(6), command: releasedCat("ET", 3) }, player2: enemyWith(unit) }, defs([cid(unit)])), "RK-234:me"), "player2", unit),
  },
  "RM-061": {
    name: "ジャマール戦闘機",
    owner: "player2",
    run: (unit) => {
      const s = st({ phase: "rush", player1: { hand: [inst("RM-061", "h")], rush: [inst("TST-UNIT-0", "f")], power: powerCards(2), command: releasedCat("DA", 1), deck: deckCards(6) }, player2: enemyWith(unit) }, defs([cid(unit)]));
      return until(rushFromHand(s, "player1", "RM-061:h").state, "player2", unit);
    },
  },
  "RK-026": { name: "がんがんじい", owner: "player1", run: (unit) => until(enter(battleBoard(unit, "RK-026:g"), "RK-026:g"), "player1", unit) },
  "RS-118": { name: "ゴーゴーダンプ", owner: "player1", run: (unit) => until(enter(battleBoard(unit, "RS-118:d"), "RS-118:d"), "player1", unit) },
  "RS-003": {
    name: "バトルダンス",
    owner: "player1",
    run: (unit) => {
      const s = st({ player1: { ...own(unit), operation: [inst("RS-003", "bd")] }, player2: { deck: deckCards(6, "e") } }, defs([cid(unit)]));
      return resolveUntil(act(s, legal(s).find((a) => a.type === "battle_dance_retreat" && a.battleInstanceId === unit)!), "player1", unit);
    },
  },
  "RS-444": { name: "バトルケニア", owner: "player1", run: (unit) => danceOut(until(ncAt("RS-444:me", 1, { battle: [card(unit), inst("TST-UNIT-0", "f1"), inst("TST-UNIT-0", "f2")], deck: deckCards(6), command: releasedCat("OT", 3) }, { deck: deckCards(6, "e") }, defs([cid(unit)])), "player1", unit)) },
  "RS-445": {
    name: "ミスアメリカ",
    owner: "player1",
    run: (unit) => {
      const s = ncAt("RS-445:me", 1, { battle: [card(unit), ...["f1", "f2", "f3"].map((x) => inst("TST-UNIT-0", x))], deck: deckCards(6) }, { deck: deckCards(6, "e") }, defs([cid(unit)]));
      return pick(toTurnEnd(s, "RS-445"), "return");
    },
  },
  "RK-170": {
    name: "プロジェクトG4",
    owner: "player1",
    run: (unit) => {
      const s = st({ player1: { battle: [card(unit)], operation: [inst("RK-170", "g4")], command: releasedCat("MA", 1), deck: deckCards(6) }, player2: { deck: deckCards(6, "e") } }, defs([cid(unit)]));
      return until(act(s, { type: "end_phase", playerId: "player1" }), "player1", unit);
    },
  },
  "XG6-054": { name: "仮面ライダースカル", owner: "player1", run: (unit) => until(rcAt("XG6-054:sk", { battle: [card(unit)], deck: deckCards(6) }, { deck: deckCards(6, "e") }, defs([cid(unit)])), "player1", unit) },
  "RK-095": {
    name: "ハリケーン",
    owner: "player1",
    run: (unit) => {
      const s = st({ player1: { battle: [inst("RK-095", "hu"), { ...card(unit), mountedOnInstanceId: "RK-095:hu" }], deck: deckCards(6) }, player2: { deck: deckCards(6, "e") } }, defs([cid(unit)]));
      return confirm(toTurnEnd(s, "RK-095"));
    },
  },
  "RM-062": {
    name: "テントリーナ",
    owner: "player1",
    run: (unit) =>
      until(attackedInEnemyTurn({ battle: [card(unit)], rush: [inst("RM-062", "tr")], command: releasedCat("WB", 1) }, unit, { battle: [inst("RS-161", "a")] }, "RS-161:a", defs([cid(unit), "RS-161"])), "player1", unit),
  },
  "RS-006": {
    name: "新体操アクション",
    owner: "player1",
    run: (unit) => {
      const s = st({ activePlayer: "player2", player1: { battle: [card(unit)], hand: [inst("RS-006", "c")], power: powerCards(5), command: releasedCat("ET", 3), deck: deckCards(6) }, player2: { battle: [inst("TST-UNIT-7", "atk")], deck: deckCards(6, "e") } }, defs([cid(unit)]));
      return playCounter(act(s, { type: "battle", playerId: "player2", attackerInstanceId: "TST-UNIT-7:atk", defenderInstanceId: unit }), "player1", "RS-006:c");
    },
  },
  "RS-138": { name: "イエローライオン", owner: "player1", self: "RS-138:u", run: () => until(toTurnEnd(ncAt("RS-138:u", 5, { deck: deckCards(6) }, { deck: deckCards(6, "e") }), "RS-138"), "player1", "RS-138:u") },
  "RS-192": { name: "ダイナブルー", owner: "player1", self: "RS-192:u", run: () => until(toTurnEnd(ncAt("RS-192:u", 3, { deck: deckCards(6) }, { deck: deckCards(6, "e") }), "RS-192"), "player1", "RS-192:u") },
  "XP-026": { name: "仮面ライダーアクセル", owner: "player1", self: "XP-026:u", run: () => until(endTurnWith("XP-026:u", { command: [inst("PR-020", "k")] }), "player1", "XP-026:u") },
  "XG6-029": { name: "強化スカイライダー", owner: "player1", self: "XG6-029:u", run: () => until(rcAt("XG6-029:u", { deck: deckCards(6) }, { deck: deckCards(6, "e") }), "player1", "XG6-029:u") },
  "RK-320": {
    name: "仮面ライダーライジングイクサ",
    owner: "player1",
    self: "RK-320:u",
    run: () => {
      const s = st({ activePlayer: "player2", player1: { battle: [inst("RK-320", "u")], power: powerCards(4), deck: deckCards(6) }, player2: { battle: [inst("TST-UNIT-0", "s1"), inst("TST-UNIT-0", "s2")], deck: deckCards(6, "e") } });
      return until(settleStrike(settleStrike(s, "TST-UNIT-0:s1"), "TST-UNIT-0:s2"), "player1", "RK-320:u");
    },
  },
  "RK-203": {
    name: "仮面ライダーファイズAF",
    owner: "player1",
    self: "RK-203:u",
    run: () => {
      const resident = { ...inst("RK-021", "cu"), stackedCards: [{ ...inst("TST-OP", "s0"), faceDown: true }] };
      const s = st({ player1: { battle: [inst("RK-203", "u")], operation: [resident], deck: deckCards(6) }, player2: { battle: [inst("RET-OTHER", "d")], deck: deckCards(6, "e") } }, EXTRA);
      return until(resolveBattle(act(s, { type: "battle", playerId: "player1", attackerInstanceId: "RK-203:u", defenderInstanceId: "RET-OTHER:d" })), "player1", "RK-203:u");
    },
  },
  "XG2-090": {
    name: "レゾン",
    owner: "player1",
    self: "XG2-089:u",
    run: () => {
      const s = attackUntilRegister({ battle: [inst("XG2-090", "rz"), inst("XG2-089", "u")] }, "XG2-089:u");
      const reg = legal(s).find((a) => a.type === "use_register");
      return until(reg ? act(s, reg) : s, "player1", "XG2-089:u");
    },
  },
  "XG1-046": {
    name: "Vマシーン（Vジェット）",
    owner: "player1",
    self: "XG1-048:u",
    run: () => {
      const s = enemyRushes({ battle: [inst("XG1-046", "vj"), { ...inst("XG1-047", "s1"), mountedOnInstanceId: "XG1-046:vj" }], power: [inst("XG1-048", "u")], deck: deckCards(6) }, "TST-UNIT-0:x", EXTRA);
      return resolveAll(s, ["XG1-048:u", "accept"], 2);
    },
  },
  "スタートフェイズ": {
    name: "スタートフェイズの戻し",
    owner: "player2",
    run: (unit) => returnAll(st({ activePlayer: "player2", phase: "start", player1: { deck: deckCards(6), rush: [inst("RET-OTHER", "x")] }, player2: enemyWith(unit) }, defs([cid(unit)])), "player2"),
  },
};

function resolveUntil(s: GameState, owner: PlayerId, unit: string): GameState {
  let next = s;
  for (let i = 0; i < 6 && next.players[owner].battle.some((c) => c.instanceId === unit); i++) {
    const a = legal(next).find((x) => x.type === "resolve_effect_choice" || x.type === "confirm_effect_choice" || x.type === "resolve_command_payment");
    if (!a) break;
    next = act(next, a);
  }
  return next;
}
/** RS-444 は3体まで選べる。1体で終える。 */
function danceOut(s: GameState): GameState {
  return s.pendingEffectChoice?.effectId.includes("tropical") ? act(s, { type: "skip_effect_choice", playerId: "player1" }) : s;
}
function endTurnWith(unit: string, p1: Partial<GameState["players"]["player1"]> = {}): GameState {
  return toTurnEnd(st({ player1: { battle: [card(unit)], deck: deckCards(6), ...p1 }, player2: { deck: deckCards(6, "e") } }, defs([cid(unit), "PR-020"])), cid(unit));
}
function settleStrike(s: GameState, id: string): GameState {
  let next = strike(s, id, "player2");
  for (let i = 0; i < 6 && !next.pendingEffectChoice; i++) {
    const a = legal(next).find((x) => x.type === "pass_strike_reaction" || x.type === "resolve_damage_payment");
    if (!a) break;
    next = act(next, a);
  }
  return next;
}
function resolveBattle(s: GameState): GameState {
  let next = s;
  for (let i = 0; i < 6 && !next.pendingEffectChoice; i++) {
    const a = legal(next).find((x) => x.type === "pass_battle_reaction");
    if (!a) break;
    next = act(next, a);
  }
  return next;
}
