/**
 * 常駐置き場のカード（常駐オペレーションと、重ねたカード）を扱う全カードの横展開（2026-12-30 ユーザー「全て横展開確認と網羅テストの追加を行って」）。
 *
 * 1. 文面・追加条件に「常駐置き場」「常駐している」とある全カードを、常駐置き場のカードの扱い方で分ける。新しいカードが増えて分けていなければ落ちる。
 * 2. 「常駐置き場からカードを1枚選び」の5枚 × 全部の常駐オペレーション × 選ぶカード（常駐そのもの・オモテ・ウラ）: 動く先と、カードが消えも増えもしないこと。
 * 3. タッグで常駐が2枚並び、両方に重ねたカードがあるとき。
 * 4. 「常駐しているオペレーションを選ぶ」カードは、重ねたカードを選べない（常駐オペレーションだけ）。磁雷神の常駐置き場は、重ねたカードも選ばれない。
 * 5. 後ろで待つ選択: 先の選択で重ねたカードがなくなったら、次の選択の候補から外れる。
 * 6. CPU の全レベル、CPU 同士で最後まで進むこと。
 * 7. オンライン対戦の表示: 選ぶ側にはウラ向きのまま渡り、相手には何のカードか渡らない。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { captureCardBaseline, findCardConservationViolations } from "../core/cardConservation";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { pickCpuAction } from "../ai/index";
import { act, canSkip, choiceIds, confirm, deckCards, enter, inst, ncAt, pick, rcAt, resolveAll, spOf, st, tryAct, zoneOf } from "../cardSpec/XG1-041-060.helpers";
import { DOWN, enemyReturns, LAW, RESIDENT_PICK_BOARDS, SECOND, stackedOn, UP } from "../testing/residentPickBoards";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState } from "../types/game";
import { createIdAliasTable, redactNewLogLines, resolveViewAction, viewFor } from "../view/viewFor";
import { allCards, runAllWays } from "./allTriggers";
import type { Tweak } from "./effectBoard";
import { examine } from "./watch/staleChoice";

const nfkc = (s: string | undefined) => (s ?? "").normalize("NFKC");
const textOf = (d: (typeof allCards)[number]) => nfkc(d.text) + nfkc((d.rushAdditionalCondition as { text?: string } | undefined)?.text);

/** 常駐置き場のカードの扱い方。右は、重ねたカードの扱いを確かめているテスト。 */
const AUDIT: Record<string, Record<string, string>> = {
  "常駐置き場のカードを選ぶ（重ねたカードも候補）": {
    "RS-414": "ここ", "RS-417": "ここ", "RS-418": "ここ", "RK-157": "ここ", "RK-184": "ここ",
    "RS-645": "sweep/residentStackAllCards", "XG1-002": "sweep/residentStackAllCards", "XG1-051": "cardSpec/XG1-041-060.b", "XG6-048": "cardSpec/XG6-045-065.a",
    "RK-140": "cardSpec/RK7-127-147.b", "BK-011": "cardSpec/BK1-001-019.b", "BK-012": "cardSpec/BK1-001-019.b", "BK-018": "cardSpec/BK1-001-019.c",
  },
  "常駐しているオペレーションを選ぶ（重ねたカードは候補にしない）": { "RS-130": "ここ", "RS-449": "ここ", "RK-237": "ここ", "XG4-068": "ここ", "XG5-068": "ここ" },
  "重ねたカードだけを選ぶ": { "RK-203": "cardSpec/RK10-190-210.b", "RK-265": "cardSpec/RK13-253-273.b", "RM-059": "ここ" },
  "枚数を数える（重ねたカードも数える）": {
    "RS-409": "sweep/residentStackAllCards", "RK-102": "cardSpec/RK5-085-105.c", "RK-227": "cardSpec/RK11-211-231.c", "XG2-065": "cardSpec/XG2-062-081.a", "XG4-057": "cardSpec/XG4-044-063.b",
  },
  "追加条件で捨札にする（重ねたカードも素材）": { "SK-004": "cardSpec の SK-004", "RK-277": "cardSpec/RK14-274-294" },
  "常駐置き場のカードを相手に選ばせない（重ねたカードも守る）": { "XG1-081": "ここ" },
  "常駐オペレーションを配置する": { "RS-411": "山札から配置", "XG5-051": "パワーゾーンから配置" },
  "常駐置き場からラッシュする": { "XG4-052": "rules/rushFromHandOnly" },
  "自分に重ねる・離れるときの文面": {
    "RK-016": "", "RK-021": "", "RK-022": "", "RK-075": "", "RK-078": "", "RK-080": "", "RK-081": "", "RK-082": "", "RK-103": "", "RS-256": "", "RS-435": "", "RS-437": "", "XG2-070": "",
  },
};

const residents = allCards.filter((d) => d.type === "operation" && nfkc(d.text).includes("常駐"));
const PICKS = [UP, DOWN, SECOND];
const inHand = (cardId: string) => cardId === "RK-016" || cardId === "RK-075";
const count = (s: GameState, zone: "discard" | "hand", id: string) => s.players.player1[zone].filter((c) => c.instanceId === id).length;

describe("常駐置き場のカードを扱う全カード", () => {
  it("文面・追加条件に常駐置き場のカードが出てくるカードは、すべて扱い方を分けてある", () => {
    const found = allCards.filter((d) => /常駐置き?場|常駐している|軍常駐の上/.test(textOf(d))).map((d) => d.id);
    expect(found.sort()).toEqual(Object.values(AUDIT).flatMap((m) => Object.keys(m)).sort());
  });
});

describe("5枚 × 全部の常駐オペレーション × 選ぶカード", () => {
  it("常駐オペレーションがそろっている", () => expect(residents.length).toBeGreaterThan(70));
  for (const [id, board] of Object.entries(RESIDENT_PICK_BOARDS)) {
    it(id, async () => {
      for (const d of residents) {
        await yieldToEventLoop();
        const open = board.open([stackedOn(d.id)]);
        const base = `${d.id}:op`;
        const name = `${id} × ${d.id}`;
        expect(open.pendingEffectChoice?.sourceCardId, name).toBe(id);
        expect([...choiceIds(open)].sort(), name).toEqual([base, ...PICKS].sort());
        const cards = captureCardBaseline(open);
        for (const target of [base, ...PICKS]) {
          const s = act(open, { type: "resolve_effect_choice", playerId: "player1", instanceId: target });
          const label = `${name} → ${target}`;
          expect(findCardConservationViolations(cards, s), label).toEqual([]);
          expect(s.pendingEffectChoice?.sourceInstanceId === open.pendingEffectChoice!.sourceInstanceId && s.pendingEffectChoice?.sourceCardId === id, label).toBe(false);
          expect(count(s, board.to, target), label).toBe(1);
          if (target === base) {
            for (const x of PICKS) expect(count(s, inHand(d.id) ? "hand" : "discard", x), label).toBe(1);
            expect(s.players.player1.operation, label).toEqual([]);
          } else {
            const op = s.players.player1.operation.find((c) => c.instanceId === base);
            expect((op?.stackedCards ?? []).map((c) => c.instanceId), label).toEqual(PICKS.filter((x) => x !== target));
          }
          expect(findCardConservationViolations(cards, resolveAll(s)), label).toEqual([]);
        }
      }
    }, 300_000);

    it(`${id}: タッグで常駐が2枚並んでいれば、両方の重ねたカードから選べ、選んだほうだけが動く`, () => {
      const open = board.open([stackedOn(LAW), stackedOn("RK-242", "B")]);
      const second = [`RK-242:opB`, ...PICKS.map((x) => `${x}B`)];
      expect([...choiceIds(open)].sort()).toEqual([`${LAW}:op`, ...PICKS, ...second].sort());
      const cards = captureCardBaseline(open);
      const one = act(open, { type: "resolve_effect_choice", playerId: "player1", instanceId: `${DOWN}B` });
      expect(one.players.player1.operation.map((o) => o.stackedCards?.length)).toEqual([3, 2]);
      const base = act(open, { type: "resolve_effect_choice", playerId: "player1", instanceId: "RK-242:opB" });
      expect(base.players.player1.operation.map((o) => o.instanceId)).toEqual([`${LAW}:op`]);
      for (const s of [one, base]) expect(findCardConservationViolations(cards, s)).toEqual([]);
    });
  }

  it("RS-435 アレそのものを捨札にすると、離れるときの撃破（重ねた枚数ぶん自軍ユニットを選ぶ）も続く", () => {
    const s = pick(RESIDENT_PICK_BOARDS["RS-414"]!.open([stackedOn("RS-435")]), "RS-435:op");
    expect(s.pendingEffectChoice?.sourceCardId === "RS-435" || zoneOf(resolveAll(s), "player1", "RS-414:me") === "discard").toBe(true);
  });
});

it("RS-418: アカレッド【ソウル降臨】で発動する NC を無効にするときも、重ねたカードを選べる（faq-card-6 RS-421 Q5）", () => {
  const entered = enter(
    st({
      activePlayer: "player2",
      player1: { battle: [inst("RS-418", "me")], operation: [stackedOn(LAW)], deck: deckCards(3) },
      player2: { rush: [inst("RS-421", "ak")], command: [{ ...inst("RS-099", "hr"), commandHeld: false }], deck: deckCards(3, "e") },
    }),
    "RS-421:ak",
    "player2",
  );
  const pay = getLegalActions(entered).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "RS-421:ak");
  let s = pay ? applyAction(applyAction(entered, pay).state!, { type: "resolve_command_payment", playerId: "player2", commandInstanceIds: ["RS-099:hr"] }).state! : pick(entered, "RS-099:hr");
  expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-418");
  expect([...choiceIds(s)].sort()).toEqual([`${LAW}:op`, ...PICKS].sort());
  s = resolveAll(pick(s, DOWN));
  expect(count(s, "discard", DOWN)).toBe(1);
  expect(spOf(s, "player2", "RS-421:ak")).toBe(0);
});

describe("常駐しているオペレーションを選ぶカードは、重ねたカードを候補にしない", () => {
  const own = () => stackedOn(LAW);
  const foe = () => stackedOn("RK-021", "E");
  const BASES = [`${LAW}:op`, "RK-021:opE"].sort();
  const boards: Record<string, () => GameState> = {
    "RS-130": () => ncAt("RS-130:me", 4, { operation: [own()] }, { operation: [foe()] }),
    "RS-449": () => ncAt("RS-449:me", 3, { operation: [own()] }, { operation: [foe()] }),
    "RK-237": () => confirm(enter(st({ player1: { rush: [inst("RK-237", "me")], operation: [own()], deck: deckCards(3) }, player2: { operation: [foe()], deck: deckCards(3, "e") } }), "RK-237:me")),
    "XG4-068": () => enter(st({ player1: { rush: [inst("XG4-068", "me")], operation: [own()], deck: deckCards(3) }, player2: { operation: [stackedOn("RK-075", "E")], deck: deckCards(3, "e") } }), "XG4-068:me"),
    "XG5-068": () => rcAt("XG5-068:me", { operation: [own()] }, { operation: [foe()] }),
  };
  for (const [id, open] of Object.entries(boards)) {
    it(id, () => {
      const s = open();
      expect(s.pendingEffectChoice?.sourceCardId).toBe(id);
      const bases = id === "XG4-068" ? choiceIds(s).filter((x) => /:op/.test(x)) : BASES;
      expect([...choiceIds(s)].sort()).toEqual([...bases].sort());
      const cards = captureCardBaseline(s);
      for (const target of choiceIds(s)) expect(findCardConservationViolations(cards, resolveAll(pick(s, target))), `${id} → ${target}`).toEqual([]);
    });
  }

  it("RM-059 は、重ねたカードだけを候補にする", () => {
    const s = enter(st({ player1: { rush: [inst("RM-059", "me"), inst("TST-UNIT-0", "w")], operation: [own()], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }), "TST-UNIT-0:w");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RM-059");
    expect([...choiceIds(s)].sort()).toEqual([...PICKS].sort());
  });

  it("XG1-081 磁雷神があれば、相手は重ねたカードも選べない", () => {
    const denji = (rush: CardInstance[]) => ncAt("XG1-002:me", 2, {}, { operation: [stackedOn(LAW)], rush });
    expect(choiceIds(denji([])).length).toBe(4);
    expect(denji([inst("XG1-081", "jr")]).pendingEffectChoice?.sourceCardId).not.toBe("XG1-002");
  });
});

describe("後ろで待つ選択は、なくなった重ねたカードを候補に残さない", () => {
  for (const [id, board] of Object.entries(RESIDENT_PICK_BOARDS)) {
    it(`${id}: 待っている間に重ねたカードが1枚なくなったら、その1枚だけ外れる`, () => {
      expect(examine(board.open([stackedOn(LAW)]))).toBeNull();
    });
  }

  it("全カードの選択で、重ねたカードが候補に入るものはすべて外れる", async () => {
    const bad: string[] = [];
    const checked = new Set<string>();
    const residentsUnder: Tweak = (s) => ({
      ...s,
      players: { player1: { ...s.players.player1, operation: [stackedOn(LAW)] }, player2: { ...s.players.player2, operation: [stackedOn("RK-021", "E")] } },
    });
    for (const d of allCards.filter((c) => /重ね|常駐/.test(textOf(c)))) {
      await yieldToEventLoop();
      for (const policy of ["first", "last"] as const) {
        runAllWays(d, policy, residentsUnder, (way) => ({
          see: (s) => {
            const c = s.pendingEffectChoice!;
            if (!c.validInstanceIds.some((x) => /:(up|down2?)E?$/.test(x))) return;
            const why = examine(s);
            if (why === "skip") return;
            checked.add(c.sourceCardId ?? c.effectId);
            if (why) bad.push(`${d.id} ${d.name}［${way}］${why}`);
          },
        }));
      }
    }
    expect([...checked].length).toBeGreaterThan(3);
    expect(bad).toEqual([]);
  }, 300_000);

  /** エラスモテリウムオルフェノク【檻から放たれた脅威】で、ドラス2体が同時にホールドされる。 */
  const twoDoras = () => {
    const s = st({
      player1: { deck: deckCards(3), battle: [inst("RK-184", "d1"), inst("RK-184", "d2")], rush: [inst("RK-209", "el")], operation: [stackedOn(LAW)] },
      player2: { hand: deckCards(5, "h"), battle: [inst("TST-UNIT-7", "x")], deck: deckCards(3, "e") },
    });
    const entered = enter(s, "RK-209:el");
    expect(entered.pendingEffectChoice?.sourceCardId).toBe("RK-209");
    let next = confirm(entered);
    for (let i = 0; i < 6 && next.pendingEffectChoice && next.pendingEffectChoice.sourceCardId !== "RK-184"; i++) next = canSkip(next) ? act(next, { type: "skip_effect_choice", playerId: "player1" }) : pick(next, choiceIds(next)[0]!);
    return next;
  };
  for (const first of [DOWN, `${LAW}:op`]) {
    it(`ドラス2体が同時にホールドされ、1体目で${first === DOWN ? "重ねたカード" : "常駐オペレーションそのもの"}を捨札にしたら、2体目の候補には残らない`, () => {
      const s = twoDoras();
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-184");
      let next = pick(s, first);
      const left = first === DOWN ? [`${LAW}:op`, UP, SECOND] : [];
      expect(next.pendingEffectChoice?.sourceCardId === "RK-184" ? [...choiceIds(next)].sort() : []).toEqual([...left].sort());
      for (const x of left) {
        const r = tryAct(next, { type: "resolve_effect_choice", playerId: "player1", instanceId: x });
        expect(r.ok, `${x}: ${r.error}`).toBe(true);
      }
      next = resolveAll(next);
      expect(next.pendingEffectChoice).toBeUndefined();
    });
  }
});

describe("CPU 戦", () => {
  for (const [id, board] of Object.entries(RESIDENT_PICK_BOARDS)) {
    it(`${id}: CPU の全レベルが答えられ、同じ選択に留まらない`, () => {
      for (const level of [1, 2, 3, 4, 5, 6, 7] as const) {
        const s = board.open([stackedOn(LAW)]);
        const action = pickCpuAction(s, "player1", level);
        expect(action, `Lv${level}`).not.toBeNull();
        const r = applyAction(s, action!);
        expect(r.ok, `Lv${level}`).toBe(true);
        if (board.to === "discard") expect(zoneOf(r.state!, "player1", `${LAW}:op`), `Lv${level}`).toBe("operation");
      }
    }, 120_000);

    it(`${id}: CPU 同士で続けて、止まらず終わる`, async () => {
      for (const resident of [LAW, "RK-021", "RK-016"]) {
        let s = board.open([stackedOn(resident)]);
        const fill = (p: "player1" | "player2") => ({ ...s.players[p], deck: [...s.players[p].deck, ...deckCards(12, `${p}x`)] });
        s = { ...s, players: { player1: fill("player1"), player2: fill("player2") } };
        const cards = captureCardBaseline(s);
        let steps = 0;
        for (; steps < 1500 && !s.winner; steps++) {
          if (steps % 50 === 0) await yieldToEventLoop();
          const actor = getActionPlayerId(s);
          const action = pickCpuAction(s, actor, 1) ?? getLegalActions(s)[0];
          expect(action, `${id} × ${resident} step ${steps}`).toBeDefined();
          const r = applyAction(s, action!);
          expect(r.ok, `${id} × ${resident} ${JSON.stringify(action)} ${r.error}`).toBe(true);
          s = r.state!;
        }
        expect(s.winner, `${id} × ${resident}: ${steps}手`).toBeTruthy();
        expect(findCardConservationViolations(cards, s)).toEqual([]);
      }
    }, 300_000);
  }
});

describe("オンライン対戦の表示（viewFor）", () => {
  /** 本物の ID の形（カード番号-通し番号）にする。 */
  const realIds = (s: GameState): GameState => {
    const ids = new Map<string, string>();
    const walk = (v: unknown): unknown => {
      if (typeof v === "string") return v.replace(/([A-Z]{1,4}\d?-\d{3}|TST-[A-Z]+(?:-[A-Z0-9]+)*):([A-Za-z0-9]+)/g, (m, cardId: string) => {
        if (!ids.has(m)) ids.set(m, `${/^TST/.test(cardId) ? "ZZ-999" : cardId}-${ids.size + 1}`);
        return ids.get(m)!;
      });
      if (!v || typeof v !== "object") return v;
      if (Array.isArray(v)) return v.map(walk);
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    };
    const { definitions, ...rest } = s;
    return { ...(walk(rest) as GameState), definitions };
  };
  const view = (s: GameState, viewer: "player1" | "player2") => {
    let n = 0;
    const aliases = createIdAliasTable();
    return { aliases, ...viewFor(s, viewer, { aliases, newAliasBody: () => `a${++n}` }) };
  };

  for (const [id, board] of Object.entries(RESIDENT_PICK_BOARDS)) {
    it(id, () => {
      const s = realIds(board.open([stackedOn(LAW)]));
      const hidden = s.players.player1.operation[0]!.stackedCards!.filter((c) => c.faceDown);
      const names = hidden.map((c) => s.definitions[c.cardId]?.name ?? allCards.find((d) => d.id === c.cardId)!.name);
      const mine = view(s, "player1");
      const theirs = view(s, "player2");
      for (const v of [mine, theirs]) {
        const json = JSON.stringify([v.state, v.legalActions, v.revealedCards]);
        for (const c of hidden) expect(json.includes(c.cardId)).toBe(false);
      }
      expect(theirs.legalActions).toEqual([]);
      const picks = mine.legalActions.filter((a) => a.type === "resolve_effect_choice");
      expect(picks).toHaveLength(4);
      for (const a of picks) {
        const real = resolveViewAction(a, mine.aliases);
        const r = applyAction(s, real!);
        expect(r.ok, r.error).toBe(true);
        const target = (real as { instanceId: string }).instanceId;
        const down = hidden.findIndex((c) => c.instanceId === target);
        if (down < 0 || board.to !== "hand") continue;
        // 手札に加えたウラ向きのカードが何だったかは、相手のログに出ない。
        const log = redactNewLogLines(s, r.state!, "player2").join("\n");
        expect(log.includes(names[down]!) || log.includes(hidden[down]!.cardId)).toBe(false);
      }
    });
  }
});

it("RS-417: 常駐1枚に重ねたカードを使い切るまで、戻った S ユニットの数だけ聞かれる", () => {
  let s = enemyReturns([stackedOn(LAW)], 5);
  let asked = 0;
  while (s.pendingEffectChoice?.sourceCardId === "RS-417" && asked < 10) {
    asked += 1;
    s = pick(s, choiceIds(s).find((x) => x !== `${LAW}:op`) ?? `${LAW}:op`);
  }
  expect(asked).toBe(4);
  expect(s.players.player1.operation).toEqual([]);
});
