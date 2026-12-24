/**
 * XG2-055 変身一発・XG2-042【ファイナルアタックライド】で出したユニットは、自分がターンを終えるとき自軍エリアを離れる（#45・#46:
 * コマンドゾーンが満杯のときに離場の処理を通らない・チェイスの選択が相手のターンにずれる・処理順の選択がない）。
 *
 * 出せる S ユニット（「男」「女」）と「仮面ライダー」のユニットを全部、いろいろな場の様子で動かしてターンを終える。
 *  - 変身一発はホールド状態で自軍コマンドゾーンへ、満杯なら捨札へ。ファイナルアタックライドは捨札へ
 *  - 途中の選択（チェイス・留まる・処理順）は、まだ自軍ターンのうちに開く。チェイスを使えば乗り換えて留まる
 *  - そのユニット自身も「自分がターンを終えるとき」に自軍エリアを離れるなら同時なので、ターンプレイヤーが順番を選ぶ
 *    （公式Q&A XG2-055 Q3・R-SIM-01 [公式]）。どちらを先にしても、先にした方のとおりに動く
 *    そのユニット自身の効果で離れるかは、変身一発などの印を付けずにターンを終えて確かめる
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { XG2_FAR_KEY, XG2_HENSHIN_KEY } from "../rules/xg2/xg2Fields";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { allEffectUnits, mk } from "./effectBoard";
import { plainUnits, plainOperations } from "./rushBoard";
import { placed } from "./triggerBoard";

const has = (d: CardDefinition, f: string) => (d.features ?? []).includes(f);
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const henshinUnits = allEffectUnits.filter((d) => d.type === "unit" && d.size === "S" && (has(d, "男") || has(d, "女")));
const farUnits = allEffectUnits.filter((d) => d.type === "unit" && has(d, "仮面ライダー"));
const VEHICLE = "RS-466";
/** 文面に「自分がターンを終えるとき」が無くても離れることがあるカード（場の様子に関わらず毎回聞かれる選択など）。 */
type Kind = "henshin" | "far";
type Shape = { name: string; where: "rush" | "battle"; held?: boolean; damage?: number; discard?: number; full?: boolean; ride?: boolean };
/** RS-266〜RS-270・XG6-013 は「OT」以外のコマンドの数だけ BP が下がるので、OT で埋める。 */
const ot = plainOperations.find((d) => [d.category].flat().join() === "OT")!;
const SHAPES: Shape[] = [
  { name: "ラッシュエリア", where: "rush" },
  { name: "コマンドゾーンが5枚", where: "rush", full: true },
  { name: "バトルエリア・ホールド・ダメージ6・捨札8", where: "battle", held: true, damage: 6, discard: 8 },
];

function board(card: CardDefinition, kind: Kind | null, shape: Shape): { s: GameState; id: string } {
  const { s: p, card: c } = placed(card, shape.where, "player1", "battle");
  const p1 = p.players.player1;
  const plain = plainUnits.find((d) => d.size === "S")!;
  const own: CardInstance = { ...c, ...(shape.held ? { commandHeld: true } : {}), ...(shape.ride ? { mountedOnInstanceId: "V1" } : {}) };
  // ほかのカードの効果と混ざらないように、場はこのユニットと効果のないユニットだけにする。「女」がいないので RS-281 は手札に戻る。
  const field = [mk(plain.id)];
  const vehicles = shape.ride ? [mk(VEHICLE, { instanceId: "V1" }), mk(VEHICLE, { instanceId: "V2" })] : [];
  const command = Array.from({ length: shape.full ? 5 : 2 }, () => mk(ot.id, { commandHeld: true }));
  const s: GameState = {
    ...p,
    players: {
      ...p.players,
      player1: {
        ...p1,
        rush: [...(shape.where === "rush" ? [own] : []), ...vehicles, ...field],
        battle: shape.where === "battle" ? [mk(plain.id), mk(plain.id), mk(plain.id), mk(plain.id), mk(plain.id), own] : [],
        operation: [],
        command,
        power: [...Array.from({ length: shape.damage ?? 0 }, () => mk(plain.id, { faceDown: true })), mk(plain.id), mk(plain.id)],
        discard: shape.discard ? Array.from({ length: shape.discard }, () => mk(plain.id)) : [],
      },
      player2: { ...p.players.player2, rush: [], battle: [], operation: [], hand: [] },
    },
  };
  return { s: kind ? { ...s, xg2: { ...s.xg2, [kind === "far" ? XG2_FAR_KEY : XG2_HENSHIN_KEY]: [{ ownerId: "player1", instanceId: c.instanceId, turn: s.turn }] } } : s, id: c.instanceId };
}

const zoneOf = (s: GameState, id: string): string => {
  for (const pid of ["player1", "player2"] as const)
    for (const z of ["rush", "battle", "command", "hand", "power", "discard", "deck", "operation"] as const) if (s.players[pid][z].some((c) => c.instanceId === id)) return z;
  return "none";
};
const onField = (z: string) => z === "rush" || z === "battle";

type Ended = { zone: string; held: boolean; problems: string[]; order: boolean; chase: boolean; mount?: string; asked: string[] };
/** ターンを終える。処理順の選択は order のとおり、チェイスは chase のとおりに答え、ほかの選択は使わない。 */
function end(start: GameState, id: string, order: "own" | "move", chase = false): Ended {
  let s = start;
  const out: Ended = { zone: "", held: false, problems: [], order: false, chase: false, asked: [] };
  for (let i = 0; i < 60; i++) {
    if (s.winner || s.activePlayer === "player2" || s.turn !== start.turn) break;
    const legal = getLegalActions(s);
    const mine = legal.filter((a) => a.playerId === getActionPlayerId(s));
    let next: GameAction | undefined;
    if (s.pendingChase) {
      out.chase = true;
      next = mine.find((a) => a.type === (chase ? "resolve_chase" : "pass_chase"));
    } else if (s.pendingEffectChoice?.effectId === "xg2_055_turn_end_order") {
      out.order = true;
      next = mine.find((a) => (order === "own" ? a.type === "resolve_effect_choice" : a.type === "skip_effect_choice"));
    } else {
      if (s.pendingEffectChoice) out.asked.push(s.pendingEffectChoice.effectId);
      next = mine.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? mine.find((a) => a.type === "end_phase") ?? mine[0];
    }
    if (!next) {
      out.problems.push("進める手がない");
      break;
    }
    const r = applyAction(s, next);
    if (!r.ok) {
      out.problems.push(`${next.type} を断られた（${r.error}）`);
      break;
    }
    s = r.state;
  }
  if ((s.pendingChase || s.pendingEffectChoice?.effectId === "xg2_055_turn_end_order" || (s.pendingEffectChoice?.sourceInstanceId === id && !s.winner)) && s.activePlayer === "player2") out.problems.push("選択が相手のターンにずれた");
  out.zone = zoneOf(s, id);
  const c = [...s.players.player1.command, ...s.players.player1.rush].find((x) => x.instanceId === id);
  out.held = !!c?.commandHeld;
  out.mount = c?.mountedOnInstanceId;
  return out;
}

describe.each([
  ["henshin", "XG2-055 変身一発", henshinUnits],
  ["far", "XG2-042【ファイナルアタックライド】", farUnits],
] as const)("%s: %s で出したユニットは、自分がターンを終えるとき自軍エリアを離れる", (kind, _name, units) => {
  const target = (shape: Shape) => (kind === "far" || shape.full ? "discard" : "command");

  it("どのユニットも決まったゾーンに行く。自分の効果でも離れるなら順番を選べる", async () => {
    const problems: string[] = [];
    const ordered = new Set<string>();
    for (const card of units) {
      await yieldToEventLoop();
      for (const shape of SHAPES) {
        const at = `${card.id} ${card.name}（${shape.name}）`;
        const plainRun = (() => { const b = board(card, null, shape); return end(b.s, b.id, "own"); })();
        const b = board(card, kind, shape);
        const moved = end(b.s, b.id, "move");
        const own = end(b.s, b.id, "own");
        for (const p of new Set([...plainRun.problems, ...moved.problems, ...own.problems])) problems.push(`${at}: ${p}`);
        if (moved.zone !== target(shape)) problems.push(`${at}: ${target(shape)} ではなく ${moved.zone} に行った`);
        if (moved.zone === "command" && !moved.held) problems.push(`${at}: リリース状態でコマンドゾーンに置かれた`);
        // 行き先が同じなら順番は聞かない（XG3-045 は置き換えで別のカードが出るので、行き先が同じでも聞く）。
        const leaves = !onField(plainRun.zone) && (plainRun.zone !== target(shape) || card.id === "XG3-045");
        if (leaves !== moved.order) problems.push(`${at}: 自分の効果では ${plainRun.zone}。順番の選択が${moved.order ? "出た" : "出ない"}`);
        if (leaves) ordered.add(card.id);
        if (own.zone !== (leaves ? plainRun.zone : target(shape))) problems.push(`${at}: 自分の効果を先にすると ${plainRun.zone} のはずが ${own.zone}`);
      }
    }
    if (process.env.SWEEP_SHOW) console.log(kind, units.length, "順番:", [...ordered].join(" "));
    expect(problems).toEqual([]);
    expect(ordered.size).toBeGreaterThan(kind === "far" ? 1 : 5);
  }, 600_000);

  it("チェイスは自軍ターンのうちに選べ、使えば乗り換えて留まる", () => {
    const chasers = units.filter((d) => /※チェイス/.test(text(d)));
    const problems: string[] = [];
    for (const card of chasers)
      for (const full of [false, true]) {
        const shape: Shape = { name: "ライド中", where: "rush", ride: true, full };
        const b = board(card, kind, shape);
        const used = end(b.s, b.id, "move", true);
        const passed = end(b.s, b.id, "move", false);
        const at = `${card.id} ${card.name}（コマンド${full ? 5 : 2}枚）`;
        for (const p of [...used.problems, ...passed.problems]) problems.push(`${at}: ${p}`);
        if (!used.chase) problems.push(`${at}: チェイスの選択が出ない`);
        if (used.zone !== "rush" || used.mount !== "V2") problems.push(`${at}: 乗り換えて留まらない（${used.zone} ${used.mount}）`);
        if (passed.zone !== target(shape)) problems.push(`${at}: 使わないと ${passed.zone}`);
      }
    expect(problems).toEqual([]);
    expect(chasers.length).toBeGreaterThan(kind === "far" ? 0 : 5);
  });
});
