/**
 * 同じ文面の※・効果は、どのカードでも同じように働く（全カード。2026-12-23 全カード確認）。
 *
 * カードごとのテストは、そのカードの文面だけを1組の盤面で見ていて、同じ一文を持つ別のカードと動きが違っていても気づかなかった
 * （PR-002 ダイボウケンの「これはアタックするときBP＋4000される」が、RS-117・RS-134 と違ってバトルの後も残っていた）。
 * 文面を一文ずつ読み取り、同じ一文を持つカード全部を同じ盤面に置いて、文面から決めた期待値と比べる。
 * 期待値は文面から作る（エンジンの値を写さない）。読み取れない一文（条件つきの長い文）は、カードごとの表
 * （xgRestrictions・xgStatConditions・restRestrictions・restStatConditions）で見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { attack, lastBattleBps } from "../cardSpec/XG7-047-068.helpers";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { markRushedThisTurn } from "../rules/turnModifiers";
import type { CardInstance, GameState } from "../types/game";
import { all, real } from "./rushBoard";
import { H, L, S, bp, canHit, canMove, k, many, must, on, op, sp as spNow, u, type Side } from "./xgBoard";

const clauses = (d: CardDefinition): string[] =>
  (d.text ?? "")
    .normalize("NFKC")
    .split(/(?=※|【)/)
    .map((s) => s.replace(/\s+/g, "").replace(/^※/, "").replace(/^【[^】]*】/, "").replace(/。$/, "").replace(/、/g, ""))
    .filter(Boolean);

/** 相手役の持つ性質。 */
type Foe = { bp: number; size: string; category: string; features: string[]; wing?: boolean; held?: boolean };
const FOES: Foe[] = [];
for (const size of ["S", "M", "L"]) {
  for (const b of [1000, 1500, 2000, 2500, 3000, 3500, 8000]) FOES.push({ bp: b, size, category: "WB", features: ["見張り用"] });
  for (const f of ["航空機", "女", "男", "獣", "メカ", "仮面ライダー"]) FOES.push({ bp: 3000, size, category: "WB", features: [f] });
  FOES.push({ bp: 3000, size, category: "DA", features: ["見張り用"] }, { bp: 3000, size, category: "WB", features: ["甲", "乙", "丙"] }, { bp: 3000, size, category: "WB", features: ["甲", "乙"] });
  FOES.push({ bp: 3000, size, category: "WB", features: ["見張り用"], wing: true }, { bp: 3000, size, category: "WB", features: ["見張り用"], held: true });
}
const foe = (f: Foe): CardInstance => u({ bp: f.bp, size: f.size, category: f.category, features: f.features, text: f.wing ? "※ウイング" : "" }, f.held ? H : {});

/** 「BP2000以上の敵軍Sユニット」「特徴「航空機」を持たないユニット」等を読む。読めなければ null。 */
function reads(phrase: string): ((f: Foe) => boolean) | null {
  const m = phrase.match(
    /^(ホールド状態の|リリース状態の)?(?:ウイングを(持つ|持たない))?(?:特徴(「[^」]+」(?:または「[^」]+」)*)を(持つ|もつ|持たない))?(?:特徴を(\d+)つ以上(持つ))?(?:([A-Z]{2})を(持つ|持たない))?(?:BP(\d+)(以上|以下)の)?(?:敵軍)?([SML])?ユニット$/,
  );
  if (!m) return null;
  const [, state, wing, feats, hasFeat, many3, , cat, hasCat, n, side, size] = m;
  const list = [...(feats ?? "").matchAll(/「([^」]+)」/g)].map((x) => x[1]!);
  return (f) =>
    (!state || !!f.held === (state === "ホールド状態の")) &&
    (!wing || !!f.wing === (wing === "持つ")) &&
    (!feats || f.features.some((x) => list.includes(x)) === (hasFeat !== "持たない")) &&
    (!many3 || f.features.length >= Number(many3)) &&
    (!cat || (f.category === cat) === (hasCat === "持つ")) &&
    (!n || (side === "以上" ? f.bp >= Number(n) : f.bp <= Number(n))) &&
    (!size || f.size === size);
}
const label = (f: Foe) => `${f.size}/BP${f.bp}/${f.category}/${f.features.join("・")}${f.wing ? "/ウイング" : ""}${f.held ? "/ホールド" : ""}`;

const units = all.filter((d) => real(d) && d.type === "unit" && !!d.text);
/** NC・RC の効果の一文は、コンビネーションの盤面が要るのでここでは見ない（※と、ナンバーのないユニットの効果だけ）。 */
const always = (d: CardDefinition): CardDefinition => (d.comboNumber === undefined || d.comboNumber === null ? d : { ...d, text: (d.text ?? "").split(/(?=※|【)/).filter((s) => s.startsWith("※")).join("") });
type Hit = { d: CardDefinition; m: RegExpMatchArray; clause: string };
const having = (list: CardDefinition[], re: RegExp): Hit[] => list.flatMap((d) => clauses(always(d)).flatMap((c) => { const m = c.match(re); return m ? [{ d, m, clause: c }] : []; }));

/** 「これは…アタックされない」（条件のないもの）を全部読んだ、x にアタックできるか。 */
const NOT_ATTACKED = /^これは([^はがば中]*ユニット)にアタックされない$/;
const CANNOT_ATTACK = /^これは([^はがば]*ユニット)にアタック(?:する[こ事]とが)?できない$/;

describe("「これは…ユニットにアタックされない」", () => {
  const hits = having(units, NOT_ATTACKED).filter((h) => reads(h.m[1]!));
  it("読み取れたカードの数（減ったら読み取りが壊れている）", () => expect(hits.length).toBeGreaterThanOrEqual(30));
  for (const { d, m, clause } of hits) {
    it(`${d.id}: ${clause}`, () => {
      const banned = reads(m[1]!)!;
      const wrong = FOES.filter((f) => { const x = k(d.id); const a = foe(f); return !f.held && canHit({ battle: [a] }, { battle: [x] }, a, x) === banned(f); });
      expect(wrong.map(label)).toEqual([]);
    });
  }
});

describe("「これは…ユニットにアタックできない」", () => {
  const hits = having(units, CANNOT_ATTACK).filter((h) => reads(h.m[1]!));
  it("読み取れたカードの数", () => expect(hits.length).toBeGreaterThanOrEqual(12));
  for (const { d, m, clause } of hits) {
    it(`${d.id}: ${clause}`, () => {
      const banned = reads(m[1]!)!;
      const wrong = FOES.filter((f) => { const x = k(d.id); const e = foe(f); return canHit({ battle: [x] }, { battle: [e] }, x, e) === banned(f); });
      expect(wrong.map(label)).toEqual([]);
    });
  }
});
/** 選択・確認を断りながら（断れなければ先頭で）最後まで進める。 */
function finish(s: GameState): GameState {
  for (let i = 0; i < 40; i++) {
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
    const a = s.pendingEffectChoice || s.pendingBattle || s.pendingRegister || s.pendingStrike || s.pendingChase || s.pendingDamagePayment
      ? legal.find((x) => /^(skip_|pass_|decline)/.test(x.type)) ?? legal[0]
      : undefined;
    if (!a) break;
    const r = applyAction(s, a);
    if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
    s = r.state!;
  }
  return s;
}
const zoneOf = (s: GameState, c: CardInstance) => (["player1", "player2"] as const).flatMap((p) => (["battle", "rush", "discard", "power", "command", "hand", "deck", "exile"] as const).filter((z) => s.players[p][z].some((x) => x.instanceId === c.instanceId)))[0];
/** 自軍ターンに a が d にアタックしたときの両者の BP と、終わった盤面。 */
function fight(me: Side, foes: Side, a: CardInstance, d: CardInstance) {
  const s = finish(attack(S(me, foes), a.instanceId, d.instanceId));
  return { s, ...lastBattleBps(s)! };
}
function attacked(me: Side, foes: Side, a: CardInstance, d: CardInstance) {
  const s = finish(attack(S(me, foes, { turn: "敵軍" }), a.instanceId, d.instanceId, "player2"));
  return { s, ...lastBattleBps(s)! };
}
const check = (title: string, re: RegExp, atLeast: number, list: CardDefinition[], body: (h: Hit) => void, skip: Record<string, string> = {}) =>
  describe(title, () => {
    const hits = having(list, re);
    it("読み取れたカードの数", () => expect(hits.length).toBeGreaterThanOrEqual(atLeast));
    for (const h of hits) if (!skip[h.d.id]) it(`${h.d.id}: ${h.clause}`, () => body(h));
  });

check("「これはアタックするとき・されるとき・バトルするとき BP+N」: そのバトルの間だけ上がり、終わったら元に戻る", /^(?:「?SP1」?)?(自軍ターン中|敵軍ターン中)?これは(?:(自軍ターン中|敵軍ターン中))?(アタックする|アタックされる|バトルする)ときBP\+(\d+)され(?:る$|る。)/, 25, units, ({ d, m }) => {
  const [, t1, t2, when, n] = m;
  const turn = t1 ?? t2;
  const x = k(d.id);
  const strong = u({ bp: 90000, size: "L" });
  const weak = u({ bp: 0 });
  const mine = when !== "アタックされる" && turn !== "敵軍ターン中" ? Number(n) : 0;
  const theirs = when !== "アタックする" && turn !== "自軍ターン中" ? Number(n) : 0;
  const base = bp(S({ battle: [x] }, { battle: [weak] }), x);
  const baseEnemyTurn = bp(S({ battle: [x] }, { battle: [strong] }, { turn: "敵軍" }), x);
  const hit = fight({ battle: [x] }, { battle: [weak] }, x, weak);
  expect(["アタックしたとき", hit.attacker - base]).toEqual(["アタックしたとき", mine]);
  expect(["バトルの後", bp(hit.s, x)]).toEqual(["バトルの後", bp(S({ battle: [x] }), x)]);
  expect(["アタックされたとき", attacked({ battle: [x] }, { battle: [strong] }, strong, x).defender - baseEnemyTurn]).toEqual(["アタックされたとき", theirs]);
});

check("「自軍コマンドをNつホールドしなければバトルエリアに出られない」", /^これは自軍コマンドを(\d)つホールドしなければバトルエリアに出られない$/, 70, units, ({ d, m }) => {
  const n = Number(m[1]);
  const x = k(d.id);
  const cmd = (ready: number) => [...many(ready, () => op()), ...many(5, () => op({}, H))];
  expect([n - 1, n].map((c) => canMove({ rush: [x], command: cmd(c) }, {}, x))).toEqual([false, true]);
});

check("「これは（自軍ターン中）バトルエリアに出られない」", /^これは(自軍ターン中)?バトルエリアに出られない$/, 25, units, ({ d }) => {
  const x = k(d.id);
  expect(canMove({ rush: [x], command: many(6, () => op()) }, {}, x)).toBe(false);
});

check("「これはラッシュしたターンにバトルエリアに出られない」", /^これはラッシュしたターンにバトルエリアに出られない$/, 14, units, ({ d }) => {
  const x = k(d.id);
  const ready = S({ rush: [x], command: many(6, () => op({ category: ["OT", "ET", "MA", "WB", "DA"] })) });
  const moves = (s: GameState) => L(s).some((a) => (a.type === "move_to_battle" && a.instanceId === x.instanceId) || (a.type === "initiate_command_payment" && a.sourceInstanceId === x.instanceId));
  expect([moves(ready), moves({ ...ready, players: { ...ready.players, player1: { ...markRushedThisTurn(ready.players.player1, x.instanceId) } } })]).toEqual([true, false]);
});

check("「これはアタックすることができない」", /^これはアタックすることができない$/, 14, units, ({ d }) => {
  const x = k(d.id);
  const e = u();
  expect(canHit({ battle: [x] }, { battle: [e] }, x, e)).toBe(false);
});

check("「敵軍ターン中、SP1以上のユニットとバトルしたとき、バトルに勝っても撃破される」", /^これは敵軍ターン中「?SP1」?以上のユニットとバトルしたときバトルに勝っても撃破される$/, 30, units, ({ d }) => {
  const x = k(d.id);
  const end = (sp: number) => { const a = u({ bp: 0, sp, category: ["MA", "ET"] }); return zoneOf(attacked({ battle: [x] }, { battle: [a] }, a, x).s, x) === "battle"; };
  expect([end(0), end(1)]).toEqual([true, false]);
  // 自軍ターンに自分からアタックしたときは撃破されない。
  const y = k(d.id);
  const e = u({ bp: 0, sp: 1 });
  if (canHit({ battle: [y] }, { battle: [e] }, y, e)) expect(["battle", "rush"]).toContain(zoneOf(fight({ battle: [y] }, { battle: [e] }, y, e).s, y));
});

check("「BPN以上のときSP1になる」", /これはBP(\d+)以上のとき「?SP1」?になる$/, 6, units, ({ d, m }) => {
  const x = k(d.id);
  const me = (n: number): Side => ({ battle: [{ ...x, bpModifier: n } as CardInstance] });
  const base = bp(S(me(0)), x);
  const need = Number(m[1]) - base;
  const at = (n: number) => { const s = S(me(n)); return [bp(s, x), spNow(s, x) >= 1]; };
  expect([at(need - 500), at(need)]).toEqual([[Number(m[1]) - 500, false], [Number(m[1]), true]]);
});

const vehicles = all.filter((d) => real(d) && d.type === "vehicle" && !!d.text);
check("ビークルの「これにライドしているユニットはBP+N」", /^これにライドしているユニットはBP\+(\d+)される$/, 18, vehicles, ({ d, m }) => {
  const x = k(d.id);
  const rider = u({ comboNumber: "RC" });
  const other = u();
  const s = S({ battle: [...on(x, rider), other] });
  expect([bp(s, rider), bp(s, other)]).toEqual([1000 + Number(m[1]), 1000]);
  // ラッシュエリアでライドしたままでも同じ。
  expect(bp(S({ rush: on(x, rider) }), rider)).toBe(1000 + Number(m[1]));
});

const FEAT_RIDE = /^特徴「([^」]+)」を持つ(自軍)?Sユニットは(自軍コマンドを1つホールドすれば)?RCを持っていなくてもこのビークルにライドできる$/;
check("ビークルの「特徴「X」を持つSユニットはRCを持っていなくてもライドできる」", FEAT_RIDE, 9, vehicles, ({ d, m }) => {
  const rides = (over: Parameters<typeof u>[0], ready: number) => {
    const x = k(d.id);
    const rider = u({ comboNumber: 3, ...over });
    const s = S({ rush: [x, rider], command: many(ready, () => op()) });
    return L(s).some((a) => JSON.stringify(a).includes(`"${rider.instanceId}"`) && JSON.stringify(a).includes(`"${x.instanceId}"`));
  };
  const has = { features: [m[1]!] };
  expect([rides(has, 1), rides({}, 1), rides({ ...has, size: "M" }, 1), rides({ comboNumber: "RC" }, 1)]).toEqual([true, false, false, true]);
  expect(["コマンドなし", rides(has, 0)]).toEqual(["コマンドなし", !m[3]]);
});

check("「敵軍ターン中、これが撃破されて捨札になったとき、自軍パワーゾーンに置いてもよい」", /^敵軍ターン中これが撃破されて捨札になったとき自軍パワーゾーンに[お置]いてもよい$/, 14, units, ({ d }) => {
  const x = k(d.id);
  const a = u({ bp: 90000 });
  const offered = (s: GameState) => { for (let i = 0; i < 20; i++) { if (s.pendingEffectChoice?.sourceCardId === d.id) return true; const l = getLegalActions(s).find((q) => /^(skip_|pass_|decline)/.test(q.type)); if (!l || zoneOf(s, x) === "battle" && !s.pendingBattle) return false; const r = applyAction(s, l); if (!r.ok) return false; s = r.state!; } return false; };
  expect(offered(attack(S({ battle: [x] }, { battle: [a] }, { turn: "敵軍" }), a.instanceId, x.instanceId, "player2"))).toBe(true);
});

check("「これが撃破されて捨札になったとき、自軍捨札から「X」を1体選び自軍ラッシュエリアに出す」", /^これが撃破されて捨札になったとき自軍捨札(?:から|に)「([^」]+)」(?:を1体|のカード(?:を|があれば)1枚)選び自軍ラッシュエリアに出す$/, 18, units, ({ d, m }) => {
  const x = k(d.id);
  const a = u({ bp: 90000 });
  const named = all.find((c) => real(c) && c.type === "unit" && c.name.normalize("NFKC").replace(/\s/g, "") === m[1]);
  if (!named) throw new Error(`「${m[1]}」のカードが無い`);
  const mate = k(named.id);
  const from = (s0: GameState) => { let s = s0; const seen: string[] = []; for (let i = 0; i < 20; i++) { if (s.pendingEffectChoice) seen.push(s.pendingEffectChoice.sourceCardId); if (s.pendingEffectChoice?.sourceCardId === d.id && s.pendingEffectChoice.validInstanceIds.includes(mate.instanceId)) break; const l = getLegalActions(s).find((q) => /^(skip_|pass_|decline)/.test(q.type)); if (!l || (zoneOf(s, x) !== "battle" && !s.pendingEffectChoice && !s.pendingBattle)) break; const r = applyAction(s, l); if (!r.ok) break; s = r.state!; } return s.pendingEffectChoice?.validInstanceIds.includes(mate.instanceId) || zoneOf(s, mate) === "rush"; };
  expect(from(attack(S({ battle: [x], discard: [mate] }, { battle: [a] }, { turn: "敵軍" }), a.instanceId, x.instanceId, "player2"))).toBe(true);
});

check("「これは毎ターン、可能ならバトルエリアに出る」", /^これは毎ターン可能ならバトルエリアに出る$/, 20, units, ({ d }) => {
  const x = k(d.id);
  const y = k(d.id);
  expect(["ラッシュエリア", must({ rush: [x], command: many(4, () => op()) }, {})]).toEqual(["ラッシュエリア", true]);
  expect(["バトルエリア", must({ battle: [y] }, {})]).toEqual(["バトルエリア", false]);
});

check("「これは敵軍ラッシュエリアのユニットにアタックできる」", /^(?:「?SP1」?)?(?:これは|このユニットは)(?:アタックするとき)?敵軍ラッシュエリアのユニットにアタックできる$/, 4, units, ({ d }) => {
  const x = k(d.id);
  const e = u();
  expect(canHit({ battle: [x] }, { rush: [e] }, x, e)).toBe(true);
});
