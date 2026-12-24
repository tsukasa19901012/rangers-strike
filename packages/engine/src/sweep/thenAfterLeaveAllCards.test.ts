/**
 * 「（場のユニットを）捨札にする・手札に戻す・ゾーンに置く。そうしたとき、…」の全カード: ユニットがその場に留まったら続きは起きない。
 * 「撃破する。そうしたとき、…」の全カード: 留まっても続きが起きる。
 * 要望（2026-12-24 TSU YA）: 「そうしたときも直す」
 * ルール: R-RES-06（atwiki/page-1665 Q&A「「捨札にする」という発動条件を満たせなくなるので、その後の処理は無効化され」・atwiki/page-1825）、
 * R-DESTROY-02（撃破した事実は残る）。仕組みは rules/leaveHoldState.ts、効果の表は rules/leaveFirstCards.ts。
 *
 * 1. 文面から拾ったカードが、下の一覧（LEAVES・DESTROYS・OTHERS）のどれかに必ず載っている（新しいカードを足したらここで落ちる）。
 * 2. 盤面のユニット全部に XP-027 ダイノミッションを重ね（ユニットでなくなるとき、これを捨札にしてその場に留める。離れ方もユニットも問わない）、
 *    LEAVES の効果を使う。留まったあとの盤面は、効果を使わなかった（見送った）ときと同じ。
 * 3. 同じ盤面で DESTROYS の効果を使う。続きは、重ねていない盤面と同じに起きる。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { registeredLeaveFirstEffectIds } from "../rules/leaveHoldState";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { allCards, runAllWays } from "./allTriggers";
import { mk, type Tweak } from "./effectBoard";

const TIMEOUT = 600_000;

/** 続きが止まる効果。extra は効果が使えるように自軍ラッシュエリアに足すユニット。note は、この全カードの盤面で動かせないので別に確かめる場所。 */
const LEAVES: Record<string, { extra?: string[]; note?: string }> = {
  "RK-099": { extra: ["RK-092"] },
  "RK-174": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RK-226": {},
  "RK-273": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RK-318": {},
  "RM-037": { extra: ["RK-092"] },
  "RS-208": {},
  "RS-209": {},
  "RS-266": {},
  "RS-268": {},
  "RS-269": { extra: ["PK-014"] },
  "RS-271": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-316": { extra: ["RS-035", "RS-036"] },
  "RS-324": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-441": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-519": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-565": {},
  "RS-609": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-616": { extra: ["RS-616", "RS-616"] },
  "SX-007": {},
  "SX-009": {},
  "XG1-028": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG1-031": { extra: ["RS-505"] },
  "XG1-032": { extra: ["RS-424"] },
  "XG2-036": {},
  "XG2-053": {},
  "XG2-056": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG2-071": { extra: ["PK-001", "PK-008"] },
  "XG2-073": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG3-038": {},
  "XG3-076": {},
  "XG4-052": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG5-042": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG5-077": {},
  "XG6-011": {},
  "XG7-014": {},
  "XP-002": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XP-009": { note: "cardSpec/thenAfterLeave.test.ts" },
};
/** 「撃破する。そうしたとき」: 場に残っても続く。 */
const DESTROYS: Record<string, { extra?: string[]; note?: string }> = {
  "RK-284": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-067": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-106": { note: "cardSpec/thenAfterLeave.test.ts" },
  "RS-287": {},
  "RS-587": {},
  "XG1-029": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG2-012": {},
  "XG2-017": {},
  "XG3-072": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG3-080": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG5-056": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG5-091": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG6-040": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG6-056": { note: "cardSpec/thenAfterLeave.test.ts" },
  "XG6-062": {},
};
/** 文面には合うが、場のユニットが留まれる場面がないもの。 */
const OTHERS: Record<string, string> = {
  "PK-007": "パワーゾーンのカードを捨札にする",
  "RK-142": "パワーゾーンのカードを捨札にする",
  "RK-143": "パワーゾーンのカードを捨札にする",
  "RK-144": "パワーゾーンのカードを捨札にする",
  "RK-145": "パワーゾーンのカードを捨札にする",
  "XG2-066": "パワーゾーンのカードを捨札にする",
  "XG3-075": "パワーゾーンのカードを捨札にする",
  "XG4-079": "パワーゾーンのカードを捨札にする",
  "RK-043": "ビークル（「ユニットでなくなるとき」留まる効果・※チェイスの対象にならない）",
  "XG4-051": "ビークル（「ユニットでなくなるとき」留まる効果・※チェイスの対象にならない）",
  "XG4-059": "ビークル（「ユニットでなくなるとき」留まる効果・※チェイスの対象にならない）",
  "RK-130": "手札のカードを、ラッシュするかわりに捨札にする",
  "RK-215": "手札のカードを、ラッシュするかわりに捨札にする",
  "RK-216": "手札のカードを、ラッシュするかわりに捨札にする",
  "XG5-063": "手札のカードを、ラッシュするかわりに捨札にする",
  "RS-229": "山札からオモテにしたカード",
  "RS-262": "パワーゾーンのカード",
  "RS-416": "パワーゾーンのカード",
  "XG7-002": "パワーゾーンのカード",
  "XG7-003": "パワーゾーンのカード",
  "RS-567": "撃破されたユニットが置かれるゾーンを変える（パワーゾーンに置けたときだけ記録する）",
  "XG2-041": "撃破されて捨札になったカードを手札に戻す（捨札にあるときだけ選べる）",
  "XG3-046": "撃破されて捨札になったこのカード（捨札にあるときだけ選べる）",
  "XG4-010": "撃破されて捨札になったカードを動かす（捨札にあるときだけ選べる）",
  "XG5-052": "撃破されて捨札になったカードを動かす（捨札にあるときだけ選べる）",
  "XG4-012": "捨札のカードを除外する",
  "XG4-054": "捨札のカードを除外する",
  "XG7-035": "捨札のカードを除外する",
  "XG7-051": "捨札のカードを除外する",
  "XP-031": "捨札のカードを除外する",
  "XG4-057": "常駐オペレーションを捨札にする",
  "XG5-068": "常駐オペレーションを捨札にする",
  "XG5-029": "「撃破するたび、…ホールドしてもよい。そうしたとき」（ホールドの続き）",
  "XG5-034": "「撃破するたび、…ホールドしてもよい。そうしたとき」（ホールドの続き）",
  "XG6-025": "手札を捨札にする",
  "XG7-044": "コマンドゾーンのカードを動かす・ホールドする",
  "XG7-055": "コマンドゾーンのカードを動かす・ホールドする",
  "XG5-010": "コマンドゾーンのカードを動かす・ホールドする",
  "XG5-016": "コマンドゾーンのカードを動かす・ホールドする",
  "XG5-017": "コマンドゾーンのカードを動かす・ホールドする",
  "XG6-008": "コマンドゾーンのカードを動かす・ホールドする",
  "XG7-030": "コマンドゾーンのカードを動かす・ホールドする",
  "XG6-002": "手札のカードを捨札にする",
};

/** 文面の「…そうしたとき」の直前の文が、カードを捨札・手札・ゾーンに動かすか撃破するもの。 */
function sentencesBefore(text: string): string[] {
  const t = text.normalize("NFKC").replace(/※(レジスト|モーフ|タッグ|チェイス|常駐|クロス\d?|タクス\w*|スクラム|ブラスト)\([^)]*\)/g, "");
  const out: string[] = [];
  for (const m of t.matchAll(/そうした(とき|時)/g)) {
    const pre = t.slice(0, m.index).replace(/[。\s]+$/, "").replace(/\([^)]*\)$/, "");
    out.push(pre.split(/。|】|⇒/).pop() ?? "");
  }
  return out;
}
const LEAVE_WORDS = /捨札にし|捨札にする|手札に戻|パワーゾーンに(送|ダメージ|置)|コマンドゾーンに|山札の(上|下)に|山札に戻|除外し|ゾーンに置|ゾーンへ送/;
const DESTROY_WORDS = /撃破(し|する|す)/;
/** 場のユニットではないカードを動かす文。 */
const NOT_FIELD = /手札から|手札を|捨札から|捨札にある|パワーゾーンから|パワーゾーンの|コマンドゾーンから|コマンドゾーンの|常駐置き場から|常駐置き場の|山札の上から|山札を見|山札の下から|自軍コマンドを|パワーを|重ねたカード/;

let stacked = 0;
const isStack = (c: CardInstance) => c.cardId === "XP-027";
const withStacks = (s: GameState, bare?: string): GameState => {
  const on = (cards: CardInstance[]) =>
    cards.map((c) => (s.definitions[c.cardId]?.type === "unit" && c.cardId !== bare ? { ...c, stackedCards: [...(c.stackedCards ?? []), { instanceId: `XP-027~s${stacked++}`, cardId: "XP-027" }] } : c));
  const { player1: p1, player2: p2 } = s.players;
  return { ...s, players: { player1: { ...p1, rush: on(p1.rush), battle: on(p1.battle) }, player2: { ...p2, rush: on(p2.rush), battle: on(p2.battle) } } };
};
const ZONES = ["hand", "deck", "discard", "power", "command", "rush", "battle", "operation", "exile"] as const;
/** 重ねた XP-027 を除いた盤面（ログ・乱数・ターンの記録は比べない）。 */
function boardOf(s: GameState, stacksOnly = false): unknown {
  const zones = (["player1", "player2"] as PlayerId[]).map((pid) =>
    ZONES.map((z) => ((s.players[pid][z] ?? []) as CardInstance[]).filter((c) => !isStack(c)).map(({ stackedCards, ...c }) => ({ ...c, under: (stackedCards ?? []).filter((x) => !isStack(x)) }))),
  );
  return stacksOnly ? zones : { zones, damage: [s.players.player1.damage, s.players.player2.damage], phase: s.phase, active: s.activePlayer, choice: s.pendingEffectChoice?.effectId, entry: s.pendingBattleEntry?.instanceId, winner: s.winner };
}
const withoutStacks = (s: GameState): GameState => {
  const off = (cards: CardInstance[]) => cards.map((c) => (c.stackedCards?.some(isStack) ? { ...c, stackedCards: c.stackedCards.filter((x) => !isStack(x)) } : c));
  const { player1: p1, player2: p2 } = s.players;
  return { ...s, players: { player1: { ...p1, rush: off(p1.rush), battle: off(p1.battle) }, player2: { ...p2, rush: off(p2.rush), battle: off(p2.battle) } } };
};
const newLines = (before: GameState, after: GameState, kind: string) => after.log.slice(before.log.length).filter((l) => l.split("|")[1] === kind).length;

/** bare は重ねないカード（効果を使うカード自身。「これを捨札にする」続きがあるため）。 */
function boardFor(extra: string[] | undefined, bare?: string): Tweak {
  return (s) => {
    const p1 = s.players.player1;
    return withStacks({ ...s, players: { ...s.players, player1: { ...p1, rush: [...p1.rush, ...(extra ?? []).map((id) => mk(id))] } } }, bare);
  };
}

describe("「…そうしたとき」の前でユニットが離れる全カード", () => {
  it("文面に合うカードは、続きが止まる効果・撃破なので続く効果・対象外のどれかに載っている", () => {
    const missing: string[] = [];
    const found = new Set<string>();
    for (const card of allCards) {
      for (const a of sentencesBefore(card.text ?? "")) {
        if (NOT_FIELD.test(a)) continue;
        const kind = LEAVE_WORDS.test(a) ? LEAVES : DESTROY_WORDS.test(a) ? DESTROYS : null;
        if (!kind) continue;
        found.add(card.id);
        if (!kind[card.id] && !OTHERS[card.id]) missing.push(`${card.id} ${card.name}: ${a.slice(-70)}`);
      }
    }
    expect(missing).toEqual([]);
    expect([...Object.keys(LEAVES), ...Object.keys(DESTROYS), ...Object.keys(OTHERS)].filter((id) => !found.has(id) && !["XG1-028"].includes(id))).toEqual([]);
  });

  const ids = new Set(registeredLeaveFirstEffectIds());
  for (const [id, { extra, note }] of Object.entries(LEAVES)) {
    if (note) continue;
    const card = allCards.find((c) => c.id === id)!;
    it(`${id} ${card.name}: 留まったら、使わなかったときと同じ盤面になる`, () => {
      let stayed = 0;
      const problems: string[] = [];
      for (const policy of ["first", "last"] as const) {
        runAllWays(card, policy, boardFor(extra), (way) => ({
          afterAction: (before, _after, act) => {
            const pending = before.pendingEffectChoice;
            if (!pending || !ids.has(pending.effectId) || pending.playerId !== act.playerId) return;
            for (const option of getLegalActions(before)) {
              if (option.type !== "resolve_effect_choice" && option.type !== "confirm_effect_choice") continue;
              const used = applyAction(before, option);
              if (!used.ok || newLines(before, used.state, "leave_hold") === 0) continue;
              const at = `［${way}］${pending.effectId}`;
              if (newLines(before, used.state, "leave_stayed") === 0) {
                problems.push(`${at}: 留まったのに続いた`);
                continue;
              }
              stayed += 1;
              const skipped = applyAction(before, { type: "skip_effect_choice", playerId: pending.playerId });
              const plain = skipped.ok ? skipped.state : before;
              // RS-209 は1体ずつ選ぶので、残った1体のあとも選び続けられる。見送れない効果は、盤面のカードだけを比べる。
              const cardsOnly = !skipped.ok || id === "RS-209";
              if (JSON.stringify(boardOf(used.state, cardsOnly)) !== JSON.stringify(boardOf(plain, cardsOnly))) problems.push(`${at}: 使わなかったときと盤面が違う`);
              if (used.state.leaveHolds || used.state.leaveCleared || used.state.leaveReplay) problems.push(`${at}: 確認待ちの印が残った`);
            }
          },
        }));
      }
      expect([...new Set(problems)]).toEqual([]);
      expect(stayed).toBeGreaterThan(0);
    }, TIMEOUT);
  }

  for (const [id, { extra, note }] of Object.entries(DESTROYS)) {
    if (note) continue;
    const card = allCards.find((c) => c.id === id)!;
    it(`${id} ${card.name}: 撃破したユニットが留まっても、続きは同じに起きる`, () => {
      let stayed = 0;
      const problems: string[] = [];
      for (const policy of ["first", "last"] as const) {
        runAllWays(card, policy, boardFor(extra, id), (way) => ({
          afterAction: (before, _after, act) => {
            const pending = before.pendingEffectChoice;
            if (!pending || pending.sourceCardId !== id || pending.playerId !== act.playerId) return;
            const bare = withoutStacks(before);
            for (const option of getLegalActions(before)) {
              if (option.type !== "resolve_effect_choice" && option.type !== "confirm_effect_choice") continue;
              const used = applyAction(before, option);
              const plain = applyAction(bare, option);
              if (!used.ok || !plain.ok || newLines(before, used.state, "resolve_effect_choice") === 0) continue;
              if (!used.state.log.slice(before.log.length).some((l) => l.includes("XP-027"))) continue;
              stayed += 1;
              const next = (s: GameState) => `${s.pendingEffectChoice?.sourceCardId === id ? s.pendingEffectChoice.effectId : ""}/${s.players.player1.damage}/${s.players.player2.damage}`;
              if (next(used.state) !== next(plain.state)) problems.push(`［${way}］${pending.effectId}: 留まると続きが変わる（${next(plain.state)} → ${next(used.state)}）`);
            }
          },
        }));
      }
      expect([...new Set(problems)]).toEqual([]);
      expect(stayed).toBeGreaterThan(0);
    }, TIMEOUT);
  }
});
