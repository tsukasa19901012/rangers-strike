/**
 * RS-124 超電子レーダー（「Sユニットをラッシュしたとき、そのユニットの持ち主は、パワーゾーンにダメージ以外のカードがあれば
 * 1枚選んで手札に戻す」）で、戻すカードを必ず持ち主が選べることを、S ユニット全種で見る。
 *
 * 2026-12-29 報告: デモスト（XG3-083）をパワーゾーンからラッシュすると、「デモストの効果を先に使う」「超電子レーダーの処理を
 * 先に使う」のどちらを選んでも、戻すカードを選べず先頭のカードが戻っていた。自身の「ラッシュしたとき」の選択が続く
 * （または開いている）ときは、選ばせずに戻す作りだったため。
 *
 * 見ること（カードごと・処理の順ごと・自身の選択の答え方ごと）
 *  - 手札に戻る前に、オモテ向きのパワー全部を候補にした選択が、ユニットの持ち主に開く
 *  - 選ばせずに戻してよいのは、オモテ向きのパワーを全部戻すときだけ
 *  - ラッシュが済んだら、レーダーが発動し終えていて、待ちが残らない
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { applyOnRushUnitEffects } from "../rules/onRushUnitEffects";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { isRushReplacingCard } from "../rules/rushedUnitView";
import { isSmallUnitOnField } from "../rules/unitNow";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allUnitCards, base, buildRushBoard, plainOperations, plainUnits, RushBoardSkip } from "./rushBoard";

const RADAR_LOG = "|rush_effect|RS-124|";
type Order = "super_radar" | "self";
/**
 * 出し方。手札からのラッシュのほか、効果で出す（パワーゾーン・捨札などから。events/emitUnitRushed.ts finalizeEffectRush）、
 * モーフで置き換わる（keywords/morphReaction.ts と同じ呼び方。敵軍ターン中）。
 */
type Means = "hand" | "effect" | "morph";
/** 自身の効果などの選択への答え方。 */
type Answer = "first" | "last" | "skip";

const smallUnits = allUnitCards.filter((d) => d.size === "S");

/** ラッシュしたときの効果が働くように、相手の場・捨札などを足した盤面。オモテ向きのパワーは3枚以上。 */
function radarBoard(unit: CardDefinition, radarOwner: "player1" | "player2"): GameState {
  const s = buildRushBoard(unit, { commands: "unit", extraPower: 3 });
  let n = 0;
  const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}@${n++}`, cardId, ...extra });
  const units = (from: number, count: number) => Array.from({ length: count }, (_, i) => mk(plainUnits[(from + i) % plainUnits.length]!.id));
  const large = allUnitCards.find((d) => d.size === "L" && !d.text)?.id ?? allUnitCards.find((d) => d.size === "L")!.id;
  const { player1: p1, player2: p2 } = s.players;
  const player1 = {
    ...p1,
    power: [...p1.power, ...Array.from({ length: Math.max(0, 4 - p1.power.length) }, (_, i) => mk(plainUnits[i + 5]!.id, { faceDown: false })), mk(plainOperations[1]!.id, { faceDown: true })],
    discard: [...p1.discard, ...units(11, 6), mk(plainOperations[2]!.id)],
    operation: [...p1.operation, ...(radarOwner === "player1" ? [mk("RS-124")] : [])],
  };
  const player2 = {
    ...p2,
    rush: units(20, 1),
    battle: [...p2.battle, ...units(22, 2), mk(large)],
    command: units(25, 2).map((c) => ({ ...c, commandHeld: false })),
    power: units(28, 2).map((c) => ({ ...c, faceDown: false })),
    discard: units(31, 3),
    operation: radarOwner === "player2" ? [mk("RS-124")] : [],
  };
  return { ...s, players: { player1, player2 } };
}

const faceUpIds = (s: GameState, pid: "player1" | "player2") => s.players[pid].power.filter((c) => !c.faceDown).map((c) => c.instanceId);

/** 手札のユニットを、効果・モーフでラッシュエリアに出した直後の盤面。 */
function enteredBy(means: Exclude<Means, "hand">, start: GameState): GameState {
  const p1 = start.players.player1;
  const [unit, ...hand] = p1.hand;
  const placed: GameState = { ...start, players: { ...start.players, player1: { ...p1, hand, rush: [...p1.rush, unit!] } } };
  if (means === "effect") {
    const r = finalizeEffectRush(placed, "player1", [unit!.instanceId], "player1");
    return { ...r.state, log: [...r.state.log, ...r.logs] };
  }
  const enemyTurn: GameState = { ...placed, activePlayer: "player2" };
  const r = applyOnRushUnitEffects(enemyTurn, "player1", unit!.instanceId, "player2", "rush");
  return { ...r.state, log: [...r.state.log, ...r.logs] };
}

/**
 * 出たらすぐ L ユニットになっているもの（RS-420 大剣人ズバーン「自分か相手のLユニットがあれば、これはLユニットになる」等。rules/sizeSync.ts）。
 * Sユニットをラッシュしたことにならないので、レーダーは発動しない。
 */
const becameLarger = (s: GameState, id: string) => (["rush", "battle"] as const).some((zone) => s.players.player1[zone].some((c) => c.instanceId === id && !isSmallUnitOnField(s, c)));

/** 合法手だけでラッシュし終えるまで進め、レーダーの処理の問題を返す。null は「ラッシュできない盤面」。 */
function run(start: GameState, unit: CardDefinition, order: Order, answer: Answer, means: Means = "hand"): { problems: string[]; asked: boolean; ordered: boolean } {
  const id = start.players.player1.hand[0]!.instanceId;
  const touches = (a: GameAction) =>
    ("sourceInstanceId" in a && a.sourceInstanceId === id) || ("zordInstanceId" in a && a.zordInstanceId === id) || (a.type === "rush" && a.instanceId === id);
  const problems: string[] = [];
  let s = means === "hand" ? start : enteredBy(means, start);
  let rushed = means !== "hand";
  let asked = false;
  let ordered = false;
  // オモテ向きのパワーが1枚だけの盤面はないので、選択を開かずに処理していれば、選ばせずに戻している。
  let fired = means !== "hand" && s.log.some((l) => l.startsWith(`player1${RADAR_LOG}`));
  if (fired && s.pendingEffectChoice?.effectId !== "super_radar_return") problems.push("戻すカードを選べずに戻った");
  for (let step = 0; step < 80; step++) {
    const pc = s.pendingEffectChoice;
    const waiting = pc || s.pendingCommandPayment || s.pendingZordSetup || s.pendingEffectRush || s.pendingRush || s.pendingMorph || s.pendingDamagePayment || s.pendingLeave;
    if (rushed && !waiting) break;
    const actor = getActionPlayerId(s);
    const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/^cancel|end_phase|end_turn/.test(a.type));
    let action: GameAction | undefined;
    if (!rushed || !pc) action = waiting ? (rushed ? legal.find((a) => /^(pass|skip)/.test(a.type)) : undefined) ?? legal[0] : legal.find(touches);
    else if (pc.effectId === "rush_trigger_order") {
      ordered = true;
      action = { type: "resolve_effect_choice", playerId: pc.playerId, instanceId: order === "self" ? pc.validInstanceIds.find((x) => x !== "super_radar")! : "super_radar" };
    } else if (pc.effectId === "super_radar_return") {
      asked = true;
      const want = faceUpIds(s, pc.playerId).sort();
      if (JSON.stringify([...pc.validInstanceIds].sort()) !== JSON.stringify(want)) problems.push(`候補がオモテ向きのパワー全部ではない: ${pc.validInstanceIds} / ${want}`);
      const pickId = pc.validInstanceIds.at(-1)!;
      action = { type: "resolve_effect_choice", playerId: pc.playerId, instanceId: pickId };
      const r = applyAction(s, action);
      if (!r.ok) return { problems: [...problems, `選べない: ${r.error}`], asked, ordered };
      // RS-092 冥王ジルフィーザ【天の災】は、続けて手札をすべてパワーゾーンに置く（faq-card-2 RS-092 Q1）。
      if (unit.id !== "RS-092" && faceUpIds(r.state, pc.playerId).includes(pickId)) problems.push("選んだカードがパワーゾーンに残った");
    } else {
      const skip = legal.find((a) => /^(skip|decline)/.test(a.type));
      const picks = legal.filter((a) => !/^(skip|decline)/.test(a.type));
      action = answer === "skip" ? skip ?? picks[0] : answer === "last" ? picks.at(-1) ?? skip : picks[0] ?? skip;
    }
    if (!action) return { problems: rushed ? [...problems, `止まる: ${pc?.effectId ?? "選択以外の待ち"}`] : ["ラッシュできない"], asked, ordered };
    const r = applyAction(s, action);
    if (!r.ok) return { problems: [...problems, `${action.type}: ${r.error}`], asked, ordered };
    const added = r.state.log.slice(s.log.length);
    s = r.state;
    if (!rushed && added.some((l) => l.startsWith(`player1|rush|${unit.id}|`))) rushed = true;
    for (const pid of ["player1", "player2"] as const) {
      if (!added.some((l) => l.startsWith(`${pid}${RADAR_LOG}`))) continue;
      if (pid === "player1") fired = true;
      if (s.pendingEffectChoice?.effectId === "super_radar_return") continue;
      // 選ばせずに戻した。オモテ向きのパワーが残っていれば、選べたはず。
      if (faceUpIds(s, pid).length > 0) problems.push("戻すカードを選べずに戻った");
    }
  }
  if (!rushed) problems.push("ラッシュし終わらない");
  else if (!fired && !isRushReplacingCard(unit.id) && !becameLarger(s, id)) problems.push("レーダーが発動しない");
  if (s.effectRushTriggerQueue?.length) problems.push("処理の待ちが残った");
  return { problems, asked, ordered };
}

describe("RS-124 超電子レーダー: 戻すカードはユニットの持ち主が選ぶ（全 S ユニット）", () => {
  for (const [radarOwner, order, answer] of [
    ["player1", "super_radar", "first"],
    ["player2", "super_radar", "skip"],
    ["player2", "self", "first"],
    ["player1", "self", "last"],
    ["player1", "self", "skip"],
  ] as const) {
    it(`${order === "self" ? "自身の効果" : "レーダー"}を先に処理・ほかの選択は ${answer}・レーダーは ${radarOwner}`, async () => {
      const bad: string[] = [];
      let asked = 0;
      let ordered = 0;
      for (const unit of smallUnits) {
        await yieldToEventLoop();
        let board: GameState;
        try {
          board = radarBoard(unit, radarOwner);
        } catch (e) {
          if (e instanceof RushBoardSkip) continue;
          throw e;
        }
        const r = run(board, unit, order, answer);
        if (r.asked) asked += 1;
        if (r.ordered) ordered += 1;
        if (r.problems.length > 0) bad.push(`${unit.id} ${unit.name}: ${[...new Set(r.problems)].join("、")}`);
      }
      expect(bad).toEqual([]);
      // 見たつもりで何も見ていない、を防ぐ。
      expect(asked).toBeGreaterThan(700);
      expect(ordered).toBeGreaterThan(70);
    }, 120_000);
  }

  for (const [means, order, answer] of [
    ["effect", "super_radar", "first"],
    ["effect", "self", "skip"],
    ["morph", "super_radar", "last"],
    ["morph", "self", "first"],
  ] as const) {
    it(`${means === "effect" ? "効果で出したとき" : "モーフで出たとき（敵軍ターン中）"}: ${order === "self" ? "自身の効果" : "レーダー"}を先に処理・ほかの選択は ${answer}`, async () => {
      const bad: string[] = [];
      let asked = 0;
      let ordered = 0;
      for (const unit of smallUnits) {
        await yieldToEventLoop();
        let board: GameState;
        try {
          board = radarBoard(unit, "player1");
        } catch (e) {
          if (e instanceof RushBoardSkip) continue;
          throw e;
        }
        const r = run(board, unit, order, answer, means);
        if (r.asked) asked += 1;
        if (r.ordered) ordered += 1;
        if (r.problems.length > 0) bad.push(`${unit.id} ${unit.name}: ${[...new Set(r.problems)].join("、")}`);
      }
      expect(bad).toEqual([]);
      expect(asked).toBeGreaterThan(700);
      expect(ordered).toBeGreaterThan(70);
    }, 120_000);
  }

  it("カタログを読めている", () => {
    expect(smallUnits.length).toBeGreaterThan(700);
    expect(base.definitions["RS-124"]).toBeDefined();
  });
});
