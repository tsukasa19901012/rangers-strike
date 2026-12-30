/**
 * プリズムパワー（RS-010・RS-248）で、ほかのカテゴリのコマンドを2つホールドして払う — 全カード。
 *
 * 2026-12-30 の報告「自軍コマンドがOTのみの状態ではプリズムパワーで他カテゴリの支払いが出来ない」（?s=bSFabWyW）。使うカードのカテゴリの
 * コマンドが自軍コマンドゾーンに1つもないと、プリズムパワーがあっても使えなかった（マルチカテゴリの決まりを、1つのカテゴリのカードにも
 * 当てていた）。
 *
 * - 「自軍コマンドを2つホールドすることで、使用するカードに必要なカテゴリのコマンドを1つホールドしたことにできる」（カードの文面）
 * - 「使用するオペレーションカードやラッシュするユニットと同じカテゴリのコマンドが無くても他のカテゴリで代用出来る」「コマンドのカテゴリ自体は
 *   変化しない。マルチカテゴリのカードを使いたい場合は必要なカテゴリをコマンドゾーンに実際にすべて揃える必要がある」（atwiki/page-276 カード評価）
 *
 * 期待値はカードの文面とカタログの値（カテゴリ・種類）から作り、エンジンの支払いの判定を使わない。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getFusionPickActions, getLegalActions } from "../core/legalActions";
import { explainCannotRush, getCommandPaymentView } from "../rules/commandPayment";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, base, buildRushBoard, plainOperations, plainUnits, real } from "./rushBoard";

type Zones = Partial<GameState["players"]["player1"]>;
const CATEGORIES = ["WB", "ET", "OT", "MA", "DA"];
const PRISMS = ["RS-010", "RS-248"];
const USED = "USED";
const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]).filter(Boolean) as string[];
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const def = (id: string) => base.definitions[id] as CardDefinition;
const cards = all.filter((d) => real(d) && cats(d).length > 0);
const rushables = cards.filter((d) => d.type === "unit" || d.type === "vehicle");
const operations = cards.filter((d) => d.type === "operation");
const counters = operations.filter((d) => /^※カウンター/.test(text(d)));

let seq = 0;
const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}~${seq++}`, cardId, ...extra });
const op = (cat: string, extra: Partial<CardInstance> = {}) => mk(plainOperations.find((d) => d.category === cat)!.id, { commandHeld: false, ...extra });
const HELD = { commandHeld: true };
const plain = (i: number) => mk(plainUnits[i % plainUnits.length]!.id);
/** card と違うカテゴリの、リリース状態のコマンドを2つ。 */
const twoOthers = (d: CardDefinition) => {
  const rest = CATEGORIES.filter((c) => !cats(d).includes(c));
  return [op(rest[0]!), op(rest[1] ?? rest[0]!)];
};

function act(s: GameState, a: unknown): GameState {
  const r = applyAction(s, a as GameAction);
  if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
  return r.state;
}
const about = (a: GameAction, id: string) =>
  ("sourceInstanceId" in a && a.sourceInstanceId === id) || ("zordInstanceId" in a && a.zordInstanceId === id) || ((a.type === "rush" || a.type === "play_operation" || a.type === "play_counter" || a.type === "pick_fusion_materials") && a.instanceId === id);
const isPrism = (a: GameAction) => (a as { prismSubstitute?: boolean }).prismSubstitute === true;
const starts = (s: GameState, id: string) => getLegalActions(s).filter((a) => about(a, id));

/** 追加条件と必要パワーを満たし、リリース状態のコマンドが commands（と、追加条件で使う分）だけの盤面。 */
function rushBoard(d: CardDefinition, commands: CardInstance[], more: Zones = {}, enemy: Zones = {}): { s: GameState; id: string } {
  const s = buildRushBoard(d, { commands: "operation", extraPower: 0, tight: true });
  const p = s.players.player1;
  // 追加条件で使うコマンド（「追加でホールドする」「捨札にする」）が d のカテゴリを持っていれば、ほかのカテゴリに替える
  const other = CATEGORIES.filter((c) => !cats(d).includes(c)).at(-1)!;
  const extras = p.command
    .slice(cats(d).length)
    .map((c) => (plainOperations.some((o) => o.id === c.cardId) && cats(def(c.cardId)).some((x) => cats(d).includes(x)) ? op(other) : c));
  // 盤面づくりが読めない素材（自軍ビークル1体）
  const vehicle = /自軍ビークル1体/.test(text(d) + (d.rushAdditionalCondition?.text ?? "")) ? [mk("RK-104", { instanceId: "MATERIAL" }), mk("RK-114", { instanceId: "VEHICLE" })] : [];
  return {
    id: p.hand[0]!.instanceId,
    s: {
      ...s,
      players: {
        player1: { ...p, ...more, command: [...commands, ...extras], rush: [...p.rush, ...vehicle, ...(more.rush ?? [])], operation: [...(more.operation ?? []), ...p.operation], discard: [...p.discard, ...(more.discard ?? [])] },
        player2: { ...s.players.player2, ...enemy },
      },
    } as GameState,
  };
}

/** プリズムパワーの手だけを使って、want の2つをホールドしてラッシュする。出せれば null、出せなければ理由。 */
function rushByPrism(s0: GameState, id: string, want: string[]): string | null {
  const cardId = s0.players.player1.hand.find((c) => c.instanceId === id)!.cardId;
  let why = "プリズムパワーの手が出ない";
  for (const start of starts(s0, id).filter(isPrism)) {
    let s = act(s0, start);
    let paid: string[] = [];
    for (let step = 0; step < 40; step++) {
      const me = s.players.player1;
      if ([...me.rush, ...me.battle].some((c) => c.instanceId === id) || s.log.some((l) => l.startsWith(`player1|rush|${cardId}|`))) {
        if (want.every((w) => paid.includes(w))) return null;
        // 追加でホールドするコマンドに want を選んだ手。ほかの選び方の手を試す
        why = `ホールドしたのが ${paid}`;
        break;
      }
      const actor = getActionPlayerId(s);
      const legal = getLegalActions(s).filter((a) => !/cancel|end_phase|end_turn/.test(a.type) && a.playerId === actor);
      const paying = s.pendingCommandPayment?.prismSubstitute;
      const next = (paying && legal.find((a) => a.type === "resolve_command_payment" && want.every((w) => a.commandInstanceIds.includes(w)))) || legal[0];
      if (!next) {
        why = `途中で止まる: ${Object.keys(s).filter((k) => k.startsWith("pending") && (s as unknown as Record<string, unknown>)[k])}`;
        break;
      }
      if (paying && next.type === "resolve_command_payment") paid = next.commandInstanceIds;
      s = act(s, next);
    }
  }
  return why;
}

describe("プリズムパワー: 全ユニット・全ビークルのラッシュ", () => {
  it("1つのカテゴリのカードは、そのカテゴリのコマンドが1つもなくても、ほかのカテゴリのコマンド2つで出せる", async () => {
    const wrong: string[] = [];
    let tried = 0;
    for (const [i, d] of rushables.filter((x) => cats(x).length === 1).entries()) {
      if (i % 20 === 0) await yieldToEventLoop();
      const two = twoOthers(d);
      const prism = { operation: [mk(PRISMS[i % 2]!)] };
      const { s, id } = rushBoard(d, two, prism);
      const why = rushByPrism(s, id, two.map((c) => c.instanceId));
      tried += 1;
      if (why) wrong.push(`${d.id} ${d.name}: ${why}`);
      if (d.type === "unit" && !d.rushAdditionalCondition && explainCannotRush(s, "player1", id) !== null) wrong.push(`${d.id} ${d.name}: ラッシュできない理由が出る`);
      // プリズムパワーがない・ホールドできるのが1つだけなら払えない（コールの素材で払える XG6-023 データスハイパーと、追加条件のコマンドも数える分を除く）
      if (d.id === "XG6-023") continue;
      const without = rushBoard(d, two);
      if (starts(without.s, without.id).length > 0) wrong.push(`${d.id} ${d.name}: プリズムパワーがないのに出せる`);
      const one = rushBoard(d, [two[0]!, { ...two[1]!, commandHeld: true }], prism);
      if (one.s.players.player1.command.length === 2 && starts(one.s, one.id).length > 0) wrong.push(`${d.id} ${d.name}: リリース状態が1つなのに出せる`);
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(1450);
  }, 300_000);

  it("カテゴリの合うコマンドがあっても（リリース状態でもホールド状態でも）、ほかの2つをホールドして出す方を選べる", async () => {
    const wrong: string[] = [];
    let tried = 0;
    for (const [i, d] of rushables.entries()) {
      if (i % 20 === 0) await yieldToEventLoop();
      for (const own of [{ commandHeld: false }, HELD]) {
        const two = twoOthers(d);
        const { s, id } = rushBoard(d, [...cats(d).map((c) => op(c, own)), ...two], { operation: [mk(PRISMS[i % 2]!)] });
        const why = rushByPrism(s, id, two.map((c) => c.instanceId));
        tried += 1;
        if (why) wrong.push(`${d.id} ${d.name}（${own.commandHeld ? "ホールド" : "リリース"}）: ${why}`);
        if (!own.commandHeld && !starts(s, id).some((a) => !isPrism(a))) wrong.push(`${d.id} ${d.name}: ふつうに払う手が出ない`);
      }
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(3150);
  }, 300_000);

  it("マルチカテゴリのカードは、カテゴリが1つでも足りなければ、どの払い方でも出せない（プリズムパワー・タック・マスター・シャーフー）", () => {
    const wrong: string[] = [];
    let tried = 0;
    for (const d of rushables.filter((x) => cats(x).length > 1)) {
      const others = CATEGORIES.filter((c) => !cats(d).includes(c));
      for (const missing of cats(d)) {
        const have = [...cats(d).filter((c) => c !== missing), ...others];
        const commands = have.slice(0, 5).map((c) => op(c, cats(d).includes(c) ? HELD : {}));
        for (const [why, more, enemy] of [
          ["プリズムパワー", { operation: [mk("RS-010")] }, {}],
          ["RS-223 タック", { rush: [mk("RS-223")] }, { command: [op("WB", HELD)] }],
          ["RS-429 マスター・シャーフー", { rush: [mk("RS-429")] }, {}],
        ] as [string, Zones, Zones][]) {
          const { s, id } = rushBoard(d, commands, more, enemy);
          // 追加条件のために置いたコマンドが足りないカテゴリを持つ盤面は除く
          if (s.players.player1.command.some((c) => cats(def(c.cardId)).includes(missing))) continue;
          tried += 1;
          const found = starts(s, id).filter((a) => !(a.type === "initiate_command_payment" && a.driverCommandInstanceId));
          if (found.length > 0) wrong.push(`${d.id} ${d.name}（${missing} がない・${why}）: ${found[0]!.type}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(600);
  }, 120_000);
});

/** コマンド1つの中身: 使うカードのカテゴリか、ほかか、両方（マルチ）か。 */
const KINDS = { 同じ: ["ET"], ほか: ["OT"], 別のほか: ["WB"], マルチ: ["OT", "ET"], "マルチ（合わない）": ["WB", "MA"] } as const;
const kindCard = (want: readonly string[]) =>
  want.length === 1 ? plainOperations.find((d) => d.category === want[0])!.id : cards.find((d) => d.type === "unit" && cats(d).length === 2 && want.every((c) => cats(d).includes(c)) && !/コマンドゾーン|カテゴリ|コール|リード/.test(text(d)))!.id;

describe("プリズムパワー: コマンド0〜3つの全部の組み合わせ（カテゴリ × リリース／ホールド）", () => {
  const slots = Object.entries(KINDS).flatMap(([name, c]) => [false, true].map((held) => ({ name, cats: c as readonly string[], held, cardId: kindCard(c) })));
  const boards: (typeof slots)[] = [[]];
  for (let a = 0; a < slots.length; a++) {
    boards.push([slots[a]!]);
    for (let b = a; b < slots.length; b++) {
      boards.push([slots[a]!, slots[b]!]);
      for (let c = b; c < slots.length; c++) boards.push([slots[a]!, slots[b]!, slots[c]!]);
    }
  }
  const single = plainUnits.find((d) => d.category === "ET")!;
  const operation = plainOperations.find((d) => d.category === "ET" && starts(simpleBoard(d.id, [op("ET")]), USED).length > 0)!;
  const multi = cards.find((d) => d.type === "unit" && d.size === "S" && !d.rushAdditionalCondition && cats(d).length === 2 && ["OT", "ET"].every((c) => cats(d).includes(c)))!;

  function simpleBoard(cardId: string, command: CardInstance[], more: Zones = {}): GameState {
    const side = (id: PlayerId, zones: Zones) => ({
      ...base.players[id], hand: [], deck: Array.from({ length: 8 }, (_, i) => plain(i)), power: Array.from({ length: 12 }, (_, i) => plain(i + 3)),
      command: [], rush: [], battle: [], discard: [], operation: [], exile: [], damage: 0, hasChargedThisTurn: true, ...zones,
    });
    return {
      ...base, turn: 5, phase: "rush", activePlayer: "player1", pendingEffectChoice: undefined, log: [],
      players: { player1: side("player1", { hand: [mk(cardId, { instanceId: USED })], command, ...more }), player2: side("player2", { battle: [mk("RS-161")], rush: [plain(4)] }) },
    } as GameState;
  }

  it.each([
    ["1つのカテゴリのユニット", () => single],
    ["1つのカテゴリのオペレーション", () => operation],
    ["マルチカテゴリのユニット", () => multi],
  ])("%s", (_name, pick) => {
    const card = pick();
    const wrong: string[] = [];
    for (const board of boards) {
      for (const prism of [null, ...PRISMS]) {
        const s = simpleBoard(card.id, board.map((b) => mk(b.cardId, { commandHeld: b.held })), prism ? { operation: [mk(prism)] } : {});
        const label = `${prism ?? "なし"}［${board.map((b) => `${b.name}${b.held ? "H" : "R"}`).join("・")}］`;
        // マルチは、必要なカテゴリが（ホールド状態のコマンドも数えて）全部揃っていること
        const allThere = cats(card).length === 1 || cats(card).every((c) => board.some((b) => b.cats.includes(c)));
        const free = board.filter((b) => !b.held);
        const wantNormal = allThere && free.some((b) => b.cats.some((c) => cats(card).includes(c)));
        const wantPrism = prism !== null && allThere && free.length >= 2;
        const found = starts(s, USED);
        const normal = found.find((a) => !isPrism(a));
        const byPrism = found.find(isPrism);
        if (!!normal !== wantNormal) wrong.push(`${label}: ふつうの支払い ${!!normal}`);
        if (!!byPrism !== wantPrism) wrong.push(`${label}: プリズムパワー ${!!byPrism}`);
        if (normal) {
          const opened = act(s, normal);
          const ok = s.players.player1.command.filter((_c, i) => !board[i]!.held && board[i]!.cats.some((c) => cats(card).includes(c))).map((c) => c.instanceId);
          if ([...opened.pendingCommandPayment!.validInstanceIds].sort().join() !== ok.sort().join()) wrong.push(`${label}: 選べるコマンド`);
          if (getCommandPaymentView(opened, opened.pendingCommandPayment!).prismAvailable !== wantPrism) wrong.push(`${label}: 切り替えの表示`);
        }
        if (byPrism) {
          const opened = act(s, byPrism);
          const pending = opened.pendingCommandPayment!;
          if (pending.totalNeeded !== 2 || pending.validInstanceIds.length !== free.length) wrong.push(`${label}: プリズムパワーで選ぶ数`);
          const after = act(opened, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: pending.validInstanceIds.slice(-2) });
          if (after.players.player1.hand.some((c) => c.instanceId === USED)) wrong.push(`${label}: 使えていない`);
          const held = s.players.player1.command.filter((c) => c.commandHeld).length + 2;
          if (card.type === "unit" && after.players.player1.command.filter((c) => c.commandHeld).length !== held) wrong.push(`${label}: ホールドした数`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(boards).toHaveLength(286);
  }, 120_000);

  it("全オペレーション: ふつうに使える盤面なら、ほかのカテゴリのコマンド2つでも同じ対象に使える", async () => {
    const wrong: string[] = [];
    let tried = 0;
    const targets = (s: GameState, prism: boolean) =>
      starts(s, USED).filter((a) => isPrism(a) === prism && a.type === "initiate_command_payment").map((a) => `${(a as { targetInstanceId?: string }).targetInstanceId}/${(a as { extraInstanceId?: string }).extraInstanceId}`).sort();
    for (const [i, d] of operations.filter((x) => !counters.includes(x) && cats(x).length === 1).entries()) {
      if (i % 20 === 0) await yieldToEventLoop();
      const two = twoOthers(d);
      const more: Zones = { hand: [mk(d.id, { instanceId: USED }), mk("RS-048", { instanceId: "H1" }), mk("RS-164", { instanceId: "H2" })], rush: [mk("RK-104", { instanceId: "R1" })], battle: [mk("RS-161", { instanceId: "B1" })], discard: [mk("RS-055", { instanceId: "D1" }), mk("RS-099", { instanceId: "D2" })] };
      // コマンドの数は両方とも3つ（コマンドの数を見るカードのため）
      const normal = simpleBoard(d.id, [op(cats(d)[0]!, { instanceId: "C0" }), { ...two[0]!, instanceId: "C1" }, { ...two[1]!, instanceId: "C2" }], more);
      const want = targets(normal, false).filter((t) => !/C\d/.test(t));
      if (want.length === 0) continue;
      const other = { ...two[0]!, instanceId: "C0" };
      const s = simpleBoard(d.id, [other, { ...two[0]!, instanceId: "C1" }, { ...two[1]!, instanceId: "C2" }], { ...more, operation: [mk(PRISMS[i % 2]!)] });
      // 相手のカードの instanceId は盤面ごとに違うので、相手の場はそろえる
      const same = { ...s, players: { ...s.players, player2: normal.players.player2 } };
      tried += 1;
      const got = targets(same, true).filter((t) => !/C\d/.test(t));
      if (got.join() !== want.join()) wrong.push(`${d.id} ${d.name}: ${got.length} 通り（ふつうは ${want.length} 通り）`);
      if (targets(same, false).length > 0) wrong.push(`${d.id} ${d.name}: カテゴリが合わないのにふつうに払える`);
      const start = starts(same, USED).find(isPrism);
      if (!start) continue;
      const opened = act(same, start);
      const used = act(opened, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ["C0", "C1"] });
      if (used.players.player1.hand.some((c) => c.instanceId === USED)) wrong.push(`${d.id} ${d.name}: 手札に残っている`);
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(200);
  }, 300_000);
});

/** 敵軍（player1）のターン。player2 が USED のカウンターを手札に持つ。 */
function enemyTurn(phase: "rush" | "battle", counter: CardDefinition, enemy: Zones, own: Zones): GameState {
  const side = (id: PlayerId, zones: Zones) => ({
    ...base.players[id], hand: [], deck: Array.from({ length: 8 }, () => mk("RS-048")), power: Array.from({ length: 12 }, (_, i) => plain(i)), command: [], rush: [], battle: [],
    discard: Array.from({ length: 6 }, (_, i) => plain(i * 3)), operation: [], exile: [], damage: 0, hasChargedThisTurn: true, ...zones,
  });
  return {
    ...base, turn: 5, phase, activePlayer: "player1", pendingEffectChoice: undefined, log: [],
    players: { player1: side("player1", { command: CATEGORIES.map((c) => op(c)), ...enemy }), player2: side("player2", { hand: [mk(counter.id, { instanceId: USED }), plain(20)], rush: [plain(26)], ...own }) },
  } as GameState;
}
const byFeature = (feature: string, ok: (d: CardDefinition) => boolean = () => true) => cards.find((d) => d.type === "unit" && d.size === "S" && (d.features ?? []).includes(feature) && !/でなくなる|撃破/.test(text(d)) && ok(d))!;
const large = cards.find((d) => d.type === "unit" && d.size === "L")!;
/** カウンターのきっかけ（ラッシュ・バトルフェイズ開始・オペレーション・アタック・撃破・ストライク）ごとの盤面。 */
const SCENES: [string, (c: CardDefinition, own: Zones) => GameState][] = [
  ["ラッシュ", (c, own) => enemyTurn("rush", c, { hand: [mk(plainUnits[2]!.id)] }, own)],
  ["バトルフェイズ開始", (c, own) => enemyTurn("rush", c, { battle: [mk("RS-164")] }, own)],
  ["オペレーション", (c, own) => enemyTurn("rush", c, { hand: plainOperations.slice(0, 6).map((d) => mk(d.id)), battle: [mk("RS-164")] }, own)],
  ["アタックと撃破", (c, own) => enemyTurn("battle", c, { battle: [mk("XG5-024"), plain(6)] }, { battle: [mk("RS-161"), plain(46)], ...own })],
  ["ミラーライダー・怪人・Lユニットへのアタック", (c, own) => enemyTurn("battle", c, { battle: [mk("XG5-024"), plain(6)] }, { battle: [mk(byFeature("ミラーライダー").id), mk(byFeature("怪人").id), mk(large.id)], ...own })],
  ["怪人の撃破", (c, own) => enemyTurn("battle", c, { battle: [mk("XG5-024")] }, { battle: [mk("RS-257")], ...own })],
  ["ストライク", (c, own) => enemyTurn("battle", c, { battle: [mk("RS-048", { spOverride: 1 })] }, { battle: [mk("RS-161")], ...own })],
];

/** 敵軍の手を進めて、USED を使う手（want に合うもの）が出たら、その盤面と手を返す。 */
function reach(s0: GameState, want: (a: GameAction) => boolean): { s: GameState; a: GameAction } | null {
  let layer = [s0];
  for (let depth = 0; depth < 5; depth++) {
    const next: GameState[] = [];
    for (const s of layer) {
      for (const a of getLegalActions(s)) {
        if (a.playerId === "player2" && about(a, USED) && want(a)) return { s, a };
        if (next.length < 40 && /^(rush|play_operation|initiate|resolve_|battle|strike|pass_|end_phase)/.test(a.type) && !JSON.stringify(a).includes(USED)) {
          const r = applyAction(s, a);
          if (r.ok && r.state.turn === 5) next.push(r.state);
        }
      }
    }
    layer = next;
  }
  return null;
}
/** 支払いの窓を開かず、使うとその場でホールドするカウンター（rules/autoCounterHold.ts）。 */
const NO_WINDOW = ["RK-086", "RK-251"];
const pays = (prism: boolean) => (a: GameAction) => a.type === "initiate_command_payment" && isPrism(a) === prism;

describe("全カウンター", () => {
  it.each(counters.filter((d) => !NO_WINDOW.includes(d.id)).map((d) => [d.id, d.name, d] as const))("%s %s: ほかのカテゴリのコマンドで、プリズムパワーでも、RS-292【虎の子大秘術】でも使える", (_id, _name, d) => {
    const cat = cats(d)[0]!;
    expect(cats(d)).toHaveLength(1);
    // カテゴリの合うコマンドで使えるきっかけを1つ見つけて、同じ盤面で比べる
    const scene = SCENES.find(([, make]) => reach(make(d, { command: [op(cat)] }), pays(false)));
    expect(scene, "カウンターを使えるきっかけがない").toBeDefined();
    const [, make] = scene!;
    const finish = (found: { s: GameState; a: GameAction } | null, ids: string[]) => {
      expect(found).not.toBeNull();
      const opened = act(found!.s, found!.a);
      expect(opened.pendingCommandPayment).toMatchObject({ playerId: "player2", totalNeeded: ids.length });
      let s = act(opened, { type: "resolve_command_payment", playerId: "player2", commandInstanceIds: ids });
      const play = getLegalActions(s).find((a) => a.playerId === "player2" && a.type === "play_counter" && a.instanceId === USED);
      if (play) s = act(s, play);
      expect(s.players.player2.hand.some((c) => c.instanceId === USED)).toBe(false);
      expect(s.players.player2.command.filter((c) => ids.includes(c.instanceId)).every((c) => c.commandHeld)).toBe(true);
    };

    for (const prism of PRISMS) {
      const two = twoOthers(d);
      finish(reach(make(d, { command: two, operation: [mk(prism)] }), pays(true)), two.map((c) => c.instanceId));
      // ホールドできるのが1つだけなら使えない
      expect(reach(make(d, { command: [two[0]!, { ...two[1]!, ...HELD }], operation: [mk(prism)] }), () => true)).toBeNull();
    }
    const [one, other] = twoOthers(d);
    finish(reach(make(d, { command: [one!], rush: [mk("RS-292")] }), pays(false)), [one!.instanceId]);
    // どちらもなければ使えない。【虎の子大秘術】はバトルエリアでは働かない
    expect(reach(make(d, { command: [one!, other!] }), () => true)).toBeNull();
    expect(reach(make(d, { command: [one!, other!], battle: [...(make(d, {}).players.player2.battle), mk("RS-292")] }), () => true)).toBeNull();
  }, 120_000);

  it("支払いの窓を開かない RK-086 アカネタカ・RK-251 ゴルゴムの仕業も、プリズムパワー（2つホールド）・RS-292・リードで使える", () => {
    // 敵軍がそのまま使えるオペレーション
    const enemyPlays = (own: Zones) => {
      for (const d of plainOperations) {
        const s = enemyTurn("rush", def("RK-251"), { command: [op(cats(d)[0]!, { instanceId: "PAY" })], hand: [mk(d.id, { instanceId: "OP" })], battle: [plain(3)] }, own);
        const pay = getLegalActions(s).find((a) => a.type === "initiate_command_payment" && about(a, "OP"));
        // ホールドするとそのまま使われる
        if (pay) return act(act(s, pay), { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ["PAY"] });
      }
      throw new Error("敵軍がオペレーションを使えない");
    };
    const boards: Record<string, (own: Zones) => { opened: GameState; use: unknown }> = {
      "RK-086": (own) => {
        const s = act(enemyTurn("battle", def("RK-086"), { battle: [mk("RS-048", { instanceId: "ST", spOverride: 1 })] }, own), { type: "strike", playerId: "player1", instanceId: "ST" });
        return { opened: s, use: { type: "resolve_damage_payment", playerId: "player2", instanceId: USED } };
      },
      "RK-251": (own) => {
        return { opened: enemyPlays(own), use: { type: "confirm_effect_choice", playerId: "player2" } };
      },
    };
    const offered = (s: GameState, id: string) =>
      id === "RK-086" ? getLegalActions(s).some((a) => about(a, USED) || (a as { instanceId?: string }).instanceId === USED) : s.pendingEffectChoice?.sourceCardId === "RK-251";
    for (const id of NO_WINDOW) {
      const d = def(id);
      const cat = cats(d)[0]!;
      const held = (own: Zones) => {
        const { opened, use } = boards[id]!(own);
        expect(offered(opened, id)).toBe(true);
        const s = act(opened, use);
        expect(s.players.player2.hand.some((c) => c.instanceId === USED)).toBe(false);
        return [...s.players.player2.command, ...s.players.player2.rush].filter((c) => c.commandHeld).map((c) => c.instanceId);
      };
      for (const prism of PRISMS) {
        const two = twoOthers(d);
        expect(held({ command: two, operation: [mk(prism)] })).toEqual(two.map((c) => c.instanceId));
        const own = op(cat);
        expect(held({ command: [...two, own], operation: [mk(prism)] })).toEqual([own.instanceId]);
        expect(offered(boards[id]!({ command: [two[0]!, { ...two[1]!, ...HELD }], operation: [mk(prism)] }).opened, id)).toBe(false);
      }
      const [one, other] = twoOthers(d);
      expect(held({ command: [one!], rush: [mk("RS-292")] })).toEqual([one!.instanceId]);
      expect(offered(boards[id]!({ command: [one!, other!] }).opened, id)).toBe(false);
      // リードを持つユニット。どのカードかは文面から探す
      const lead = cards.find((x) => x.type === "unit" && new RegExp(`^※リード${cat}`).test(text(x)))!;
      const unit = mk(lead.id);
      expect(held({ command: [one!], rush: [unit] })).toEqual([unit.instanceId]);
    }
  });

  it("RK-036 仮面ライダーライアで捨札にできるのは、【虎の子大秘術】があってもカウンターと同じカテゴリのコマンドだけ", () => {
    const d = counters.find((x) => x.id === "RK-172")!;
    const [one] = twoOthers(d);
    const own = op(cats(d)[0]!, HELD);
    const raia = (command: CardInstance[]) => reach(SCENES[3]![1](d, { command, rush: [mk("RS-292")], battle: [mk("RS-161"), mk("RK-036")] }), (a) => (a as { raiaDiscard?: boolean }).raiaDiscard === true);
    expect(raia([one!])).toBeNull();
    const found = raia([{ ...one!, ...HELD }, own])!;
    expect(act(found.s, found.a).pendingCommandPayment!.validInstanceIds).toEqual([own.instanceId]);
  });
});

describe("ほかの支払いの決まりと一緒のとき", () => {
  const unitOf = (cat: string) => plainUnits.find((d) => d.category === cat && Number(d.powerCost) <= 5)!;
  const paymentsOf = (s: GameState, id: string) =>
    starts(s, id).map((a) => {
      const p = act(s, a).pendingCommandPayment!;
      return { prism: isPrism(a), shifu: p.shifuSubstitute === true, needed: p.totalNeeded, open: act(s, a) };
    });
  const payable = (s: GameState, ids: string[]) => applyAction(s, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ids }).ok;

  it("RS-429 マスター・シャーフーもあるとき、MA のカードをどちらで払うかを選べる", () => {
    for (const own of [[], [op("MA", HELD)]]) {
      const [wb, ot, et] = [op("WB"), op("OT"), op("ET")];
      const { s, id } = rushBoard(unitOf("MA"), [...own, wb!, ot!, et!], { rush: [mk("RS-429")], operation: [mk("RS-010")] });
      const found = paymentsOf(s, id);
      expect(found.map((x) => [x.prism, x.shifu, x.needed])).toEqual([[false, true, 2], [true, false, 2]]);
      // シャーフーは WB のコマンドが1ついる。プリズムパワーはどの2つでもよい
      expect(payable(found[0]!.open, [ot!.instanceId, et!.instanceId])).toBe(false);
      expect(payable(found[0]!.open, [wb!.instanceId, et!.instanceId])).toBe(true);
      expect(payable(found[1]!.open, [ot!.instanceId, et!.instanceId])).toBe(true);
    }
  });

  it("RM-014 ソニックフラップの「追加で2つ」は、プリズムパワー・RS-429・RS-223 で払うときもいる", () => {
    const s0 = (d: CardDefinition, command: CardInstance[], more: Zones, enemy: Zones = {}) => rushBoard(d, command, { ...more, discard: [mk(d.id)] }, enemy);
    const flap = mk("RM-014");
    const ma = unitOf("MA");
    for (const [n, able] of [[3, false], [4, true]] as const) {
      const command = ["WB", "OT", "ET", "WB"].slice(0, n).map((c) => op(c));
      for (const more of [{ operation: [mk("RS-010")] }, { rush: [mk("RS-429")] }] as Zones[]) {
        const { s, id } = s0(ma, command, more, { operation: [flap] });
        const found = starts(s, id);
        expect(found.length > 0, `${n}つ`).toBe(able);
        if (!able) continue;
        const opened = act(s, found[0]!);
        expect(opened.pendingCommandPayment!.totalNeeded).toBe(4);
        const done = act(opened, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: command.map((c) => c.instanceId) });
        expect(done.players.player1.rush.some((c) => c.instanceId === id)).toBe(true);
      }
    }
    // RS-223 タック: 敵軍コマンド1つのリリース + 自軍コマンド2つ
    const m = cards.find((d) => d.type === "unit" && d.size === "M" && cats(d).length === 1 && !d.rushAdditionalCondition && !/【|※/.test(text(d))) ?? cards.find((d) => d.type === "unit" && d.size === "M" && cats(d).length === 1 && !d.rushAdditionalCondition)!;
    const two = twoOthers(m);
    const enemy = [op("WB", HELD), op("ET", HELD)];
    const { s, id } = s0(m, two, { rush: [mk("RS-223")] }, { operation: [flap], command: enemy });
    const opened = act(s, starts(s, id)[0]!);
    expect(payable(opened, [enemy[0]!.instanceId, enemy[1]!.instanceId, two[0]!.instanceId])).toBe(false);
    expect(payable(opened, [enemy[0]!.instanceId, ...two.map((c) => c.instanceId)])).toBe(true);
  });

  it("【母艦】でホールドしたあと、カテゴリの分をプリズムパワーで払える（残りのコマンドが足りなければ始められない）", () => {
    // RS-076 ジャガーバルカン: 追加条件の素材のかわりに ET のコマンドをホールドする。ラッシュする M ユニットは ET 以外
    const zord = cards.filter((d) => d.type === "unit" && d.size === "M" && cats(d).length === 1 && d.rushAdditionalCondition?.conditionId === "send_s_unit_to_command_or_discard");
    const jaguar = mk("RS-076", { instanceId: "JAGUAR" });
    const checked: string[] = [];
    for (const d of zord) {
      const spare = CATEGORIES.filter((c) => c !== cats(d)[0] && c !== "ET").slice(0, 2).map((c) => op(c));
      const et = Array.from({ length: d.rushAdditionalCondition?.unitCount ?? 1 }, () => op("ET"));
      const at = (command: CardInstance[]) => {
        const { s, id } = rushBoard(d, command, { operation: [mk("RS-010")] });
        return { id, s: { ...s, players: { ...s.players, player1: { ...s.players.player1, rush: [jaguar] } } } as GameState };
      };
      const enough = at([...et, ...spare]);
      if (starts(enough.s, enough.id).length === 0) continue;
      checked.push(d.id);
      expect(rushByPrism(enough.s, enough.id, spare.map((c) => c.instanceId)), `${d.id} ${d.name}`).toBeNull();
      const short = at([...et, spare[0]!]);
      expect(starts(short.s, short.id).filter(isPrism), `${d.id} ${d.name}`).toEqual([]);
    }
    expect(checked.length).toBeGreaterThan(5);
  });

  it("素材を選ぶ窓（合体・追加条件のカード）でも、どちらで払うかを選べて、選んだ素材と払い方で出る", () => {
    const checked: string[] = [];
    const wrong: string[] = [];
    for (const d of rushables.filter((x) => x.type === "unit" && x.rushAdditionalCondition)) {
      const two = twoOthers(d);
      const { s: s0, id } = rushBoard(d, [...cats(d).map((c) => op(c)), ...two], { operation: [mk("RS-010")] });
      // 素材と同じカードをもう1組置いて、選び方を2通り以上にする
      const me = s0.players.player1;
      const twice = (zone: CardInstance[]) => [...zone, ...zone.map((c) => ({ ...c, instanceId: `${c.instanceId}+` }))];
      const s = { ...s0, players: { ...s0.players, player1: { ...me, rush: twice(me.rush), battle: twice(me.battle) } } } as GameState;
      const picks = getFusionPickActions(s).filter((a) => a.instanceId === id);
      if (picks.length === 0) continue;
      checked.push(d.id);
      if (picks.map((a) => isPrism(a)).sort().join() !== "false,true") {
        wrong.push(`${d.id} ${d.name}: 窓が ${picks.length} つ`);
        continue;
      }
      for (const pick of picks) {
        let t = act(s, pick);
        for (let i = 0; i < 12 && t.pendingEffectChoice?.effectId === "fusion_material_pick"; i++) {
          const choice = t.pendingEffectChoice;
          t = act(t, choice.mayConfirm ? { type: "confirm_effect_choice", playerId: "player1" } : { type: "resolve_effect_choice", playerId: "player1", instanceId: choice.validInstanceIds.at(-1) });
        }
        if ((t.pendingCommandPayment?.prismSubstitute ?? t.pendingZordSetup?.prismSubstitute ?? false) !== isPrism(pick)) wrong.push(`${d.id} ${d.name}: 選んだ払い方と違う`);
      }
    }
    expect(wrong).toEqual([]);
    expect(checked.length).toBeGreaterThan(100);
  }, 120_000);

  it("RS-021 サイバースライダー: カテゴリの合うコマンドがあっても、プリズムパワーの方を選べる", () => {
    const two = [op("WB"), op("OT")];
    const { s } = rushBoard(unitOf("ET"), [op("ET"), ...two], { operation: [mk("RS-010")], hand: [mk("RS-021", { instanceId: USED }), mk("RS-048"), mk("RS-164")] });
    expect(starts(s, USED).filter(isPrism)).toHaveLength(3);
    expect(starts(s, USED).filter((a) => !isPrism(a))).toHaveLength(3);
  });
});

describe("報告の盤面（?s=bSFabWyW）: コマンドは OT の2つだけ、常駐にプリズムパワー", () => {
  /** 手札は報告のまま（ニンジャブラック MA・スカイライダー ET・ファイブピンク ET・ピンクフラッシュ OT・ジーク OT・ファイブブラック ET・ファイブブルー ET）。パワーは2。 */
  const report = (): GameState => {
    const s = enemyTurn("rush", counters[0]!, {}, {});
    return {
      ...s,
      players: {
        ...s.players,
        player1: {
          ...s.players.player1,
          hand: ["RS-455", "XG4-087", "RS-275", "RS-270", "RK-154", "RS-274", "RS-273"].map((id) => mk(id, { instanceId: id })),
          power: [mk("XG3-083"), mk("RS-273")],
          command: [mk("RS-266", { instanceId: "RED", commandHeld: false }), mk("RS-010", { instanceId: "PRISM", commandHeld: false })],
          rush: [mk("RS-269")],
          operation: [mk("RS-010")],
          discard: [],
        },
        player2: { ...s.players.player2, hand: [] },
      },
    } as GameState;
  };

  it("必要パワー2以下の ET を、OT のコマンド2つをホールドして出せる", () => {
    const s = report();
    const usable = [...new Set(getLegalActions(s).flatMap((a) => (a.type === "initiate_command_payment" ? [a.sourceInstanceId] : [])))].sort();
    expect(usable).toEqual(["RS-270", "RS-273", "RS-274", "RS-275", "XG4-087"]);
    for (const id of usable) {
      const t = act(act(s, { type: "initiate_command_payment", playerId: "player1", kind: "category_use", sourceInstanceId: id, prismSubstitute: true }), { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ["RED", "PRISM"] });
      expect(t.players.player1.rush.some((c) => c.instanceId === id)).toBe(true);
      expect(t.players.player1.command.every((c) => c.commandHeld)).toBe(true);
    }
  });

  it.each([1, 3, 5])("CPU（Lv%i）も、この盤面のラッシュフェイズを最後まで進められる", (level) => {
    let s = report();
    for (let step = 0; step < 60 && s.phase === "rush"; step++) s = act(s, pickCpuAction(s, "player1", level as 1) ?? getLegalActions(s)[0]!);
    expect(s.phase).not.toBe("rush");
    expect(s.pendingCommandPayment).toBeUndefined();
  }, 120_000);
});
