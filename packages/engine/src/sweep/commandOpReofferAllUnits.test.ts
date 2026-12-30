/**
 * コマンドゾーンから使うオペレーション（「〇〇を持つ自軍ユニットがバトルエリアに出たとき、これをホールドしてもよい」）が、ホールド状態でも、
 * 同じときに働く効果で先にリリースすれば使えることの網羅テスト（rules/commandOpReoffer.ts）。
 *
 * 2026-12-30「全て横展開確認と網羅テストの追加を行って」: 報告 ?s=dZsuWX67（ホールド状態で出たキバをウエイクアップ！でリリースしても
 * 【ダークネスムーンブレイク】が使えない）と同じ原因 = 「ホールドしてもよい」を、同じときのリリースより先に判定していた。
 *
 * - 文面に「自軍コマンドゾーンにある間、…バトルエリアに出たとき、これをホールドしてもよい」を持つカードが、全部登録されている
 * - 全ユニット × 全オペレーション × リリースする効果（自身・RS-029・XG4-022）× 両方の席: リリースされたら必ず選択が開き、使える
 * - リリースしなければ開かない。1 回の進入で 1 枚につき 1 回だけ。選択は必ず終わる（繰り返さない）
 */
import { describe, expect, it } from "vitest";
import { commandOpsWithOffer } from "../rules/commandOpReoffer";
import type { GameState, PlayerId } from "../types/game";
import { SEATS, all, answers, boardOf, card, enterBattle, held, idOf, plain, real, settle, skipOf, units } from "./heldEntryBoard";

const OPS = all.filter((d) => real(d) && /これが自軍コマンドゾーンにある間、[^。]*バトルエリアに出たとき、これをホールドしてもよい/.test(d.text ?? "")).map((d) => d.id);
const RELEASERS = [
  { name: "自身の効果", own: {} },
  { name: "RS-029 勇気の魔法", own: { operation: [card("RS-029", "courage")] } },
  { name: "XG4-022 シュリケンジャー【ニンジャミセン】", own: { rush: [card("XG4-022", "misen")] } },
];

function board(seat: PlayerId, unitId: string, op: string, opHeld: boolean, own: (typeof RELEASERS)[number]["own"]): GameState {
  return boardOf(
    seat,
    {
      operation: own.operation ?? [],
      rush: [card(unitId, "me"), card("RS-036", "mammoth"), ...(own.rush ?? [])],
      command: [card("RS-048", "c0"), card("RK-140", "c1"), card(op, "op", held(opHeld))],
    },
    { rush: [card(plain(4), "e1")], battle: [card(plain(5), "e3")], command: [card("RS-048", "ec1", held(true))] },
  );
}

/** コマンドゾーンの op がホールド状態か（RS-127【バイオ粒子斬り】等でコマンドゾーンを離れたら、リリースされていないのと同じ）。 */
const opHeldNow = (s: GameState, seat: PlayerId) => {
  const op = s.players[seat].command.find((c) => c.instanceId === "op");
  return !op || !!op.commandHeld;
};

/** 出したあと全部の選択に答える。リリースできるなら op を選ぶ（release が false なら選ばない）。op の選択は use なら使う。 */
function resolve(s: GameState, seat: PlayerId, op: string, release: boolean, use: boolean) {
  let released = 0;
  const done = settle(s, (now, p) => {
    if (p.sourceInstanceId === "op") return use ? answers(now).find((a) => a.type !== "skip_effect_choice") : skipOf(now);
    const picks = answers(now);
    const pickOp = picks.find((a) => idOf(a) === "op");
    if (pickOp) {
      if (release && opHeldNow(now, seat)) released++;
      return release ? pickOp : (skipOf(now) ?? picks.find((a) => idOf(a) !== "op"));
    }
    if (!release) return skipOf(now) ?? picks[0];
    return picks.find((a) => a.type === "confirm_effect_choice") ?? picks.find((a) => a.type === "resolve_effect_choice") ?? picks[0];
  });
  const offers = done.opened.filter((p) => p.sourceInstanceId === "op" && p.sourceCardId === op && (p.kind === "confirm" || p.validInstanceIds.includes("op")));
  return { ...done, offers: offers.length, released };
}

/** 全ユニットを 1 回ずつ出し、どのオペレーションの選択が開くかを見る（全部リリース状態でコマンドゾーンに置く）。 */
const matching = new Map<PlayerId, Map<string, (typeof units)[number][]>>();
function matchingUnits(seat: PlayerId, op: string) {
  let byOp = matching.get(seat);
  if (!byOp) {
    byOp = new Map(OPS.map((id) => [id, []]));
    for (const d of units) {
      const s = boardOf(
        seat,
        { rush: [card(d.id, "me"), card("RS-036", "mammoth")], command: [card("RS-048", "c0"), card("RK-140", "c1"), ...OPS.map((id) => card(id, `op-${id}`))] },
        { battle: [card(plain(5), "e3")] },
      );
      const entered = enterBattle(s, "me", { avoid: "op" });
      if (!entered) continue;
      const seen = new Set(settle(entered, (now) => skipOf(now)).opened.map((p) => p.sourceInstanceId));
      for (const id of OPS) if (seen.has(`op-${id}`)) byOp.get(id)!.push(d);
    }
    matching.set(seat, byOp);
  }
  return byOp.get(op)!;
}

describe("コマンドゾーンから使うオペレーション × 同じときのリリース", () => {
  it("文面が該当するカードは、全部リリースされたときの選択を登録している", () => {
    expect([...commandOpsWithOffer()].sort()).toEqual([...OPS].sort());
    expect(OPS.length).toBeGreaterThanOrEqual(5);
  });

  for (const seat of SEATS) {
    describe.each(OPS)(`%s（${seat}）`, (op) => {
      it.each(RELEASERS)("$name でリリースされた全ユニットで選択が開く", ({ own }) => {
        const failures: string[] = [];
        let entered = 0;
        let released = 0;
        for (const d of matchingUnits(seat, op)) {
          const ref = enterBattle(board(seat, d.id, op, false, own), "me", { avoid: "op" });
          if (!ref || resolve(ref, seat, op, false, false).offers === 0) continue;
          entered++;
          const start = enterBattle(board(seat, d.id, op, true, own), "me", { avoid: "op" })!;
          if (resolve(start, seat, op, false, true).offers > 0) failures.push(`${d.id} ${d.name}: リリースしていないのに開いた`);
          const passed = resolve(start, seat, op, true, false);
          if (opHeldNow(passed.state, seat) && passed.offers === 0) continue;
          released++;
          if (passed.offers !== 1) failures.push(`${d.id} ${d.name}: リリースされたのに ${passed.offers} 回開いた`);
          const used = resolve(start, seat, op, true, true);
          if (!used.state.log.some((l) => l.includes(op)) && !opHeldNow(used.state, seat)) failures.push(`${d.id} ${d.name}: 使えない`);
          if (used.state.heldCommandOps) failures.push(`${d.id} ${d.name}: 記録が残った`);
        }
        expect(failures).toEqual([]);
        expect(entered).toBeGreaterThan(0);
        // どの組み合わせで実際にリリースされたかを固定する（0 になったら、このテストは何も見ていない）。
        expect(released > 0).toBe(REACHED.has(`${op}/${own.operation ? "RS-029" : own.rush ? "XG4-022" : "self"}`));
      });
    });
  }
});

/** 実際に「オペレーションがリリースされる」組み合わせ（RS-029 は S ユニット、XG4-022 は「メカ」だけ。自身のリリースは RS-142・XG7-028）。 */
const REACHED = new Set(["XG5-010/XG4-022", "XG5-016/XG4-022", "XG5-017/self", "XG5-017/RS-029", "XG5-017/XG4-022", "XG6-008/XG4-022", "XG7-030/self", "XG7-030/RS-029", "XG7-030/XG4-022"]);

/** 開いた順の「カード:効果」。pick が返した instanceId を選び、無ければ見送る。 */
function trace(s: GameState, pick: (effect: string, ids: string[]) => string | undefined) {
  const order: string[] = [];
  const done = settle(s, (now, p) => {
    const effect = `${p.sourceCardId}:${p.effectId}`;
    order.push(effect);
    const id = pick(effect, p.validInstanceIds);
    return answers(now).find((a) => id !== undefined && idOf(a) === id) ?? (id === "confirm" ? answers(now).find((a) => a.type === "confirm_effect_choice") : undefined) ?? skipOf(now) ?? answers(now)[0];
  });
  return { order, state: done.state };
}
const usedOp = (s: GameState, id: string) => s.log.some((l) => l.includes(id) && /activated|header_command:hold/.test(l));

describe("直したカードごとの確認", () => {
  const mecha = units.find((d) => d.id === "RS-095")!;

  it("XG4-022【ニンジャミセン】で XG5-017 魔法剣キングカリバーをリリースすると、使って1枚ドローできる", () => {
    const s = enterBattle(board("player1", mecha.id, "XG5-017", true, { rush: [card("XG4-022", "misen")] }), "me", { avoid: "op" })!;
    expect(s.heldCommandOps).toEqual([{ playerId: "player1", opInstanceId: "op" }]);
    const hand = s.players.player1.hand.length;
    const { state } = trace(s, (effect, ids) => (effect.startsWith("XG4-022") && ids.includes("op") ? "op" : effect.startsWith("XG5-017") ? "confirm" : undefined));
    expect(usedOp(state, "XG5-017")).toBe(true);
    expect(state.players.player1.hand.length).toBe(hand + 1);
    expect(opHeldNow(state, "player1")).toBe(true);
  });

  it("別のコマンドをリリースしたときと、見送ったときは開かない", () => {
    const s0 = board("player1", mecha.id, "XG5-017", true, { rush: [card("XG4-022", "misen")] });
    const other = { ...s0, players: { ...s0.players, player1: { ...s0.players.player1, command: s0.players.player1.command.map((c) => (c.instanceId === "c0" ? { ...c, commandHeld: true } : c)) } } };
    for (const choice of ["c0", undefined]) {
      const { order, state } = trace(enterBattle(other, "me", { avoid: "op" })!, (effect, ids) => (effect.startsWith("XG4-022") && choice && ids.includes(choice) ? choice : undefined));
      expect(order.some((x) => x.startsWith("XG5-017"))).toBe(false);
      expect(state.heldCommandOps).toBeUndefined();
    }
  });

  it("シュリケンジャーが2体いても、同じオペレーションが使えるのは1回だけ（繰り返さない）", () => {
    const s = enterBattle(board("player1", mecha.id, "XG5-017", true, { rush: [card("XG4-022", "misen"), card("XG4-022", "misen2")] }), "me", { avoid: "op" })!;
    const { order } = trace(s, (effect, ids) => (effect.startsWith("XG4-022") && ids.includes("op") ? "op" : effect.startsWith("XG5-017") ? "confirm" : undefined));
    expect(order.filter((x) => x.startsWith("XG5-017")).length).toBe(1);
  });

  it("次に出たユニットには持ち越さない（条件に合わないユニットが出てリリースしても開かない）", () => {
    let s = trace(enterBattle(board("player1", mecha.id, "XG5-017", true, { rush: [card("RS-048", "next")] }), "me", { avoid: "op" })!, () => undefined).state;
    expect(s.heldCommandOps).toBeUndefined();
    s = { ...s, players: { ...s.players, player1: { ...s.players.player1, operation: [card("RS-029", "courage")] } }, pendingBattleEntry: undefined, activePlayer: "player1" };
    const { order } = trace(enterBattle(s, "next", { avoid: "op" })!, (effect, ids) => (effect.startsWith("RS-029") && ids.includes("op") ? "op" : undefined));
    expect(order.some((x) => x.startsWith("XG5-017"))).toBe(false);
  });

  it("XG7-028 ゴセイアルティメット自身の効果で XG7-030 ゴセイヘッダーをリリースして使える", () => {
    const s = enterBattle(board("player1", "XG7-028", "XG7-030", true, {}), "me", { avoid: "op" })!;
    const { state } = trace(s, (effect, ids) => (ids.includes("op") ? "op" : effect.startsWith("XG7-028") ? "confirm" : undefined));
    expect(usedOp(state, "XG7-030")).toBe(true);
  });

  it("RK-189 ジェイクロッサーにライドして出た「ゴセイ」の S ユニットでも使える", () => {
    // いまのカードには、RC を持つ「ゴセイ」がいない。RC を足した仮の定義で、ビークルの「出たとき」のリリースも同じ扱いになることを見る。
    const s0 = board("player1", "XG4-041", "XG7-030", true, { rush: [card("RK-189", "veh")] });
    const definitions = { ...s0.definitions, "XG4-041": { ...s0.definitions["XG4-041"]!, comboNumber: "RC" as const } };
    const s = enterBattle({ ...s0, definitions }, "me", { vehicle: "veh", avoid: "op" })!;
    const { order, state } = trace(s, (_effect, ids) => (ids.includes("op") ? "op" : undefined));
    expect(order.some((x) => x.startsWith("RK-189"))).toBe(true);
    expect(usedOp(state, "XG7-030")).toBe(true);
  });

  it("XG3-010【ジークの命】を得たホールド状態の L ユニット: ゴセイヘッダーで先にリリースすれば使え、しなければ選択を開かない", () => {
    const large = units.find((d) => d.size === "L" && d.name.includes("ゴセイ") && /タクス|ウイング|レジスト|リード/.test(d.text ?? "") && enterBattle(board("player1", d.id, "XG7-030", false, {}), "me", { avoid: "op" }))!;
    const s0 = board("player1", large.id, "XG7-030", false, {});
    const me = { ...s0.players.player1.rush[0]!, commandHeld: true, stackedCards: [card("XG3-010", "zieg")] };
    const s = enterBattle({ ...s0, players: { ...s0.players, player1: { ...s0.players.player1, rush: [me, ...s0.players.player1.rush.slice(1)] } } }, "me", { avoid: "op" })!;
    const used = trace(s, (effect, ids) => (ids.includes("op") ? "op" : effect.startsWith("XG7-030") ? "me" : effect.startsWith("XG3-010") ? ids[0] : undefined));
    expect(used.order.filter((x) => x.startsWith("XG3-010")).length).toBe(2);
    expect(trace(s, () => undefined).order.some((x) => x.startsWith("XG3-010"))).toBe(false);
  });
});
