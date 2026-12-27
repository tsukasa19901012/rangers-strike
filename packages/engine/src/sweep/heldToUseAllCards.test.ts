/**
 * オペレーションは、使うたびにリリース状態のコマンドをホールドして支払う（ユーザーの依頼 2026-12-27 「2つとも直す」）。
 *
 * - 前からホールドしているコマンド（効果でホールド状態で置いたもの・ほかのカードの支払い・リード）が残っていても、支払わずには使えない。
 *   直す前は、効果でホールドしたコマンドが残っていると、同じカテゴリのオペレーションをいくつでもただで使えた（スタッグフォン2枚で
 *   CPU が止まらなくなった原因）。
 * - プリズムパワー（RS-010・RS-248）で2つホールドして使った・ラッシュしたとき、その2つは「使用（ラッシュ）するためにホールドした
 *   コマンド」に数えない。公式Q&A「…ラッシュするためにホールドされたのではなく「RS-010 プリズムパワー」の効果を得る為にホールドされた
 *   もの」（atwiki/page-276 Q2・page-2245 Q1）。
 *
 * 期待値はカードの文面とカタログの値から作る。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allCardsCatalog, expandDeck, type CardDefinition, type DeckDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import { all, allUnitCards, base, plainOperations, plainUnits, real } from "./rushBoard";

type Zones = Partial<GameState["players"]["player1"]>;
const USED = "USED";
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]).filter(Boolean) as string[];
const costOf = (d: CardDefinition) => Number(/\d+/.exec(String(d.powerCost ?? 0))?.[0] ?? 0);
/** 自分のターンに手札から使うオペレーション（カウンターは敵軍ターン中だけ）。 */
const operations = all.filter((d) => real(d) && d.type === "operation" && cats(d).length > 0 && !/^※?カウンター|^[^。]*(アタックされた|ラッシュされた|場を離れる)とき発動できる。/.test(text(d)));

let seq = 0;
const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}#${seq++}`, cardId, ...extra });
const op = (cat: string, extra: Partial<CardInstance> = {}) => mk(plainOperations.find((d) => d.category === cat)!.id, extra);
const plain = (cat: string) => plainUnits.find((d) => d.category === cat)!.id;

function board(own: Zones, enemy: Zones = {}): GameState {
  const side = (id: PlayerId, zones: Zones) => ({
    ...base.players[id],
    hand: [],
    deck: Array.from({ length: 6 }, () => mk(plain("ET"))),
    power: Array.from({ length: 30 }, () => mk(plain("DA"))),
    command: [],
    rush: [],
    battle: [],
    discard: [],
    operation: [],
    exile: [],
    damage: 0,
    hasChargedThisTurn: true,
    ...zones,
  });
  return {
    ...base,
    turn: 5,
    phase: "rush",
    activePlayer: "player1",
    pendingEffectChoice: undefined,
    log: [],
    players: { player1: side("player1", own), player2: side("player2", enemy) },
  } as GameState;
}

function act(s: GameState, a: unknown): GameState {
  const r = applyAction(s, a as GameAction);
  if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
  return r.state;
}
/** USED のカードを手札から使う（ラッシュする）手。 */
const uses = (s: GameState) => getLegalActions(s).filter((a) => JSON.stringify(a).includes(`"${USED}"`));
const payment = (s: GameState, prism = false) =>
  uses(s).find((a) => a.type === "initiate_command_payment" && a.kind === "category_use" && (a.prismSubstitute ?? false) === prism);
const pay = (s: GameState, ids: string[], prism = false) =>
  act(act(s, payment(s, prism)), { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ids });

const HELD: Record<string, Partial<CardInstance>> = {
  効果でホールドした: { commandHeld: true },
  ほかのカードの支払いでホールドした: { commandHeld: true, paymentHeld: true },
};
/** 支払いの決まりを変える常駐（プリズムパワーと、どのカテゴリのホールドでもよくなる虎の子大秘術）。 */
const RESIDENTS = [[], ["RS-010"], ["RS-248"], ["RS-292"]];

describe("前からホールドしているコマンドでは、オペレーションを使えない", () => {
  it("全オペレーション × ホールドした理由 × 常駐: 支払わずには使えず、リリース状態のコマンドがなければ使えない", async () => {
    const wrong: string[] = [];
    let tried = 0;
    for (const [i, d] of operations.entries()) {
      if (i % 20 === 0) await yieldToEventLoop();
      for (const [why, extra] of Object.entries(HELD)) {
        for (const residents of RESIDENTS) {
          const operation = residents.map((id) => mk(id));
          const label = `${d.id} ${d.name}（${why}・${residents.join() || "常駐なし"}）`;
          const hand = [{ instanceId: USED, cardId: d.id }, mk(plain("WB")), mk(plain("OT"))];
          // カテゴリごとに2つずつ、全部ホールド状態
          const held = cats(d).flatMap((c) => [op(c, extra), op(c, extra)]);
          const enemy = { battle: [mk(plain("DA"))], rush: [mk(plain("MA"))] };
          const s = board({ hand, command: held, operation, rush: [mk(plain("ET"))] }, enemy);
          tried += 1;
          if (uses(s).length > 0) wrong.push(`${label}: 使える（${uses(s)[0]!.type}）`);
          for (const targetInstanceId of [undefined, enemy.battle[0]!.instanceId, s.players.player1.rush[0]!.instanceId]) {
            const r = applyAction(s, { type: "play_operation", playerId: "player1", instanceId: USED, targetInstanceId } as GameAction);
            if (r.ok) wrong.push(`${label}: 支払わずに使えた`);
          }

          // リリース状態のコマンドを1つ足すと、それをホールドしたときだけ使える
          const free = op(cats(d)[0]!);
          const s2 = board({ hand, command: [...held, free], operation, rush: [mk(plain("ET"))] }, enemy);
          tried += 1;
          if (uses(s2).some((a) => a.type === "play_operation")) wrong.push(`${label}: リリース状態のコマンドがあるのに支払わずに使える`);
          const opened = payment(s2);
          if (!opened) {
            wrong.push(`${label}: リリース状態のコマンドがあるのに使えない`);
            continue;
          }
          const ids = act(s2, opened).pendingCommandPayment!.validInstanceIds;
          if (ids.join() !== free.instanceId) wrong.push(`${label}: 支払いに選べるのが ${ids}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(operations.length).toBeGreaterThan(200);
    expect(tried).toBe(operations.length * 2 * 4 * 2);
  }, 300_000);

  it("リードのユニットが前にホールドされていても、支払わずには使えない", () => {
    const leads = allUnitCards.flatMap((d) => [...text(d).matchAll(/※リード「?(WB|MA|OT|ET|DA)」?/g)].map((m) => [d.id, m[1]!] as const));
    expect(leads.length).toBeGreaterThan(10);
    for (const [id, cat] of leads) {
      const used = plainOperations.find((d) => d.category === cat)!;
      for (const zone of ["rush", "battle"] as const) {
        const s = board({ hand: [{ instanceId: USED, cardId: used.id }], command: [op(cat, HELD.効果でホールドした)], [zone]: [mk(id, { commandHeld: true })] }, { battle: [mk(plain("DA"))] });
        expect(uses(s), `${id} ${zone}`).toEqual([]);
      }
    }
  });

  it("全ユニットも同じ（ホールド状態のコマンドだけではラッシュできない）", async () => {
    const wrong: string[] = [];
    for (const [i, d] of allUnitCards.entries()) {
      if (i % 40 === 0) await yieldToEventLoop();
      if (cats(d).length === 0) continue;
      const s = board({ hand: [{ instanceId: USED, cardId: d.id }], command: cats(d).flatMap((c) => [op(c, { commandHeld: true }), op(c, { commandHeld: true })]) });
      // コマンドのホールドがいらない、そのユニット自身の※で出す手（ガオゴッドなど）は除く
      const rushes = uses(s).filter((a) => a.type !== "activate_field_unit_ability" && a.type !== "self_rush_from_zone");
      if (rushes.length > 0) wrong.push(`${d.id} ${d.name}: ${rushes[0]!.type}`);
      if (applyAction(s, { type: "rush_unit", playerId: "player1", instanceId: USED } as GameAction).ok) wrong.push(`${d.id} ${d.name}: ラッシュできた`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it("手札のカードをホールド状態で置いたあと、そのコマンドで次のオペレーションを使えない（サイバースライダー → 全カテゴリ）", () => {
    for (const d of plainOperations.filter((x, i, a) => a.findIndex((y) => y.category === x.category) === i)) {
      const command = mk(plain("ET"));
      const placed = op(d.category as string);
      let s = board({ hand: [{ instanceId: "SLIDER", cardId: "RS-021" }, placed, { instanceId: USED, cardId: d.id }], command: [command] }, { battle: [mk(plain("DA"))] });
      const open = getLegalActions(s).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "SLIDER" && a.targetInstanceId === placed.instanceId && !a.extraInstanceId);
      expect(open).toBeDefined();
      s = act(act(s, open), { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: [command.instanceId] });
      expect(s.players.player1.command.find((c) => c.instanceId === placed.instanceId)?.commandHeld).toBe(true);
      expect(uses(s), String(d.category)).toEqual([]);
    }
  });
});

describe("スタッグフォン（XG6-039）2枚", () => {
  it("1枚目を自身の効果でホールド状態で置いても、2枚目はただでは使えない", () => {
    const et = op("ET");
    let s = board({ hand: [{ instanceId: "FIRST", cardId: "XG6-039" }, { instanceId: USED, cardId: "XG6-039" }], command: [et, op("DA")] });
    s = act(act(s, getLegalActions(s).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "FIRST")), { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: [et.instanceId] });
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: et.instanceId });
    expect(s.players.player1.command.find((c) => c.instanceId === "FIRST")?.commandHeld).toBe(true);
    expect(uses(s)).toEqual([]);
  });

  // 報告: rstournament-39552273-3 の同じデッキ同士（Lv1、seed 341）で、2枚を交互に使い続けて対戦が終わらなかった（1・4・5 でも）。
  it.each([341, 1, 4, 5])("CPU（Lv1）が交互に使い続けず、対戦が決着する（seed %i）", (seed) => {
    const file = fileURLToPath(new URL("../../arena-decks/rstournament-39552273-3.json", import.meta.url));
    const deck = expandDeck(JSON.parse(readFileSync(file, "utf8")) as DeckDefinition, allCardsCatalog);
    let s = createStarterGame({ player1Deck: deck, player2Deck: deck, seed, firstPlayer: seed % 2 ? "player1" : "player2" });
    for (let step = 0; step < 6000 && !s.winner; step += 1) {
      const legal = getLegalActions(s);
      s = act(s, pickCpuAction(s, legal[0]!.playerId, 1) ?? legal[0]!);
    }
    expect(s.winner).toBeTruthy();
  }, 120_000);
});

describe("プリズムパワーで2つホールドしたとき、「ためにホールドしたコマンド」を見るカード", () => {
  /** 必要パワーの数字ごとに、ほかの効果を持たない S ユニット。 */
  const numbers = [...new Set(plainUnits.map(costOf))].sort((a, b) => a - b);
  const byCost = (n: number) => plainUnits.find((d) => costOf(d) === n)!.id;
  const DISC = allUnitCards.find((d) => d.size === "S" && (d.features ?? []).includes("ディスクアニマル"))!;
  const PRISMS = ["RS-010", "RS-248"];
  const pairs = numbers.flatMap((a, i) => numbers.slice(i).map((b) => [a, b] as const));

  it("見るカードは6枚（SX-008 は trilogyAllCards。増えたらここで気づく）", () => {
    const readers = all.filter((d) => real(d) && /(使用|ラッシュ)(するためにホールド)?したコマンド/.test(text(d)));
    expect(readers.map((d) => d.id).sort()).toEqual(["PK-013", "RK-205", "RK-252", "RM-015", "SX-008", "XG7-045"]);
    expect(numbers.length).toBeGreaterThan(3);
  });

  /** そのカードで選べたユニット（敵軍か山札）の必要パワー。選択が開かなければ空。 */
  const picked = (s: GameState, sourceCardId: string) => {
    const c = s.pendingEffectChoice;
    if (!c || c.sourceCardId !== sourceCardId || (c.kind !== "select_unit" && c.kind !== "select_deck" && c.validInstanceIds.length === 0)) return [];
    const p = s.players;
    const cards = [...p.player2.battle, ...p.player1.deck];
    return c.validInstanceIds.flatMap((id) => cards.filter((x) => x.instanceId === id).map((x) => costOf(base.definitions[x.cardId]!))).sort((a, b) => a - b);
  };

  const cases = [
    { id: "RM-015", name: "インプットカードガン（敵軍Sユニットを撃破）", then: (s: GameState) => s },
    { id: "XG7-045", name: "ロストドライバー（山札から手札に加える）", then: (s: GameState) => s },
    { id: "RK-205", name: "仮面ライダーサイガ（敵軍Sユニットをコマンドゾーンに置く）", then: (s: GameState) => act(s, { type: "confirm_effect_choice", playerId: "player1" }) },
  ];
  it.each(cases)("$id $name: 1つだけホールドすればその数字と同じもの、プリズムパワーなら選べるものがない", async ({ id, then }) => {
    const cat = cats(base.definitions[id]!)[0]!;
    const make = (operation: string[], costs: readonly number[]) => {
      // 数字を見るコマンド。カテゴリは問わない（プリズムパワー）。カテゴリの合うコマンドも別に1つ置く
      const command = [...costs.map((n) => mk(byCost(n))), op(cat)];
      return { command, s: board({ hand: [{ instanceId: USED, cardId: id }], command, operation: operation.map((x) => mk(x)), deck: numbers.map((n) => mk(byCost(n))) }, { battle: numbers.map((n) => mk(byCost(n))) }) };
    };
    // 1つだけホールドして使う
    for (const d of plainUnits.filter((x) => x.category === cat)) {
      const held = mk(d.id);
      const { s } = make([], []);
      const one = { ...s, players: { ...s.players, player1: { ...s.players.player1, command: [held] } } };
      expect([...new Set(picked(then(pay(one, [held.instanceId])), id))], d.id).toEqual([costOf(d)]);
    }
    for (const prism of PRISMS) {
      await yieldToEventLoop();
      for (const pair of pairs) {
        const { s, command } = make([prism], pair);
        const used = then(pay(s, [command[0]!.instanceId, command[1]!.instanceId], true));
        expect(picked(used, id), `${prism} ${pair}`).toEqual([]);
        // 敵軍ユニットは減らず、オペレーションは捨札になる
        expect(used.players.player2.battle).toHaveLength(numbers.length);
        if (id === "RM-015") expect(used.players.player1.discard.map((c) => c.instanceId)).toEqual([USED]);
      }
    }
  });

  it.each(["RK-252", "PK-013"])("%s 変身音叉 音角: 特徴「ディスクアニマル」のコマンドをプリズムパワーでホールドしてもドローしない", (id) => {
    const run = (prism: string | null, command: CardInstance[], ids: string[]) => {
      const s = board({ hand: [{ instanceId: USED, cardId: id }], command, operation: prism ? [mk(prism)] : [] });
      return act(pay(s, ids, prism !== null), { type: "resolve_effect_choice", playerId: "player1", instanceId: "reveal_draw" }).players.player1.hand.length;
    };
    const cat = cats(base.definitions[id]!)[0]!;
    const own = cats(DISC).includes(cat);
    if (own) {
      const d = mk(DISC.id);
      expect(run(null, [d], [d.instanceId])).toBe(1);
    }
    const other = op(cat);
    expect(run(null, [other], [other.instanceId])).toBe(0);
    for (const prism of PRISMS) {
      for (const [a, b] of [[mk(DISC.id), mk(DISC.id)], [mk(DISC.id), op("ET")], [op("ET"), op("DA")]] as const) {
        expect(run(prism, [a, b, op(cat)], [a.instanceId, b.instanceId]), `${prism} ${a.cardId} ${b.cardId}`).toBe(0);
      }
    }
  });
});
