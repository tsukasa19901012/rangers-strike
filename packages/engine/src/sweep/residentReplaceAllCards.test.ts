/**
 * 常駐を張り替えるとき、捨札にする自軍常駐（rules/permanentOperation.ts・rules/residentDiscardPick.ts）。
 *
 * 2026-12-29 の報告「常駐とタッグ常駐の2枚が常駐置き場に有る状態で、タッグ常駐を張り替えようと思ったら選択の余地なく常駐が
 * 剥がされてタッグ常駐2枚になってしまう。選べるようにしたい。」
 *
 * - 2枚置けるのは、どちらか1枚がタッグのときだけ（R-ZONE-12・R-KW-TAG-01。atwiki/page-149・page-1297）。
 * - どちらを残してもよければ、プレイヤーが選ぶ。残せる組が1通りなら、選ばずに置く。
 * 全部の常駐オペレーションを、手札から1枚ずつ使って確かめる。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { pickCpuAction } from "../ai";
import type { CardInstance, GameState } from "../types/game";
import { act, choiceIds, inst, legal, pick, playOp, powerCards, releasedCat, resolveAll, skip, canSkip, zoneIds, zoneOf } from "../cardSpec/RK1-001-021.helpers";
import { rushBoard } from "../cardSpec/RM1-001-021.helpers";
import { allCards } from "./allTriggers";

const EFFECT = "resident_discard_pick";
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const residents = allCards.filter((d) => d.type === "operation" && /^\s*※?常駐/.test(text(d)));
const isTag = (d: CardDefinition) => text(d).includes("※タッグ");
const tags = residents.filter(isTag);
const normals = residents.filter((d) => !isTag(d));

/** 効果で盤面が動かない常駐2枚とタッグ2枚（置いておく側）。 */
const N = "RS-434";
const T1 = "RS-521";
const T2 = "RS-525";

const faceUp = (cardId: string, suffix: string): CardInstance => ({ ...inst(cardId, suffix), faceDown: false });
const allCommands = () => (["WB", "MA", "OT", "ET", "DA"] as const).flatMap((cat) => releasedCat(cat, 1));

function board(incoming: string, operation: CardInstance[], extra: Partial<GameState["players"]["player1"]> = {}): GameState {
  return rushBoard(
    { hand: [inst(incoming, "new")], operation, command: allCommands(), power: powerCards(9), deck: Array.from({ length: 20 }, (_, i) => inst("TST-UNIT-0", `d${i}`)), ...extra },
    {},
    [...residents],
  );
}
function use(s: GameState, id: string): GameState {
  const r = playOp(s, "player1", id);
  expect(r.ok, `${id}: ${r.error}`).toBe(true);
  return r.state;
}
const ops = (s: GameState) => zoneIds(s, "player1", "operation");

describe("常駐を張り替えるとき、捨札にする常駐を選ぶ", () => {
  it("対象のカードを読めている", () => {
    expect(tags.map((d) => d.id)).toEqual(expect.arrayContaining(["RS-521", "RS-525", "RK-242", "XG7-039"]));
    expect(tags.length).toBeGreaterThanOrEqual(15);
    expect(normals.length).toBeGreaterThan(30);
  });

  // 報告の形: 常駐＋タッグ → タッグ。
  for (const d of tags) {
    it(`${d.id} ${d.name}: 常駐とタッグがあれば、どちらを捨札にするか選べる`, () => {
      for (const drop of [`${N}:n`, `${T1}:t`]) {
        for (const order of [[inst(N, "n"), inst(T1, "t")], [inst(T1, "t"), inst(N, "n")]]) {
          const s = use(board(d.id, order), `${d.id}:new`);
          expect(s.pendingEffectChoice?.effectId).toBe(EFFECT);
          expect([...choiceIds(s)].sort()).toEqual([`${N}:n`, `${T1}:t`].sort());
          expect(canSkip(s)).toBe(false);
          // 選ぶまでは何も動かない。
          expect(ops(s)).toEqual(order.map((c) => c.instanceId));
          const t = resolveAll(pick(s, drop));
          const kept = drop === `${N}:n` ? `${T1}:t` : `${N}:n`;
          expect(ops(t)).toEqual([kept, `${d.id}:new`]);
          expect(zoneOf(t, "player1", drop)).toBe("discard");
          expect(t.residentDiscardPick).toBeUndefined();
        }
      }
    });
  }

  for (const d of residents) {
    it(`${d.id} ${d.name}: タッグ2枚があれば選べ、それ以外は決まった1枚だけを捨札にする`, () => {
      const two = use(board(d.id, [inst(T1, "a"), inst(T2, "b")]), `${d.id}:new`);
      expect(choiceIds(two)).toEqual([`${T1}:a`, `${T2}:b`]);
      expect(ops(resolveAll(pick(two, `${T2}:b`)))).toEqual([`${T1}:a`, `${d.id}:new`]);

      if (!isTag(d)) {
        // 常駐は1枚まで: タッグでない常駐の方を捨札にするしかない（以前は、タッグが古ければタッグを捨てて、常駐が2枚並んでいた）。
        for (const order of [[inst(N, "n"), inst(T1, "t")], [inst(T1, "t"), inst(N, "n")]]) {
          const s = use(board(d.id, order), `${d.id}:new`);
          expect(s.pendingEffectChoice?.effectId).not.toBe(EFFECT);
          expect(ops(resolveAll(s))).toEqual([`${T1}:t`, `${d.id}:new`]);
        }
      }
      // 1枚だけなら、タッグがからめば2枚並び、からまなければ張り替わる。
      expect(ops(resolveAll(use(board(d.id, [inst(T1, "t")]), `${d.id}:new`)))).toEqual([`${T1}:t`, `${d.id}:new`]);
      expect(ops(resolveAll(use(board(d.id, [inst(N, "n")]), `${d.id}:new`)))).toEqual(isTag(d) ? [`${N}:n`, `${d.id}:new`] : [`${d.id}:new`]);
    });
  }

  it("必要パワーの支払いもコマンドのホールドも1回だけで、使った記録も1回だけ残る", () => {
    const s = use(board("RS-521", [inst(N, "n"), inst(T2, "t")]), "RS-521:new");
    const held = (x: GameState) => x.players.player1.command.filter((c) => c.commandHeld).length;
    expect(held(s)).toBe(1);
    const t = pick(s, `${T2}:t`);
    expect(held(t)).toBe(1);
    expect(t.players.player1.hand).toEqual([]);
    expect(t.pendingEffectChoice).toBeUndefined();
    expect(t.activePlayer).toBe("player1");
    expect(t.phase).toBe("rush");
  });

  it("捨札にした常駐の「常駐置き場を離れるとき」が発動する（RK-016 は重ねたカードを手札に、RS-435 アレは重ねた数だけ自軍ユニットを撃破）", () => {
    const mirror = { ...inst("RK-016", "m"), stackedCards: [inst("TST-UNIT-0", "x")] };
    const a = pick(use(board("RS-521", [mirror, inst(T2, "t")]), "RS-521:new"), "RK-016:m");
    expect(zoneIds(a, "player1", "hand")).toEqual(["TST-UNIT-0:x"]);
    expect(ops(a)).toEqual([`${T2}:t`, "RS-521:new"]);

    const are = { ...inst("RS-435", "a"), stackedCards: [{ ...inst("TST-UNIT-0", "y"), faceDown: true }] };
    const b = resolveAll(pick(use(board("RS-521", [are, inst(T2, "t")], { rush: [inst("TST-UNIT-0", "v")] }), "RS-521:new"), "RS-435:a"));
    expect(zoneOf(b, "player1", "TST-UNIT-0:v")).toBe("discard");
    expect(zoneOf(b, "player1", "TST-UNIT-0:y")).toBe("discard");
    // 残した方の常駐では発動しない。
    const c = resolveAll(pick(use(board("RS-521", [are, inst(T2, "t")], { rush: [inst("TST-UNIT-0", "v")] }), "RS-521:new"), `${T2}:t`));
    expect(zoneOf(c, "player1", "TST-UNIT-0:v")).toBe("rush");
  });

  it("「これを配置するとき」の効果は、選んだあとに1回だけ発動する（RK-021 クロックアップ）", () => {
    const s = use(board("RK-021", [inst(T1, "a"), inst(T2, "b")]), "RK-021:new");
    expect(s.players.player1.deck).toHaveLength(20);
    const t = pick(s, `${T1}:a`);
    expect(t.players.player1.operation.find((c) => c.instanceId === "RK-021:new")?.stackedCards).toHaveLength(9);
    expect(t.players.player1.deck).toHaveLength(11);
  });

  it("相手の RS-265【ラウンドレーダー】（手札からオペレーションを使ったとき）は、選んだあとに1回だけ発動する", () => {
    const base = board("RS-521", [inst(N, "n"), inst(T2, "t")]);
    const s0 = { ...base, players: { ...base.players, player2: { ...base.players.player2, rush: [inst("RS-265", "jet")] } } };
    const s = use(s0, "RS-521:new");
    expect(s.pendingEffectChoice?.effectId).toBe(EFFECT);
    let t = pick(s, `${N}:n`);
    expect(t.pendingEffectChoice?.sourceCardId).toBe("RS-265");
    expect(t.pendingEffectChoice?.playerId).toBe("player2");
    t = skip(t);
    expect(t.pendingEffectChoice).toBeUndefined();
    expect(t.activePlayer).toBe("player1");
  });

  it("RS-325【マジチケット】でコマンドゾーンから使ったときも選べる", () => {
    const s0 = board("TST-UNIT-0", [inst(N, "n"), inst(T2, "t")], { hand: [], rush: [inst("RS-325", "ms")], command: [{ ...inst("RS-521", "c"), commandHeld: false }] });
    const ticket = legal(s0).find((a) => a.type === "use_magi_ticket" && a.instanceId === "RS-521:c");
    expect(ticket).toBeDefined();
    const s = act(s0, ticket!);
    expect(choiceIds(s)).toEqual([`${N}:n`, `${T2}:t`]);
    const t = pick(s, `${T2}:t`);
    expect(ops(t)).toEqual([`${N}:n`, "RS-521:c"]);
    expect(t.players.player1.command).toEqual([]);
    expect(t.players.player1.hand).toEqual([]);
    expect(t.magiTicketPending).toBeUndefined();
  });

  it("XG5-051【天の道】で配置するときも選べる（選ぶまでパワーゾーンに残る）", () => {
    const s0 = rushBoard(
      { hand: [inst("XG5-051", "kb")], operation: [inst(N, "n"), inst(T2, "t")], power: [faceUp("RK-242", "cl"), ...powerCards(7)], command: releasedCat("OT", 1) },
      {},
      [...residents],
    );
    const pay = legal(s0).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "XG5-051:kb");
    const rushed = act(s0, pay!);
    expect(choiceIds(rushed)).toEqual(["RK-242:cl"]);
    const s = pick(rushed, "RK-242:cl");
    expect(choiceIds(s)).toEqual([`${N}:n`, `${T2}:t`]);
    expect(canSkip(s)).toBe(false);
    expect(zoneOf(s, "player1", "RK-242:cl")).toBe("power");
    const t = pick(s, `${T2}:t`);
    expect(ops(t)).toEqual([`${N}:n`, "RK-242:cl"]);
    expect(zoneOf(t, "player1", `${T2}:t`)).toBe("discard");
    expect(t.pendingEffectChoice).toBeUndefined();
  });

  it("CPU も選んで配置まで進む", () => {
    for (const level of [1, 3, 5] as const) {
      const s = use(board("RS-521", [inst(N, "n"), inst(T2, "t")]), "RS-521:new");
      const a = pickCpuAction(s, "player1", level);
      expect(a?.type, `Lv${level}`).toBe("resolve_effect_choice");
      const r = applyAction(s, a!);
      expect(r.ok && r.state.players.player1.operation.map((c) => c.instanceId), `Lv${level}`).toContain("RS-521:new");
    }
  });
});
