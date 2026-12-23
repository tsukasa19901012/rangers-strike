/**
 * XG の「置き換える」（R-REPL-04「ホールドやリリースの状態はそのままに置き換える」。2026-12-23 全カード確認）。
 * エリアのカードをホールド状態・ほかのカードの間に置いて置き換え、出たカードが同じ並び・ホールド状態・ライドの状態を引き継ぐかを見る。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { H, S, k, many, on, op, u, v, type Side } from "./xgBoard";

const ALL = ["OT", "ET", "MA", "WB", "DA"];
const cmd = (n = 5) => many(n, () => op({ category: ALL }));
const says = (a: GameAction, id: string) => JSON.stringify(a).includes(`"${id}"`);
const NO = /^skip_|^pass_|decline|cancel|undo|^move_to_battle/;

/** want に挙げたカードを選びながら、止まっている選択がなくなるか untilTurnOf のターンの始まりまで進める。 */
function play(start: GameState, want: CardInstance[], done: (s: GameState) => boolean): GameState {
  let s = start;
  for (let i = 0; i < 30 && !done(s); i++) {
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
    const yes = legal.filter((a) => !NO.test(a.type) && a.type !== "end_phase");
    const next = legal.find((a) => a.type === "resolve_ride_off_choice" && a.rideOff) ?? want.map((c) => yes.find((a) => says(a, c.instanceId))).find(Boolean) ?? (s.pendingEffectChoice ? yes[0] : undefined) ?? legal.find((a) => a.type === "end_phase") ?? legal[0];
    if (!next) break;
    const r = applyAction(s, next);
    if (!r.ok) throw new Error(`${next.type}: ${r.error}`);
    s = r.state!;
  }
  return s;
}

const area = (s: GameState, id: string) => (["battle", "rush"] as const).flatMap((z) => s.players.player1[z].map((c, i) => ({ z, i, c }))).find((x) => x.c.instanceId === id);

type Row = {
  id: string;
  /** leaving: エリアを離れるカード、entering: 代わりに出るカード。 */
  leaving: CardInstance;
  entering: CardInstance;
  board: (leaving: CardInstance) => GameState;
  want?: CardInstance[];
  /** ホールド状態では使えない・置けない。 */
  releasedOnly?: true;
  vehicle?: true;
};

const turnEnd = (from: "discard" | "command", entering: CardInstance) => (x: CardInstance) => S({ rush: [u(), x, u()], [from]: [entering], ...(from === "command" ? {} : { command: cmd() }) } as Side, {}, { phase: "battle" });
const ROWS: Row[] = [];
const row = (r: Row) => ROWS.push(r);
{
  const e = k("XG3-002");
  row({ id: "XG3-003", leaving: k("XG3-003"), entering: e, vehicle: true, board: turnEnd("discard", e) });
}
{
  const e = u({ name: "仮面ライダーストロンガー" });
  row({ id: "XG3-045", leaving: k("XG3-045"), entering: e, board: turnEnd("discard", e) });
}
for (const from of ["discard", "command"] as const) {
  const e = u({ name: "カブタック" });
  row({ id: `XG3-095（${from === "discard" ? "捨札" : "コマンド"}から）`, leaving: k("XG3-095"), entering: e, board: turnEnd(from, e) });
}
{
  const self = k("XG3-072");
  row({ id: "XG3-072", leaving: k("XG3-071"), entering: self, board: (x) => S({ rush: [u(), x, u()], hand: [self], command: cmd(), power: cmd() }, {}, { phase: "rush" }) });
}
for (const [id, to] of [["XG4-049", "ロボイザー"], ["XG4-050", "マックジャバー"], ["XG4-051", "アクロバッター"]] as const) {
  const e = v({ name: to });
  row({ id, leaving: k(id), entering: e, vehicle: true, board: (x) => S({ rush: [u(), x, u()], hand: [e], command: cmd() }, {}, { turn: "敵軍", phase: "battle" }) });
}
{
  const e = u({ features: ["ミラーライダー"] });
  row({ id: "XG5-066", leaving: k("XG5-066"), entering: e, board: (x) => S({ rush: [u(), x, u()], power: [e, ...cmd()], command: cmd() }, {}, { phase: "rush" }) });
}
{
  const self = k("XG5-078");
  const e = u();
  row({ id: "XG5-078", leaving: u({ bp: 1500 }), entering: e, want: [self], board: (x) => S({ rush: [u(), x, u()], hand: [self], power: [e, ...cmd(8)], command: cmd() }, {}, { phase: "rush" }) });
}

describe("置き換えたカードは並び・ホールド・ライドの状態を引き継ぐ", () => {
  for (const r of ROWS) {
    for (const held of [false, true]) {
      it(`${r.id}: ${held ? "ホールド" : "リリース"}状態のまま、同じ並びで置き換わる`, () => {
        const x = { ...r.leaving, ...(held ? H : {}) };
        const s = play(r.board(x), [...(r.want ?? []), r.entering, x], (n) => !area(n, x.instanceId) && !n.pendingEffectChoice);
        const at = area(s, r.entering.instanceId);
        expect(at && { i: at.i, held: at.c.commandHeld === true }).toEqual({ i: 1, held });
        expect(area(s, x.instanceId)).toBeUndefined();
      });
    }
    if (r.vehicle) continue;
    it(`${r.id}: ライドしたまま置き換わる`, () => {
      const car = v();
      const x = r.leaving;
      const start = r.board(x);
      const p = start.players.player1;
      const rush = p.rush.flatMap((c) => (c.instanceId === x.instanceId ? on(car, x) : [c]));
      const s = play({ ...start, players: { ...start.players, player1: { ...p, rush } } }, [...(r.want ?? []), r.entering, x], (n) => !area(n, x.instanceId) && !n.pendingEffectChoice);
      expect(area(s, r.entering.instanceId)?.c.mountedOnInstanceId).toBe(car.instanceId);
    });
  }
});

/** a を1手目に行い、want を選びながら最後まで進める。 */
function after(start: GameState, first: (a: GameAction) => boolean, want: CardInstance[], done: (s: GameState) => boolean): GameState {
  const a = getLegalActions(start).find(first);
  if (!a) throw new Error("1手目がない");
  const r = applyAction(start, a);
  if (!r.ok) throw new Error(r.error);
  return play(r.state!, want, done);
}

describe("置き換え（ラッシュ・バトルエリアに出る・アタックされるとき）", () => {
  it("XG4-064: ライドされているホールド状態のビークルと置き換えると、ライドもホールド状態もそのまま", () => {
    const self = k("XG4-064");
    const old = v({ category: ["OT", "ET"] }, H);
    const e = v({ category: ["MA", "WB"] });
    const rider = { ...u(), mountedOnInstanceId: old.instanceId };
    const s = after(S({ rush: [u(), old, rider, self], command: [e, ...cmd(4)], power: cmd() }), (a) => a.type === "move_to_battle" && says(a, self.instanceId), [e, old], (n) => !area(n, old.instanceId) && !n.pendingEffectChoice);
    expect(area(s, e.instanceId)).toMatchObject({ z: "rush", i: 1, c: { commandHeld: true } });
    expect(area(s, rider.instanceId)?.c.mountedOnInstanceId).toBe(e.instanceId);
    expect(s.players.player1.command.some((c) => c.instanceId === old.instanceId)).toBe(true);
  });

  for (const held of [false, true]) {
    it(`XG6-005: アタックされた${held ? "ホールド" : "リリース"}状態のユニットと、同じ並び・状態のまま置き換わる`, () => {
      const self = k("XG6-005");
      const x = u({ features: ["魔法"] }, held ? H : {});
      const foe = u({ bp: 1000 });
      const s = after(S({ battle: [u(), x, u()], hand: [self], command: cmd(), power: cmd(8) }, { battle: [foe] }, { turn: "敵軍" }), (a) => a.type === "battle" && says(a, foe.instanceId) && says(a, x.instanceId), [self], (n) => area(n, self.instanceId) !== undefined);
      expect(area(s, self.instanceId)).toMatchObject({ z: "battle", i: 1 });
      expect(area(s, self.instanceId)?.c.commandHeld === true).toBe(held);
    });
  }

  for (const [id, zone, feature] of [["XG6-036", "command", "ダブルドライバー"], ["XG6-055", "hand", "オーズドライバー"]] as const) {
    it(`${id}: ライドオフして出たところで、同じ並びのまま置き換わる`, () => {
      const self = k(id);
      const car = v();
      const e = u({ features: [feature], text: "※モーフ" });
      const me: Side = { battle: [u()], rush: on(car, self), command: cmd(4), power: cmd(8), hand: [], ...(zone === "hand" ? { hand: [e] } : { command: [e, ...cmd(3)] }) };
      const s = after(S(me), (a) => a.type === "move_to_battle" && says(a, self.instanceId), [e], (n) => area(n, e.instanceId) !== undefined);
      expect(area(s, e.instanceId)).toMatchObject({ z: "battle", i: 2 }); // 並びは u・降りたビークル・これ
      expect(area(s, self.instanceId)).toBeUndefined();
      expect(s.players.player1[zone].some((c) => c.instanceId === self.instanceId)).toBe(true);
    });
  }

  it("XG5-080: ラッシュしたこのビークルが、同じ並びでオモテ向きのパワーの S ビークルと置き換わる", () => {
    const self = k("XG5-080");
    const e = v();
    const s = play(S({ rush: [u()], hand: [self], power: [e, ...cmd(8)], command: cmd() }, {}, { phase: "rush" }), [self, e], (n) => area(n, e.instanceId) !== undefined);
    expect(area(s, e.instanceId)).toMatchObject({ z: "rush", i: 1 });
    expect(area(s, e.instanceId)?.c.commandHeld).not.toBe(true);
    expect(s.players.player1.power.some((c) => c.instanceId === self.instanceId)).toBe(true);
  });

  // 置き換えて出すのもラッシュなので、ブレイカーの同名制限に従う。置き換えで場を離れる同名は数えない（R-KW-BREAKER-01/02）。
  const offered = (s: GameState) => s.pendingEffectChoice?.validInstanceIds ?? [];
  const ffr = (rush: CardInstance[], card: CardInstance, target: CardInstance) => {
    const self = k("XG5-078");
    return play(S({ rush, hand: [self], power: [card, u(), ...cmd(8)], command: cmd() }, {}, { phase: "rush" }), [self, target], (n) => offered(n).some((id) => n.players.player1.power.some((c) => c.instanceId === id)));
  };
  it("XG5-078: パワーのブレイカー（XG6-041）は、同名の自軍ユニットがほかにいれば選べず、その同名と置き換えるなら選べる", () => {
    const eternal = k("XG6-041");
    const same = k("XG6-041");
    const other = u();
    expect(offered(ffr([other, u()], eternal, other))).toContain(eternal.instanceId);
    expect(offered(ffr([other, same], eternal, other))).not.toContain(eternal.instanceId);
    expect(offered(ffr([other, same], eternal, same))).toContain(eternal.instanceId);
  });

  it("XG5-080: パワーのブレイカーのビークル（XG7-031）は、同名の自軍ビークルがいれば選べない", () => {
    const cyclone = k("XG7-031");
    const board = (rush: CardInstance[]) => {
      const self = k("XG5-080");
      return play(S({ rush, hand: [self], power: [cyclone, v(), ...cmd(8)], command: cmd() }, {}, { phase: "rush" }), [self], (n) => offered(n).length > 0 && !!area(n, self.instanceId));
    };
    expect(offered(board([]))).toContain(cyclone.instanceId);
    expect(offered(board([k("XG7-031")]))).not.toContain(cyclone.instanceId);
  });
});
