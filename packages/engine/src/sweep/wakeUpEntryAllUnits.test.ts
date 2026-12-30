/**
 * ホールド状態で出た全 S ユニットが、RK-239 ウエイクアップ！でリリースすれば「リリース状態で出たとき」と同じ結果になることの網羅テスト。
 *
 * 2026-12-30「全て横展開確認と網羅テストの追加を行って」（報告 ?s=dZsuWX67 キバ【ダークネスムーンブレイク】）。wakeUpFirstAllCards は
 * 「これをホールドしてもよい」の文面のカードを見るが、こちらは文面で絞らずに全 S ユニットを見る（新しいカードも自動で入る）。
 *
 * - 比べる 2 つ: ①ホールド状態で出てウエイクアップ！（自軍 S ユニットをホールド）でリリース ②初めからリリース状態で出て、その S ユニットは
 *   初めからホールド状態・ウエイクアップ！なし。開く選択と、終わった後の両者の全ゾーンが同じ
 * - どの選択をどう答えても、ウエイクアップ！は必ず開く（自身の効果が先に進んで使えなくなることがない）
 * - 出方: そのまま・コンビネーション（文面が名指しする相手から）・RK-323 マシンキバーにライドして・RK-109 ギルスレイダー（ライドするとリリース）
 */
import { describe, expect, it } from "vitest";
import { unitSizeOf } from "../core/catalog";
import type { GameState, PlayerId } from "../types/game";
import { SEATS, WAKE, all, answers, boardOf, card, enterBattle, held, idOf, isWake, plain, real, sUnits, settle, signature, skipOf, step, toNextChoice } from "./heldEntryBoard";

type Setup = { held: boolean; wake: boolean; allyHeld?: boolean; pred?: string; vehicle?: string; commands: number };

function board(seat: PlayerId, unitId: string, o: Setup): GameState {
  return boardOf(
    seat,
    {
      hand: [card("RK-245", "h0"), card(plain(1), "h1"), card(WAKE, "h2")],
      rush: [card(unitId, "me", held(o.held)), card(plain(2), "ally", held(!!o.allyHeld)), ...(o.vehicle ? [card(o.vehicle, "veh")] : [])],
      battle: o.pred ? [card(o.pred, "pred")] : [],
      command: ["RS-048", "RK-140", "XG4-040", "RK-245", "RS-012"].slice(0, o.commands).map((id, i) => card(id, `c${i}`)),
      power: [0, 1, 2, 3, 4].map((i) => card(plain(i), `pw${i}`, { faceDown: i > 3 })),
      operation: o.wake ? [card(WAKE, "wake")] : [],
      discard: [card(plain(3), "d1"), card("RS-020", "d2")],
    },
    {
      hand: [0, 1, 2, 3].map((i) => card(plain(i), `eh${i}`)),
      rush: [card(plain(4), "e1")],
      battle: [card(plain(5), "e3", { stackedCards: [card("RK-173", "under")] }), card(plain(0), "e5", held(true))],
      command: [card("RS-048", "ec1", held(true)), card("RS-048", "ec2")],
      power: [0, 1, 2, 3].map((i) => card(plain(i), `ep${i}`, { faceDown: i > 1 })),
      operation: [card("RK-253", "eop")],
      discard: [card("RK-245", "ed")],
    },
  );
}

/** 文面の「「X」からコンビネーション」「特徴「F」を持つユニットからコンビネーション」の相手。 */
function namedPartner(text: string): string | undefined {
  const name = /[｢「]([^」｣]+)[」｣]からコンビネーション/.exec(text)?.[1];
  const feature = /特徴[「｢]([^」｣]+)[」｣]を持つ[SM]?ユニットからコンビネーション/.exec(text)?.[1];
  const candidates = all.filter((d) => real(d) && d.type === "unit" && d.size !== "L" && d.size !== "XL");
  return (candidates.find((d) => name && d.name === name) ?? candidates.find((d) => feature && (d.features ?? []).includes(feature)))?.id;
}

/** ウエイクアップ！では ally をホールドし、ほかの選択は先頭（last なら末尾）の候補で答える。 */
function run(s: GameState, last: boolean) {
  const done = settle(s, (now, p) => {
    const picks = answers(now);
    if (isWake(p)) return picks.find((a) => idOf(a) === "ally") ?? skipOf(now);
    // 使ったウエイクアップ！自身は選ばない（もう一方の盤面には無い）。
    const taken = picks.filter((a) => a.type !== "skip_effect_choice" && idOf(a) !== "wake");
    // ウエイクアップ！でホールドする自軍 S ユニットは、ほかに選べるなら残しておく（RS-654 も自軍 S ユニットをホールドする）。
    const spare = taken.filter((a) => idOf(a) !== "ally");
    const from = spare.length > 0 ? spare : taken;
    return (last ? from[from.length - 1] : from[0]) ?? skipOf(now) ?? picks[0];
  });
  return { opened: done.opened.filter((p) => !isWake(p)).map((p) => `${p.sourceCardId}:${p.effectId}`), result: signature(done.state, (id) => id === "wake") };
}

/** 全部の答え方をたどり、ウエイクアップ！が開かずに終わる道筋を返す（あれば漏れ）。 */
function pathWithoutWake(s: GameState, budget: { n: number }, path: string[] = []): string[] | null {
  const now = toNextChoice(s);
  const p = now.pendingEffectChoice;
  if (!p) return path;
  if (isWake(p) || path.length > 8 || budget.n-- < 0) return null;
  for (const a of answers(now)) {
    const found = pathWithoutWake(step(now, a), budget, [...path, `${p.sourceCardId}:${p.effectId}=${idOf(a) ?? a.type}`]);
    if (found) return found;
  }
  return null;
}

/**
 * ウエイクアップ！が開かなくても正しいもの: 自身がバトルエリアに出るときに払う自軍 S ユニットが、ウエイクアップ！でホールドできる
 * 唯一のユニットだったとき（RK-167 はホールド、RS-242 は捨札にする。どちらもしなければ出られない）。
 */
const ENTRY_COSTS = new Set(["RK-167", "RS-242"]);
/** 同じ結果にならなくて正しいもの: ホールド状態で出たときにしか選べない効果がある。 */
const READS_OWN_HELD = new Set(["XG2-062", "XG4-075"]);

/**
 * ウエイクアップ！は「ホールド状態の自軍Sユニットがバトルエリアに出たとき」なので、条件で S ユニットでなくなっているユニットには使えない。
 * XG6-053 アーク「※これ以外のユニットがSユニットだけなら、これはLユニットになり」は、この盤面ではラッシュエリアにいる時点で L ユニット。
 */
const NOT_SMALL_NOW = new Set(["XG6-053"]);
const sizeNow = (s: GameState, seat: PlayerId) => {
  const me = [...s.players[seat].battle, ...s.players[seat].rush].find((c) => c.instanceId === "me");
  return me && unitSizeOf(s.definitions, me);
};

/** RC を持つユニットと「魔皇力」のユニット（キバたち）がライドできるマシンキバー。出たときの効果は無い。 */
const vehicle = "RK-323";

const MODES = [
  { name: "そのまま出る（コマンド5枚）", commands: 5 },
  { name: "そのまま出る（コマンド2枚）", commands: 2 },
  { name: "文面の相手からコンビネーション", commands: 5, named: true },
  { name: "ライドして出る", commands: 5, vehicle },
] as const satisfies readonly { name: string; commands: number; named?: boolean; vehicle?: string }[];

// 1 つのテストが長くならないように、カードを 4 つに分ける。
const PARTS = 4;
const part = (n: number) => sUnits.filter((_, i) => i % PARTS === n);
const CASES = MODES.flatMap((mode) => Array.from({ length: PARTS }, (_, n) => ({ ...mode, mode, n, label: `${mode.name} ${n + 1}/${PARTS}` })));

describe.each(SEATS)("ホールド状態で出て、ウエイクアップ！でリリースする（%s）", (seat) => {
  // コマンド 2 枚の盤面は、席で変わるところが無いので player1 だけ。
  it.each(CASES.filter((c) => seat === "player1" || c.commands === 5))("全 S ユニット: $label", ({ mode, n }) => {
    const failures: string[] = [];
    let entered = 0;
    for (const d of part(n)) {
      const pred = "named" in mode ? namedPartner(d.text ?? "") : undefined;
      if ("named" in mode && !pred) continue;
      const ride = "vehicle" in mode ? mode.vehicle : undefined;
      const setup = { pred, vehicle: ride, commands: mode.commands };
      const enter = (o: { held: boolean; wake: boolean; allyHeld?: boolean }) => enterBattle(board(seat, d.id, { ...setup, ...o }), "me", { vehicle: ride && "veh" });
      const woken = enter({ held: true, wake: true });
      if (!woken) continue;
      entered++;
      const large = sizeNow(woken, seat) === "L";
      if (large !== NOT_SMALL_NOW.has(d.id)) failures.push(`${d.id} ${d.name}: 出たときのサイズが想定と違う（${sizeNow(woken, seat)}）`);
      if (large) {
        if (settle(woken, (now) => answers(now)[0]).opened.some(isWake)) failures.push(`${d.id} ${d.name}: Lユニットなのにウエイクアップ！が開いた`);
        continue;
      }
      if (!ENTRY_COSTS.has(d.id)) {
        const missed = pathWithoutWake(woken, { n: 300 });
        if (missed) failures.push(`${d.id} ${d.name}: ウエイクアップ！が開かない（${missed.join(" → ")}）`);
      }
      const released = enter({ held: false, wake: false, allyHeld: true });
      if (!released || ENTRY_COSTS.has(d.id) || READS_OWN_HELD.has(d.id)) continue;
      for (const last of [false, true]) {
        const a = run(woken, last);
        const b = run(released, last);
        if (a.opened.join() !== b.opened.join()) failures.push(`${d.id} ${d.name}（${last ? "末尾" : "先頭"}）: 開く選択が違う ${a.opened.join(" ")} / リリース状態なら ${b.opened.join(" ")}`);
        else if (a.result !== b.result) failures.push(`${d.id} ${d.name}（${last ? "末尾" : "先頭"}）: 結果が違う\n    ${a.result}\n    ${b.result}`);
      }
    }
    expect(failures).toEqual([]);
    expect(entered).toBeGreaterThan(mode.name.startsWith("そのまま") ? 150 : 5);
  });

  it("全 S ユニット: RK-109 ギルスレイダーにライドしてリリースする", () => {
    const failures: string[] = [];
    let entered = 0;
    for (const d of sUnits) {
      const enter = (h: boolean) => enterBattle(board(seat, d.id, { held: h, wake: false, vehicle: "RK-109", commands: 5 }), "me", { vehicle: "veh" });
      const s = enter(true);
      if (!s) continue;
      entered++;
      const repaired = settle(s, (now) => answers(now).find((a) => a.type === "confirm_effect_choice") ?? answers(now).find((a) => a.type !== "skip_effect_choice"));
      const ref = enter(false)!;
      const plainRun = settle(ref, (now) => answers(now).find((a) => a.type === "confirm_effect_choice") ?? answers(now).find((a) => a.type !== "skip_effect_choice"));
      const own = (r: typeof repaired) => r.opened.filter((p) => p.sourceCardId !== "RK-109").map((p) => p.effectId).join();
      if (own(repaired) !== own(plainRun)) failures.push(`${d.id} ${d.name}: ${own(repaired)} / リリース状態なら ${own(plainRun)}`);
      else if (signature(repaired.state) !== signature(plainRun.state)) failures.push(`${d.id} ${d.name}: 結果が違う\n    ${signature(repaired.state)}\n    ${signature(plainRun.state)}`);
    }
    expect(failures).toEqual([]);
    expect(entered).toBeGreaterThan(20);
  });
});

describe("XG6-053 仮面ライダーアークとウエイクアップ！", () => {
  const medium = all.find((d) => real(d) && d.type === "unit" && d.size === "M" && !d.text)!;
  it.each([
    ["ほかが S ユニットだけなら L ユニットなので、リリースできない", false],
    ["M ユニットがいれば S ユニットのままなので、リリースできる", true],
  ])("%s", (_, withMedium) => {
    const start = boardOf(
      "player1",
      { rush: [card("XG6-053", "me", held(true)), card(plain(2), "ally")], operation: [card(WAKE, "wake")] },
      { battle: [card(plain(5), "e3")], rush: withMedium ? [card(medium.id, "m")] : [] },
    );
    const done = settle(enterBattle(start, "me")!, (now, p) => (isWake(p) ? answers(now).find((a) => idOf(a) === "ally") : answers(now)[0]));
    expect(done.opened.some(isWake)).toBe(withMedium);
    expect(!!done.state.players.player1.battle.find((c) => c.instanceId === "me")!.commandHeld).toBe(!withMedium);
    expect(sizeNow(done.state, "player1")).toBe(withMedium ? "S" : "L");
  });
});
