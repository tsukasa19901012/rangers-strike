/**
 * 常駐とタッグの並びの組み合わせを、全部の常駐オペレーションで確かめる（2026-12-30「網羅テストの追加」）。
 *
 * 対象はエンジンが常駐として扱う全カード（isPermanentOperation）から取るので、カードが増えればそのまま対象に入る。
 *  - 置く処理: 並んでよい2枚の組（順序も）× 新しく置く常駐の全部。
 *  - 実際に手札から使う: タッグ × 相手の常駐の全部の組に、常駐とタッグを1枚ずつ使い、捨札にする方を両方とも試す。
 *  - 選んだあとに止まらない・同じ窓が開き直さない（CPU 戦・時間切れ・サーバーの保存と読み直しを含む）。
 *  - 選んでいる間に、相手へ見えないはずのカードが伝わらない。使うと宣言したカードの名前は伝わる。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { pickCpuAction } from "../ai";
import { applyAction } from "../core/applyAction";
import { isPermanentOperation } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { createMatch, deadlineOf, deserializeMatch, joinMatch, matchTick, matchView, serializeMatch, type MatchDeps, type MatchState } from "../match/match";
import { placePermanentOperation, residentDiscardCandidates } from "../rules/permanentOperation";
import { residentZoneProblems } from "../testing/residentZone";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { checkView } from "../view/viewChecks";
import { redactNewLogLines } from "../view/viewFor";
import { choiceIds, inst, pick, playOp, powerCards, releasedCat, resolveAll, zoneIds, zoneOf } from "../cardSpec/RK1-001-021.helpers";
import { rushBoard } from "../cardSpec/RM1-001-021.helpers";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allCards } from "./allTriggers";

const EFFECT = "resident_discard_pick";
const residents = allCards.filter((d) => isPermanentOperation(d));
const isTag = (d: CardDefinition) => (d.text ?? "").normalize("NFKC").includes("※タッグ");
const tags = residents.filter(isTag);
const normals = residents.filter((d) => !isTag(d));
/** 並んでよい2枚（どちらかがタッグ）。順序も区別する。 */
const pairs = residents.flatMap((a) => residents.filter((b) => isTag(a) || isTag(b)).map((b) => [a, b] as const));

const commands = () => (["WB", "MA", "OT", "ET", "DA"] as const).flatMap((cat) => releasedCat(cat, 1));
const deck = () => Array.from({ length: 20 }, (_, i) => inst("TST-UNIT-0", `d${i}`));
const plain = rushBoard({ command: commands(), power: powerCards(9), deck: deck() }, { deck: deck() }, [...residents]);
function board(incoming: string, operation: CardInstance[]): GameState {
  const me = plain.players.player1;
  return { ...plain, players: { ...plain.players, player1: { ...me, hand: [inst(incoming, "new")], operation } } };
}
const use = (s: GameState, id: string): GameState => {
  const r = playOp(s, "player1", id);
  if (!r.ok) throw new Error(`${id}: ${r.error}`);
  return r.state;
};
const ops = (s: GameState) => zoneIds(s, "player1", "operation");
const windowBoard = (incoming: string) => use(board(incoming, [inst("RS-434", "n"), inst("RS-525", "t")].map((c, i) => (isTag(residents.find((d) => d.id === incoming)!) || i === 1 ? c : inst("RS-521", "n")))), `${incoming}:new`);

describe("常駐とタッグの並びの全組み合わせ", () => {
  it("置く処理: 並んでよい2枚 × 新しい常駐の全部で、残せる常駐だけが残り、選ぶのは残せる常駐が2枚のときだけ", async () => {
    const problems: string[] = [];
    let n = 0;
    for (const [a, b] of pairs) {
      if (n++ % 50 === 0) await yieldToEventLoop();
      const zone = [inst(a.id, "a"), inst(b.id, "b")];
      const s = { ...plain, players: { ...plain.players, player1: { ...plain.players.player1, operation: zone } } };
      for (const d of residents) {
        const stay = zone.filter((_, i) => isTag(d) || isTag([a, b][i]!)).map((c) => c.instanceId);
        const candidates = residentDiscardCandidates(s, "player1", d.id);
        const where = `${a.id}・${b.id} に ${d.id}`;
        if (candidates.join() !== (stay.length === 2 ? stay.join() : "")) problems.push(`${where}: 候補が ${candidates.join("・")}`);
        for (const drop of candidates.length > 0 ? candidates : [undefined]) {
          const after = placePermanentOperation(s, "player1", inst(d.id, "new"), drop);
          const now = after.players.player1.operation.map((c) => c.instanceId);
          const want = [...stay.filter((id) => id !== drop), `${d.id}:new`];
          if (now.join() !== want.join()) problems.push(`${where}（捨札 ${drop ?? "決まっている"}）: ${now.join("・")}`);
        }
      }
    }
    expect(problems.slice(0, 20)).toEqual([]);
    expect(pairs.length).toBeGreaterThan(2000);
  }, 120_000);

  for (const t of tags) {
    it(`${t.id} ${t.name} と並ぶ全部の常駐: 手札から使って、選んだ方だけが捨札になり、窓は1回だけ`, async () => {
      const problems: string[] = [];
      for (const [i, other] of residents.entries()) {
        await yieldToEventLoop();
        const zone = i % 2 === 0 ? [inst(t.id, "a"), inst(other.id, "b")] : [inst(other.id, "b"), inst(t.id, "a")];
        const zoneNow = zone.map((c) => c.instanceId);
        for (const incoming of [tags[i % tags.length]!, normals[i % normals.length]!]) {
          const where = `${zoneNow.join("・")} に ${incoming.id}`;
          const id = `${incoming.id}:new`;
          const free = isTag(incoming) || isTag(other);
          const s0 = board(incoming.id, zone);
          const opened = use(s0, id);
          if (!free) {
            if (opened.pendingEffectChoice?.effectId === EFFECT) problems.push(`${where}: 選ぶ必要がないのに窓が開いた`);
            const end = ops(resolveAll(opened));
            if (end.join() !== `${t.id}:a,${id}`) problems.push(`${where}: ${end.join("・")}`);
            continue;
          }
          if (opened.pendingEffectChoice?.effectId !== EFFECT || [...choiceIds(opened)].sort().join() !== [...zoneNow].sort().join() || opened.pendingEffectChoice.optional) {
            problems.push(`${where}: 窓が ${opened.pendingEffectChoice?.effectId}（${choiceIds(opened).join("・")}）`);
            continue;
          }
          for (const drop of zoneNow) {
            const action = { type: "resolve_effect_choice", playerId: "player1", instanceId: drop } as const;
            const picked = pick(opened, drop);
            problems.push(...residentZoneProblems(opened, action, picked).map((p) => `${where}: ${p}`));
            const left = zoneNow.find((x) => x !== drop)!;
            if (ops(picked).join() !== `${left},${id}`) problems.push(`${where}（捨札 ${drop}）: ${ops(picked).join("・")}`);
            if (picked.pendingEffectChoice?.effectId === EFFECT || picked.residentDiscardPick) problems.push(`${where}（捨札 ${drop}）: 窓がまた開いた・選んだ記録が残った`);
            if (zoneOf(picked, "player1", drop) === "operation" || zoneOf(picked, "player1", id) === "hand") problems.push(`${where}（捨札 ${drop}）: 使い終わっていない`);
          }
        }
      }
      expect(problems.slice(0, 20)).toEqual([]);
    }, 60_000);
  }
});

function makeDeps(): MatchDeps {
  let n = 0;
  return { now: 1_000_000, newAliasBody: () => (n++).toString(36) + "f", randomSeed: () => 12345 };
}
function onlineAt(game: GameState, deps: MatchDeps): MatchState {
  const m = createMatch({ id: "tag", engineVersion: "t", hostDeck: { starter: "abarenoh" }, firstPlayer: "host", now: deps.now });
  joinMatch(m, { starter: "dekaranger" }, deps);
  m.game = game;
  m.clock = { ...m.clock!, actor: getActionPlayerId(game) };
  return m;
}

describe("捨札にする常駐を選ぶ間に、止まらない・ループしない", () => {
  for (const d of residents) {
    it(`${d.id} ${d.name}: どの候補を選んでも置き終わり、CPU・時間切れ・保存と読み直しでも進む`, () => {
      const s = windowBoard(d.id);
      const id = `${d.id}:new`;
      expect(s.pendingEffectChoice?.effectId).toBe(EFFECT);
      const legal = getLegalActions(s);
      // 選ぶ以外の手（取り消し・フェイズを終える等）は無いので、必ず1手で窓が閉じる。
      expect(legal.map((a) => a.type)).toEqual(["resolve_effect_choice", "resolve_effect_choice"]);
      for (const a of legal) {
        const r = applyAction(JSON.parse(JSON.stringify(s)) as GameState, a);
        expect(r.ok).toBe(true);
        expect(ops(r.state)).toContain(id);
        expect(r.state.pendingEffectChoice?.effectId).not.toBe(EFFECT);
      }
      for (const level of [1, 3, 5] as const) {
        const a = pickCpuAction(s, "player1", level);
        expect(legal, `Lv${level}`).toContainEqual(a);
      }

      const deps = makeDeps();
      let m = onlineAt(s, deps);
      m = deserializeMatch(serializeMatch(m), "t", deps);
      // 読み直した盤面のカード定義はデッキから作られるので、テストで足したカードの分を戻す。
      m.game = { ...m.game!, definitions: s.definitions };
      expect(m.game!.pendingEffectChoice?.effectId).toBe(EFFECT);
      const before = m.game!;
      for (const viewer of ["player1", "player2"] as const satisfies readonly PlayerId[]) {
        const view = matchView(m, viewer, deps);
        expect(checkView(before, viewer, view.view!, m.aliases[viewer])).toEqual([]);
      }
      deps.now = deadlineOf(m.clock!);
      expect(matchTick(m, deps)).toBe(true);
      expect(m.status).toBe("playing");
      expect(m.result).toBeUndefined();
      expect(m.game!.turn).toBeGreaterThan(before.turn);
      expect(zoneOf(m.game!, "player1", id)).not.toBe("hand");
    });
  }

  it("相手のログにも、使うと宣言した常駐の名前が出る（手札のほかのカードは伏せたまま）", () => {
    for (const d of residents) {
      const s0 = board(d.id, tags.slice(0, 2).map((t, i) => inst(t.id, `${i}`)));
      const s1 = use(s0, `${d.id}:new`);
      const lines = redactNewLogLines(s0, s1, "player2");
      expect(lines.length, d.id).toBeGreaterThan(0);
      expect(lines.join("\n"), d.id).toContain(d.id);
      expect(lines.join("\n"), d.id).not.toContain("？");
    }
  });

  it("CPU 同士で、タッグの多い手札を使い続けても、同じ盤面に戻らずターンが進む", async () => {
    const key = (s: GameState) => {
      const { log: _log, definitions: _definitions, ...rest } = s;
      return JSON.stringify(rest);
    };
    let picks = 0;
    for (const level of [1, 3, 5] as const) {
      for (let seed = 0; seed < 6; seed++) {
        const some = (from: CardDefinition[], n: number, tag: string) => Array.from({ length: n }, (_, i) => inst(from[(seed * 7 + i * 5) % from.length]!.id, `${tag}${i}`));
        const side = (p: GameState["players"]["player1"], tag: string) => ({ ...p, hand: some(tags, 5, `${tag}h`), operation: [inst(tags[seed]!.id, `${tag}o1`), inst(normals[seed]!.id, `${tag}o2`)], command: commands(), power: powerCards(9), deck: some(residents, 20, `${tag}d`) });
        let s: GameState = { ...plain, players: { player1: side(plain.players.player1, "p"), player2: side(plain.players.player2, "q") } };
        const until = s.turn + 3;
        const seen = new Set([key(s)]);
        let steps = 0;
        while (!s.winner && s.turn < until) {
          await yieldToEventLoop();
          const actor = getActionPlayerId(s);
          if (s.pendingEffectChoice?.effectId === EFFECT) picks++;
          const a = pickCpuAction(s, actor, level);
          expect(a, `Lv${level} seed ${seed}: 手がない`).not.toBeNull();
          const r = applyAction(s, a!);
          expect(r.ok, `Lv${level} seed ${seed}: ${a!.type} ${r.ok ? "" : r.error}`).toBe(true);
          s = r.state;
          expect(seen.has(key(s)), `Lv${level} seed ${seed}: ${a!.type} で同じ盤面に戻った`).toBe(false);
          seen.add(key(s));
          expect(++steps, `Lv${level} seed ${seed}`).toBeLessThan(400);
        }
      }
    }
    expect(picks).toBeGreaterThan(0);
  }, 120_000);
});
