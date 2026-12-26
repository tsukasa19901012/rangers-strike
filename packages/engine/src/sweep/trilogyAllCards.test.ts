/**
 * SX-008 超・電王トリロジーの全パターン（ユーザーの依頼 2026-12-26 「合わせて全網羅パターンのテストを追加して」）。
 *
 * 「これを使用するためにホールドしたコマンドのカテゴリごとに、次の効果を発動できる→ ◎WBなら、敵軍Sユニットを１体選び、ゲームから除外する。
 *  ◎OTなら、自軍Sユニットを１体選ぶ。このターン、選んだユニットは「SP1」になる。 ◎MAなら、自分は３枚ドローする。」（atwiki/page-2357）
 *
 * - 「WBなら」「OTなら」「MAなら」は、使うためにホールドしたコマンドのカテゴリの条件（同じページの公式Q1「ＭＡとＷＢになります」、同じ書き方の
 *   XG2-047 の公式Q1「OTのコマンドをホールドしたときの効果」atwiki/page-1503）。選ぶユニットは「自軍Sユニット」「敵軍Sユニット」で、カテゴリは
 *   問わない（同じ報告「OT以外のSユニットにもSP1に変更できてしまう」は文面どおりの動き）。
 * - 期待値はカードの文面とカタログの値から作り、エンジンの判定（effectiveCommandCategories・isSmallUnitNow など）を使わない。
 *   どの効果が発動したかは、除外できる敵軍ユニット・SP1 にできる自軍ユニット・増えた手札の実際の動きで見る。
 */
import { afterAll, describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { strikeDamageFor } from "../rules/combo";
import { pickCpuAction } from "../ai";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, allUnitCards, base, plainOperations, plainUnits, real } from "./rushBoard";

type Zones = Partial<GameState["players"]["player1"]>;
const EFFECTS = ["WB", "OT", "MA"] as const;
const CATEGORIES = ["WB", "MA", "OT", "ET", "DA"];
const T = "TRILOGY";
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]) as string[];
const cards = all.filter(real);
const def = (id: string) => base.definitions[id]! as CardDefinition;

let seq = 0;
const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}#${seq++}`, cardId, ...extra });
/** 1カテゴリのオペレーション（ほかの効果を持たないもの）。 */
const op = (cat: string, extra: Partial<CardInstance> = {}) => mk(plainOperations.find((d) => d.category === cat)!.id, extra);
const plain = (cat: string) => plainUnits.find((d) => d.category === cat)!;

function board(own: Zones, enemy: Zones = {}): GameState {
  const side = (id: PlayerId, zones: Zones) => ({
    ...base.players[id],
    hand: [],
    deck: Array.from({ length: 6 }, () => mk(plain("ET").id)),
    power: Array.from({ length: 6 }, () => mk(plain("DA").id)),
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
    players: { player1: side("player1", { hand: [{ instanceId: T, cardId: "SX-008" }], ...own }), player2: side("player2", enemy) },
  } as GameState;
}

function act(s: GameState, a: unknown): GameState {
  const r = applyAction(s, a as GameAction);
  if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
  return r.state;
}

/** トリロジーの支払いの窓を開く（合法手にあるものだけ）。使えなければ null。 */
function openPayment(s: GameState, prism = false): GameState | null {
  const uses = getLegalActions(s).filter((a) => JSON.stringify(a).includes(`"${T}"`));
  // 支払わずにそのまま使う手はない
  expect(uses.every((a) => a.type === "initiate_command_payment")).toBe(true);
  const a = uses.find((x) => x.type === "initiate_command_payment" && (x.prismSubstitute ?? false) === prism);
  return a ? act(s, a) : null;
}
const payable = (s: GameState) => openPayment(s)?.pendingCommandPayment?.validInstanceIds ?? [];
const pay = (s: GameState, ids: string[], prism = false) =>
  act(openPayment(s, prism)!, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ids });

const pick = (s: GameState, instanceId: string) => act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId });
const skip = (s: GameState) => act(s, { type: "skip_effect_choice", playerId: "player1" });
const field = (s: GameState, p: PlayerId) => [...s.players[p].battle, ...s.players[p].rush];
/** そのユニットの今の SP（場になければ undefined）。 */
const spNow = (s: GameState, p: PlayerId, instanceId: string) => {
  const c = field(s, p).find((x) => x.instanceId === instanceId);
  return c && strikeDamageFor(s.definitions, c, s, p);
};

/** 開いているトリロジーの選択がどちらの効果か（候補がどちらの軍か）。 */
function openEffect(s: GameState): "WB" | "OT" | null {
  const c = s.pendingEffectChoice;
  if (!c || c.sourceCardId !== "SX-008") return null;
  expect(c).toMatchObject({ playerId: "player1", kind: "select_unit", selectCount: 1, optional: true });
  const enemy = c.validInstanceIds.map((id) => field(s, "player2").some((u) => u.instanceId === id));
  expect(new Set(enemy).size).toBe(1);
  return enemy[0] ? "WB" : "OT";
}

/** 使ったあと最後まで進めて、実際に起きた効果を順に返す（どの効果にも対象がある盤面で使う）。 */
function effectsOf(before: GameState, used: GameState): string[] {
  const out: string[] = [];
  let s = used;
  for (let effect = openEffect(s); effect; effect = openEffect(s)) {
    const id = s.pendingEffectChoice!.validInstanceIds[0]!;
    s = pick(s, id);
    out.push(effect);
    if (effect === "WB") expect(s.players.player2.exile.map((c) => c.instanceId)).toEqual([id]);
    else expect(spNow(s, "player1", id)).toBe(1);
  }
  if (!out.includes("WB")) expect(s.players.player2.exile).toHaveLength(0);
  const drawn = s.players.player1.hand.length - (before.players.player1.hand.length - 1);
  expect([0, 3]).toContain(drawn);
  if (drawn === 3) out.push("MA");
  expect(s.players.player1.discard.map((c) => c.instanceId)).toContain(T);
  return out;
}
const only = (of: Iterable<string>) => EFFECTS.filter((e) => new Set(of).has(e));

/** 自軍ラッシュフェイズにコマンドゾーンにある間、自身の※で増えるカテゴリ（文面から）。 */
const OWN_ADDED: Record<string, string[]> = { "XG6-013": ["WB", "MA", "ET"], "XG7-055": ["ET"], "XG7-056": ["MA"], "XG7-057": ["WB"], "XG7-059": ["OT"] };
/** コマンドのカードのカテゴリ（文面とカタログから）。 */
const commandCats = (d: CardDefinition) => [...cats(d), ...(OWN_ADDED[d.id] ?? [])];
const targets = (): [Zones, Zones] => [{ battle: [mk(plain("ET").id)] }, { battle: [mk(plain("DA").id)] }];
const combos = [...new Set(cards.map((d) => cats(d).slice().sort().join("/")))].sort();
const comboCard = (combo: string) =>
  cards.find((d) => cats(d).slice().sort().join("/") === combo && !OWN_ADDED[d.id] && !/コマンドゾーン|カテゴリ/.test(text(d))) ??
  cards.find((d) => cats(d).slice().sort().join("/") === combo && !OWN_ADDED[d.id])!;

const counts: Record<string, number> = {};
const count = (key: string, n = 1) => (counts[key] = (counts[key] ?? 0) + n);
afterAll(() => {
  if (process.env.TRILOGY_COUNTS) console.log(JSON.stringify(counts));
});

describe("SX-008 発動する効果は、使うためにホールドしたコマンドのカテゴリだけで決まる", () => {
  it("カテゴリの組み合わせは 16 通り（カードが増えたら見直す）", () => {
    expect(combos).toHaveLength(16);
  });

  it("全カードを1枚ずつコマンドゾーンに置いてホールドする: 持つカテゴリの分だけ発動し、WB・OT・MA を持たないものはホールドできない", async () => {
    const wrong: string[] = [];
    for (const [i, d] of cards.entries()) {
      if (i % 20 === 0) await yieldToEventLoop();
      const held = mk(d.id);
      const [mine, enemy] = targets();
      const s = board({ ...mine, command: [held, op("WB"), op("OT"), op("MA"), op("ET")] }, enemy);
      const want = only(commandCats(d));
      count("held", 1);
      const can = payable(s).includes(held.instanceId);
      if (can !== want.length > 0) {
        wrong.push(`${d.id} ${d.name}: ホールド${can ? "できる" : "できない"}`);
        continue;
      }
      if (!can) {
        const r = applyAction(openPayment(s)!, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: [held.instanceId] });
        if (r.ok) wrong.push(`${d.id} ${d.name}: 候補にないのに払えた`);
        continue;
      }
      const got = effectsOf(s, pay(s, [held.instanceId]));
      if (got.join() !== want.join()) wrong.push(`${d.id} ${d.name} [${cats(d)}]: ${got} ≠ ${want}`);
    }
    expect(wrong).toEqual([]);
    expect(counts.held).toBeGreaterThan(1800);
  }, 300_000);

  it("コマンドゾーンにあるだけのカテゴリでは発動しない（ホールドする1枚 × ほかに置く組み合わせの全部）", () => {
    for (const cat of EFFECTS) {
      for (let bits = 0; bits < 1 << CATEGORIES.length; bits += 1) {
        const others = CATEGORIES.filter((_, i) => bits & (1 << i));
        const held = op(cat);
        const [mine, enemy] = targets();
        const s = board({ ...mine, command: [held, ...others.map((c) => op(c))].slice(0, 6) }, enemy);
        count("zone");
        // マルチカテゴリなので WB・OT・MA がそろっていなければ使えない（R-CAT-02・atwiki/page-2357 カード評価）
        const ready = EFFECTS.every((e) => e === cat || others.includes(e));
        expect(openPayment(s) !== null, `${cat}+${others}`).toBe(ready);
        if (ready) expect(effectsOf(s, pay(s, [held.instanceId])), `${cat}+${others}`).toEqual([cat]);
      }
    }
  });

  const heldBoards = (paymentHeld: boolean) => {
    for (let bits = 0; bits < 8; bits += 1) {
      const command = EFFECTS.map((c, i) => op(c, bits & (1 << i) ? { commandHeld: true, ...(paymentHeld ? { paymentHeld } : {}) } : {}));
      const [mine, enemy] = targets();
      const s = board({ ...mine, command }, enemy);
      const free = command.filter((c) => !c.commandHeld);
      count("released");
      expect(payable(s).slice().sort()).toEqual(free.map((c) => c.instanceId).sort());
      for (const c of free) expect(effectsOf(s, pay(s, [c.instanceId]))).toEqual(only(cats(def(c.cardId))));
    }
  };
  it("前のカードの支払いでホールドしたコマンドは使えず、そのカテゴリの効果も発動しない（どの組がホールド状態でも）", () => heldBoards(true));

  // 既知の不具合: 効果でホールドしたコマンド（XG4-026 マジシャイン【マジランプバスター】など）が残っていると、同じカテゴリのオペレーションを
  // ホールドなしで使える（core/catalog.ts canPlayOperation が支払いのホールドだけを除いている）。トリロジーは何も発動せずに捨札になる。
  // トリロジーに限らず全部のオペレーションに関わるので、ここでは直していない。
  it.fails("効果でホールドしたコマンドも同じ（どの組がホールド状態でも）", () => heldBoards(false));
});

describe("SX-008 効果でカテゴリを足したコマンド", () => {
  it("タカカン（XG6-060）で足したカテゴリの効果も発動する。同じカードの2枚目には足さない（16通り × 5カテゴリ）", async () => {
    for (const combo of combos) {
      await yieldToEventLoop();
      for (const add of CATEGORIES) {
        const d = comboCard(combo);
        const [held, twin] = [mk(d.id), mk(d.id)];
        const [mine, enemy] = targets();
        const et = op("ET");
        let s = board({ ...mine, hand: [{ instanceId: T, cardId: "SX-008" }, { instanceId: "KAN", cardId: "XG6-060" }], command: [held, twin, op("WB"), op("OT"), op("MA"), et] }, enemy);
        s = act(s, { type: "initiate_command_payment", playerId: "player1", kind: "category_use", sourceInstanceId: "KAN", prismSubstitute: false });
        s = act(s, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: [et.instanceId] });
        s = pick(pick(s, held.instanceId), add);
        for (const [c, want] of [[held, only([...commandCats(d), add])], [twin, only(commandCats(d))]] as const) {
          count("takakan");
          expect(payable(s).includes(c.instanceId), `${combo}+${add}`).toBe(want.length > 0);
          if (want.length > 0) expect(effectsOf(s, pay(s, [c.instanceId])), `${combo}+${add}`).toEqual(want);
        }
      }
    }
  }, 120_000);

  it("害地大臣ヨゴシュタイン（XG1-033。DA を足す）がどちらの軍にいても、発動する効果は変わらない（16通り）", () => {
    for (const combo of combos) {
      for (const side of ["own", "enemy"] as const) {
        const d = comboCard(combo);
        const held = mk(d.id);
        const [mine, enemy] = targets();
        const yogo = mk("XG1-033");
        const s = board({ ...mine, ...(side === "own" ? { rush: [yogo] } : {}), command: [held, op("WB"), op("OT"), op("MA")] }, { ...enemy, ...(side === "enemy" ? { rush: [yogo] } : {}) });
        const want = only(commandCats(d));
        count("yogostein");
        expect(payable(s).includes(held.instanceId), combo).toBe(want.length > 0);
        if (want.length > 0) expect(effectsOf(s, pay(s, [held.instanceId])), combo).toEqual(want);
      }
    }
  });
});

/** 自身が持つリードのカテゴリ（「リードMAを持つ自軍ユニット」のように、ほかのユニットを指すものは除く。XG7-036 の宣言するリードWB は未実装。XG7-judgments.md）。 */
const leadOf = (d: CardDefinition) => [...text(d).matchAll(/リード「?(WB|MA|OT|ET|DA)」?(?!を持つ|のどれか)/g)].map((m) => m[1]!);
const leadUnits = allUnitCards.filter((d) => leadOf(d).length > 0 && d.id !== "XG7-036");

describe("SX-008 リードのユニットをホールドして使う", () => {
  it("リードを持つ全ユニット: リードの種類ではなく、そのユニットの持つカテゴリの効果が発動する（公式Q1「ＭＡとＷＢになります」）", async () => {
    expect(leadUnits.length).toBeGreaterThanOrEqual(28);
    for (const d of leadUnits) {
      await yieldToEventLoop();
      for (const zone of ["rush", "battle"] as const) {
        // 狼男（RK-092）「特徴「男」を持つ自軍SユニットはカテゴリにWBが追加される」
        for (const wolf of [false, true]) {
          const unit = mk(d.id);
          const [mine, enemy] = targets();
          const own: Zones = { ...mine, command: [op("WB"), op("OT"), op("MA")], rush: wolf ? [mk("RK-092")] : [] };
          own[zone] = [...(own[zone] ?? []), unit];
          const s = board(own, enemy);
          const added = [...(OWN_ADDED[d.id] ?? []), ...(wolf && d.size === "S" && (d.features ?? []).includes("男") ? ["WB"] : [])];
          const want = only([...cats(d), ...added]);
          const name = `${d.id} ${d.name} ${zone}${wolf ? "＋狼男" : ""}`;
          count("lead");
          // リードのカテゴリがトリロジーのカテゴリ（WB・OT・MA）ならホールドできる
          const can = leadOf(d).some((c) => (EFFECTS as readonly string[]).includes(c));
          expect(payable(s).includes(unit.instanceId), name).toBe(can);
          if (can) expect(effectsOf(s, pay(s, [unit.instanceId])), name).toEqual(want);
        }
      }
    }
  }, 120_000);

  it("リードをあとから得たユニットも同じ: 護星天使（XP-020）で MA のオペレーションに使える、MA を含むマルチカテゴリの S ユニット", () => {
    for (const combo of combos.filter((c) => c.includes("/"))) {
      const d = allUnitCards.find((x) => x.size === "S" && cats(x).slice().sort().join("/") === combo && !/リード/.test(text(x)));
      if (!d) continue;
      const unit = mk(d.id);
      const [mine, enemy] = targets();
      const s = board({ ...mine, rush: [unit], operation: [mk("XP-020")], command: [op("WB"), op("OT"), op("MA")] }, enemy);
      count("lead");
      const can = cats(d).includes("MA");
      expect(payable(s).includes(unit.instanceId), combo).toBe(can);
      if (can) expect(effectsOf(s, pay(s, [unit.instanceId])), combo).toEqual(only(cats(d)));
    }
  });
});

describe("SX-008 ほかのカードで使い方が変わるとき", () => {
  it("気伝武人ウォンタイガー【虎の子大秘術】（RS-292）で合わないカテゴリのコマンドをホールドすると、そのカテゴリの分だけ（なければ何も）発動しない（16通り）", () => {
    for (const combo of combos) {
      const d = comboCard(combo);
      const held = mk(d.id);
      const [mine, enemy] = targets();
      const s = board({ ...mine, rush: [mk("RS-292")], command: [held, op("WB"), op("OT"), op("MA")] }, enemy);
      count("wontiger");
      expect(payable(s), combo).toContain(held.instanceId);
      expect(effectsOf(s, pay(s, [held.instanceId])), combo).toEqual(only(commandCats(d)));
    }
  });

  it("プリズムパワー（RS-010・RS-248）で2つホールドして使うと、2つのカテゴリにかかわらず、指定した1カテゴリの効果だけが発動する（全部の2枚組 × 3カテゴリ）", async () => {
    // atwiki/page-2357 カード評価「プリズムパワーでコマンドを2つホールドして使っても、効果はプリズムパワーで指定した1カテゴリ分しか発動しない」
    for (const prism of ["RS-010", "RS-248"]) {
      await yieldToEventLoop();
      for (const extra of combos) {
        const command = [op("WB"), op("OT"), op("MA"), mk(comboCard(extra).id)];
        for (let i = 0; i < command.length; i += 1) {
          for (let j = i + 1; j < command.length; j += 1) {
            for (const cat of EFFECTS) {
              const [mine, enemy] = targets();
              const s = board({ ...mine, operation: [mk(prism)], command }, enemy);
              const used = pay(s, [command[i]!.instanceId, command[j]!.instanceId], true);
              count("prism");
              expect(used.pendingEffectChoice).toMatchObject({ sourceCardId: "SX-008", kind: "pick_effect_branch", validInstanceIds: [...EFFECTS], optional: false });
              expect(getLegalActions(used).map((a) => (a as { instanceId?: string }).instanceId)).toEqual([...EFFECTS]);
              expect(effectsOf(s, pick(used, cat)), `${prism} ${extra} ${i}${j}`).toEqual([cat]);
            }
          }
        }
        // プリズムパワーがあっても、1つだけホールドすればそのコマンドのカテゴリ
        const [mine, enemy] = targets();
        const s = board({ ...mine, operation: [mk(prism)], command }, enemy);
        expect(effectsOf(s, pay(s, [command[1]!.instanceId]))).toEqual(["OT"]);
      }
    }
  }, 120_000);

  it("天空勇者マジシャイン【マジチケット】（RS-325）でコマンドゾーンのこれを使うと何も発動しない。同じカードを前に手札から使ったときのホールドも数えない（公式Q2）", () => {
    for (const cat of EFFECTS) {
      for (const usedBefore of [false, true]) {
        const [mine, enemy] = targets();
        const command = [op("WB"), op("OT"), op("MA")];
        let s = board({ ...mine, command }, enemy);
        const held = command[EFFECTS.indexOf(cat)]!;
        if (usedBefore) {
          s = pay(s, [held.instanceId]);
          while (openEffect(s)) s = skip(s);
        }
        const p1 = s.players.player1;
        s = { ...s, players: { ...s.players, player1: { ...p1, hand: [], discard: [], rush: [mk("RS-325")], command: [{ instanceId: T, cardId: "SX-008" }, ...command] } } };
        const ticket = getLegalActions(s).find((a) => a.type === "use_magi_ticket" && a.instanceId === T);
        expect(ticket).toBeDefined();
        const after = act(s, ticket);
        count("ticket");
        expect(openEffect(after), `${cat} ${usedBefore}`).toBeNull();
        expect(after.players.player1.hand).toHaveLength(0);
        expect(field(after, "player2")).toHaveLength(1);
      }
    }
  });

  it("「使用するためにホールドしたコマンド」を見るほかのオペレーションも、マジチケットで使うときは前に使ったときのホールドを数えない", () => {
    // 「使用するためにホールドしたコマンド」と書くカード（増えたらここで気づく）
    const readers = cards.filter((d) => d.type === "operation" && /使用(するためにホールド)?したコマンド/.test(text(d)));
    expect(readers.map((d) => d.id).sort()).toEqual(["PK-013", "RK-252", "RM-015", "SX-008", "XG7-045"]);
    for (const d of readers) {
      // 前に使ったときにホールドしたコマンド: 必要パワー2 の S ユニットのカード（ディスクアニマル）。敵軍・山札にも同じカード
      const disc = allUnitCards.find((x) => x.size === "S" && (x.features ?? []).includes("ディスクアニマル"))!;
      const before = mk(disc.id);
      const command = [{ instanceId: T, cardId: d.id }, before, ...cats(d).map((c) => op(c))];
      const s = board({ hand: [], rush: [mk("RS-325")], command, deck: Array.from({ length: 6 }, () => mk(disc.id)) }, { rush: [mk(disc.id)] });
      const use = (state: GameState) => {
        let t = act(state, getLegalActions(state).find((a) => a.type === "use_magi_ticket" && a.instanceId === T));
        if (t.pendingEffectChoice?.validInstanceIds.includes("reveal_draw")) t = pick(t, "reveal_draw");
        return { choice: t.pendingEffectChoice, players: t.players };
      };
      count("ticketOthers");
      expect(use({ ...s, rk12OpPaid: { instanceId: T, commandIds: [before.instanceId] } }), d.id).toEqual(use(s));
    }
  });
});

describe("SX-008 対象の有無と、選ぶ・見送る", () => {
  it("カテゴリ7通り × 敵軍Sユニット 0〜2 × 自軍Sユニット 0〜2 × 選ぶ・見送るの全部: 対象のない効果は飛ばし、残りを WB → OT → MA の順に行う", async () => {
    for (let bits = 1; bits < 8; bits += 1) {
      await yieldToEventLoop();
      const want = EFFECTS.filter((_, i) => bits & (1 << i));
      const added = want.slice(1);
      for (const enemies of [0, 1, 2]) {
        for (const owns of [0, 1, 2]) {
          for (let answer = 0; answer < 4; answer += 1) {
            const held = op(want[0]!);
            // 足すカテゴリはタカカンの記録で置く（上のテストで実際に使って確かめている）
            const own = Array.from({ length: owns }, () => mk(plain("DA").id));
            const foes = Array.from({ length: enemies }, () => mk(plain("ET").id));
            // S でないもの（敵軍・自軍とも）は対象にならない
            const large = [mk(bigUnit.id), mk(bigUnit.id)];
            const command = [want.length === 3 ? mk("SX-008") : added.length ? mk(comboCard([...want].sort().join("/")).id) : held, op("WB"), op("OT"), op("MA")];
            const s = board({ rush: [...own, large[0]!], command }, { rush: [...foes, large[1]!] });
            let t = pay(s, [command[0]!.instanceId]);
            count("answers");
            const label = `${want}/敵${enemies}/自${owns}/${answer}`;
            const takeWb = (answer & 1) > 0;
            const takeOt = (answer & 2) > 0;
            if (want.includes("WB") && enemies > 0) {
              expect(openEffect(t), label).toBe("WB");
              expect(t.pendingEffectChoice!.validInstanceIds.slice().sort(), label).toEqual(foes.map((c) => c.instanceId).sort());
              t = takeWb ? pick(t, foes.at(-1)!.instanceId) : skip(t);
            }
            expect(t.players.player2.exile.map((c) => c.instanceId), label).toEqual(want.includes("WB") && enemies > 0 && takeWb ? [foes.at(-1)!.instanceId] : []);
            if (want.includes("OT") && owns > 0) {
              expect(openEffect(t), label).toBe("OT");
              expect(t.pendingEffectChoice!.validInstanceIds.slice().sort(), label).toEqual(own.map((c) => c.instanceId).sort());
              t = takeOt ? pick(t, own.at(-1)!.instanceId) : skip(t);
            }
            expect(openEffect(t), label).toBeNull();
            for (const c of [...own, large[0]!]) {
              const chosen = want.includes("OT") && owns > 0 && takeOt && c === own.at(-1);
              expect(spNow(t, "player1", c.instanceId), label).toBe(chosen ? 1 : spNow(s, "player1", c.instanceId));
            }
            expect(t.players.player1.hand, label).toHaveLength(want.includes("MA") ? 3 : 0);
          }
        }
      }
    }
  }, 120_000);

  it("ドローは山札が 0〜4 枚でも止まらない（あるだけ、3枚まで引く）", () => {
    for (const n of [0, 1, 2, 3, 4]) {
      const ma = op("MA");
      const s = board({ command: [ma, op("WB"), op("OT")], deck: Array.from({ length: n }, () => mk(plain("ET").id)) });
      count("deck");
      expect(pay(s, [ma.instanceId]).players.player1.hand).toHaveLength(Math.min(3, n));
    }
  });
});

/** S でない、置いても何も起きないユニット。 */
const bigUnit = allUnitCards.find((d) => d.size === "M" && typeof d.category === "string" && !text(d))! ?? allUnitCards.find((d) => d.size === "M" && !/選ばれない|サイズ|カテゴリ|ユニットになる/.test(text(d)))!;

describe("SX-008 選べるユニット（全ユニット・全ビークル）", () => {
  // 盤面だけで S ユニットでなくなるもの（文面から）: ホールド状態の間はビークルとして扱う
  const vehicleWhileHeld = (d: CardDefinition) => /ホールド状態かライドされている間、\S*ビークルとして扱う/.test(text(d));
  // 相手の効果に選ばれない（文面から）。「相手に選ばれない」と自身について書くもの
  const unselectable = (d: CardDefinition) => /※これは(アタックされる以外では)?相手に選ばれない/.test(text(d));

  it("1枚ずつ両軍に置く（ラッシュ・バトルエリア × リリース・ホールド）: OT は自軍Sユニットだけ、WB は敵軍Sユニットだけで、カテゴリは問わない。選んだユニットだけが SP1 になる", async () => {
    const wrong: string[] = [];
    const chosenCats = { WB: new Set<string>(), OT: new Set<string>() };
    const things = cards.filter((d) => d.type !== "operation");
    for (const [i, d] of things.entries()) {
      if (i % 10 === 0) await yieldToEventLoop();
      for (const zone of ["rush", "battle"] as const) {
        for (const commandHeld of [false, true]) {
          const [own, foe] = [mk(d.id, { commandHeld }), mk(d.id, { commandHeld })];
          const cmd = mk("SX-008");
          // 置くだけで場を離れる・大きさが変わる・使えなくなるカードがそのまま残る盤面にする: 必要パワーが増えても足りるパワー（XG4-072）、
          // 自軍ダメージ1（RS-319）、両軍に手札1枚（XG6-042）、「これ以外のユニットがSユニットだけなら L」の XG6-053 には M ユニット
          const power = Array.from({ length: 12 }, (_, n) => mk(plain("DA").id, { faceDown: n === 0 }));
          const ark = d.id === "XG6-053" ? [mk(bigUnit.id)] : [];
          const s = board(
            { [zone]: [own], command: [cmd], power, damage: 1, hand: [{ instanceId: T, cardId: "SX-008" }, mk(plain("ET").id)] },
            { [zone]: [foe, ...ark], hand: [mk(plain("ET").id)] },
          );
          const small = d.type === "unit" && d.size === "S" && !(commandHeld && vehicleWhileHeld(d));
          const name = `${d.id} ${d.name} ${zone}${commandHeld ? " ホールド" : ""}`;
          count("units");
          let t = pay(s, [cmd.instanceId]);
          const wb = openEffect(t) === "WB";
          // 自軍バトルエリアの XG6-052 コーカサスは、敵軍バトルエリアの「※これは相手に選ばれない」を無効にする
          const negated = d.id === "XG6-052" && zone === "battle";
          if (wb !== (small && (negated || !unselectable(d)))) wrong.push(`WB ${name}: ${wb}`);
          if (wb) {
            for (const c of cats(d)) chosenCats.WB.add(c);
            t = skip(t);
          }
          const ot = openEffect(t) === "OT";
          if (ot !== small) wrong.push(`OT ${name}: ${ot}`);
          // 候補にないユニット（S でない自軍・敵軍のユニット）を渡しても受け付けない
          for (const id of [foe.instanceId, ...(ot ? [] : [own.instanceId])]) {
            if (applyAction(t, { type: "resolve_effect_choice", playerId: "player1", instanceId: id } as GameAction).ok) wrong.push(`OT ${name}: 候補にない ${id} を受け付けた`);
          }
          if (!ot) continue;
          for (const c of cats(d)) chosenCats.OT.add(c);
          t = pick(t, own.instanceId);
          if (spNow(t, "player1", own.instanceId) !== 1) wrong.push(`SP ${name}: ${spNow(t, "player1", own.instanceId)}`);
          if (spNow(t, "player2", foe.instanceId) !== spNow(s, "player2", foe.instanceId)) wrong.push(`敵軍のSP ${name}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect([...chosenCats.OT].sort()).toEqual([...CATEGORIES].sort());
    expect([...chosenCats.WB].sort()).toEqual([...CATEGORIES].sort());
  }, 600_000);

  it("報告の形: ホールドするコマンドのカテゴリ（OT を含む全部）× 選ぶ自軍Sユニットのカテゴリ（16通り）のどの組でも選べる", () => {
    const withOt = combos.filter((c) => c.split("/").includes("OT"));
    expect(withOt.length).toBeGreaterThanOrEqual(6);
    for (const combo of withOt) {
      const units = combos.map((c) => allUnitCards.find((d) => d.size === "S" && cats(d).slice().sort().join("/") === c)).filter((d): d is CardDefinition => !!d);
      expect(units.length).toBeGreaterThanOrEqual(12);
      const placed = units.map((d) => mk(d.id));
      const cmd = combo === "MA/OT/WB" ? mk("SX-008") : mk(comboCard(combo).id);
      const s = board({ rush: placed, command: [cmd, op("WB"), op("OT"), op("MA")] });
      const t = pay(s, [cmd.instanceId]);
      count("report", placed.length);
      expect(openEffect(t), combo).toBe("OT");
      expect(t.pendingEffectChoice!.validInstanceIds.slice().sort(), combo).toEqual(placed.map((c) => c.instanceId).sort());
    }
  });

  it("相手は選べず（合法手も出ない）、CPU は全部の選択を合法手で答える", () => {
    const [mine, enemy] = targets();
    const cmd = mk("SX-008");
    let s = pay(board({ ...mine, command: [cmd] }, enemy), [cmd.instanceId]);
    for (const effect of ["WB", "OT"]) {
      expect(openEffect(s)).toBe(effect);
      expect(getLegalActions(s, "player2").filter((a) => a.playerId === "player2")).toEqual([]);
      expect(applyAction(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: s.pendingEffectChoice!.validInstanceIds[0]! } as GameAction).ok).toBe(false);
      for (const level of [1, 3, 5] as const) expect(getLegalActions(s)).toContainEqual(pickCpuAction(s, "player1", level));
      s = pick(s, s.pendingEffectChoice!.validInstanceIds[0]!);
    }
    // プリズムパワーで使ったときのカテゴリの指定も答えられる
    const command = [op("WB"), op("OT"), op("MA")];
    const [mine2, enemy2] = targets();
    const p = pay(board({ ...mine2, operation: [mk("RS-010")], command }, enemy2), [command[0]!.instanceId, command[1]!.instanceId], true);
    for (const level of [1, 3, 5] as const) expect(getLegalActions(p)).toContainEqual(pickCpuAction(p, "player1", level));
  }, 60_000);
});
