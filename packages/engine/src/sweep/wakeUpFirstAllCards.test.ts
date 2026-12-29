/**
 * ホールド状態で出たユニット自身の「これをホールドしてもよい」等の効果が、RK-239 ウエイクアップ！でリリースした後に発動できることの網羅テスト。
 *
 * 2026-12-29 報告（共有盤面 ?s=dZsuWX67）: ホールド状態の RK-245 仮面ライダーキバをバトルエリアに出し、ウエイクアップ！でリリースしても、
 * 【ダークネスムーンブレイク】が発動できなかった。ユニット自身の効果を先に判定し、ホールド状態なので「ホールドできない」として終わらせてから
 * ウエイクアップ！の選択を開いていた。同時に誘発した効果の順番はターンプレイヤーが選べる（R-SIM-01）ので、ウエイクアップ！を先に使える
 * （RK-245・RK-321・RK-322・XG2-050・XG5-049 のカード評価も併用を前提にしている）。
 *
 * - 文面の「バトルエリアに出たとき、これ（このユニット）をホールドしてもよい」を持つ S ユニットが、先に開くカードの一覧に全部ある
 * - 一覧の全カード: 先にウエイクアップ！が開き、リリースすると、リリース状態で出たときと同じ効果が同じ結果になる
 * - 見送ると発動しない。ウエイクアップ！がなくても発動しない（ホールド状態ではホールドできない）
 * - ウエイクアップ！が2枚: 1枚目でリリース → 自身の効果でホールド → 2枚目でリリースできる。1枚目を見送ったら2枚目が先に開く
 * - 全 S ユニット: ホールド状態で出ても選択が終わり、ウエイクアップ！は1枚につき1回しか開かない（繰り返さない）
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { WAKE_UP_FIRST_CARD_IDS } from "../rules/rk/rk12UnitEffects";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { all, base, plainUnits, real } from "./rushBoard";

const WAKE = "RK-239";
const byId = (id: string) => all.find((d) => d.id === id)!;
const sUnits = all.filter((d) => real(d) && d.type === "unit" && d.size === "S");
/** 自分をホールドする効果ではなく、ホールド状態のユニットを見る効果のカード。 */
const READS_HELD = ["RK-115", "XG2-081"];
/** 先に使うと、ウエイクアップ！自身（XG4-068）か、それでホールドする自軍 S ユニット（RM-033）が場を離れてしまうカード。 */
const TAKES_AWAY = ["XG4-068", "RM-033"];
const SELF_HOLD_TEXT = /バトルエリアに出たとき、(これ|このユニット)をホールドしてもよい/;

const card = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });

type Setup = { held: boolean; wakes: number };

function board(unit: CardDefinition, { held, wakes }: Setup): GameState {
  const p1 = base.players.player1;
  const p2 = base.players.player2;
  const plain = (i: number) => plainUnits[i]!.id;
  return {
    ...base,
    turn: 5,
    phase: "battle",
    activePlayer: "player1",
    log: [],
    players: {
      player1: {
        ...p1,
        // RK-314 が見せるキバ。RK-312 は手札の枚数を見る。
        hand: [card("RK-245", "h0"), card(plain(1), "h1"), card(plain(2), "h2")],
        rush: [card(unit.id, "me", held ? { commandHeld: true } : {}), card(plain(2), "ally0"), card(plain(3), "ally1")],
        // RK-115 は「マグナギガ」からコンビネーションしたとき。
        battle: unit.id === "RK-115" ? [card("RK-116", "giga")] : [],
        command: ["RS-048", "RK-140", "XG4-040", "RK-245"].map((id, i) => card(id, `c${i}`, { commandHeld: false })),
        power: [0, 1, 2, 3, 4].map((i) => card(plain(i), `pw${i}`, { faceDown: false })),
        operation: Array.from({ length: wakes }, (_, i) => card(WAKE, `wake${i}`)),
        discard: [],
        exile: [],
        deck: p1.deck.slice(0, 20),
        hasChargedThisTurn: true,
      },
      player2: {
        ...p2,
        hand: [0, 1, 2, 3].map((i) => card(plain(i), `eh${i}`)),
        rush: [card(plain(4), "er")],
        // RK-321 は敵軍 S ユニットの下に重ねたカードを選ぶ。
        battle: [card(plain(5), "e0", { stackedCards: [card("RK-173", "under")] }), card(plain(0), "e1"), card(plain(6), "e2", { commandHeld: true })],
        command: [card("RS-048", "ec", { commandHeld: true })],
        power: [0, 1, 2, 5].map((i) => card(plain(i), `ep${i}`, { faceDown: false })),
        operation: [card("RK-253", "eop")],
        discard: [],
        deck: p2.deck.slice(0, 20),
      },
    },
  };
}

const step = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  expect(r.ok, r.ok ? "" : r.error).toBe(true);
  return r.state!;
};

/** 「me」をバトルエリアに出す（コマンドのホールドが要るものは払う）。出られなければ null。 */
function enter(s0: GameState): GameState | null {
  const acts = getLegalActions(s0);
  const move =
    acts.find((a) => a.type === "move_to_battle" && a.instanceId === "me") ??
    acts.find((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "me" && !a.vehicleInstanceId);
  if (!move) return null;
  let s = step(s0, move);
  for (let i = 0; i < 6 && s.pendingCommandPayment; i++) {
    const pay = getLegalActions(s).find((a) => a.type === "resolve_command_payment");
    if (!pay) return null;
    s = step(s, pay);
  }
  return s;
}

type Run = { opened: string[]; own: string[]; me: CardInstance | undefined; enemy: string; state: GameState };
type WakeAnswer = "use" | "skip";

/** 開いた選択に順に答える。ウエイクアップ！は wake の順に使う（ally を順にホールドする）か見送る。ほかは使える最初の手で進める。 */
function play(s0: GameState, wake: WakeAnswer[]): Run {
  let s = s0;
  const opened: string[] = [];
  let wakes = 0;
  for (let i = 0; i < 40 && s.pendingEffectChoice; i++) {
    const p = s.pendingEffectChoice;
    opened.push(p.sourceCardId === WAKE ? WAKE : `${p.sourceCardId}:${p.effectId}`);
    const acts = getLegalActions(s).filter((a) => a.type === "resolve_effect_choice" || a.type === "confirm_effect_choice" || a.type === "skip_effect_choice");
    const skip = acts.find((a) => a.type === "skip_effect_choice");
    let next: GameAction | undefined;
    if (p.sourceCardId === WAKE) {
      const use = p.effectId === "rk239_wake_up_hold" && wake[wakes] === "skip" ? skip : undefined;
      next =
        use ??
        acts.find((a) => a.type === "resolve_effect_choice" && (a.instanceId.startsWith("wake") || (a.instanceId.startsWith("ally") && a.instanceId === `ally${wakes}`))) ??
        acts.find((a) => a.type === "resolve_effect_choice");
      if (p.effectId === "rk239_wake_up_hold") wakes += 1;
    } else {
      // RK-237 は敵軍の常駐を戻す（自軍のウエイクアップ！は残す）。
      next =
        acts.find((a) => a.type === "resolve_effect_choice" && a.instanceId === "eop") ??
        acts.find((a) => a.type === "confirm_effect_choice") ?? acts.find((a) => a.type === "resolve_effect_choice") ?? skip;
    }
    expect(next, `${p.sourceCardId}:${p.effectId} に答える手がない`).toBeTruthy();
    s = step(s, next!);
  }
  expect(s.pendingEffectChoice, "選択が終わらない").toBeUndefined();
  const e = s.players.player2;
  const zone = (cards: CardInstance[]) => cards.map((c) => `${c.instanceId}${c.faceDown ? "ウラ" : ""}${c.commandHeld ? "H" : ""}`).join(",");
  return {
    opened,
    own: opened.filter((x) => x !== WAKE),
    me: s.players.player1.battle.find((c) => c.instanceId === "me"),
    enemy: [e.battle, e.rush, e.power, e.discard, e.operation].map(zone).join(" / "),
    state: s,
  };
}

const run = (unit: CardDefinition, setup: Setup, wake: WakeAnswer[] = []) => play(enter(board(unit, setup))!, wake);

describe("ウエイクアップ！でリリースしてから、出たユニット自身の効果を使える（2026-12-29 報告 ?s=dZsuWX67）", () => {
  it("「バトルエリアに出たとき、これをホールドしてもよい」の S ユニットは全部、ウエイクアップ！を先に開く", () => {
    // XG3-010 ジークジェンヌは、下に重ねた L ユニットが得る能力の文（ウエイクアップ！は S ユニットだけ）。
    const fromText = sUnits.filter((d) => SELF_HOLD_TEXT.test(d.text ?? "") && d.id !== "XG3-010").map((d) => d.id);
    expect(fromText.length).toBeGreaterThanOrEqual(13);
    const same = (id: string) => byId(id).name + byId(id).text;
    const listed = new Set(WAKE_UP_FIRST_CARD_IDS.map(same));
    expect(fromText.filter((id) => !listed.has(same(id)))).toEqual([]);
    // 一覧にあって文面にないものは、見せたカードのその効果を使う RK-314 と、別の理由で先に開く4枚だけ。
    expect(WAKE_UP_FIRST_CARD_IDS.filter((id) => !SELF_HOLD_TEXT.test(byId(id).text ?? "")).sort()).toEqual(["RK-314", ...READS_HELD, ...TAKES_AWAY].sort());
  });

  it.each(TAKES_AWAY)("%s: ウエイクアップ！が自身の効果より先に開き、リリースした後に自身の効果も使える", (id) => {
    const woken = run(byId(id), { held: true, wakes: 1 }, ["use"]);
    expect(woken.opened[0]).toBe(WAKE);
    expect(woken.opened.some((x) => x.startsWith(`${id}:`))).toBe(true);
    expect(woken.me?.commandHeld ?? false).toBe(false);
  });

  for (const id of WAKE_UP_FIRST_CARD_IDS.filter((x) => !READS_HELD.includes(x) && !TAKES_AWAY.includes(x))) {
    const unit = byId(id);
    describe(`${id} ${unit.name}`, () => {
      it("リリースすると、リリース状態で出たときと同じ効果が同じ結果になる", () => {
        const released = run(unit, { held: false, wakes: 0 });
        expect(released.own.length).toBeGreaterThan(0);
        expect(released.own[0]!.startsWith(`${id}:`)).toBe(true);
        expect(released.me?.commandHeld).toBe(true);
        const woken = run(unit, { held: true, wakes: 1 }, ["use"]);
        expect(woken.opened[0]).toBe(WAKE);
        expect(woken.own).toEqual(released.own);
        expect(woken.me?.commandHeld).toBe(true);
        expect(woken.enemy).toBe(released.enemy);
        expect(woken.state.players.player1.rush.find((c) => c.instanceId === "ally0")?.commandHeld).toBe(true);
      });

      it("見送ると発動しない。ウエイクアップ！がなくても発動しない", () => {
        const skipped = run(unit, { held: true, wakes: 1 }, ["skip"]);
        expect(skipped.opened).toEqual([WAKE]);
        expect(skipped.me?.commandHeld).toBe(true);
        expect(run(unit, { held: true, wakes: 0 }).opened).toEqual([]);
      });

      it("ウエイクアップ！が2枚なら、効果でホールドした後に2枚目でもう一度リリースできる", () => {
        const twice = run(unit, { held: true, wakes: 2 }, ["use", "use"]);
        expect(twice.own).toEqual(run(unit, { held: false, wakes: 0 }).own);
        // 2枚あるとどちらの太字部分を実行するかも聞かれるので、連続する WAKE はまとめて数える。
        const order = twice.opened.map((x) => (x === WAKE ? "W" : "own")).filter((x, i, a) => x !== a[i - 1]);
        expect(order).toEqual(["W", "own", "W"]);
        expect(twice.me?.commandHeld ?? false).toBe(false);
      });

      it("ウエイクアップ！が2枚で1枚目を見送ったら、2枚目でリリースして発動できる", () => {
        const second = run(unit, { held: true, wakes: 2 }, ["skip", "use"]);
        const firstOwn = second.opened.findIndex((x) => x !== WAKE);
        expect(firstOwn).toBeGreaterThan(0);
        expect(second.opened.slice(firstOwn)).not.toContain(WAKE);
        expect(second.me?.commandHeld).toBe(true);
      });
    });
  }

  it("RK-115 仮面ライダーゾルダ【エンドオブワールド】: 先にリリースすれば、ホールド状態の S ユニットの撃破に自身が巻き込まれない", () => {
    const zolda = byId("RK-115");
    const woken = run(zolda, { held: true, wakes: 1 }, ["use"]);
    expect(woken.opened[0]).toBe(WAKE);
    expect(woken.own).toEqual(["RK-115:rk115_end_of_world"]);
    expect(woken.me).toBeTruthy();
    expect(woken.state.players.player1.discard.map((c) => c.instanceId)).toEqual(["ally0"]);
    expect(run(zolda, { held: true, wakes: 1 }, ["skip"]).me).toBeUndefined();
  });

  it("XG2-081 デンオウモモタロス: ウエイクアップ！でホールドした自軍ラッシュエリアの S ユニットを選べる", () => {
    const woken = run(byId("XG2-081"), { held: true, wakes: 1 }, ["use"]);
    expect(woken.opened[0]).toBe(WAKE);
    expect(woken.own.length).toBeGreaterThan(0);
    expect(woken.state.players.player1.power.some((c) => c.instanceId === "ally0")).toBe(true);
    expect(run(byId("XG2-081"), { held: true, wakes: 1 }, ["skip"]).own).toEqual([]);
  });

  it(
    "全 S ユニット: ホールド状態で出ても選択が終わり、ウエイクアップ！は1枚につき1回しか開かない",
    async () => {
      const problems: string[] = [];
      let entered = 0;
      for (const unit of sUnits) {
        for (const wake of [["use", "use"], ["skip", "skip"]] as WakeAnswer[][]) {
          const s = enter(board(unit, { held: true, wakes: 2 }));
          if (!s) continue;
          entered += 1;
          try {
            // 太字部分の選び方（どちらの常駐のものか）と、ホールドするユニットの選択で、1枚につき多くて2つ。
            const n = play(s, wake).opened.filter((x) => x === WAKE).length;
            if (n > 4) problems.push(`${unit.id} ${unit.name}: ウエイクアップ！の選択が${n}回`);
          } catch (e) {
            problems.push(`${unit.id} ${unit.name}: ${(e as Error).message.split("\n")[0]}`);
          }
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(problems).toEqual([]);
      expect(entered).toBeGreaterThan(1000);
    },
    300_000,
  );
});
