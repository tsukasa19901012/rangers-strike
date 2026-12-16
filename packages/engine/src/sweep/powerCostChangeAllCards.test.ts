/**
 * 必要パワーを変えるカード × 必要パワーを読むカードの網羅テスト（要望 2026-12-16）。
 * 「必要パワーを変えるカードと必要パワーを参照するカードの網羅テストも追加して。
 *  ちなみにユニットはバトルエリアとラッシュエリアにいるユニットカードのみなので、ユニット対象の効果はゾーンや手札、山札、捨て札、常駐のカード等は参照しない。」
 *
 * 必要パワーの数字を変える効果は3つ（rules/fieldUnitPowerCost.ts）。
 * - RS-460 花忍者ラン【忍法花爆弾】このターン、すべての敵軍Sユニットの必要パワーは宣言した数字になる
 * - XG1-099 ガンツ先生【採点】このターン、選んだ（S）ユニットの必要パワーの数字は、ホールドした自軍コマンドの必要パワーの数字になる
 * - XG5-003 ゴーグルブルー【ブルージェットダッシュ】このターン、敵軍ユニットの必要パワーの数字は1少なくなる
 * （ライドシューター・朱鬼・アレ・オーズドライバーは、手札から使う・ラッシュするときに払うパワーを減らす効果で、ユニットの必要パワーの数字は変えない。）
 *
 * 本文に「必要パワー」を持つすべてのカードについて、全カードの効果の発動確認と同じ盤面・同じ進め方（sweep/effectBoard.ts）で、
 *   A: 変える効果を発動した盤面
 *   B: 変わったあとの数字が印刷されたカードに置き換えた盤面
 * で効果を使い、開いた選択の候補と最後の盤面が同じになることを確かめる（A と B で違えば、どこかが印刷された必要パワーを読んでいる）。
 * 使い方は「ラッシュしたとき」「出たとき」「ナンバーの位置に出たとき（NC・「SP1」等）」「アタックしたとき」「起動効果」「オペレーション」をすべて試す。
 * 違いを調べるときは PC_DEBUG=1 で、食い違った A と B を表示する。
 * あわせて、変える効果がエリアのユニットだけに効くこと（手札・山札・捨札・コマンドゾーン・パワーゾーン・常駐のカードやビークルには効かない）を確かめる。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyFlowerBombDeclaredNumber } from "../rules/legend1/coreGapEffects";
import { fieldUnitPowerCost, powerCostOf } from "../rules/fieldUnitPowerCost";
import { parsePowerCost } from "../core/catalog";
import {
  allFieldCards,
  allOperations,
  checkActivations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
  drive,
  guarded,
  mk,
  ownTurnBoard,
  type DriveResult,
  type Probe,
  type Tweak,
} from "./effectBoard";
import { base, plainUnits } from "./rushBoard";
import { getLegalActions } from "../core/legalActions";

const TEXT = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const READERS = [...allFieldCards, ...allOperations].filter((d) => TEXT(d).includes("必要パワー")).sort((a, b) => a.id.localeCompare(b.id));

const FIELD = ["battle", "rush"] as const;
const CLONE = /@pc\d+$/;

/** 変える効果（A）と、同じ数字を印刷したカードへの置き換え（B）。 */
type Scenario = { name: string; effect: Tweak; costFor: (s: GameState) => Map<string, number> };

const isUnit = (s: GameState, c: CardInstance) => s.definitions[c.cardId]?.type === "unit";
const isS = (s: GameState, c: CardInstance) => isUnit(s, c) && s.definitions[c.cardId]?.size === "S";
const fieldOf = (s: GameState, pid: PlayerId) => FIELD.flatMap((z) => s.players[pid][z]);
const printed = (s: GameState, c: CardInstance) => parsePowerCost(s.definitions[c.cardId]?.powerCost);

function rule(s: GameState, pid: PlayerId, ruleId: string, payload: Record<string, unknown>, sourceCardId: string): GameState {
  const p = s.players[pid];
  return {
    ...s,
    players: { ...s.players, [pid]: { ...p, modifiers: [...(p.modifiers ?? []), { kind: "rule", ruleId, scope: "turn", sourceCardId, payload }] } },
  } as GameState;
}

const flowerBomb = (n: number): Scenario => ({
  name: `RS-460 花忍者ラン「${n}」を宣言`,
  effect: (s) => applyFlowerBombDeclaredNumber(s, "player1", "RS-460", n),
  costFor: (s) => new Map(fieldOf(s, "player2").filter((c) => isS(s, c)).map((c) => [c.instanceId, n])),
});
const gogglesBlue: Scenario = {
  name: "XG5-003 ゴーグルブルー（敵軍ユニット -1）",
  effect: (s) => rule(s, "player1", "enemy_power_cost_minus", {}, "XG5-003"),
  costFor: (s) => new Map(fieldOf(s, "player2").filter((c) => isUnit(s, c)).map((c) => [c.instanceId, Math.max(0, printed(s, c) - 1)])),
};
/** 敵軍バトルエリアの先頭の S ユニットを 6、自軍バトルエリアの最後の S ユニットを 0 にする（どちらの軍のユニットも選べる）。 */
const saitenTargets = (s: GameState): Array<[string, number]> => {
  const enemy = s.players.player2.battle.find((c) => isS(s, c));
  const own = [...s.players.player1.battle].reverse().find((c) => isS(s, c));
  return [...(enemy ? [[enemy.instanceId, 6] as [string, number]] : []), ...(own ? [[own.instanceId, 0] as [string, number]] : [])];
};
const saiten: Scenario = {
  name: "XG1-099 ガンツ先生【採点】（敵軍ユニットを6、自軍ユニットを0）",
  effect: (s) => saitenTargets(s).reduce((acc, [instanceId, cost]) => rule(acc, "player1", "xg1_099_saiten", { instanceId, cost }, "XG1-099"), s),
  costFor: (s) => new Map(saitenTargets(s)),
};
const SCENARIOS: Scenario[] = [flowerBomb(1), flowerBomb(6), gogglesBlue, saiten];

/** B: 変わったユニットを、変わったあとの数字が印刷されたカード（ID に @pcN を付けた写し）に置き換える。 */
function printedEquivalent(sc: Scenario): Tweak {
  return (s) => {
    const costs = sc.costFor(s);
    const definitions = { ...s.definitions } as Record<string, CardDefinition>;
    const swap = (c: CardInstance): CardInstance => {
      const n = costs.get(c.instanceId);
      if (n === undefined) return c;
      const def = definitions[c.cardId]!;
      const id = `${c.cardId}@pc${n}`;
      const raw = String(def.powerCost ?? "");
      definitions[id] ??= { ...def, id, powerCost: (/\d+/.test(raw) ? raw.replace(/\d+/, String(n)) : String(n)) as never } as CardDefinition;
      return { ...c, cardId: id };
    };
    const players = { ...s.players };
    for (const pid of ["player1", "player2"] as const) {
      players[pid] = { ...players[pid], battle: players[pid].battle.map(swap), rush: players[pid].rush.map(swap) };
    }
    return { ...s, definitions, players } as GameState;
  };
}

type Trace = { choices: string[]; end: unknown };
const plain = (id: string) => id.replace(CLONE, "");

function snapshot(s: GameState | undefined): unknown {
  if (!s) return null;
  const zones = (pid: PlayerId) => {
    const p = s.players[pid] as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = { damage: p.damage };
    for (const z of ["hand", "discard", "power", "exile", "deck", "operation", "rush", "battle", "command"]) {
      out[z] = ((p[z] as CardInstance[] | undefined) ?? []).map((c) => `${c.instanceId}${c.commandHeld ? "(H)" : ""}${c.faceDown ? "(裏)" : ""}`).sort();
    }
    return out;
  };
  return { p1: zones("player1"), p2: zones("player2"), winner: (s as { winner?: unknown }).winner ?? null };
}

function probe(trace: Trace): Probe {
  return {
    see: (s) => {
      const c = s.pendingEffectChoice!;
      trace.choices.push(`${c.effectId ?? ""}:${[...c.validInstanceIds].sort().join(",")}`);
    },
  };
}

/**
 * ナンバーの効果（NC。「SP1」等）を起こす盤面: 自軍バトルエリアに、ナンバーより1少ない数のユニットを並べておく（出たユニットがナンバーの位置に並ぶ）。
 * （例: 2026-12-16 の報告の 花忍者ラン（1番目）→ ゲキバイオレット（ナンバー2）【狼狼蹴】）
 */
function numberSlot(card: CardDefinition): Tweak | undefined {
  const cn = (card as { comboNumber?: number }).comboNumber;
  if (card.type !== "unit" || typeof cn !== "number" || cn < 1) return undefined;
  return (s) => {
    const plain = plainUnits.find((d) => !(d.text ?? "").trim()) ?? plainUnits[0]!;
    const id = "SPEC-PCSLOT";
    const definitions = { ...s.definitions, [id]: { ...plain, id, name: id, text: "" } } as GameState["definitions"];
    const p1 = s.players.player1;
    const battle = p1.battle.slice(0, cn - 1);
    while (battle.length < cn - 1) battle.push(mk(id));
    return { ...s, definitions, players: { ...s.players, player1: { ...p1, battle } } } as GameState;
  };
}
const ATTACK_TEXT = /アタック|撃破し|バトル/;

/**
 * エリアのユニット（使うカード自身を除く）を、BP・サイズ・特徴・カテゴリ・必要パワー・CN が同じで本文の無い写しに置き換える。
 * B では必要パワーを変えた写しに ID を付け替えるので、ID で効果を判定するカードが場にいると、その効果だけが消えて A と B が食い違う
 * （例: バイオハンター・シルバ【バイバスター】の BP+1000）。両方の盤面で同じように置き換えておく。
 */
function neutralize(reader: CardDefinition): Tweak {
  return (s) => {
    const definitions = { ...s.definitions } as Record<string, CardDefinition>;
    const swap = (c: CardInstance): CardInstance => {
      const def = definitions[c.cardId];
      if (!def || def.type !== "unit" || c.cardId === reader.id || c.cardId.startsWith("SPEC-")) return c;
      const id = `SPEC-PCN-${c.cardId}`;
      definitions[id] ??= { ...def, id, text: "", keywords: [], rushAdditionalCondition: undefined } as CardDefinition;
      return { ...c, cardId: id };
    };
    const players = { ...s.players };
    for (const pid of ["player1", "player2"] as const) {
      players[pid] = { ...players[pid], battle: players[pid].battle.map(swap), rush: players[pid].rush.map(swap) };
    }
    return { ...s, definitions, players } as GameState;
  };
}

/** そのカードを使える手をすべて試し、選択の候補と最後の盤面を並べる。 */
function run(card: CardDefinition, scenarioTweak: Tweak): Array<{ where: string; trace: Trace; kind: string }> {
  const plainBoard = neutralize(card);
  const tweak: Tweak = (s) => scenarioTweak(plainBoard(s));
  const out: Array<{ where: string; trace: Trace; kind: string }> = [];
  const once = (where: string, go: (p: Probe) => DriveResult) => {
    const trace: Trace = { choices: [], end: null };
    const r = go(probe(trace));
    trace.end = r.kind === "error" ? `error: ${(r as { why: string }).why}` : snapshot(r.state);
    out.push({ where, trace, kind: r.kind });
  };
  if (card.type === "operation") {
    once("operation", (p) => checkOperation(card, "first", undefined, tweak, p));
    return out;
  }
  if (card.type === "unit" && hasOnRushTrigger(card)) once("rush", (p) => checkOnRush(card, "first", undefined, tweak, p));
  if (card.type === "unit" && hasEnterBattleTrigger(card)) once("enter", (p) => checkEnterBattle(card, "first", undefined, tweak, p));
  if (card.type === "unit") once("enter-any", (p) => checkEnterBattle(card, "last", undefined, tweak, p));
  const slot = numberSlot(card);
  if (slot) once("number", (p) => checkEnterBattle(card, "first", undefined, (s) => scenarioTweak(slot(plainBoard(s))), p));
  if (card.type === "unit" && ATTACK_TEXT.test(TEXT(card))) {
    const self = mk(card.id);
    const s0 = tweak(ownTurnBoard("battle", { battle: [self] }, 8));
    const attacks = getLegalActions(s0).filter((a) => a.type === "battle" && a.attackerInstanceId === self.instanceId);
    for (const a of attacks) {
      const target = (a as { defenderInstanceId?: string }).defenderInstanceId ?? "";
      once(`attack ${target.replace(/~\d+$/, "").replace(CLONE, "")}`, (p) => guarded(() => drive(s0, a, self, "first", undefined, p)));
    }
  }
  const traces: Trace[] = [];
  const acts = checkActivations(card, "first", tweak, () => {
    const t: Trace = { choices: [], end: null };
    traces.push(t);
    return probe(t);
  });
  acts.forEach((a, i) => {
    const t = traces[i]!;
    t.end = a.outcome.kind === "error" ? `error: ${(a.outcome as { why: string }).why}` : snapshot(a.outcome.state);
    out.push({ where: `activate ${a.where}`, trace: t, kind: a.outcome.kind });
  });
  return out;
}

/** B では置き換えたカードの ID が変わるので、比べる前に元の ID に戻す（instanceId は同じ）。 */
/** 盤面のカードの instanceId は通し番号（mk）なので、行ごとに最小の番号からの差に直す。 */
const normalize = (rows: Array<{ where: string; trace: Trace }>) =>
  rows.map((row) => {
    const json = JSON.stringify(row).replace(/@pc\d+/g, "");
    const nums = [...json.matchAll(/~(\d+)/g)].map((m) => Number(m[1]));
    const min = nums.length ? Math.min(...nums) : 0;
    return JSON.parse(json.replace(/~(\d+)/g, (_, n) => `~${Number(n) - min}`));
  });

/** A と B で違うのが正しいカード（理由つき）。 */
const DIFFERS: Record<string, string> = {};

describe("必要パワーを変える効果 × 必要パワーを読む効果（本文に「必要パワー」を持つ全カード）", () => {
  it("読むカードの一覧", () => {
    expect(READERS.length).toBeGreaterThan(200);
  });
  let sinceYield = 0;
  /** 変える効果で結果が変わった（必要パワーの数字を実際に読んだ）カード。 */
  const sensitive = new Set<string>();
  for (const card of READERS) {
    it(`${card.id} ${card.name}`, { timeout: 120_000 }, async () => {
      if (++sinceYield % 10 === 0) await new Promise((r) => setImmediate(r));
      const diffs: string[] = [];
      const plainRun = JSON.stringify(normalize(run(card, (x) => x)));
      for (const sc of SCENARIOS) {
        const a = run(card, sc.effect);
        const b = run(card, printedEquivalent(sc));
        const na = normalize(a);
        const nb = normalize(b);
        if (JSON.stringify(na) !== plainRun) sensitive.add(card.id);
        for (let i = 0; i < Math.max(na.length, nb.length); i++) {
          if (JSON.stringify(na[i]) !== JSON.stringify(nb[i])) {
            diffs.push(`${sc.name} / ${na[i]?.where ?? nb[i]?.where}`);
            if (process.env.PC_DEBUG) console.log(sc.name, "\nA", JSON.stringify(na[i]), "\nB", JSON.stringify(nb[i]));
          }
        }
      }
      if (DIFFERS[card.id]) expect(diffs.length, DIFFERS[card.id]).toBeGreaterThan(0);
      else expect(diffs).toEqual([]);
    });
  }
  it("変える効果で結果が変わるカードがある（この盤面で必要パワーの数字を読んだカード）", () => {
    if (sensitive.size === 0) return; // -t で一部だけ流したとき
    console.log(`必要パワーの変化で結果が変わったカード ${sensitive.size} 枚: ${[...sensitive].join(" ")}`);
    expect(sensitive.has("RS-499")).toBe(true);
  });
});

/**
 * RS-375 レッドレーサー（2nd）の※「これが自軍エリアにある間、自分のユニットカードの必要パワーの数字は1増える。」（atwiki/page-552）
 * 対象は「ユニットカード」（手札・山札・パワーゾーン・コマンドゾーン・捨札・除外等）で、エリアのユニットには及ばない（faq-card-6 RS-375 Q2/Q4/Q5）。
 *   A: RS-375 を自軍（または敵軍）ラッシュエリアに置いた盤面
 *   B: 本文の無い RS-375 の写しを置き、その軍のエリア外のユニットカードを、必要パワーが1多く印刷されたカードに置き換えた盤面
 * で、上と同じように本文に「必要パワー」を持つ全カードの効果を使い、結果が同じになることを確かめる。
 */
const RED_RACER = "RS-375";
const OFF_FIELD = ["hand", "deck", "power", "command", "discard", "exile", "operation"] as const;
type RedRacerCase = { name: string; side: PlayerId };
const RED_RACER_CASES: RedRacerCase[] = [
  { name: "RS-375 レッドレーサー（2nd）が自軍エリアにある（自分のユニットカードの必要パワー +1）", side: "player1" },
  { name: "RS-375 レッドレーサー（2nd）が敵軍エリアにある（相手のユニットカードの必要パワー +1）", side: "player2" },
];
const RED_RACER_INSTANCE = "SPEC-REDRACER";
function withRedRacer(side: PlayerId, cardId: string): Tweak {
  return (s) => {
    const p = s.players[side];
    return { ...s, players: { ...s.players, [side]: { ...p, rush: [...p.rush, { instanceId: RED_RACER_INSTANCE, cardId }] } } } as GameState;
  };
}
const redRacerEffect = (rc: RedRacerCase): Tweak => withRedRacer(rc.side, RED_RACER);
/** B: 本文の無い写しを置き、エリア外のユニットカード（使うカード自身を除く）を必要パワー +1 の写しに置き換える。 */
function redRacerPrinted(rc: RedRacerCase, reader: CardDefinition): Tweak {
  return (s) => {
    const definitions = { ...s.definitions } as Record<string, CardDefinition>;
    const blankId = `SPEC-PCN-${RED_RACER}`;
    definitions[blankId] ??= { ...definitions[RED_RACER]!, id: blankId, text: "", keywords: [] } as CardDefinition;
    const swap = (c: CardInstance): CardInstance => {
      const def = definitions[c.cardId];
      if (!def || def.type !== "unit" || c.cardId === reader.id) return c;
      const n = parsePowerCost(def.powerCost) + 1;
      const id = `${c.cardId}@pc${n}`;
      const raw = String(def.powerCost ?? "");
      definitions[id] ??= { ...def, id, powerCost: (/\d+/.test(raw) ? raw.replace(/\d+/, String(n)) : String(n)) as never } as CardDefinition;
      return { ...c, cardId: id };
    };
    const p = { ...s.players[rc.side] } as Record<string, unknown>;
    for (const z of OFF_FIELD) p[z] = ((p[z] as CardInstance[] | undefined) ?? []).map(swap);
    return withRedRacer(rc.side, blankId)({ ...s, definitions, players: { ...s.players, [rc.side]: p } } as GameState);
  };
}

/** RS-375 の網羅で A と B が違うのが正しいカード（理由つき）。 */
const RED_RACER_DIFFERS: Record<string, string> = {
  "RS-249":
    "Vコマンダーは「必要パワーは満たさなくてもよい」で必要パワーを読まない。B では山札のカードの ID を写しに変えるので、山札から出した守護獣プテラノドンの【プテラビーム】だけが出ない（盤面の作りによる違い）",
};

describe("RS-375 レッドレーサー（2nd）の※ × 必要パワーを読む効果（本文に「必要パワー」を持つ全カード）", () => {
  let sinceYield = 0;
  const sensitive = new Set<string>();
  for (const card of READERS) {
    it(`${card.id} ${card.name}`, { timeout: 120_000 }, async () => {
      if (++sinceYield % 10 === 0) await new Promise((r) => setImmediate(r));
      const diffs: string[] = [];
      for (const rc of RED_RACER_CASES) {
        const na = normalize(run(card, redRacerEffect(rc)));
        const nb = normalize(run(card, redRacerPrinted(rc, card)));
        const blank = normalize(run(card, withRedRacer(rc.side, `SPEC-PCN-${RED_RACER}`)));
        if (JSON.stringify(na) !== JSON.stringify(blank)) sensitive.add(card.id);
        for (let i = 0; i < Math.max(na.length, nb.length); i++) {
          if (JSON.stringify(na[i]) !== JSON.stringify(nb[i])) {
            diffs.push(`${rc.name} / ${na[i]?.where ?? nb[i]?.where}`);
            if (process.env.PC_DEBUG) console.log(card.id, rc.name, "\nA", JSON.stringify(na[i]), "\nB", JSON.stringify(nb[i]));
          }
        }
      }
      if (RED_RACER_DIFFERS[card.id]) expect(diffs.length, RED_RACER_DIFFERS[card.id]).toBeGreaterThan(0);
      else expect(diffs).toEqual([]);
    });
  }
  it("RS-375 で結果が変わるカードがある（この盤面でエリア外のユニットカードの必要パワーを読んだカード）", () => {
    if (sensitive.size === 0) return;
    console.log(`RS-375 で結果が変わったカード ${sensitive.size} 枚: ${[...sensitive].join(" ")}`);
    expect(sensitive.size).toBeGreaterThan(0);
  });
});

describe("必要パワーを変える効果は、バトルエリアとラッシュエリアのユニットだけに効く", () => {
  const unitDef = Object.values(base.definitions).find((d) => d.type === "unit" && d.size === "S" && parsePowerCost(d.powerCost) === 3)!;
  const vehicleDef = Object.values(base.definitions).find((d) => d.type === "vehicle" && /\d/.test(String(d.powerCost ?? "")))!;
  const board = (): GameState => {
    const zones = (pid: string) => ({
      battle: [mk(unitDef.id)],
      rush: [mk(unitDef.id), mk(vehicleDef.id)],
      hand: [mk(unitDef.id)],
      deck: [mk(unitDef.id)],
      discard: [mk(unitDef.id)],
      power: [mk(unitDef.id, { faceDown: false })],
      command: [mk(unitDef.id, { commandHeld: false })],
      exile: [mk(unitDef.id)],
      operation: [mk(unitDef.id)],
      _pid: pid,
    });
    const s = { ...base, turn: 5, phase: "battle", activePlayer: "player1" } as GameState;
    return {
      ...s,
      players: {
        player1: { ...s.players.player1, ...zones("player1"), modifiers: [] },
        player2: { ...s.players.player2, ...zones("player2"), modifiers: [] },
      },
    } as GameState;
  };
  const printedCost = parsePowerCost(unitDef.powerCost);
  const vehiclePrinted = parsePowerCost(vehicleDef.powerCost);

  for (const sc of SCENARIOS.filter((x) => x !== saiten)) {
    it(sc.name, () => {
      const s = sc.effect(board());
      const p2 = s.players.player2;
      const expected = sc === gogglesBlue ? printedCost - 1 : sc.name.includes("「1」") ? 1 : 6;
      // エリアのユニットは変わる
      for (const c of [p2.battle[0]!, p2.rush[0]!]) {
        expect(fieldUnitPowerCost(s, "player2", c)).toBe(expected);
        expect(powerCostOf(s, c)).toBe(expected);
      }
      // ラッシュエリアのビークルはユニットではないので変わらない
      expect(powerCostOf(s, p2.rush[1]!)).toBe(vehiclePrinted);
      expect(fieldUnitPowerCost(s, "player2", p2.rush[1]!)).toBe(vehiclePrinted);
      // 手札・山札・捨札・パワーゾーン・コマンドゾーン・除外・常駐（オペレーション置き場）のカードはユニットではないので変わらない
      for (const z of ["hand", "deck", "discard", "power", "command", "exile", "operation"] as const) {
        expect(powerCostOf(s, p2[z][0]!), z).toBe(printedCost);
      }
      // 自軍のユニットは変わらない（どれも「敵軍」のユニット）
      expect(powerCostOf(s, s.players.player1.battle[0]!)).toBe(printedCost);
    });
  }

  it("XG1-099 ガンツ先生【採点】は選んだユニットだけ。エリアを離れたら印刷どおり", () => {
    let s = board();
    const target = s.players.player2.battle[0]!;
    s = rule(s, "player1", "xg1_099_saiten", { instanceId: target.instanceId, cost: 6 }, "XG1-099");
    expect(powerCostOf(s, target)).toBe(6);
    expect(powerCostOf(s, s.players.player2.rush[0]!)).toBe(printedCost);
    // 同じカードが手札に戻ったら（instanceId はそのまま）印刷どおり
    const moved = {
      ...s,
      players: { ...s.players, player2: { ...s.players.player2, battle: [], hand: [...s.players.player2.hand, target] } },
    } as GameState;
    expect(powerCostOf(moved, target)).toBe(printedCost);
    // ビークルを選んだ記録があっても、ビークルの必要パワーは変わらない
    const v = s.players.player2.rush[1]!;
    const sv = rule(board(), "player1", "xg1_099_saiten", { instanceId: v.instanceId, cost: 6 }, "XG1-099");
    expect(powerCostOf(sv, v)).toBe(vehiclePrinted);
  });
});
