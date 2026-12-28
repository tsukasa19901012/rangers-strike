/**
 * XG4-031 ロケットブースターの宣言と、宣言したカード名のSユニット（のカード）が得るテキストを、全カード名・全Sユニットで確かめる。
 *
 * 「カード名を１つ宣言する。このターン、宣言したカード名と同じカード名を持つSユニットとSユニットのカードは次のテキストを得る⇒「ウイング」、
 *  「このユニットの持ち主は、自分自身のターンを終えるとき、このユニットがラッシュエリアにあれば手札に戻してもよい。」」（atwiki/page-2094）
 *
 * 2026-12-27 報告「対象は好きなカードを宣言できるが、一部のカードに限られてしまう。また、効果の付与がされない。例の一つとして宣言したカードが
 * 異次元からの翼の対象となっていない。」宣言できるのが自分の手札・場のSユニットの名前だけで、場にないカードと敵軍のユニットには付いていなかった。
 *
 * - 宣言: 盤面に何もなくても全カード名を宣言できる。どの名前を宣言しても、付くのは同名（「としてつかえる」を含む）のSユニットだけ。
 * - RS-605 異次元からの翼: ウイングを持たない全Sユニットを、宣言すれば山札から出せる。宣言しない・別の名前なら選べない。
 * - ウイング: 全Sユニットが、宣言すればラッシュエリアでホールドしてアタックできる。
 * - ターンを終えるとき: 全Sユニットが、宣言すれば手札に戻すか選べる。バトルエリア・敵軍のユニットは選べない。
 * 「ウイングを持つ」を見るほかのカードは sweep/wingGrantAllCards.test.ts。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { hasNameOrAlias } from "../core/cardNames";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { applyRocketBoosterDeclaredName } from "../rules/rocketBooster";
import { cardHasWing, unitHasWing } from "../rules/wingNow";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, allUnitCards, base, buildRushBoard, plainOperations, plainUnits, real } from "./rushBoard";

const cards = all.filter(real);
const smallUnits = allUnitCards.filter((d) => d.size === "S");
/** 宣言できる名前（コマンダーカードは使わない）。 */
const NAMES = [...new Set(cards.filter((d) => d.type === "unit" || d.type === "operation" || d.type === "vehicle").map((d) => d.name))].sort();
const catOf = (d: CardDefinition) => [d.category].flat() as string[];
const otUnit = plainUnits.find((d) => catOf(d).join() === "OT")!.id;
const plainOp = plainOperations[0]!.id;
/** ウイングを持たない、本文の軽いSユニット（アタックされる側・別の名前の宣言）。 */
const large = allUnitCards.find((d) => d.size === "L" && !/※|これが/.test(d.text ?? "")) ?? allUnitCards.find((d) => d.size === "L")!;
const target = plainUnits.find((d) => !cardHasWing(base, d.id))!;

let n = 0;
const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `rb${n++}`, cardId, ...extra });
const many = (cardId: string, count: number, extra: Partial<CardInstance> = {}) => Array.from({ length: count }, () => mk(cardId, extra));
type Zones = Partial<GameState["players"]["player1"]>;
function board(phase: GameState["phase"], me: Zones, foe: Zones = {}, active: PlayerId = "player1"): GameState {
  const side = (id: PlayerId, z: Zones) => ({
    ...base.players[id],
    hand: [], rush: [], battle: [], command: [], discard: [], operation: [], damage: 0,
    power: many(plainOp, 6, { faceDown: false }),
    deck: many(plainOp, 5),
    hasDrawnThisStart: true, hasReleasedCommandsThisStart: true, hasReturnedBattleThisStart: true, hasChargedThisTurn: true,
    ...z,
  });
  return { ...base, turn: 5, phase, activePlayer: active, pendingEffectChoice: undefined, players: { player1: side("player1", me), player2: side("player2", foe) } } as GameState;
}
const act = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
};
/** 手札のオペレーションを合法手から使う（コマンドの支払いも）。 */
function playOp(s0: GameState, instanceId: string): GameState {
  const start = getLegalActions(s0).find((a) => (a.type === "play_operation" && a.instanceId === instanceId) || (a.type === "initiate_command_payment" && a.sourceInstanceId === instanceId));
  if (!start) throw new Error("使えない");
  let s = act(s0, start);
  for (let i = 0; i < 5 && s.pendingCommandPayment; i++) s = act(s, getLegalActions(s).find((a) => a.type === "resolve_command_payment")!);
  return s;
}
const declare = (s: GameState, name: string) => act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: name });
const booster = () => mk("XG4-031");
/** 使って宣言の窓を開いた盤面。 */
function opened(me: Zones = {}, foe: Zones = {}): GameState {
  const op = booster();
  return playOp(board("rush", { ...me, hand: [op, ...(me.hand ?? [])], command: [...many(otUnit, 2), ...(me.command ?? [])] }, foe), op.instanceId);
}

describe("XG4-031 ロケットブースター: 宣言できるカード名", () => {
  it("手札・場にSユニットが1枚もなくても、全カード名を宣言できる（宣言は見送れない）", () => {
    const s = opened();
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG4-031");
    const legal = getLegalActions(s).filter((a) => a.playerId === "player1");
    const offered = legal.flatMap((a) => (a.type === "resolve_effect_choice" ? [a.instanceId] : []));
    expect(NAMES.length).toBeGreaterThan(1500);
    expect(NAMES.filter((name) => !offered.includes(name))).toEqual([]);
    expect(new Set(offered).size).toBe(offered.length);
    expect(legal.some((a) => a.type === "skip_effect_choice")).toBe(false);
  });

  it("どの名前を宣言しても、ウイングが付くのは同名のSユニットのカードだけ（両軍の場でも、場にないカードでも。M・L・ビークル・オペレーションには付かない）", () => {
    const s = opened();
    const printed = new Set(cards.filter((d) => cardHasWing(s, d.id)).map((d) => d.id));
    const problems: string[] = [];
    let granted = 0;
    for (const name of NAMES) {
      const next = declare(s, name);
      const want = new Set(cards.filter((d) => d.type === "unit" && d.size === "S" && hasNameOrAlias(d, name)).map((d) => d.id));
      granted += want.size;
      for (const d of cards) {
        if (cardHasWing(next, d.id) !== (printed.has(d.id) || want.has(d.id))) problems.push(`${name}: ${d.id} ${d.name}`);
      }
      for (const id of want) {
        const own = { ...mk(id), commandHeld: false };
        const enemy = { ...mk(id), commandHeld: false };
        const field: GameState = { ...next, players: { player1: { ...next.players.player1, rush: [own] }, player2: { ...next.players.player2, battle: [enemy] } } };
        if (!unitHasWing(field, "player1", own)) problems.push(`${name}: 自軍の ${id}`);
        if (!unitHasWing(field, "player2", enemy)) problems.push(`${name}: 敵軍の ${id}`);
      }
    }
    expect(problems).toEqual([]);
    // 1枚のSユニットは自分の名前で1回、「としてつかえる」の分だけ多く数える。
    expect(granted).toBeGreaterThanOrEqual(smallUnits.length);
  }, 120_000);
});

describe("XG4-031 × RS-605 異次元からの翼: 宣言したSユニットを山札から出せる", () => {
  const units = smallUnits.filter((d) => !cardHasWing(base, d.id));
  const PARTS = 4;
  /** 「※これは手札からしかラッシュできない」カード。ウイングを得ても山札からは出せない。 */
  const handOnly = (d: CardDefinition) => /手札(または常駐置場)?からしかラッシュできない/.test((d.text ?? "").normalize("NFKC"));
  it("対象は、ウイングを持たない全Sユニット", () => {
    expect(units.length).toBeGreaterThan(900);
    expect(units.map((d) => d.id)).toContain("RK-023");
    expect(units.filter(handOnly).map((d) => d.id).sort()).toEqual(["XG4-052", "XG6-031", "XG6-035", "XP-017"]);
  });
  for (let part = 0; part < PARTS; part++) {
    it(`宣言すれば選べて場に出る。宣言しない・別の名前では選べない（${part + 1}/${PARTS}）`, () => {
      const problems: string[] = [];
      for (const [i, unit] of units.entries()) {
        if (i % PARTS !== part) continue;
        // 追加条件を満たす盤面を組み、手札の先頭のカードを山札に移す（RS-319 は敵軍ダメージが自軍ダメージ以上だと手札に戻るので、自軍を1点に）。
        const b = buildRushBoard(unit, { commands: "unit", extraPower: 4 });
        const p1 = b.players.player1;
        const card = p1.hand[0]!;
        const wing = mk("RS-605");
        const s: GameState = { ...b, players: { ...b.players, player1: { ...p1, hand: [wing, ...p1.hand.slice(1)], deck: [card, ...p1.deck], command: [...many(otUnit, 1, { commandHeld: false }), ...p1.command].slice(0, 6), power: [...p1.power, ...many(plainOp, 4, { faceDown: false })], ...(unit.id === "RS-319" ? { damage: 1 } : {}) } } };
        const offered = (x: GameState): string[] => (x.pendingEffectChoice?.effectId === "rs605_wing_from_deck" ? x.pendingEffectChoice.validInstanceIds : []);
        const label = `${unit.id} ${unit.name}`;
        const other = unit.name === target.name ? plainUnits.find((d) => d.name !== unit.name)!.name : target.name;
        if (offered(playOp(s, wing.instanceId)).includes(card.instanceId)) problems.push(`${label}: 宣言していないのに選べる`);
        if (!hasNameOrAlias(unit, other) && offered(playOp(applyRocketBoosterDeclaredName(s, "player1", other), wing.instanceId)).includes(card.instanceId)) problems.push(`${label}: 別の名前の宣言で選べる`);
        let x = playOp(applyRocketBoosterDeclaredName(s, "player1", unit.name), wing.instanceId);
        if (handOnly(unit)) {
          if (offered(x).includes(card.instanceId)) problems.push(`${label}: 手札からしかラッシュできないのに選べる`);
          continue;
        }
        if (!offered(x).includes(card.instanceId)) {
          problems.push(`${label}: 宣言したのに選べない`);
          continue;
        }
        x = act(x, { type: "resolve_effect_choice", playerId: "player1", instanceId: card.instanceId });
        const onField = (y: GameState) => [...y.players.player1.rush, ...y.players.player1.battle].some((c) => c.instanceId === card.instanceId);
        for (let step = 0; step < 20 && !onField(x) && (x.pendingEffectRush || x.pendingEffectChoice); step++) {
          const actor = getActionPlayerId(x);
          const legal = getLegalActions(x).filter((a) => a.playerId === actor && !/^skip|cancel|end_phase/.test(a.type));
          const a = legal.find((y) => y.type === "confirm_effect_choice") ?? legal[0];
          if (!a) break;
          x = act(x, a);
        }
        if (!onField(x)) problems.push(`${label}: 選んだのに場に出ない`);
      }
      expect(problems).toEqual([]);
    }, 120_000);
  }
});

/** 本文でアタックできない・相手を選ぶカード（得るのは「ウイング」だけなので、その本文はそのまま働く。ホールドの手も出ない）。 */
const cannotAttack = (d: CardDefinition) => /アタックすることができない|アタックできない/.test((d.text ?? "").normalize("NFKC"));
/** ホールド状態の間はビークルとして扱うカード（ホールドするとアタックできない。cardSpec/wingDestroyParity.test.ts と同じ）。 */
const vehicleWhileHeld = (d: CardDefinition) => /ホールド状態かライドされている間、[SML]ビークルとして扱う/.test((d.text ?? "").normalize("NFKC"));

describe("XG4-031: 宣言したSユニットは、ラッシュエリアでホールドしてアタックできる", () => {
  it("全Sユニット（宣言していない、別の名前、ターンが変わったあとは、元からウイングを持つカードだけ）", () => {
    const problems: string[] = [];
    let attacked = 0;
    let limited = 0;
    for (const unit of smallUnits) {
      const u = mk(unit.id);
      const e = mk(target.id);
      // 手札は XG6-042（自分の手札が0枚なら撃破）、敵軍のLユニットは XG6-053（ほかがSユニットだけならLユニットになる）のため。
      const s = board("battle", { rush: [u], hand: many(plainOp, 1) }, { battle: [e], rush: unit.id === "XG6-053" ? [mk(large.id)] : [] });
      const canHold = (x: GameState) => getLegalActions(x).some((a) => a.type === "hold_for_wing" && a.instanceId === u.instanceId);
      const printed = cardHasWing(s, unit.id);
      const label = `${unit.id} ${unit.name}`;
      if (canHold(s) !== printed) problems.push(`${label}: 宣言なしで ${canHold(s)}`);
      if (!hasNameOrAlias(unit, target.name) && canHold(applyRocketBoosterDeclaredName(s, "player1", target.name)) !== printed) problems.push(`${label}: 別の名前で ${canHold(s)}`);
      const d = applyRocketBoosterDeclaredName(s, "player1", unit.name);
      if (!unitHasWing(d, "player1", u)) problems.push(`${label}: 宣言したのにウイングを持たない`);
      if (cannotAttack(unit) || vehicleWhileHeld(unit)) {
        limited += 1;
        continue;
      }
      if (!canHold(d)) {
        problems.push(`${label}: 宣言したのにホールドできない`);
        continue;
      }
      const held = act(d, { type: "hold_for_wing", playerId: "player1", instanceId: u.instanceId });
      const canAttack = getLegalActions(held).some((a) => a.type === "battle" && a.attackerInstanceId === u.instanceId && a.defenderInstanceId === e.instanceId);
      if (canAttack) attacked += 1;
      else problems.push(`${label}: ホールドしたのにアタックできない`);
    }
    if (process.env.SWEEP_SHOW) console.log("attacked", attacked, "limited", limited, smallUnits.length);
    expect(problems).toEqual([]);
    expect(attacked).toBeGreaterThan(1000);
    expect(attacked + limited).toBe(smallUnits.length);
  }, 120_000);
});

describe("XG4-031: ターンを終えるとき、ラッシュエリアの宣言したSユニットを手札に戻せる", () => {
  const RETURN = "xg4031_rocket_return";
  /** 自軍バトルフェイズを終え、相手のターンに移るまで進める。戻す窓が開いたら pick（戻す・戻さない）。開いた窓の候補を返す。 */
  function endTurn(s0: GameState, pick: "return" | "stay"): { state: GameState; asked: string[] } {
    let s = s0;
    const asked: string[] = [];
    for (let i = 0; i < 30 && s.activePlayer === "player1" && s.turn === s0.turn && !s.winner; i++) {
      const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
      const pending = s.pendingEffectChoice;
      let a: GameAction | undefined;
      if (pending?.effectId === RETURN) {
        asked.push(...pending.validInstanceIds);
        a = legal.find((x) => x.type === (pick === "return" ? "resolve_effect_choice" : "skip_effect_choice"));
      } else a = legal.find((x) => x.type === "end_phase") ?? legal.find((x) => /^skip_|^pass_/.test(x.type)) ?? legal[0];
      if (!a) break;
      s = act(s, a);
    }
    return { state: s, asked };
  }
  const inHand = (s: GameState, id: string) => s.players.player1.hand.some((c) => c.instanceId === id);

  /** 自分の本文で手札に戻るカード（RS-281「自分がターンを終えるとき、特徴「女」を持つユニットが1体もなければ、このユニットを手札に戻す」）。 */
  const RETURNS_ITSELF = ["RS-281"];

  it("全Sユニット: 戻す・戻さないを選べる。バトルエリア・敵軍のユニット、別の名前では聞かれない", () => {
    const problems: string[] = [];
    let returned = 0;
    for (const unit of smallUnits) {
      const u = mk(unit.id);
      const inBattle = mk(unit.id);
      const enemy = mk(unit.id);
      const s = applyRocketBoosterDeclaredName(board("end", { rush: [u], battle: [inBattle] }, { rush: [enemy] }), "player1", unit.name);
      const label = `${unit.id} ${unit.name}`;
      const back = endTurn(s, "return");
      if (back.asked.join() !== u.instanceId) problems.push(`${label}: 聞かれたのは ${back.asked.join(" ") || "なし"}`);
      else if (!inHand(back.state, u.instanceId)) problems.push(`${label}: 戻すを選んだのに手札にない`);
      else returned += 1;
      const stay = endTurn(s, "stay");
      if (inHand(stay.state, u.instanceId) && !RETURNS_ITSELF.includes(unit.id)) problems.push(`${label}: 戻さないを選んだのに手札にある`);
      const without = endTurn(board("end", { rush: [mk(unit.id)] }), "return");
      if (without.asked.length > 0) problems.push(`${label}: 宣言していないのに聞かれる`);
    }
    if (process.env.SWEEP_SHOW) console.log("returned", returned, smallUnits.length);
    expect(problems).toEqual([]);
  }, 120_000);

  it("相手のターンになったら、ウイングも戻す選択もなくなる", () => {
    const u = mk(target.id);
    const s = applyRocketBoosterDeclaredName(board("end", { rush: [u] }), "player1", target.name);
    const { state } = endTurn(s, "stay");
    expect(state.activePlayer).toBe("player2");
    expect(unitHasWing(state, "player1", state.players.player1.rush[0]!)).toBe(false);
    expect(cardHasWing(state, target.id)).toBe(false);
  });
});
