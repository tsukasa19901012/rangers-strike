/**
 * RS・RK・RM・プロモの「アタックされない」「アタックできない」「バトルエリアに出られない」「ストライクできない」「可能なら…」を、
 * 文面から1つずつ作った盤面で確かめる表（2026-12-23 全カード確認）。XG の表（xgRestrictions.test.ts）と同じ書き方。
 * 期待値は文面から決める。条件のない一文（「これはSユニットにアタックされない」等）は sameClauseAllCards.test.ts で全カードまとめて見る。
 */
import type { CardInstance } from "../types/game";
import { DOWN, H, L, canHit, canMove, canStrike, card, k, many, must, nc, on, op, u, v, type Side } from "./xgBoard";

const F = (...features: string[]) => ({ features });
const C = (category: string | string[]) => ({ category });
const S1 = (over = {}) => u({ sp: 1, ...over });
const L_ = (over = {}) => u({ size: "L", ...over });
const M_ = (over = {}) => u({ size: "M", ...over });
/** a（自軍）が d（敵軍バトルエリア。defenders の1体）にアタックできるか。 */
const hit = (a: CardInstance, d: CardInstance, foe: Side = {}, me: Side = {}) => canHit({ ...me, battle: [...(me.battle ?? []), a] }, { ...foe, battle: [...(foe.battle ?? []), d] }, a, d);

// ---------------------------------------------------------------- アタックされない
card("RK-006", "ライドしていない自軍Sユニットは、ライド中のユニットにアタックされない（常駐）", (x) => {
  const rider = u(); const mounted = on(v(), rider); const foot = u(); const s = u(); const m = M_(); const r = u(); const rides = on(v(), r);
  return [
    ["ライド中 → ライドしていないS", () => canHit({ battle: mounted }, { battle: [s], operation: [x] }, rider, s), false],
    ["ライドしていない → S", () => hit(foot, s, { operation: [x] }), true],
    ["ライド中 → M", () => canHit({ battle: mounted }, { battle: [m], operation: [x] }, rider, m), true],
    ["ライド中 → ライド中のS", () => canHit({ battle: mounted }, { battle: rides, operation: [x] }, rider, r), true],
  ];
});
card("RK-014", "自軍バトルエリアに「警察」がある間、「仮面ライダー」の自軍ユニットは敵軍Sユニットにアタックされない（常駐）", (x) => {
  const r = u(F("仮面ライダー")); const n = u(); const a = u(); const am = M_(); const p = () => u(F("警察"));
  return [
    ["S → 仮面ライダー", () => hit(a, r, { battle: [p()], operation: [x] }), false], ["M → 仮面ライダー", () => hit(am, r, { battle: [p()], operation: [x] }), true],
    ["S → ほかのユニット", () => hit(a, n, { battle: [p()], operation: [x] }), true], ["警察がラッシュエリア", () => hit(a, r, { rush: [p()], operation: [x] }), true],
  ];
});
card("RK-029", "これはライド中、ライドしていない敵軍Sユニットにアタックされない", (x) => {
  const a = u(); const am = M_(); const r = u();
  return [
    ["ライド中 ← ライドしていないS", () => canHit({ battle: [a] }, { battle: on(v(), x) }, a, x), false], ["ライド中 ← M", () => canHit({ battle: [am] }, { battle: on(v(), x) }, am, x), true],
    ["ライド中 ← ライド中のS", () => canHit({ battle: on(v(), r) }, { battle: on(v(), x) }, r, x), true], ["ライドしていない", () => hit(a, x), true],
  ];
});
card("RK-037", "このユニットと隣り合う「ミラーライダー」のSユニットは、敵軍ユニットにアタックされない", (x) => {
  const m = u(F("ミラーライダー")); const n = u(); const mm = M_(F("ミラーライダー")); const a = M_();
  return [["隣", () => canHit({ battle: [a] }, { battle: [m, x] }, a, m), false], ["離れている", () => canHit({ battle: [a] }, { battle: [m, u(), x] }, a, m), true], ["特徴なし", () => canHit({ battle: [a] }, { battle: [n, x] }, a, n), true], ["M", () => canHit({ battle: [a] }, { battle: [mm, x] }, a, mm), true], ["これ自身", () => canHit({ battle: [a] }, { battle: [m, x] }, a, x), true]];
});
card("RK-124", "「スネークオルフェノク」をまだ選んでいなければ、「仮面ライダー」と、ほかの「オルフェノク」は選べない", (x) => {
  const r = u(F("仮面ライダー")); const o = u(F("オルフェノク")); const n = u(); const a = u();
  return [["仮面ライダー", () => hit(a, r, { battle: [x] }), false], ["オルフェノク", () => hit(a, o, { battle: [x] }), false], ["ほかのユニット", () => hit(a, n, { battle: [x] }), true], ["これ自身", () => hit(a, x), true], ["これがラッシュエリア", () => hit(a, r, { rush: [x] }), true]];
});
for (const [id, feat] of [["RK-198", "レイヨウ型"], ["RK-255", "仮面ライダー"]] as const)
  card(id, `「${feat}」のユニットが自軍バトルエリアにあれば、敵軍Sユニットにアタックされない`, (x) => {
    const a = u(); const m = M_(); const f = () => u(F(feat));
    return [["S", () => hit(a, x, { battle: [f()] }), false], ["M", () => hit(m, x, { battle: [f()] }), true], ["いない", () => hit(a, x), true], ["ラッシュエリア", () => hit(a, x, { rush: [f()] }), true]];
  });
for (const id of ["PK-008", "RK-074"])
  card(id, "これ以外の「仮面ライダー」が自軍バトルエリアにあれば、敵軍Sユニットにアタックされない", (x) => {
    const a = u(); const m = M_();
    return [["これだけ（自分は数えない）", () => hit(a, x), true], ["ほかに1体", () => hit(a, x, { battle: [u(F("仮面ライダー"))] }), false], ["M", () => hit(m, x, { battle: [u(F("仮面ライダー"))] }), true]];
  });
for (const id of ["RK-231", "RK-263", "RK-327"])
  card(id, "ホールド状態のとき、敵軍ユニットにアタックされない", (x) => { const a = M_(); return [["リリース", () => hit(a, x), true], ["ホールド", () => hit(a, { ...x, ...H }), false]]; });
card("RK-231", "ホールド状態のとき、アタックもストライクもできない", (x) => { const e = u(); return [["リリース: アタック", () => hit(x, e), true], ["リリース: ストライク", () => canStrike({ battle: [x] }, {}, x), true], ["ホールド: アタック", () => hit({ ...x, ...H }, e), false], ["ホールド: ストライク", () => canStrike({ battle: [{ ...x, ...H }] }, {}, x), false]]; });
card("RK-300", "ライドしているユニットは「加速」を持たないSユニットにアタックされない", (x) => { const r = u(); const a = u(); const f = u(F("加速")); const m = M_(); const h = (b: CardInstance) => canHit({ battle: [b] }, { battle: on(x, r) }, b, r); return [["S", () => h(a), false], ["加速のS", () => h(f), true], ["M", () => h(m), true]]; });
card("RS-297", "自軍コマンドがすべてリリース状態なら「航空機」を持たないユニットにアタックされない", (x) => { const a = u(); const f = u(F("航空機")); return [["全部リリース", () => hit(a, x, { command: [op()] }), false], ["航空機", () => hit(f, x, { command: [op()] }), true], ["1つホールド", () => hit(a, x, { command: [op(), op({}, H)] }), true]]; });
card("RS-311", "コマンドゾーンにあるリリース状態のカードと同じカテゴリの敵軍ユニットにアタックされない", (x) => { const w = u(); const d = u(C("DA")); return [["同じカテゴリ", () => hit(w, x, { command: [op()] }), false], ["違うカテゴリ", () => hit(d, x, { command: [op()] }), true], ["ホールド状態", () => hit(w, x, { command: [op({}, H)] }), true]]; });
card("RS-401", "これが自軍バトルエリアの最後に並んでいる間、「航空機」の自軍ユニットは敵軍ユニットにアタックされない", (x) => { const f = u(F("航空機")); const n = u(); const a = M_(); const h = (d: CardInstance, line: CardInstance[]) => canHit({ battle: [a] }, { battle: line }, a, d); return [["最後にいる", () => h(f, [f, x]), false], ["これ自身も航空機", () => h(x, [f, x]), false], ["ほかのユニット", () => h(n, [n, x]), true], ["最後でない", () => h(f, [x, f]), true]]; });
card("RS-517", "コマンドゾーンのスクラム持ちと同じCNのBP2000以下の自軍Sユニットはアタックされない（常駐）", (x) => {
  const scrum = () => u({ comboNumber: 3, text: "※スクラム" }); const a = M_(); const h = (d: CardInstance, foe: Side = {}) => hit(a, d, { operation: [x], command: [scrum()], ...foe });
  const ok = u({ comboNumber: 3, bp: 2000 }); const big = u({ comboNumber: 3, bp: 2500 }); const other = u({ comboNumber: 4, bp: 1000 }); const m = M_({ comboNumber: 3 });
  return [["同じCN・BP2000", () => h(ok), false], ["BP2500", () => h(big), true], ["違うCN", () => h(other), true], ["M", () => h(m), true], ["スクラムがない", () => h(ok, { command: [u({ comboNumber: 3 })] }), true]];
});
card("RS-553", "自軍バトルエリアにこれ以外の「ゴッドサルダー」があればアタックされない", (x) => { const a = M_(); return [["1体だけ", () => hit(a, x), true], ["2体", () => hit(a, x, { battle: [k("RS-553")] }), false], ["もう1体がラッシュエリア", () => hit(a, x, { rush: [k("RS-553")] }), true]]; });
card("RS-570", "ライドしているLユニットは、必要パワーに「＋」を持たないユニットにアタックされない", (x) => { const r = L_(F("人型")); const a = M_(); const p = M_({ powerCost: "3+" }); const h = (b: CardInstance) => canHit({ battle: [b] }, { battle: on(x, r) }, b, r); return [["＋なし", () => h(a), false], ["＋あり", () => h(p), true]]; });
card("RS-578", "敵軍ターン中、これ以外の「魔法」の自軍Sユニットはアタックされない", (x) => { const g = u(F("魔法")); const n = u(); const m = M_(F("魔法")); const a = M_(); return [["魔法のS", () => hit(a, g, { battle: [x] }), false], ["魔法でない", () => hit(a, n, { battle: [x] }), true], ["魔法のM", () => hit(a, m, { battle: [x] }), true], ["これ自身", () => hit(a, x), true], ["これがラッシュエリア", () => hit(a, g, { rush: [x] }), true]]; });
card("RS-619", "ウイングを持つユニットは、「航空機」を持たないユニットにアタックされない", (x) => { const w = u({ text: "※ウイング" }); const n = u(); const a = M_(); const f = M_(F("航空機")); return [["ウイング持ち", () => hit(a, w, { rush: [x] }), false], ["航空機", () => hit(f, w, { rush: [x] }), true], ["ウイングなし", () => hit(a, n, { rush: [x] }), true], ["両軍の（相手のウイング持ちも）", () => hit(a, w, {}, { rush: [x] }), false]]; });
card("RS-488", "ライドしているSユニットはSユニットにアタックされない", (x) => { const r = u(); const a = u(); const m = M_(); const h = (b: CardInstance) => canHit({ battle: [b] }, { battle: on(x, r) }, b, r); return [["S", () => h(a), false], ["M", () => h(m), true]]; });

// ---------------------------------------------------------------- アタックできる・できない
card("RK-067", "自軍捨札に「女」のユニットカードがなければ、「男」「女」のユニットにアタックできない", (x) => { const man = u(F("男")); const n = u(); return [["ない → 男", () => hit(x, man), false], ["ない → ほか", () => hit(x, n), true], ["ある → 男", () => hit(x, man, {}, { discard: [u(F("女"))] }), true], ["敵軍捨札の女", () => hit(x, man, { discard: [u(F("女"))] }), false], ["女のオペレーション", () => hit(x, man, {}, { discard: [op(F("女"))] }), false]]; });
card("RK-217", "敵軍ラッシュエリアのレジストを持つユニットにアタックできる", (x) => { const r = u({ text: "※レジスト" }); const n = u(); return [["レジスト持ち", () => canHit({ battle: [x] }, { rush: [r] }, x, r), true], ["なし", () => canHit({ battle: [x] }, { rush: [n] }, x, n), false]]; });
card("RK-287", "「仮面ライダー」を持つユニット以外にアタックできない", (x) => { const r = u(F("仮面ライダー")); const n = u(); return [["仮面ライダー", () => hit(x, r), true], ["ほか", () => hit(x, n), false]]; });
card("RK-295", "バトルエリアの1番目に並んでいないときアタックもストライクもできない", (x) => { const e = u(); return [["1番目", () => canHit({ battle: [x, u()] }, { battle: [e] }, x, e), true], ["2番目", () => canHit({ battle: [u(), x] }, { battle: [e] }, x, e), false], ["2番目のストライク", () => canStrike({ battle: [u(), { ...x, spModifier: 1 }] }, {}, x), false]]; });
card("RK-311", "自軍ユニットの数が敵軍ユニットの数より多いときアタックできない", (x) => { const e = u(); return [["1対1", () => hit(x, e), true], ["2対1（ラッシュエリアも数える）", () => hit(x, e, {}, { rush: [u()] }), false], ["2対2", () => hit(x, e, { rush: [u()] }, { rush: [u()] }), true], ["ビークルは数えない", () => hit(x, e, {}, { rush: [v()] }), true]]; });
card("RS-154", "敵軍バトルエリアのSユニットにアタックできない。敵軍ラッシュエリアのSユニットにアタックできる", (x) => { const s = u(); const m = M_(); const r = (d: CardInstance) => canHit({ battle: [x] }, { rush: [d] }, x, d); return [["バトルエリアのS", () => hit(x, s), false], ["バトルエリアのM", () => hit(x, m), true], ["ラッシュエリアのS", () => r(s), true], ["ラッシュエリアのM", () => r(m), false]]; });
/** x が2番目に出て効果を発動したあと、d にアタックできるか。 */
const ncHit = (x: CardInstance, d: CardInstance, foe: Side) => L(nc(x, 2, {}, foe)).some((a) => a.attackerInstanceId === x.instanceId && a.defenderInstanceId === d.instanceId);
for (const id of ["RS-456", "RS-552"])
  card(id, "敵軍ラッシュエリアのユニットの数が敵軍バトルエリアより多ければ、敵軍ラッシュエリアのユニットにアタックできる（2番目）", (x) => { const r = u(); return [["1対0", () => ncHit(x, r, { rush: [r] }), true], ["1対1", () => ncHit(x, r, { rush: [r], battle: [u()] }), false], ["2対1", () => ncHit(x, r, { rush: [r, u()], battle: [u()] }), true], ["ビークルは数えない", () => ncHit(x, r, { rush: [r, v()], battle: [u()] }), false]]; });
card("RS-534", "敵軍ラッシュエリアのホールド状態のユニットにアタックできる（2番目）", (x) => { const h = u({}, H); const r = u(); return [["ホールド", () => ncHit(x, h, { rush: [h] }), true], ["リリース", () => ncHit(x, r, { rush: [r] }), false]]; });
card("RS-562", "自軍捨札のユニットカードと同じ必要パワーの数字の、敵軍ラッシュエリアのユニットにアタックできる", (x) => { const three = u({ powerCost: 3 }); const plus = u({ powerCost: "3+" }); const h = (d: CardInstance, discard: CardInstance[]) => canHit({ battle: [x], discard }, { rush: [d] }, x, d); return [["同じ数字", () => h(three, [u({ powerCost: 3 })]), true], ["3+ も数字は3", () => h(plus, [u({ powerCost: 3 })]), true], ["違う数字", () => h(three, [u({ powerCost: 2 })]), false], ["オペレーションの捨札", () => h(three, [op({ powerCost: 3 })]), false]]; });
card("RS-575", "ライドしているユニットは、敵軍ラッシュエリアのユニットにアタックできる", (x) => { const r = M_(F("人型")); const e = u(); return [["ライド中", () => canHit({ battle: on(x, r) }, { rush: [e] }, r, e), true], ["ライドしていない", () => canHit({ battle: [r], rush: [x] }, { rush: [e] }, r, e), false]]; });
card("RS-482", "「航空機」を持たないMユニットはアタックもストライクもできない（自分も相手も）", (x) => { const m = M_({ sp: 1 }); const f = M_({ sp: 1, ...F("航空機") }); const s = S1(); const e = u(); return [["自軍のM", () => hit(m, e, {}, { rush: [x] }), false], ["相手のM", () => hit(m, e, { rush: [x] }), false], ["航空機のM", () => hit(f, e, { rush: [x] }), true], ["S", () => hit(s, e, { rush: [x] }), true], ["Mのストライク", () => canStrike({ battle: [m] }, { rush: [x] }, m), false], ["航空機のMのストライク", () => canStrike({ battle: [f] }, { rush: [x] }, f), true]]; });
card("RS-603", "本来の特徴に「車両」を持つユニットはアタックもストライクもできない", (x) => { const c = S1(F("車両")); const n = S1(); const e = u(); return [["車両", () => hit(c, e, { rush: [x] }), false], ["自軍の車両も", () => hit(c, e, {}, { rush: [x] }), false], ["ストライク", () => canStrike({ battle: [c] }, { rush: [x] }, c), false], ["ほか", () => hit(n, e, { rush: [x] }), true]]; });
card("SK-003", "敵軍バトルフェイズ中、ホールド状態の敵軍コマンドがあれば、「男」の敵軍Sユニットはアタックもストライクもできない", (x) => { const m = S1(F("男")); const mm = M_({ sp: 1, ...F("男") }); const n = S1(); const e = u(); const held: Side = { command: [op({}, H)] }; const foe: Side = { battle: [x] }; return [["男のS", () => hit(m, e, foe, held), false], ["ストライク", () => canStrike({ battle: [m], ...held }, foe, m), false], ["コマンドがリリース", () => hit(m, e, foe, { command: [op()] }), true], ["SK-003 側のホールド", () => hit(m, e, { ...foe, command: [op({}, H)] }), true], ["男でない", () => hit(n, e, foe, held), true], ["男のM", () => hit(mm, e, foe, held), true]]; });

// ---------------------------------------------------------------- ストライクできない
const SP = { spModifier: 1 };
for (const id of ["PK-004", "RK-066", "RK-068", "RK-269"])
  card(id, "敵軍バトルエリアにユニットがあるとき、ストライクできない", (x) => [["いない", () => canStrike({ battle: [{ ...x, ...SP }] }, { rush: [u()] }, x), true], ["いる", () => canStrike({ battle: [{ ...x, ...SP }] }, { battle: [u()] }, x), false], ["ビークルだけ", () => canStrike({ battle: [{ ...x, ...SP }] }, { battle: [v()] }, x), true]]);
for (const id of ["PR-027", "RS-431"])
  card(id, "自軍コマンドが1つ以上あるときストライクできない", (x) => [["0（敵軍にはある）", () => canStrike({ battle: [x] }, { command: [op()] }, x), true], ["1つ（ホールド状態でも）", () => canStrike({ battle: [x], command: [op({}, H)] }, {}, x), false]]);
for (const id of ["RS-636", "RS-637", "RS-638"])
  card(id, "ホールド状態のコマンドがあるときストライクできない", (x) => [["ない", () => canStrike({ battle: [{ ...x, ...SP }], command: [op()] }, {}, x), true], ["自軍", () => canStrike({ battle: [{ ...x, ...SP }], command: [op(), op({}, H)] }, {}, x), false], ["敵軍のコマンドも（「自軍」と書かれていない）", () => canStrike({ battle: [{ ...x, ...SP }] }, { command: [op({}, H)] }, x), false]]);
card("RM-018", "自軍Sユニットがこれ以外にあれば、ストライクできない", (x) => [["これだけ（M・敵軍のSはいる）", () => canStrike({ battle: [x], rush: [M_()] }, { rush: [u()] }, x), true], ["ラッシュエリアにS", () => canStrike({ battle: [x], rush: [u()] }, {}, x), false]]);
card("RS-407", "Sユニットは、WBなら2番目、MAなら3番目、OTなら4番目、ETなら5番目、DAなら1番目でなければストライクできない", (x) => {
  const at = (cat: string, n: number, over = {}) => { const c = S1({ category: cat, ...over }); return canStrike({ battle: [...many(n - 1, () => u()), c, ...many(5 - n, () => u())] }, { rush: [x] }, c); };
  return [...(["DA", "WB", "MA", "OT", "ET"] as const).flatMap((c, i) => [[`${c} の ${i + 1}番目`, () => at(c, i + 1), true] as [string, () => boolean, boolean], [`${c} の ${(i + 1) % 5 + 1}番目`, () => at(c, (i + 1) % 5 + 1), false] as [string, () => boolean, boolean]]), ["Mユニットは関係ない", () => at("WB", 1, { size: "M" }), true]];
});

// ---------------------------------------------------------------- バトルエリアに出られない
for (const id of ["RK-140", "RK-334"])
  card(id, "必要パワーの数字が2以下のユニットはバトルエリアに出られない（両軍）", (x) => { const two = u({ powerCost: 2 }); const three = u({ powerCost: 3 }); const plus = u({ powerCost: "2+" }); return [["2", () => canMove({ rush: [two] }, { rush: [x] }, two), false], ["2+", () => canMove({ rush: [plus] }, { battle: [x] }, plus), false], ["3", () => canMove({ rush: [three] }, { rush: [x] }, three), true], ["自軍", () => canMove({ rush: [two, x] }, {}, two), false]]; });
for (const id of ["PK-002", "RK-059"])
  card(id, "敵軍ターン中、本来のナンバーが自軍バトルエリアの「ゼクトルーパー」の数と同じ敵軍Sユニットは出られない", (x) => { const two = u({ comboNumber: 2 }); const one = u({ comboNumber: 1 }); const m = M_({ comboNumber: 2 }); const foe: Side = { battle: [x, k("RK-059")], rush: [k("RK-059")] }; return [["2体で2", () => canMove({ rush: [two] }, foe, two), false], ["2体で1", () => canMove({ rush: [one] }, foe, one), true], ["M", () => canMove({ rush: [m] }, foe, m), true]]; });
card("RK-122", "自軍パワーゾーンに6枚以上カードが無ければ出られない", (x) => [["5枚", () => canMove({ rush: [x], power: many(5, () => op()) }, { power: many(6, () => op()) }, x), false], ["6枚（ウラ向きも）", () => canMove({ rush: [x], power: [...many(5, () => op()), op({}, DOWN)] }, {}, x), true]]);
card("RK-196", "レジストを持つ敵軍ユニットがなければ出られない", (x) => { const r = u({ text: "※レジスト" }); return [["ない", () => canMove({ rush: [x, r] }, { rush: [u()] }, x), false], ["敵軍ラッシュエリア", () => canMove({ rush: [x] }, { rush: [r] }, x), true]]; });
card("RM-029", "SPが空欄ではない自軍Sユニットがあれば出られない", (x) => [["SPなしのSとSPありのM", () => canMove({ rush: [x, u(), M_({ sp: 1 })] }, { battle: [S1()] }, x), true], ["SP1のS", () => canMove({ rush: [x, S1()] }, {}, x), false], ["「SP!」も空欄ではない", () => canMove({ rush: [x, S1({ sp: "special" })] }, {}, x), false]]);
card("RS-047", "BP5000以上のすべてのMユニットは出られない", (x) => { const m = M_({ bp: 5000 }); const w = M_({ bp: 4500 }); const s = u({ bp: 9000 }); return [["敵軍のM 5000", () => canMove({ rush: [m] }, { battle: [x] }, m), false], ["自軍のM 5000", () => canMove({ rush: [m], battle: [x] }, {}, m), false], ["4500", () => canMove({ rush: [w] }, { battle: [x] }, w), true], ["S", () => canMove({ rush: [s] }, { battle: [x] }, s), true], ["これがラッシュエリア", () => canMove({ rush: [m] }, { rush: [x] }, m), true]]; });
card("RS-114", "自軍Sユニットがバトルエリアになければ出られない", (x) => [["ない（ラッシュエリアのS・M・敵軍のS）", () => canMove({ rush: [x, u()], battle: [M_()] }, { battle: [u()] }, x), false], ["ある", () => canMove({ rush: [x], battle: [u()] }, {}, x), true]]);
for (const [id, from, fromId] of [["RS-146", "グランタウラス", "RS-144"], ["RS-147", "ダッシュレオン", "RS-145"]] as const)
  card(id, `「${from}」からコンビネーションしなければ出られない`, (x) => { const g = () => k(fromId); return [["直前にいる", () => canMove({ rush: [x], battle: [u(), g()] }, {}, x), true], ["間に1体", () => canMove({ rush: [x], battle: [g(), u()] }, {}, x), false], ["いない", () => canMove({ rush: [x], battle: [u()] }, {}, x), false]]; });
card("RS-419", "SユニットかLユニットからコンビネーションしなければ出られない", (x) => [["S", () => canMove({ rush: [x], battle: [u()] }, {}, x), true], ["L", () => canMove({ rush: [x], battle: [L_()] }, {}, x), true], ["M", () => canMove({ rush: [x], battle: [M_()] }, {}, x), false], ["1番目", () => canMove({ rush: [x] }, {}, x), false]]);
card("RS-290", "DAの敵軍Sユニットは出られない", (x) => { const d = u(C("DA")); const mu = u(C(["DA", "WB"])); const w = u(); const m = M_(C("DA")); return [["DAのS", () => canMove({ rush: [d] }, { battle: [x] }, d), false], ["DAを含むマルチカテゴリ", () => canMove({ rush: [mu] }, { battle: [x] }, mu), false], ["WB", () => canMove({ rush: [w] }, { battle: [x] }, w), true], ["DAのM", () => canMove({ rush: [m] }, { battle: [x] }, m), true], ["自軍のDA", () => canMove({ rush: [d], battle: [x] }, {}, d), true], ["これがラッシュエリア", () => canMove({ rush: [d] }, { rush: [x] }, d), true]]; });
card("RS-414", "「ピンク」の敵軍ユニットがあるとき出られない", (x) => [["敵軍にピンク", () => canMove({ rush: [x], command: many(3, () => op()) }, { rush: [u(F("ピンク"))] }, x), false], ["自軍にピンク", () => canMove({ rush: [x, u(F("ピンク"))], command: many(3, () => op()) }, {}, x), true]]);
card("RS-586", "自軍捨札に「戦闘員」のカードが7枚以上無ければ出られない", (x) => [["6枚", () => canMove({ rush: [x], discard: many(6, () => u(F("戦闘員"))) }, { discard: [u(F("戦闘員"))] }, x), false], ["7枚", () => canMove({ rush: [x], discard: many(7, () => u(F("戦闘員"))) }, {}, x), true]]);
for (const [id, feat] of [["RK-032", "仮面ライダー"], ["RK-220", "アンデッド"]] as const)
  card(id, `自軍ラッシュエリアの「${feat}」のユニットを1体捨札にしなければ出られない`, (x) => [["これだけ（自分は捨札にできない）", () => canMove({ rush: [x], battle: [u(F(feat))] }, {}, x), false], ["もう1体", () => canMove({ rush: [x, u(F(feat))] }, {}, x), true], ["特徴なしだけ", () => canMove({ rush: [x, u()] }, {}, x), false]]);
for (const id of ["RS-132", "RS-242", "RS-416"])
  card(id, "自軍ラッシュエリアのSユニットを1体捨札にしなければ出られない", (x) => [["Mだけ・バトルエリアのS", () => canMove({ rush: [x, M_()], battle: [u()] }, {}, x), false], ["S", () => canMove({ rush: [x, u()] }, {}, x), true]]);
for (const id of ["RK-158", "RS-165"])
  card(id, "手札からカードを2枚捨札にしなければ出られない", (x) => [["1枚", () => canMove({ rush: [x], hand: [op()] }, {}, x), false], ["2枚", () => canMove({ rush: [x], hand: [op(), op()] }, {}, x), true]]);
card("RS-235", "自軍パワーゾーンからダメージ以外のカードを2枚捨札にしなければ出られない", (x) => [["オモテ1・ウラ3", () => canMove({ rush: [x], power: [op(), ...many(3, () => op({}, DOWN))] }, {}, x), false], ["オモテ2", () => canMove({ rush: [x], power: [op(), op()] }, {}, x), true]]);
card("RK-167", "これ以外の自軍Sユニットを1体ホールドしなければ出られない", (x) => [["これだけ", () => canMove({ rush: [x] }, {}, x), false], ["リリース状態のS", () => canMove({ rush: [x, u()] }, {}, x), true], ["ホールド状態のSとM", () => canMove({ rush: [x, u({}, H), M_()] }, {}, x), false]]);
for (const id of ["RS-301", "RS-302"])
  card(id, "「Vコマンダー」の自軍ユニットがないとき、自軍コマンドゾーンの「Vコマンダー」をホールドしなければ出られない", (x) => { const c = (at = {}) => op({ name: "Vコマンダー" }, at); return [["どちらもない", () => canMove({ rush: [x], command: [op()] }, {}, x), false], ["特徴を持つ自軍ユニット", () => canMove({ rush: [x, u(F("Vコマンダー"))] }, {}, x), true], ["リリース状態のコマンド", () => canMove({ rush: [x], command: [c()] }, {}, x), true], ["ホールド状態のコマンド", () => canMove({ rush: [x], command: [c(H)] }, {}, x), false]]; });
card("RS-288", "「獣奏剣」の自軍ユニットがないとき、自軍コマンドゾーンの「獣奏剣」をホールドしなければ出られない", (x) => { const c = (at = {}) => op({ name: "獣奏剣" }, at); return [["どちらもない", () => canMove({ rush: [x], command: [op()] }, {}, x), false], ["特徴を持つ自軍ユニット", () => canMove({ rush: [x, u(F("獣奏剣"))] }, {}, x), true], ["コマンド", () => canMove({ rush: [x], command: [c()] }, {}, x), true], ["ホールド状態", () => canMove({ rush: [x], command: [c(H)] }, {}, x), false]]; });
for (const id of ["RK-028", "RK-109", "RK-264", "RK-265"])
  card(id, "自軍Sユニットがバトルエリアにあれば、ライドされていなくても出ることができる", (x) => [["いない（ラッシュエリアのS・バトルエリアのM）", () => canMove({ rush: [x, u()], battle: [M_()] }, {}, x), false], ["いる", () => canMove({ rush: [x], battle: [u()] }, {}, x), true]]);
card("RS-216", "「車両」を持つすべてのユニットは、毎ターン、可能なら出る", (x) => [["自軍の車両", () => must({ rush: [u(F("車両"))], battle: [x] }, {}), true], ["相手の RS-216 でも", () => must({ rush: [u(F("車両"))] }, { rush: [x] }), true], ["車両でない", () => must({ rush: [u()], battle: [x] }, {}), false]]);
