/**
 * RS・RK・RM・プロモの「BP±N」「SPになる」の条件を、文面から1つずつ作った盤面で確かめる表（2026-12-23 全カード確認）。
 * XG の表（xgStatConditions.test.ts）と同じ書き方で、境目（ちょうどの数・1つ足りない・敵軍・ウラ向き・ホールド・自分自身・
 * 敵軍ターン中・別のエリア）を見る。期待値は文面から決める（エンジンの値を写さない）。u() は条件に何も当てはまらない S ユニット。
 * 「これはアタックするときBP+N」のような同じ一文は sameClauseAllCards.test.ts で全カードまとめて見る。
 */
import { attack, lastBattleBps, resolveAll } from "../cardSpec/XG7-047-068.helpers";
import type { CardInstance } from "../types/game";
import { DOWN, asksOnEnter, H, S, bp, card, k, many, nc, on, op, sp, u, v, type Side } from "./xgBoard";

const E = { turn: "敵軍" } as const;
const F = (...features: string[]) => ({ features });
const C = (category: string | string[]) => ({ category });
/** 自軍ターンに a が d にアタックしたとき／敵軍ターンに a が d にアタックしたときの BP。 */
const fight = (me: Side, foe: Side, a: CardInstance, d: CardInstance) => lastBattleBps(resolveAll(attack(S(me, foe), a.instanceId, d.instanceId), ["skip"]))!;
const attacked = (me: Side, foe: Side, a: CardInstance, d: CardInstance) => lastBattleBps(resolveAll(attack(S(me, foe, E), a.instanceId, d.instanceId, "player2"), ["skip"]))!;
// ---------------------------------------------------------------- RS
for (const id of ["PR-008", "RS-079"])
  card(id, "敵軍コマンドゾーンにあるOTのコマンド1つにつきBP+1000。BP5000以上のときSP1", (x) => {
    const s = (n: number) => S({ battle: [x], command: [op(C("OT"))] }, { command: [...many(n, () => op(C("OT"))), op()], power: [op(C("OT"))] });
    return [
      ["0個（自軍コマンド・敵軍パワーのOTは数えない）", () => bp(s(0), x), 3000],
      ["1個で 4000、SPなし", () => bp(s(1), x) + sp(s(1), x), 4000],
      ["2個で 5000 と SP1", () => bp(s(2), x) + sp(s(2), x), 5001],
      ["ホールド状態のコマンドも数える", () => bp(S({ battle: [x] }, { command: [op(C("OT"), H)] }), x), 4000],
      ["マルチカテゴリも OT を持つ", () => bp(S({ battle: [x] }, { command: [op(C(["OT", "ET"]))] }), x), 4000],
    ];
  });
for (const id of ["RS-151", "SR-001"])
  card(id, "自軍バトルエリアにあるWBのMユニット1体につきBP+2000", (x) => [
    ["2体", () => bp(S({ battle: [x, u({ size: "M" }), u({ size: "M" })] }), x), 18000],
    ["WB でない M・WB の S と L・ラッシュエリア・敵軍は数えない", () => bp(S({ battle: [x, u({ size: "M", category: "ET" }), u(), u({ size: "L" })], rush: [u({ size: "M" })] }, { battle: [u({ size: "M" })] }), x), 14000],
  ]);
for (const id of ["RS-034", "RS-286"])
  card(id, "これがバトルエリアにあるとき、これ以外のWBのユニットすべてはBP+2000", (x) => {
    const a = u(); const r = u(); const e = u(); const d = u(C("DA")); const y = k(id);
    return [
      ["自軍バトルエリア", () => bp(S({ battle: [x, a] }), a), 3000],
      ["自軍ラッシュエリア", () => bp(S({ battle: [x], rush: [r] }), r), 3000],
      ["敵軍も", () => bp(S({ battle: [x] }, { battle: [e] }), e), 3000],
      ["WB でないユニット", () => bp(S({ battle: [x, d] }), d), 1000],
      ["これ自身は上がらない", () => bp(S({ battle: [x, a] }), x), 17000],
      ["これがラッシュエリアなら効かない", () => bp(S({ rush: [x], battle: [a] }), a), 1000],
      ["2体あれば互いに上がる", () => bp(S({ battle: [x, y] }), x), 19000],
    ];
  });
card("RS-037", "これが自軍ラッシュエリアにあるとき、WBの自軍Mユニットは、アタックするときBP+1000", (x) => {
  const e = u({ bp: 9000 });
  const f = (over: object, me: Side) => { const a = u(over); return fight({ ...me, battle: [...(me.battle ?? []), a] }, { battle: [e] }, a, e).attacker; };
  return [
    ["WB の M", () => f({ size: "M" }, { rush: [x] }), 2000],
    ["WB の S", () => f({}, { rush: [x] }), 1000],
    ["DA の M", () => f({ size: "M", category: "DA" }, { rush: [x] }), 1000],
    ["これがバトルエリアにあるとき", () => f({ size: "M" }, { battle: [x] }), 1000],
    ["アタックされるとき", () => { const d = u({ size: "M" }); return attacked({ rush: [x], battle: [d] }, { battle: [e] }, e, d).defender; }, 1000],
  ];
});
card("RS-045", "これが自軍ラッシュエリアにあるとき、OTの自軍Mユニットは、アタックされるときBP+1000", (x) => {
  const e = u({ bp: 9000 });
  const f = (over: object, me: Side) => { const d = u(over); return attacked({ ...me, battle: [...(me.battle ?? []), d] }, { battle: [e] }, e, d).defender; };
  return [
    ["OT の M", () => f({ size: "M", category: "OT" }, { rush: [x] }), 2000],
    ["OT の S", () => f({ category: "OT" }, { rush: [x] }), 1000],
    ["WB の M", () => f({ size: "M" }, { rush: [x] }), 1000],
    ["これがバトルエリアにあるとき", () => f({ size: "M", category: "OT" }, { battle: [x] }), 1000],
    ["アタックするとき", () => { const a = u({ size: "M", category: "OT" }); return fight({ rush: [x], battle: [a] }, { battle: [e] }, a, e).attacker; }, 1000],
  ];
});
card("RS-113", "リリース状態の自軍コマンド1つにつきBP+1000。BP10000以上のときSP1", (x) => {
  const s = (n: number) => S({ battle: [x], command: [...many(n, () => op()), op({}, H)] }, { command: [op()] });
  return [["4つ（ホールド状態・敵軍は数えない）", () => bp(s(4), x) + sp(s(4), x), 9000], ["5つで 10000 と SP1", () => bp(s(5), x) + sp(s(5), x), 10001]];
});
card("RS-147", "これが自軍ラッシュエリアにあるとき、「モアローダー」以外のMAの自軍Mユニットは、敵軍ターン中、BP+1000", (x) => {
  const m = u({ size: "M", category: "MA" }); const other = u({ size: "M" }); const s1 = u(C("MA")); const y = k("RS-147");
  return [
    ["敵軍ターン中", () => bp(S({ rush: [x], battle: [m] }, {}, E), m), 2000],
    ["自軍ターン中", () => bp(S({ rush: [x], battle: [m] }), m), 1000],
    ["MA でない M", () => bp(S({ rush: [x], battle: [other] }, {}, E), other), 1000],
    ["MA の S", () => bp(S({ rush: [x], battle: [s1] }, {}, E), s1), 1000],
    ["モアローダー", () => bp(S({ rush: [x, y] }, {}, E), y), 5000],
    ["これがバトルエリアにあるとき", () => bp(S({ battle: [x, m] }, {}, E), m), 1000],
    ["敵軍の M", () => bp(S({ rush: [x] }, { battle: [m] }, E), m), 1000],
  ];
});
card("RS-148", "自軍ターン中、これはリリース状態の自軍コマンド1つにつきBP+2000（5番目）", (x) => [
  ["2つ（ホールド状態は数えない）", () => bp(nc(x, 5, { command: [op(), op(), op({}, H)] }), x), 7000],
  ["4番目では発動しない", () => bp(nc(x, 4, { command: [op(), op()] }), x), 3000],
]);
card("RS-162", "自軍ターン中、Sユニットとバトルするとき BP+5000（3番目）", (x) => {
  const f = (size: string) => { const e = u({ size, bp: 90000 }); const s = nc(x, 3, {}, { battle: [e] }); return lastBattleBps(resolveAll(attack(s, x.instanceId, e.instanceId), ["skip"]))!.attacker; };
  return [["Sユニット", () => f("S"), 8000], ["Mユニット", () => f("M"), 3000]];
});
card("RS-342", "自軍ターン中、敵軍Sユニットとバトルするとき BP+4000（3番目）", (x) => {
  const f = (size: string) => { const e = u({ size, bp: 90000 }); const s = nc(x, 3, {}, { battle: [e] }); return lastBattleBps(resolveAll(attack(s, x.instanceId, e.instanceId), ["skip"]))!.attacker; };
  return [["Sユニット", () => f("S"), 4500], ["Mユニット", () => f("M"), 500]];
});
card("RS-179", "常駐 特徴「イエロー」を持つ自軍SユニットはBP+2000", (x) => {
  const y = u(F("イエロー")); const m = u({ ...F("イエロー"), size: "M" }); const n = u();
  return [["イエローのS", () => bp(S({ battle: [y], operation: [x] }), y), 3000], ["イエローのM", () => bp(S({ battle: [m], operation: [x] }), m), 1000], ["ほかのS", () => bp(S({ battle: [n], operation: [x] }), n), 1000], ["敵軍", () => bp(S({ operation: [x] }, { battle: [y] }), y), 1000], ["手札にあるだけ", () => bp(S({ battle: [y], hand: [x] }), y), 1000]];
});
for (const id of ["RS-017", "RS-246"])
  card(id, "すべての自軍Sユニットは、敵軍ターン中、リリース状態の自軍コマンド1つにつきBP+1000", (x) => {
    const a = u(); const r = u(); const m = u({ size: "M" });
    const me = (more: Side): Side => ({ operation: [x], command: [op(), op(), op({}, H)], ...more });
    return [
      ["敵軍ターン中", () => bp(S(me({ battle: [a] }), {}, E), a), 3000],
      ["ラッシュエリアも", () => bp(S(me({ rush: [r] }), {}, E), r), 3000],
      ["自軍ターン中", () => bp(S(me({ battle: [a] })), a), 1000],
      ["Mユニット", () => bp(S(me({ battle: [m] }), {}, E), m), 1000],
      ["敵軍のSユニット", () => bp(S(me({}), { battle: [a], command: [op()] }, E), a), 1000],
    ];
  });
card("RS-241", "特徴「メカ」を持つユニットにアタックするときBP+4000（5番目）", (x) => {
  const f = (over: object) => { const e = u({ ...over, bp: 90000 }); return lastBattleBps(resolveAll(attack(nc(x, 5, {}, { battle: [e] }), x.instanceId, e.instanceId), ["skip"]))!.attacker; };
  return [["メカ", () => f(F("メカ")), 8500], ["メカでない", () => f({}), 4500]];
});
card("RS-266", "自分と相手のコマンドゾーンにあるOT以外のコマンド1つにつきBP-1000", (x) => [
  ["自軍1・敵軍2（OTは数えない）", () => bp(S({ battle: [x], command: [op(), op(C("OT"))] }, { command: [op(), op({}, H), op(C("OT"))] }), x), 4000],
  ["OT を含むマルチカテゴリも、OT 以外のカテゴリを持つので数える（公式 Q&A grnrngr/faq-card-5 RS-266 Q1）", () => bp(S({ battle: [x], command: [op(C(["OT", "ET"]))] }), x), 6000],
]);
card("RS-280", "SP1 自軍ターン中、これはBP+2000（5番目）", (x) => [["5番目", () => { const s = nc(x, 5); return bp(s, x) + sp(s, x); }, 4001], ["4番目", () => { const s = nc(x, 4); return bp(s, x) + sp(s, x); }, 2000]]);
card("RS-281", "自軍ラッシュエリアに特徴「女」を持つユニットが2体以上あれば、このターンSP1（3番目）", (x) => [
  ["2体", () => sp(nc(x, 3, { rush: many(2, () => u(F("女"))) }), x), 1],
  ["1体（バトルエリアの女は数えない）", () => sp(nc(x, 3, { rush: [u(F("女"))], battle: [u(F("女"))] }), x), 0],
]);
card("RS-310", "自分と相手のダメージ1点につきBP+1000、BP8000以上のときSP1", (x) => {
  const s = (a: number, b: number) => S({ battle: [x], power: many(a, () => op({}, DOWN)), damage: a }, { power: many(b, () => op({}, DOWN)), damage: b });
  return [["2+3", () => bp(s(2, 3), x) + sp(s(2, 3), x), 7000], ["3+3", () => bp(s(3, 3), x) + sp(s(3, 3), x), 8001]];
});
card("RS-344", "アタックするときリリース状態の自軍コマンド1つにつきBP+1000", (x) => {
  const e = u({ bp: 90000 }); const me: Side = { battle: [x], command: [op(), op(), op({}, H)] };
  return [["アタックするとき", () => fight(me, { battle: [e] }, x, e).attacker, 9500], ["アタックされるとき", () => attacked(me, { battle: [e] }, e, x).defender, 7500], ["ふだん", () => bp(S(me), x), 7500]];
});
card("RS-364", "自軍ユニットがすべてDAなら、「ヘルサターン総統」以外の自軍SユニットはBP+3000、BP8000以上のときSP1", (x) => {
  const a = u({ ...C("DA"), bp: 5000 }); const low = u({ ...C("DA"), bp: 4500 }); const w = u(); const m = u({ ...C("DA"), size: "M" }); const y = k("RS-364"); const multi = u(C(["DA", "WB"]));
  return [
    ["DA だけ、8000 で SP1", () => { const s = S({ battle: [a], rush: [x] }); return bp(s, a) + sp(s, a); }, 8001],
    ["7500 なら SP なし", () => { const s = S({ battle: [low], rush: [x] }); return bp(s, low) + sp(s, low); }, 7500],
    ["DA でない自軍ユニットがあると効かない", () => bp(S({ battle: [a, w], rush: [x] }), a), 5000],
    ["敵軍の DA でないユニットは関係ない", () => bp(S({ battle: [a], rush: [x] }, { battle: [w] }), a), 8000],
    ["Mユニットは上がらない", () => bp(S({ battle: [m], rush: [x] }), m), 1000],
    ["ヘルサターン総統どうしは上がらない", () => bp(S({ battle: [y], rush: [x] }), y), 4000],
    ["マルチカテゴリで DA を持つユニットは DA のユニット", () => bp(S({ battle: [a, multi], rush: [x] }), a), 8000],
  ];
});
card("RS-372", "自軍ダメージ1点につきBP+1000", (x) => [["自軍2点・敵軍3点", () => bp(S({ battle: [x], power: many(2, () => op({}, DOWN)), damage: 2 }, { power: many(3, () => op({}, DOWN)), damage: 3 }), x), 3000]]);
card("RS-409", "自軍と敵軍の常駐置き場にあるカード1枚につきBP+1000、BP6000以上のときSP1", (x) => {
  const s = (a: number, b: number) => S({ battle: [x], operation: many(a, () => op()) }, { operation: many(b, () => op()) });
  return [["1枚", () => bp(s(1, 0), x) + sp(s(1, 0), x), 5000], ["自軍1・敵軍1", () => bp(s(1, 1), x) + sp(s(1, 1), x), 6001]];
});
card("RS-410", "敵軍ユニットが1体もなければSP1", (x) => [
  ["0体（ビークルはユニットではない）", () => sp(S({ battle: [x] }, { rush: [v()] }), x), 1],
  ["ラッシュエリアに1体", () => sp(S({ battle: [x] }, { rush: [u()] }), x), 0],
  ["バトルエリアに1体", () => sp(S({ battle: [x] }, { battle: [u()] }), x), 0],
]);
card("RS-415", "自軍ダメージが5点以上なら、BP+4000されSP1", (x) => {
  const s = (a: number, b: number) => S({ battle: [x], damage: a, power: many(a, () => op({}, DOWN)) }, { damage: b, power: many(b, () => op({}, DOWN)) });
  return [["4点（敵軍は6点）", () => bp(s(4, 6), x) + sp(s(4, 6), x), 4000], ["5点", () => bp(s(5, 0), x) + sp(s(5, 0), x), 8001]];
});
card("RS-421", "特徴「レッド」を持つ自軍コマンド1つにつきBP+1000", (x) => [["自軍2（ホールド状態も）・敵軍1・特徴なし1", () => bp(S({ battle: [x], command: [u(F("レッド")), u(F("レッド"), H), op()] }, { command: [u(F("レッド"))] }), x), 4000]]);
card("RS-430", "追加条件を持たないWBのすべてのSユニットは、必要パワーの数字2ごとにBP+1000、2番目に並んだときSP1", (x) => {
  const f = (cost: number | string, over: object = {}) => u({ powerCost: cost, ...over }); const five = f(5); const one = f(1); const da = f(4, C("DA")); const plus = f("4+", { rushAdditionalCondition: { conditionId: "state_gate", text: "x" } }); const m = f(4, { size: "M" });
  const at = (c: CardInstance) => bp(S({ battle: [c], rush: [x] }), c);
  return [
    ["必要パワー5（2ごと → 2回）", () => at(five), 3000], ["必要パワー1", () => at(one), 1000], ["DA", () => at(da), 1000], ["追加条件あり", () => at(plus), 1000], ["M", () => at(m), 1000],
    ["敵軍も（すべての）", () => bp(S({ rush: [x] }, { battle: [five] }), five), 3000],
    ["2番目で SP1", () => sp(S({ battle: [u(C("DA")), five], rush: [x] }), five), 1], ["1番目は SP なし", () => sp(S({ battle: [five], rush: [x] }), five), 0],
    ["これがバトルエリアにあるとき", () => bp(S({ battle: [x, five] }), five), 1000],
  ];
});
for (const [id, base] of [["RS-431", 2000], ["PR-027", 2000], ["RS-661", 3500]] as const)
  card(id, "敵軍Sユニット1体につきBP+1000", (x) => [["敵軍S 2（ラッシュエリアも）・M・ビークル、自軍S", () => bp(S({ battle: [x, u()] }, { battle: [u(), u({ size: "M" })], rush: [u(), v()] }), x), base + 2000]]);
card("RS-440", "ナンバーに「L」または「R」を持つ自軍ユニット1体につきBP+1000", (x) => [["L・R・3・敵軍のL", () => bp(S({ battle: [x, u({ comboNumber: "L" })], rush: [u({ comboNumber: "R" }), u({ comboNumber: 3 })] }, { battle: [u({ comboNumber: "L" })] }), x), 8000], ["RC は R ではない", () => bp(S({ battle: [x, u({ comboNumber: "RC" })] }), x), 6000]]);
card("RS-442", "このターン、特徴「女」を持つユニット1体につきBP+1000。BP5000以上のとき、次に並ぶ「女」の自軍SユニットはSP1（2番目）", (x) => {
  const w = () => u(F("女"));
  return [["自軍1・敵軍2", () => bp(nc(x, 2, { rush: [w()] }, { battle: [w()], rush: [w()] }), x), 5000], ["1番目では発動しない", () => bp(nc(x, 1, { rush: [w()] }), x), 2000]];
});
for (const [id, base] of [["RS-454", 500], ["RK-246", 500]] as const)
  card(id, "自軍パワーゾーンのオモテ向きのカード1枚につきBP+1000", (x) => [["オモテ3・ウラ1・敵軍2", () => bp(S({ battle: [x], power: [op(), op(), op(), op({}, DOWN)] }, { power: [op(), op()] }), x), base + 3000]]);
card("RS-471", "自軍コマンドゾーンに特徴「メカ」を持つMユニットのカードが5枚あればSP1", (x) => {
  const m = () => u({ ...F("メカ"), size: "M" });
  return [["5枚", () => sp(S({ battle: [x], command: many(5, m) }), x), 1], ["4枚＋メカのS", () => sp(S({ battle: [x], command: [...many(4, m), u(F("メカ"))] }), x), 0], ["敵軍と合わせて5枚", () => sp(S({ battle: [x], command: many(4, m) }, { command: [m()] }), x), 0]];
});
card("RS-501", "特徴「女」を持つユニット1体につきBP+1000", (x) => [["自軍ラッシュ1・敵軍1（捨札・コマンドは数えない）", () => bp(S({ rush: [x, u(F("女"))], discard: [u(F("女"))], command: [u(F("女"))] }, { battle: [u(F("女"))] }), x), 5000]]);
card("RS-527", "ライドしているユニットは「Lユニット」になり、OTを持つ敵軍コマンド1つにつきBP+1000。「バイオハンター・シルバ」ならSP1", (x) => {
  const r = u(C("DA")); const silver = k("RS-528");
  return [["敵軍OT 2・自軍OT 1", () => bp(S({ battle: on(x, r), command: [op(C("OT"))] }, { command: [op(C("OT")), op(C(["OT", "MA"])), op()] }), r), 3000], ["シルバでなければ SP なし", () => sp(S({ battle: on(x, r) }), r), 0], ["シルバは SP1", () => sp(S({ battle: on(x, silver) }), silver), 1]];
});
for (const [id, base, up] of [["RS-558", 2000, 4000], ["RS-672", 2000, 2000]] as const)
  card(id, `自分か相手のLユニットがあれば、これはLユニットになり、BP+${up}`, (x) => [
    ["なし（M・XL は L ではない）", () => bp(S({ battle: [x, u({ size: "M" })] }, { battle: [u({ size: "XL" })] }), x), base],
    ["自軍ラッシュエリアのL", () => bp(S({ battle: [x], rush: [u({ size: "L" })] }), x), base + up],
    ["敵軍のL", () => bp(S({ battle: [x] }, { battle: [u({ size: "L" })] }), x), base + up],
    ["捨札・コマンドのL", () => bp(S({ battle: [x], discard: [u({ size: "L" })], command: [u({ size: "L" })] }), x), base],
  ]);
card("RS-581", "ライドしているユニットは、敵軍ターン中、BP+1500", (x) => { const r = u(); return [["敵軍ターン中", () => bp(S({ battle: on(x, r) }, {}, E), r), 2500], ["自軍ターン中", () => bp(S({ battle: on(x, r) }), r), 1000]]; });
card("RS-584", "自軍パワーのオモテ向きと自軍コマンドにDAが1枚もなければSP1。DAを持つ敵軍ユニットがあればBP+3000", (x) => [
  ["DAなし", () => sp(S({ battle: [x], power: [op()], command: [op()] }), x), 1],
  ["ウラ向きのDAは見ない", () => sp(S({ battle: [x], power: [op(C("DA"), DOWN)] }), x), 1],
  ["パワーにDA", () => sp(S({ battle: [x], power: [op(C("DA"))] }), x), 0],
  ["コマンドにDAを含むマルチカテゴリ", () => sp(S({ battle: [x], command: [op(C(["WB", "DA"]))] }), x), 0],
  ["敵軍のDAユニット（ラッシュエリア）", () => bp(S({ battle: [x] }, { rush: [u(C("DA"))] }), x), 6500],
  ["自軍のDAユニット", () => bp(S({ battle: [x, u(C("DA"))] }), x), 3500],
]);
card("RS-612", "特徴「メカ」を持つ自軍コマンドが4つ以上あればSP1", (x) => [["3つ（敵軍に2つ）", () => sp(S({ battle: [x], command: many(3, () => u(F("メカ"))) }, { command: many(2, () => u(F("メカ"))) }), x), 0], ["4つ（ホールド状態でも）", () => sp(S({ battle: [x], command: many(4, () => u(F("メカ"), H)) }), x), 1]]);
const wing = () => u({ text: "※ウイング" });
card("RS-617", "自軍捨札にウイングを持つユニットカードが5枚以上あればSP2", (x) => [["4枚", () => sp(S({ battle: [x], discard: many(4, wing) }), x), 1], ["5枚", () => sp(S({ battle: [x], discard: many(5, wing) }), x), 2]]);
card("RS-618", "自軍捨札にあるウイングを持つユニットカード1体につきBP+1000", (x) => [["自軍2・敵軍1・ウイングなし1", () => bp(S({ battle: [x], discard: [wing(), wing(), u()] }, { discard: [wing()] }), x), 8000]]);
card("RS-645", "敵軍常駐置き場のカード1枚につきSP+1", (x) => [["敵軍2・自軍1", () => sp(S({ battle: [x], operation: [op()] }, { operation: [op(), op()] }), x), 3]]);
card("RS-655", "自軍捨札に特徴「スワット」を持つユニットカードが5枚以上あればSP2", (x) => [["4枚＋スワットのオペレーション", () => sp(S({ battle: [x], discard: [...many(4, () => u(F("スワット"))), op(F("スワット"))] }), x), 1], ["5枚", () => sp(S({ battle: [x], discard: many(5, () => u(F("スワット"))) }), x), 2]]);
card("RS-689", "このターン、ホールド状態の敵軍SユニットはBP-2500（1番目）", (x) => {
  const h = u({ bp: 5000 }, H); const r = u({ bp: 5000 }); const m = u({ bp: 5000, size: "M" }, H);
  const at = (c: CardInstance) => bp(nc(x, 1, {}, { battle: [h, r, m] }), c);
  return [["ホールド状態のS", () => at(h), 2500], ["リリース状態のS", () => at(r), 5000], ["ホールド状態のM", () => at(m), 5000]];
});

// ---------------------------------------------------------------- SR・SX・XP
card("SR-003", "自軍ターン中、自軍捨札の特徴「恐竜」を持つカード1枚につきBP+1000。BP8000以上のときSP1（4番目）", (x) => {
  const s = (n: number) => nc(x, 4, { discard: [...many(n, () => u(F("恐竜"))), u()] }, { discard: [u(F("恐竜"))] });
  return [["3枚", () => bp(s(3), x) + sp(s(3), x), 7000], ["4枚", () => bp(s(4), x) + sp(s(4), x), 8001]];
});
card("SR-008", "自軍コマンドゾーンの特徴: グリーンならBP7000、ピンクならSP1", (x) => [
  ["どちらもなし", () => { const s = S({ battle: [x], command: [u(F("ブラック"))] }); return bp(s, x) + sp(s, x); }, 4000],
  ["グリーン", () => bp(S({ battle: [x], command: [u(F("グリーン"), H)] }), x), 7000],
  ["ピンク", () => sp(S({ battle: [x], command: [u(F("ピンク"))] }), x), 1],
  ["敵軍コマンド", () => { const s = S({ battle: [x] }, { command: [u(F("グリーン", "ピンク"))] }); return bp(s, x) + sp(s, x); }, 4000],
]);
card("SX-005", "自軍コマンドゾーンのカテゴリ: ETがあればBP+3000、DAがあればSP1", (x) => [
  ["WB だけ", () => { const s = S({ battle: [x], command: [op()] }); return bp(s, x) + sp(s, x); }, 4000],
  ["ET 2枚でも1回分", () => bp(S({ battle: [x], command: [op(C("ET")), op(C("ET"))] }), x), 7000],
  ["DA", () => sp(S({ battle: [x], command: [op(C("DA"))] }), x), 1],
]);
card("XP-029", "ホールド状態のコマンド1つにつきBP+1000", (x) => [["自軍2・敵軍1（自軍の、とは書かれていない）", () => bp(S({ battle: [x], command: [op({}, H), op({}, H), op()] }, { command: [op({}, H)] }), x), 6000]]);
card("XP-030", "ホールド状態なら、アタックするときBP+2000", (x) => {
  const e = u({ bp: 90000 });
  return [["リリース状態", () => fight({ battle: [x] }, { battle: [e] }, x, e).attacker, 4000], ["ふだんは上がらない", () => bp(S({ battle: [{ ...x, ...H }] }), x), 4000]];
});
card("XP-032", "自軍パワーの数5につきBP+2000", (x) => [["4", () => bp(S({ battle: [x], power: many(4, () => op()) }), x), 7000], ["5", () => bp(S({ battle: [x], power: many(5, () => op()) }), x), 9000], ["10", () => bp(S({ battle: [x], power: many(10, () => op()) }), x), 11000]]);

// ---------------------------------------------------------------- RK・RM
for (const id of ["RK-027", "RK-105", "XG1-058"])
  card(id, "これはライド中、BP+1000", (x) => { const base = () => bp(S({ battle: [x] }), x); return [["ライド中", () => { const w = v({ category: "WB" }); return bp(S({ battle: on(w, x) }), x) - base(); }, 1000]]; });
card("RK-034", "このユニットと隣り合う特徴「ミラーライダー」を持つSユニットは、バトルするときBP+2000", (x) => {
  const m = u(F("ミラーライダー")); const n = u(); const mm = u({ ...F("ミラーライダー"), size: "M" }); const e = u({ bp: 90000 });
  return [["隣", () => fight({ battle: [m, x] }, { battle: [e] }, m, e).attacker, 3000], ["1つ離れている", () => fight({ battle: [m, u(), x] }, { battle: [e] }, m, e).attacker, 1000], ["特徴なし", () => fight({ battle: [n, x] }, { battle: [e] }, n, e).attacker, 1000], ["M", () => fight({ battle: [mm, x] }, { battle: [e] }, mm, e).attacker, 1000], ["敵軍ターン中にアタックされたとき", () => attacked({ battle: [m, x] }, { battle: [e] }, e, m).defender, 3000]];
});
card("RK-046", "これが自軍バトルエリアにある間、敵軍バトルエリアのすべてのSユニットはBP-500", (x) => {
  const e = u({ bp: 3000 }); const m = u({ bp: 3000, size: "M" });
  return [["敵軍バトルエリアのS", () => bp(S({ battle: [x] }, { battle: [e] }), e), 2500], ["敵軍ラッシュエリアのS", () => bp(S({ battle: [x] }, { rush: [e] }), e), 3000], ["M", () => bp(S({ battle: [x] }, { battle: [m] }), m), 3000], ["これがラッシュエリア", () => bp(S({ rush: [x] }, { battle: [e] }), e), 3000]];
});
card("RK-052", "敵軍バトルエリアに特徴「メカ」を持つユニットがなければ、これはBP4000以上のSユニットとバトルするとき、BP+5000", (x) => {
  const e = (n: number, over: object = {}) => u({ bp: n, ...over });
  const f = (d: CardInstance, more: Side = {}) => fight({ battle: [x] }, { ...more, battle: [d, ...(more.battle ?? [])] }, x, d).attacker;
  return [["BP4000 の S", () => f(e(4000)), 5500], ["BP3500 の S", () => f(e(3500)), 500], ["BP4000 の M", () => f(e(4000, { size: "M" })), 500], ["バトルエリアにメカ", () => f(e(4000), { battle: [u(F("メカ"))] }), 500], ["ラッシュエリアのメカは関係ない", () => f(e(4000), { rush: [u(F("メカ"))] }), 5500], ["アタックされたときも", () => { const a = e(9000); return attacked({ battle: [x] }, { battle: [a] }, a, x).defender; }, 5500]];
});
card("RK-099", "これが自軍エリアにある間、特徴「怪人」を持つ自軍ユニットはBP+1000", (x) => { const a = u(F("怪人")); const m = u({ ...F("怪人"), size: "M" }); return [["S", () => bp(S({ battle: [a], rush: [x] }), a), 2000], ["M も", () => bp(S({ battle: [m, x] }), m), 2000], ["敵軍", () => bp(S({ rush: [x] }, { battle: [a] }), a), 1000]]; });
card("RK-107", "ライドしているユニットは、敵軍ターン中、リリース状態の自軍コマンド1つにつきBP+1000", (x) => { const r = u(); const me: Side = { battle: on(x, r), command: [op(), op(), op({}, H)] }; return [["敵軍ターン中", () => bp(S(me, {}, E), r), 3000], ["自軍ターン中", () => bp(S(me), r), 1000]]; });
card("RK-117", "ホールド状態の敵軍ユニット1体につきBP+1000", (x) => [["バトル1・ラッシュ1・リリース1・自軍ホールド1", () => bp(S({ battle: [x, u({}, H)] }, { battle: [u({}, H), u()], rush: [u({ size: "L" }, H)] }), x), 3000], ["ホールド状態のコマンドは数えない", () => bp(S({ battle: [x] }, { command: [op({}, H)] }), x), 1000]]);
card("RK-127", "相手の手札1枚につきBP+2000", (x) => [["相手3・自分2", () => bp(S({ battle: [x], hand: [op(), op()] }, { hand: [op(), op(), op()] }), x), 7000]]);
card("RK-152", "自軍パワーゾーンのオモテ向きの、特徴「イマジン」を持つユニットカード1枚につきBP+1000、BP3000以上ならSP1/4", (x) => {
  const i = (at = {}) => u(F("イマジン"), at); const s = (n: number) => S({ battle: [u(), u(), u(), x], power: [...many(n, () => i()), i(DOWN), op(F("イマジン"))] });
  return [["2枚（ウラ向き・オペレーションは数えない）", () => bp(s(2), x) + sp(s(2), x), 2500], ["3枚で 3500、4番目なら SP1", () => bp(s(3), x) + sp(s(3), x), 3501]];
});
card("RK-161", "「ショッカーライダー」だけでコンビネーションしてバトルエリアの6番目に並んだときSP1", (x) => {
  const r = () => k("RK-161");
  return [["6番目", () => sp(S({ battle: [...many(5, r), x] }), x), 1], ["5番目", () => sp(S({ battle: [...many(4, r), x] }), x), 0], ["1体ほかのユニット", () => sp(S({ battle: [u(), ...many(4, r), x] }), x), 0]];
});
card("RK-184", "ホールド状態の時SP1", (x) => [["リリース", () => sp(S({ battle: [x] }), x), 0], ["ホールド", () => sp(S({ battle: [{ ...x, ...H }] }), x), 1]]);
card("RK-282", "自軍ラッシュエリアに「ボルキャンサー」があればSP1/2", (x) => [["2番目", () => sp(S({ battle: [u(), x], rush: [k("RK-283")] }), x), 1], ["3番目", () => sp(S({ battle: [u(), u(), x], rush: [k("RK-283")] }), x), 0], ["捨札のボルキャンサー", () => sp(S({ battle: [u(), x], discard: [k("RK-283")] }), x), 0]]);
card("RK-292", "自軍捨札の「クロコダイルオルフェノク格闘態」1枚につきBP+3000。BP5000以上のときSP1", (x) => { const s = (n: number) => S({ battle: [x], discard: many(n, () => k("RK-292")) }, { discard: [k("RK-292")] }); return [["1枚", () => bp(s(1), x) + sp(s(1), x), 3500], ["2枚", () => bp(s(2), x) + sp(s(2), x), 6501]]; });
card("RK-295", "自軍パワーが敵軍より1枚多いごとにBP+1000、BP5000以上のときSP1（1番目）", (x) => {
  const s = (a: number, b: number) => nc(x, 1, { power: [...many(a - 1, () => op()), op({}, DOWN)] }, { power: many(b, () => op()) });
  return [["4対2（ウラ向きも枚数に入る）", () => bp(s(4, 2), x) + sp(s(4, 2), x), 4000], ["5対2", () => bp(s(5, 2), x) + sp(s(5, 2), x), 5001], ["2対4（減りはしない）", () => bp(s(2, 4), x), 2000]];
});
card("RK-325", "ライドしているユニットは「仮面ライダーイクサBM」ならSP1", (x) => { const i = u({ name: "仮面ライダーイクサBM" }); const r = u(); return [["ほかのユニット", () => sp(S({ battle: on(x, r) }), r), 0], ["イクサBM", () => sp(S({ battle: on(x, i) }), i), 1]]; });
card("RK-329", "敵軍ユニットがSユニットだけなら、SP1", (x) => [["S だけ", () => sp(S({ battle: [x] }, { battle: [u()], rush: [u()] }), x), 1], ["ラッシュエリアに M", () => sp(S({ battle: [x] }, { battle: [u()], rush: [u({ size: "M" })] }), x), 0]]);
card("RK-332", "特徴「ドラゴン」を持つ自軍ユニット1体につきBP+1000", (x) => [["自軍2（ラッシュエリアも）・敵軍1", () => bp(S({ battle: [x, u(F("ドラゴン"))], rush: [u({ ...F("ドラゴン"), size: "L" })] }, { battle: [u(F("ドラゴン"))] }), x), 5000]]);
card("RK-334", "自軍ラッシュエリアに「モモタロス」「ウラタロス」「キンタロス」「リュウタロス」があればSP2（1番目）", (x) => {
  const four = ["モモタロス", "ウラタロス", "キンタロス", "リュウタロス"].map((name) => u({ name }));
  return [["4体そろう", () => sp(nc(x, 1, { rush: four }), x), 2], ["3体", () => sp(nc(x, 1, { rush: four.slice(1) }), x), 0]];
});
card("RM-033", "バトルするとき、相手のユニットの必要パワーの数字と同じ数字を持つ自軍コマンド1つにつきBP+2000", (x) => {
  const e = u({ bp: 90000, powerCost: 3 }); const plus = u({ bp: 90000, powerCost: "3+" }); const me: Side = { battle: [x], command: [op({ powerCost: 3 }), op({ powerCost: "3+" }, H), op({ powerCost: 2 })] };
  return [["アタックするとき（3 と 3+）", () => fight(me, { battle: [e] }, x, e).attacker, 7000], ["相手が 3+", () => fight(me, { battle: [plus] }, x, plus).attacker, 7000], ["アタックされるとき", () => attacked(me, { battle: [e] }, e, x).defender, 7000]];
});
card("RM-051", "自軍エリアに「ビートルーダー」があればSP1、「スタッガータンク」があればBP+3000", (x) => [
  ["なし", () => { const s = S({ battle: [x] }); return bp(s, x) + sp(s, x); }, 6000],
  ["ビートルーダー", () => sp(S({ battle: [x], rush: [v({ name: "ビートルーダー" })] }), x), 1],
  ["スタッガータンク2枚でも1回分", () => bp(S({ battle: [x], rush: [v({ name: "スタッガータンク" }), v({ name: "スタッガータンク" })] }), x), 9000],
  ["敵軍エリア", () => { const s = S({ battle: [x] }, { rush: [v({ name: "ビートルーダー" }), v({ name: "スタッガータンク" })] }); return bp(s, x) + sp(s, x); }, 6000],
]);

// ---------------------------------------------------------------- 「ユニットの数」はビークルを数えない（バトルエリアに出たときの条件）
card("RK-329", "敵軍ユニットがSユニットだけなら「SP1」になる（ビークルはユニットではない）", (x) => [["Sユニットとビークル", () => sp(S({ battle: [x] }, { rush: [u(), v(), v({ size: "M" })] }), x), 1], ["Mユニットがいる", () => sp(S({ battle: [x] }, { rush: [u(), u({ size: "M" })] }), x), 0]]);
card("XG2-024", "敵軍バトルエリアのユニットが1体だけなら", (x) => {
  const asks = (foe: Side) => () => asksOnEnter(x, 1, foe);
  const r = u();
  return [["1体", asks({ battle: [u()] }), true], ["ライド中の1体（ビークルは数えない）", asks({ battle: on(v(), r) }), true], ["2体", asks({ battle: [u(), u()] }), false], ["ラッシュエリアは数えない", asks({ battle: [u()], rush: [u()] }), true]];
});
card("RS-624", "敵軍バトルエリアのユニットが4体なら", (x) => {
  const asks = (foe: Side) => () => asksOnEnter(x, 1, foe);
  const r = u();
  return [["4体", asks({ battle: many(4, () => u()) }), true], ["3体", asks({ battle: many(3, () => u()) }), false], ["ユニット4体とビークル1台", asks({ battle: [...many(3, () => u()), ...on(v(), r)] }), true], ["ユニット3体とビークル1台", asks({ battle: [...many(2, () => u()), ...on(v(), r)] }), false]];
});
