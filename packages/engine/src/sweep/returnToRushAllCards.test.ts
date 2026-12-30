/**
 * ユニットがバトルエリアからラッシュエリアに戻ったときの誘発（RS-417 冥府神サイクロプス【消滅の緋色】・RS-441 バトルコサック
 * 【コサックダンス】・「これが…戻るとき」）が、戻し方によらず発動する（rules/returnToRush.ts）。
 *
 * 2026-12-30、サイクロプスがスタートフェイズと RS-141 紐男爵で戻ったときしか発動していなかったのを直した。戻すカードの全部の盤面
 * （testing/returnRoutes.ts）で確かめる。カード別テスト（cardSpec）の全部の操作も testing/applyAudit.setup.ts が同じ見方で見張る。
 */
import { afterEach, describe, expect, it } from "vitest";
import { getFullPlayableCardById, isSameCardIdentity } from "@rangers-strike/cards";
import { pickCpuAction } from "../ai/index";
import { act, choiceIds, damageOf, deckCards, inst, pick, skip, st, zoneOf } from "../cardSpec/XG1-041-060.helpers";
import { applyAction } from "../core/applyAction";
import { setApplyAudit } from "../core/applyAudit";
import { captureCardBaseline, findCardConservationViolations } from "../core/cardConservation";
import { opponent, windowOpen } from "../core/helpers";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { NC_ESTABLISHED_RULE } from "../rules/legend1/set7NamedEffectsA";
import { addTurnRuleModifier } from "../core/scopedModifiers";
import { RETURN_ROUTES, type ReturnRoute } from "../testing/returnRoutes";
import { openedAndWaiting, returnToRushProblems } from "../testing/returnToRushAudit";
import { DOWN, LAW, SECOND, stackedOn, UP } from "../testing/residentPickBoards";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { allCards } from "./allTriggers";

const nfkc = (s: string | undefined) => (s ?? "").normalize("NFKC");
const UNIT = "RET-UNIT:u";
const unitOf = (r: ReturnRoute) => r.self ?? UNIT;

afterEach(() => setApplyAudit(null));

/** 戻す操作の直前の盤面とその操作。 */
function captureReturn(route: ReturnRoute, unit = unitOf(route)): { before: GameState; action: GameAction } {
  let found: { before: GameState; action: GameAction } | undefined;
  setApplyAudit((before, action, after) => {
    if (before.players[route.owner].battle.some((c) => c.instanceId === unit) && after.players[route.owner].rush.some((c) => c.instanceId === unit)) found = { before, action };
  });
  route.run(unit);
  setApplyAudit(null);
  expect(found, `${route.name}: ${unit} が戻る操作がない`).toBeDefined();
  return found!;
}

/** 戻す直前の盤面に手を加えて、戻す。 */
function returnWith(route: ReturnRoute, tweak: (s: GameState) => GameState, unit?: string): GameState {
  const { before, action } = captureReturn(route, unit);
  const tweaked = tweak(before);
  const definitions = { ...tweaked.definitions };
  for (const p of Object.values(tweaked.players)) {
    for (const zone of [p.battle, p.rush, p.operation, p.power, p.hand, p.deck, p.command, p.discard]) {
      for (const c of zone) for (const id of [c.cardId, ...(c.stackedCards ?? []).map((x) => x.cardId)]) definitions[id] ??= getFullPlayableCardById(id)!;
    }
  }
  return act({ ...tweaked, definitions }, action);
}

/** 戻るユニットの敵軍に、サイクロプス n 体と、重ねたカード3枚の常駐オペレーションを置く。 */
const cyclops = (route: ReturnRoute, n = 1) => (s: GameState): GameState => {
  const pid = opponent(route.owner);
  const p = s.players[pid];
  return { ...s, players: { ...s.players, [pid]: { ...p, rush: [...p.rush, ...Array.from({ length: n }, (_, i) => inst("RS-417", `cy${i}`))], operation: [stackedOn(LAW), ...p.operation] } } };
};
const scarlet = (s: GameState, unit: string) => openedAndWaiting(s).filter((c) => c.sourceCardId === "RS-417" && c.sourceInstanceId === unit);

describe("対象のカードを漏れなく挙げている", () => {
  it("文面にバトルエリアからラッシュエリアへの戻しがあるカードは、全部どれかに分けてある", () => {
    const groups: Record<string, string[]> = {
      // S ユニットを戻す（下の盤面で確かめる）。
      戻す: ["RK-026", "RK-055", "RK-095", "RK-170", "RK-203", "RK-234", "RK-320", "RM-061", "RM-062", "RS-003", "RS-006", "RS-138", "RS-141", "RS-192", "RS-221", "RS-313", "RS-444", "RS-445", "XG1-046", "XG2-090", "XG6-029", "XG6-054", "XP-026"],
      // M・L ユニットだけを戻す（サイクロプスは S ユニットだけ）。
      "戻す（M・L）": ["RK-148", "RS-440", "RS-452", "XG1-012", "XG5-032"],
      // 戻ったときに発動する。
      発動する: ["PK-008", "RK-074", "RK-155", "RK-156", "RK-157", "RK-232", "RS-135", "RS-394", "RS-395", "RS-417", "RS-441", "XG1-060", "XG1-100", "XG2-048", "XG3-098", "XG4-027", "XG4-050", "XG7-033", "XP-026"],
      // 戻せない・戻すかわりに、の制限。
      制限: ["RK-153", "RM-052", "RS-648", "RS-652", "SR-007", "XG1-084", "XG2-006"],
      // ほかのゾーンの話（手札・山札に戻す）。
      関係ない: ["RK-205", "RM-004", "XG4-023", "XG4-031"],
    };
    const listed = new Set(Object.values(groups).flat());
    const found = allCards.filter((d) => /ラッシュエリア[^。]{0,12}戻|戻[^。]{0,20}ラッシュエリア/.test(nfkc(d.text))).map((d) => d.id);
    expect(found.filter((id) => !listed.has(id))).toEqual([]);
    expect([...listed].filter((id) => !found.includes(id))).toEqual([]);
    // 文面の「戻す」のほか、置きかえ（RS-118）でも戻ったと扱う（atwiki/page-292 Q1）。
    expect([...groups["戻す"]!, "RS-118"].filter((id) => !RETURN_ROUTES[id])).toEqual([]);
  });
});

describe("RS-417 冥府神サイクロプス — 敵軍 S ユニットが戻るたび", () => {
  for (const [id, route] of Object.entries(RETURN_ROUTES)) {
    it(`${id} ${route.name}: 発動し、選べば撃破、見送ればいないときと同じように進む`, () => {
      const unit = unitOf(route);
      const problems: string[] = [];
      let seen = 0;
      setApplyAudit((before, action, after) => {
        problems.push(...returnToRushProblems(before, action, after, (c) => (seen += c.instanceId === unit ? 1 : 0)));
      });
      route.run(unit);
      setApplyAudit(null);
      expect(problems).toEqual([]);
      expect(seen).toBe(1);
    });

    it(`${id} ${route.name}: サイクロプスが2体なら2回発動し、1体目で撃破したら2体目は発動しない（faq-card-6 RS-417 Q2）`, () => {
      const unit = unitOf(route);
      let s = returnWith(route, cyclops(route, 2), unit);
      const count = scarlet(s, unit).length + (s.pendingBattleToRushQueue ?? []).filter((e) => e.startsWith("cyclops_scarlet::") && e.endsWith(unit)).length;
      expect(count).toBe(2);
      // XP-026 は、戻った自分の効果（【アクセルグランツァー】）が先。
      if (route.self === "XP-026:u") s = skip(s);
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-417");
      expect([...choiceIds(s)].sort()).toEqual([`${LAW}:op`, UP, DOWN, SECOND].sort());
      const skipped = skip(s);
      expect(skipped.pendingEffectChoice?.sourceCardId).toBe("RS-417");
      expect(scarlet(skipped, unit).length).toBe(1);
      s = pick(s, DOWN);
      expect(zoneOf(s, route.owner, unit)).not.toBe("rush");
      expect(scarlet(s, unit)).toEqual([]);
      expect(zoneOf(s, opponent(route.owner), DOWN)).toBe("discard");
      expect(zoneOf(s, opponent(route.owner), `${LAW}:op`)).toBe("operation");
    });

    it(`${id} ${route.name}: 常駐置き場にカードがなければ発動しない`, () => {
      const s = returnWith(route, (b) => {
        const p = opponent(route.owner);
        return { ...cyclops(route)(b), players: { ...b.players, [p]: { ...b.players[p], rush: [...b.players[p].rush, inst("RS-417", "cy0")], operation: [] } } };
      });
      expect(scarlet(s, unitOf(route))).toEqual([]);
    });

    it(`${id} ${route.name}: 戻したユニットと同じ軍のサイクロプスは発動しない`, () => {
      const s = returnWith(route, (b) => {
        const p = b.players[route.owner];
        return { ...b, players: { ...b.players, [route.owner]: { ...p, rush: [...p.rush, inst("RS-417", "cy0")], operation: [...p.operation, stackedOn(LAW)] } } };
      });
      expect(scarlet(s, unitOf(route))).toEqual([]);
    });
  }

  it("M・L ユニットが戻っても発動しない（「敵軍Sユニット」）", () => {
    const route = RETURN_ROUTES["RS-141"]!;
    for (const big of ["RS-035:u", "RS-135:u"]) expect(scarlet(returnWith(route, cyclops(route), big), big)).toEqual([]);
  });

  it("バトルエリアのサイクロプスは発動しない（「自軍ラッシュエリアにある間」）", () => {
    const route = RETURN_ROUTES["RS-003"]!;
    const s = returnWith(route, (b) => ({ ...b, players: { ...b.players, player2: { ...b.players.player2, battle: [inst("RS-417", "cy")], operation: [stackedOn(LAW)] } } }));
    expect(scarlet(s, UNIT)).toEqual([]);
  });

  it("同時に4体戻れば、4体それぞれに発動する（faq-card-6 RS-417 Q3）", () => {
    // ミスアメリカ自身も「女」の S ユニットなので戻る。
    const route = RETURN_ROUTES["RS-445"]!;
    const more = ["m1", "m2"].map((x) => inst("RET-UNIT", x));
    let s = returnWith(route, (b) => cyclops(route)({ ...b, players: { ...b.players, player1: { ...b.players.player1, battle: [...b.players.player1.battle, ...more] } } }));
    const ids = [UNIT, ...more.map((c) => c.instanceId), "RS-445:me"];
    for (const [i, spent] of [DOWN, UP, SECOND, `${LAW}:op`].entries()) {
      expect(s.pendingEffectChoice?.sourceCardId, `${i}`).toBe("RS-417");
      s = pick(s, spent);
    }
    for (const x of ids) expect(zoneOf(s, "player1", x)).toBe("discard");
    expect(s.players.player2.operation).toEqual([]);
  });
});

describe("戻した効果の残りは、サイクロプスを解決した後に続ける", () => {
  for (const id of ["RS-221", "RS-313", "RK-234"]) {
    const route = RETURN_ROUTES[id]!;
    it(`${id} ${route.name}: 戻したユニットが撃破されたら、バトルさせる相手は選ばない`, () => {
      const s = pick(returnWith(route, cyclops(route)), DOWN);
      expect(zoneOf(s, "player2", UNIT)).toBe("discard");
      expect(s.pendingEffectChoice?.sourceCardId).not.toBe(id);
      expect(zoneOf(s, "player2", "RET-OTHER:o")).toBe("rush");
      expect(damageOf(s, "player2")).toBe(0);
    });
    it(`${id} ${route.name}: 見送れば、戻したユニットとバトルさせる相手を選ぶ`, () => {
      const s = skip(returnWith(route, cyclops(route)));
      expect(s.pendingEffectChoice?.sourceCardId).toBe(id);
      expect(choiceIds(s)).toEqual(["RET-OTHER:o"]);
      const fought = pick(s, "RET-OTHER:o");
      expect(zoneOf(fought, "player2", "RET-OTHER:o")).toBe("discard");
      expect(zoneOf(fought, "player2", UNIT)).toBe("rush");
    });
  }

  it("RS-221 タイムイエロー: ほかに敵軍ラッシュエリアのユニットがいなければ、1点ダメージを与え、サイクロプスも発動する", () => {
    const route = RETURN_ROUTES["RS-221"]!;
    let s = returnWith(route, (b) => cyclops(route)({ ...b, players: { ...b.players, player2: { ...b.players.player2, rush: [] } } }));
    for (let i = 0; i < 4 && s.pendingDamagePayment; i++) s = act(s, getLegalActions(s).find((a) => a.type === "resolve_damage_payment")!);
    expect(damageOf(s, "player2")).toBe(1);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-417");
    expect(zoneOf(pick(s, UP), "player2", UNIT)).toBe("discard");
  });

  it("RS-141 紐男爵: 戻したユニットを撃破しても、後半の「バトルエリアに出す」は行う（faq-card-6 RS-417 Q4）", () => {
    const route = RETURN_ROUTES["RS-141"]!;
    const s = pick(returnWith(route, cyclops(route)), DOWN);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-141");
    expect(choiceIds(s)).toEqual(["RET-OTHER:o"]);
  });

  it("ターンを終えるときに戻したら、サイクロプスを解決した後に、残りの「ターンを終えるとき」へ進む", () => {
    const route = RETURN_ROUTES["RS-138"]!;
    const second = { ...inst("RS-138", "u2"), activatedNcEffects: ["jet_skateboard"] };
    const s = returnWith(route, (b) => cyclops(route)({ ...b, players: { ...b.players, player1: { ...b.players.player1, battle: [...b.players.player1.battle, second] } } }));
    for (const next of [skip(s), pick(s, DOWN)]) {
      expect(next.phase).toBe("end");
      expect(next.activePlayer).toBe("player1");
      expect(choiceIds(next)).toContain("RS-138:u2");
      const ended = skip(next);
      expect(ended.activePlayer).toBe("player2");
      expect(ended.turn).toBe(s.turn + 1);
    }
  });
});

describe("「これが自軍バトルエリアからラッシュエリアに戻るとき」のカードも、戻し方によらず発動する", () => {
  /** 発動の条件（敵軍ラッシュエリアのユニット・自軍コマンド・山札・手札・常駐置き場・パワー）をそろえる。 */
  const ready = (route: ReturnRoute) => (s: GameState): GameState => {
    const me = s.players[route.owner];
    const foe = s.players[opponent(route.owner)];
    return {
      ...s,
      players: {
        ...s.players,
        [route.owner]: { ...me, command: me.command.length > 0 ? me.command : [inst("TST-OP-OT", "rdy")], operation: [...me.operation, stackedOn("RS-256", "R")], deck: [...me.deck, ...deckCards(3, "rd")], power: [...me.power, inst("RS-395", "beta"), inst("RS-394", "alpha"), inst("RK-150", "vm")] },
        [opponent(route.owner)]: { ...foe, rush: [...foe.rush, inst("TST-UNIT-0", "rdy")], hand: [...foe.hand, inst("TST-UNIT-0", "rdh")], deck: [...foe.deck, ...deckCards(3, "rf")] },
      } as GameState["players"],
    };
  };
  const S_CARDS = ["PK-008", "RK-074", "RK-157", "XG1-060", "XG1-100", "XG2-048", "XG3-098", "XG7-033", "XP-026"];
  const any = (route: ReturnRoute) => !route.self;
  for (const [id, route] of Object.entries(RETURN_ROUTES).filter(([, r]) => any(r))) {
    it(`${id} ${route.name}: S ユニット${S_CARDS.length}枚`, () => {
      for (const c of S_CARDS) {
        const unit = `${c}:u`;
        // 戻す効果の条件（「仮面ライダー」「女」「メカ」「獣」・スクラム）を満たさないカードは、その効果では戻らない。
        const text = getFullPlayableCardById(c)!;
        const f = text.features ?? [];
        const fits: Record<string, boolean> = { "RK-026": f.includes("仮面ライダー"), "RS-444": f.includes("獣"), "RS-445": f.includes("女"), "RK-170": f.includes("メカ"), "RM-061": /スクラム/.test(nfkc(text.text)), "RM-062": f.includes("女"), "RK-095": text.comboNumber === "RC" };
        if (fits[id] === false) continue;
        const s = returnWith(route, ready(route), unit);
        const opened = openedAndWaiting(s).some((x) => x.sourceInstanceId === unit && isSameCardIdentity(x.sourceCardId, c));
        expect(opened || (s.pendingBattleToRushQueue ?? []).includes(unit), `${id} で戻した ${c} ${text.name}`).toBe(true);
      }
    });
  }

  it("RS-141 紐男爵で戻した M・L ユニット（RS-135・RS-394・RS-395・RK-155）", () => {
    const route = RETURN_ROUTES["RS-141"]!;
    for (const c of ["RS-135", "RS-394", "RS-395", "RK-155"]) {
      const s = returnWith(route, ready(route), `${c}:u`);
      expect(openedAndWaiting(s).some((x) => x.sourceInstanceId === `${c}:u`), c).toBe(true);
      expect(openedAndWaiting(s).some((x) => x.sourceCardId === "RS-141"), `${c}: 後半が残る`).toBe(true);
    }
  });

  it("戻ったユニットの効果とサイクロプスは、両方とも発動する", () => {
    const route = RETURN_ROUTES["RS-003"]!;
    const s = returnWith(route, (b) => cyclops(route)(ready(route)(b)), "XG1-100:u");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG1-100");
    expect(scarlet(s, "XG1-100:u").length).toBe(1);
    expect(skip(s).pendingEffectChoice?.sourceCardId).toBe("RS-417");
  });
});

describe("RS-441 バトルコサック【コサックダンス】— 自軍ユニットが戻るたび", () => {
  const dance = (route: ReturnRoute) => (s: GameState): GameState => ({
    ...s,
    players: { ...s.players, [route.owner]: addTurnRuleModifier(s.players[route.owner], `${NC_ESTABLISHED_RULE}:kosakudansu`, { sourceCardId: "RS-441" }) },
  });
  for (const [id, route] of Object.entries(RETURN_ROUTES)) {
    // 自軍ターンの NC の効果なので、自軍ターン中に自軍ユニットが戻るものだけ。
    if (route.owner !== "player1" || ["RM-062", "RS-006", "RK-320", "XG2-090", "XG1-046"].includes(id)) continue;
    it(`${id} ${route.name}`, () => {
      const s = returnWith(route, dance(route));
      const opened = openedAndWaiting(s).filter((c) => c.sourceCardId === "RS-441");
      expect(opened.map((c) => c.validInstanceIds)).toEqual([[unitOf(route)]]);
    });
  }
});

describe("スタートフェイズの戻しで冥府神サイクロプスが発動しても、チャージフェイズへ進む", () => {
  // 相手がサイクロプスに答えて終わると、「戻す」が最後のときに次へ進まず、どちらも打つ手がなくなっていた（2026-12-30）。
  const STEPS = ["release_start_commands", "draw", "return_all_battle_to_rush"] as const;
  const orders = STEPS.flatMap((a) => STEPS.filter((b) => b !== a).map((b) => [a, b, STEPS.find((c) => c !== a && c !== b)!] as const));
  for (const order of orders) {
    for (const units of [1, 2, 3]) {
      it(`${order.map((x) => ({ release_start_commands: "リリース", draw: "ドロー", return_all_battle_to_rush: "戻す" })[x]).join("→")}・${units}体`, () => {
        for (const answer of ["skip_effect_choice", "resolve_effect_choice"] as const) {
          let s = st(
            {
              activePlayer: "player2",
              phase: "start",
              player1: { deck: deckCards(6), rush: [inst("RS-417", "cy")], operation: [stackedOn(LAW)] },
              player2: { deck: deckCards(6, "e"), battle: Array.from({ length: units }, (_, i) => inst("TST-UNIT-0", `u${i}`)), command: [{ ...inst("TST-OP-OT", "h"), commandHeld: true }] },
            },
            [getFullPlayableCardById("RS-417")!, getFullPlayableCardById(LAW)!, ...stackedOn(LAW).stackedCards!.map((c) => getFullPlayableCardById(c.cardId)!)],
          );
          s = { ...s, players: { ...s.players, player2: { ...s.players.player2, hasDrawnThisStart: false, hasReturnedBattleThisStart: false, hasReleasedCommandsThisStart: false } } };
          let asked = 0;
          for (let i = 0; i < 20 && (s.phase === "start" || s.pendingEffectChoice); i++) {
            const actions = getLegalActions(s);
            const next = s.pendingEffectChoice ? actions.filter((a) => a.type === answer).pop() : order.map((t) => actions.find((a) => a.type === t && !("instanceId" in a && a.instanceId))).find(Boolean);
            expect(next, `${answer} ${i}手目: ${s.phase} で打つ手がない`).toBeDefined();
            if (s.pendingEffectChoice) asked++;
            s = act(s, next!);
          }
          expect(asked).toBe(units);
          expect(s.phase).toBe("charge");
          expect(s.activePlayer).toBe("player2");
          expect(s.players.player2.battle).toEqual([]);
          expect(s.players.player2.rush.length).toBe(answer === "skip_effect_choice" ? units : 0);
        }
      });
    }
  }
});

describe("CPU 戦", () => {
  for (const [id, route] of Object.entries(RETURN_ROUTES)) {
    it(`${id} ${route.name}: CPU の全レベルが答えられ、CPU 同士で続けて止まらずに終わる`, async () => {
      const fill = (s: GameState): GameState => {
        const f = (p: PlayerId) => ({ ...s.players[p], deck: [...s.players[p].deck, ...deckCards(6, `${p}x`)] });
        return { ...s, players: { player1: f("player1"), player2: f("player2") } };
      };
      let s = returnWith(route, (b) => fill(cyclops(route)(b)));
      if (route.self === "XP-026:u") s = skip(s);
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-417");
      for (const level of [1, 2, 3, 4, 5, 6, 7] as const) {
        const action = pickCpuAction(s, getActionPlayerId(s), level);
        expect(applyAction(s, action!).ok, `Lv${level}`).toBe(true);
      }
      const cards = captureCardBaseline(s);
      let steps = 0;
      for (; steps < 1200 && !s.winner; steps++) {
        if (steps % 50 === 0) await yieldToEventLoop();
        const action = pickCpuAction(s, getActionPlayerId(s), 1) ?? getLegalActions(s)[0];
        expect(action, `step ${steps} ${windowOpen(s)}`).toBeDefined();
        const r = applyAction(s, action!);
        expect(r.ok, `${JSON.stringify(action)} ${r.error}`).toBe(true);
        s = r.state!;
      }
      expect(s.winner, `${steps}手`).toBeTruthy();
      expect(findCardConservationViolations(cards, s)).toEqual([]);
    }, 120_000);
  }
});
