/**
 * XG の「BP±N」「SPになる」の条件を、文面から1つずつ作った盤面で確かめる表（2026-12-23 全カード確認）。
 *
 * カードごとのテストは「条件を満たせば上がる・満たさなければ上がらない」を1組ずつ見ていて、
 * 自軍／敵軍・エリア・サイズ・ウラ向き・自分自身を数えるか・敵軍ターン中 等の境目を見ていないものがあった。
 * 期待値は文面から決める（エンジンの値を写さない）。u() は条件に何も当てはまらない S ユニット。
 */
import { describe, expect, it } from "vitest";
import { attack, bpOf, lastBattleBps, resolveAll, spOf } from "../cardSpec/XG7-047-068.helpers";
import type { CardInstance, GameState } from "../types/game";
import { DOWN, H, S, bp, card, k, many, on, op, sp, u, v, type Side } from "./xgBoard";

/** 自軍ターンに a が d にアタックしたときの、アタックした側・された側の BP。 */
function fight(me: Side, foe: Side, a: CardInstance, d: CardInstance): { attacker: number; defender: number } {
  const r = lastBattleBps(resolveAll(attack(S(me, foe), a.instanceId, d.instanceId), ["skip"]));
  if (!r) throw new Error("バトルが記録されていない");
  return r;
}
/** 敵軍ターンに a が d にアタックしたとき。 */
function attacked(me: Side, foe: Side, a: CardInstance, d: CardInstance): { attacker: number; defender: number } {
  const r = lastBattleBps(resolveAll(attack(S(me, foe, { turn: "敵軍" }), a.instanceId, d.instanceId, "player2"), ["skip"]));
  if (!r) throw new Error("バトルが記録されていない");
  return r;
}

const TWO = ["OT", "ET"];
const big = (over: Over = {}) => u({ bp: 20000, ...over });

card("XG1-011", "自軍ゾーンか敵軍ゾーンに、OTを持つカードがオモテ向きであれば、これは「SP1」になる", (x) => [
  ["どこにも無い", () => sp(S({ battle: [x], power: [op()], command: [op()] }, { power: [op()] }), x), 0],
  ["自軍パワー", () => sp(S({ battle: [x], power: [op({ category: "OT" })] }), x), 1],
  ["自軍コマンド", () => sp(S({ battle: [x], command: [op({ category: "OT" })] }), x), 1],
  ["敵軍パワー", () => sp(S({ battle: [x] }, { power: [op({ category: "OT" })] }), x), 1],
  ["敵軍コマンド（ホールド状態）", () => sp(S({ battle: [x] }, { command: [op({ category: "OT" }, H)] }), x), 1],
  ["OT を含む2カテゴリ", () => sp(S({ battle: [x], power: [u({ category: TWO })] }), x), 1],
  ["ウラ向き", () => sp(S({ battle: [x], power: [op({ category: "OT" }, DOWN)] }), x), 0],
  ["捨札・場のユニットはゾーンではない", () => sp(S({ battle: [x, u({ category: "OT" })], discard: [op({ category: "OT" })] }), x), 0],
]);
card("XG1-012", "これは自軍コマンドがすべてリリース状態なら「SP1」になる", (x) => [
  ["全部リリース", () => sp(S({ battle: [x], command: [op(), op()] }), x), 1],
  ["1つホールド", () => sp(S({ battle: [x], command: [op(), op({}, H)] }), x), 0],
  ["敵軍コマンドは見ない", () => sp(S({ battle: [x], command: [op()] }, { command: [op({}, H)] }), x), 1],
]);
for (const [id, base, up] of [["XG1-017", 3000, 3000], ["XG1-060", 4500, 2000], ["XG1-073", 2000, 3000], ["XG2-064", 1000, 3000], ["XG3-061", 0, 2000], ["XG3-063", 0, 3000], ["XG3-065", 0, 3000]] as const)
  card(id, `これはアタックされるときBP+${up}される`, (x) => {
    const e = u({ bp: 1000 });
    const printed = base || bp(S({ battle: [x] }), x);
    return [
      ["アタックされる", () => attacked({ battle: [x] }, { battle: [e] }, e, x).defender - printed, up],
      ["アタックするとき", () => fight({ battle: [x] }, { battle: [e] }, x, e).attacker - printed, 0],
      ["ふだん", () => bp(S({ battle: [x] }), x) - printed, 0],
    ];
  });
card("XG1-020", "カテゴリを2つ以上持つ自軍コマンド1つにつきBP+1000。BP10000以上の時SP1", (x) => [
  ["2つ（1カテゴリは数えない）", () => bp(S({ battle: [x], command: [op({ category: TWO }), op({ category: TWO }, H), op()] }), x), 10000],
  ["敵軍コマンド", () => bp(S({ battle: [x] }, { command: [op({ category: TWO })] }), x), 8000],
  ["10000 で SP1", () => sp(S({ battle: [x], command: [op({ category: TWO }), op({ category: TWO })] }), x), 1],
  ["9000 で SP なし", () => sp(S({ battle: [x], command: [op({ category: TWO })] }), x), 0],
]);
card("XG1-026", "自軍ダメージが3点以下なら「SP1」", (x) => [
  ["3点", () => sp(S({ battle: [x], damage: 3, power: many(3, () => op({}, DOWN)) }), x), 1],
  ["4点", () => sp(S({ battle: [x], damage: 4, power: many(4, () => op({}, DOWN)) }), x), 0],
  ["敵軍ダメージは見ない", () => sp(S({ battle: [x] }, { damage: 4, power: many(4, () => op({}, DOWN)) }), x), 1],
]);
card("XG1-058", "これはライド中、BP+1000される", (x) => [
  ["ライド中", () => bp(S({ battle: on(v(), x) }), x), 3500],
  ["ライドしていない", () => bp(S({ battle: [v(), x] }), x), 2500],
]);
card("XG1-086", "これはBP5000以上のとき「SP1」になる（印刷は SP1/4）", (x) => [
  ["3000・1番目", () => sp(S({ battle: [x] }), x), 0],
  ["5000", () => sp(S({ battle: [{ ...x, bpModifier: 2000 }] }), x), 1],
  ["4500", () => sp(S({ battle: [{ ...x, bpModifier: 1500 }] }), x), 0],
]);
card("XG2-004", "カテゴリを2つ以上持つ自軍コマンドが2つ以上あれば「SP2」", (x) => [
  ["2つ", () => sp(S({ battle: [x], command: [op({ category: TWO }), u({ category: TWO }, H)] }), x), 2],
  ["1つ", () => sp(S({ battle: [x], command: [op({ category: TWO }), op()] }), x), 1],
  ["敵軍コマンド", () => sp(S({ battle: [x] }, { command: [op({ category: TWO }), op({ category: TWO })] }), x), 1],
]);
card("XG2-007", "カテゴリを2つ以上持つ自軍Mユニットは、アタックされるとき、カテゴリを2つ以上持つ自軍コマンド1つにつきBP+3000", (x) => {
  const m = u({ size: "M", category: TWO, bp: 1000 }), one = u({ size: "M", bp: 1000 }), s = u({ category: TWO, bp: 1000 }), e = big();
  const cmd = () => [op({ category: TWO }), op({ category: TWO }), op()];
  return [
    ["ほかの2カテゴリのM", () => attacked({ rush: [x], battle: [m], command: cmd() }, { battle: [e] }, e, m).defender, 7000],
    ["これ自身（2カテゴリのM）", () => attacked({ battle: [x], command: cmd() }, { battle: [e] }, e, x).defender, 10000],
    ["1カテゴリのM", () => attacked({ rush: [x], battle: [one], command: cmd() }, { battle: [e] }, e, one).defender, 1000],
    ["2カテゴリのS", () => attacked({ rush: [x], battle: [s], command: cmd() }, { battle: [e] }, e, s).defender, 1000],
    ["アタックするとき", () => fight({ rush: [x], battle: [m], command: cmd() }, { battle: [e] }, m, e).attacker, 1000],
  ];
});
card("XG2-029", "下に重なっているウラ向きのカード1枚につきBP+500、BP8000以上でLユニット・SP1", (x) => {
  const under = (c: number) => ({ ...x, stackedCards: many(c, () => op({}, DOWN)) });
  return [
    ["1枚", () => bp(S({ battle: [under(1)] }), x), 7000],
    ["3枚で SP1", () => sp(S({ battle: [under(3)] }), x), 1],
    ["2枚で SP なし", () => sp(S({ battle: [under(2)] }), x), 0],
  ];
});
card("XG2-031", "これが自軍エリアにある間、特徴「警察」を持つユニットはBP+1000される", (x) => {
  const p = u({ features: ["警察"] }), plain = u();
  return [
    ["自軍の警察", () => bp(S({ rush: [x], battle: [p] }), p), 2000],
    ["敵軍の警察（自軍の指定がない）", () => bp(S({ rush: [x] }, { battle: [p] }), p), 2000],
    ["Lの警察", () => { const l = u({ features: ["警察"], size: "L" }); return bp(S({ rush: [x, l] }), l); }, 2000],
    ["警察でない", () => bp(S({ rush: [x, plain] }), plain), 1000],
    ["これ自身（警察を持たない）", () => bp(S({ rush: [x] }), x), 6000],
    ["これがコマンドゾーンにある", () => bp(S({ command: [x], rush: [p] }), p), 1000],
    ["2体で重複", () => bp(S({ rush: [x, k("XG2-031"), p] }), p), 3000],
  ];
});
card("XG2-046", "自軍ターン中、これはBP+5000される", (x) => [["自軍ターン", () => bp(S({ rush: [x] }), x), 8000], ["敵軍ターン", () => bp(S({ battle: [x] }, {}, { turn: "敵軍" }), x), 3000]]);
card("XG2-058", "これと同じ特徴を1つ以上持つ、これ以外の自軍バトルエリアのユニット1体につきBP+1000。捨札にある間、自軍「仮面ライダーレンゲル」はBP+1000（重複しない）", (x) => {
  const same = () => u({ features: ["獣", "赤"] });
  const r1 = k("RK-128"), r2 = k("XG2-059");
  const at = (r: CardInstance, me: Side) => bp(S({ rush: [r], ...me }), r) - bp(S({ rush: [r] }), r);
  return [
    ["バトルエリアに2体", () => bp(S({ battle: [x, same(), u({ features: ["アンデッド"] }), u()] }), x), 4500],
    ["ラッシュエリア・敵軍は数えない", () => bp(S({ battle: [x], rush: [same()] }, { battle: [same()] }), x), 2500],
    ["2つ同じでも1体は1体", () => bp(S({ battle: [x, u({ features: ["アンデッド", "獣"] })] }), x), 3500],
    ["捨札から RK-128", () => at(r1, { discard: [x] }), 1000],
    ["捨札から XG2-059", () => at(r2, { discard: [x] }), 1000],
    ["2枚あっても重複しない", () => at(r1, { discard: [x, k("XG2-058")] }), 1000],
    ["敵軍の捨札", () => bp(S({ rush: [r1] }, { discard: [x] }), r1) - bp(S({ rush: [r1] }), r1), 0],
  ];
});
card("XG2-067", "下にオモテ向きの「リュウタロス」のカードが重なっている間「SP1」（印刷は SP1/4）", (x) => [
  ...["RK-145", "RK-308", "XG2-068"].map((id): Case => [`${id}`, () => sp(S({ battle: [{ ...x, stackedCards: [k(id)] }] }), x), 1]),
  ["ウラ向き", () => sp(S({ battle: [{ ...x, stackedCards: [k("RK-145", DOWN)] }] }), x), 0],
  ["ほかのカード", () => sp(S({ battle: [{ ...x, stackedCards: [u()] }] }), x), 0],
]);
for (const [id, up, rider] of [["XG2-072", 1500, {}], ["XG4-009", 1000, {}], ["XG4-049", 500, {}], ["XG4-103", 500, {}], ["XG5-080", 500, {}], ["XG6-061", 1000, {}], ["XG4-048", 500, { features: ["戦闘員"] }], ["XG4-056", 1500, { features: ["サバイブ"] }]] as const)
  card(id, `これにライドしているユニットはBP+${up}される`, (x) => {
    const r = u(rider), near = u(rider);
    const plain = u();
    return [
      ["ライドしているユニット", () => bp(S({ battle: [...on(x, r), near] }), r), 1000 + up],
      ["隣のユニット", () => bp(S({ battle: [...on(x, r), near] }), near), 1000],
      ...(Object.keys(rider).length ? [["特徴を持たないユニット", () => bp(S({ battle: on(x, plain) }), plain), 1000] as Case] : []),
    ];
  });
for (const [id, up] of [["XG4-066", 1500], ["XG4-090", 2000]] as const)
  card(id, `これにライドしているユニットは、アタックするときBP+${up}される`, (x) => {
    const r = u({ comboNumber: "RC" }), e = big();
    return [
      ["アタックするとき", () => fight({ battle: on(x, r) }, { battle: [e] }, r, e).attacker, 1000 + up],
      ["アタックされるとき", () => attacked({ battle: on(x, r) }, { battle: [e] }, e, r).defender, 1000],
      ["ライドしていない", () => fight({ battle: [x, r] }, { battle: [e] }, r, e).attacker, 1000],
    ];
  });
card("XG2-083", "特徴「宇宙刑事」を持つ自軍ユニットは、アタックされるときBP+1000", (x) => {
  const c = u({ features: ["宇宙刑事"] }), plain = u(), e = big();
  return [
    ["ほかの宇宙刑事", () => attacked({ rush: [x], battle: [c] }, { battle: [e] }, e, c).defender, 2000],
    ["これ自身", () => attacked({ battle: [x] }, { battle: [e] }, e, x).defender, 5000],
    ["宇宙刑事でない", () => attacked({ rush: [x], battle: [plain] }, { battle: [e] }, e, plain).defender, 1000],
    ["アタックするとき", () => fight({ rush: [x], battle: [c] }, { battle: [e] }, c, e).attacker, 1000],
    ["敵軍の宇宙刑事", () => fight({ rush: [x], battle: [e] }, { battle: [c] }, e, c).defender, 1000],
  ];
});
card("XG3-003", "自分か相手のLユニットがあれば、これはLユニットになり、BP+3000", (x) => [
  ["自軍L", () => bp(S({ rush: [x, u({ size: "L" })] }), x), 8000],
  ["敵軍L", () => bp(S({ rush: [x] }, { battle: [u({ size: "L" })] }), x), 8000],
  ["Mだけ", () => bp(S({ rush: [x, u({ size: "M" })] }), x), 5000],
  ["XL は L ではない", () => bp(S({ rush: [x, u({ size: "XL" })] }), x), 5000],
  ["ゾーンのL", () => bp(S({ rush: [x], command: [u({ size: "L" })] }), x), 5000],
]);
card("XG3-007", "ホールド状態の間、BP-2000される", (x) => [["ホールド", () => bp(S({ rush: [{ ...x, ...H }] }), x), 2000], ["リリース", () => bp(S({ rush: [x] }), x), 4000]]);
card("XG3-011", "本来のカテゴリにDAを持つ敵軍ユニットがあれば「SP1」、本来の特徴に「獣」を持つ敵軍ユニットがあればBP+2000（印刷は SP1/4）", (x) => [
  ["敵軍DA", () => sp(S({ battle: [x] }, { rush: [u({ category: ["WB", "DA"] })] }), x), 1],
  ["自軍DA", () => sp(S({ battle: [x, u({ category: "DA" })] }), x), 0],
  ["敵軍コマンドのDA", () => sp(S({ battle: [x] }, { command: [u({ category: "DA" })] }), x), 0],
  ["敵軍の獣2体でも+2000", () => bp(S({ battle: [x] }, { rush: [u({ features: ["獣"] }), u({ features: ["獣"] })] }), x), 4000],
  ["自軍の獣", () => bp(S({ battle: [x, u({ features: ["獣"] })] }), x), 2000],
  ["DA のビークルはユニットではない", () => sp(S({ battle: [x] }, { rush: [v({ category: "DA" })] }), x), 0],
]);
for (const [id, partner, base] of [["XG3-013", "XG3-015", 0], ["XG3-015", "XG3-013", 0]] as const)
  card(id, "自軍の相方があればBP+3000される", (x) => {
    const printed = bp(S({ rush: [x] }), x);
    return [
      ["相方がラッシュエリア", () => bp(S({ rush: [x, k(partner)] }), x) - printed + base, 3000],
      ["2体いても+3000", () => bp(S({ rush: [x, k(partner), k(partner)] }), x) - printed, 3000],
      ["敵軍の相方", () => bp(S({ rush: [x] }, { rush: [k(partner)] }), x) - printed, 0],
      ["コマンドゾーンの相方", () => bp(S({ rush: [x], command: [k(partner)] }), x) - printed, 0],
    ];
  });
card("XG3-023", "自軍バトルエリアのユニットがこのユニット1体だけなら、自軍バトルエリアのユニットはBP+2000、敵軍バトルエリアのユニットはBP-2000", (x) => {
  const e = u({ bp: 5000 }), er = u({ bp: 5000 }), l = u({ size: "L", bp: 9000 });
  return [
    ["これ", () => bp(S({ battle: [x] }), x), 8000],
    ["敵軍バトルエリア", () => bp(S({ battle: [x] }, { battle: [e, l] }), e), 3000],
    ["敵軍L", () => bp(S({ battle: [x] }, { battle: [e, l] }), l), 7000],
    ["敵軍ラッシュエリア", () => bp(S({ battle: [x] }, { rush: [er] }), er), 5000],
    ["ほかの自軍ユニットがいる", () => bp(S({ battle: [x, u()] }, { battle: [e] }), e), 5000],
    ["これがラッシュエリア", () => bp(S({ rush: [x] }, { battle: [e] }), e), 5000],
    ["自軍ラッシュエリアにはいてよい", () => bp(S({ battle: [x], rush: [u()] }, { battle: [e] }), e), 3000],
    ["ビークルはユニットに数えない", () => bp(S({ battle: on(v(), x) }, { battle: [e] }), e), 3000],
  ];
});
card("XG3-051", "特徴「仮面ライダー」を持つオモテ向きの敵軍パワー1枚につきBP+1000", (x) => {
  const r = (at = {}) => u({ features: ["仮面ライダー"] }, at);
  return [
    ["2枚", () => bp(S({ battle: [x] }, { power: [r(), r(), op()] }), x), 5000],
    ["ウラ向き", () => bp(S({ battle: [x] }, { power: [r(DOWN)] }), x), 3000],
    ["自軍パワー・敵軍コマンド", () => bp(S({ battle: [x], power: [r()] }, { command: [r()] }), x), 3000],
  ];
});
card("XG3-052", "自軍ターン中、これはBP+2000される", (x) => [["差", () => bp(S({ rush: [x] }), x) - bp(S({ rush: [x] }, {}, { turn: "敵軍" }), x), 2000]]);
card("XG3-073", "自軍「仮面ライダーディエンド」があれば「SP1/3」", (x) => [
  ...["XG2-071", "XG3-069"].map((id): Case => [`${id}・3番目`, () => sp(S({ battle: [u(), u(), x], rush: [k(id)] }), x), 1]),
  ["2番目", () => sp(S({ battle: [u(), x], rush: [k("XG3-069")] }), x), 0],
  ["1枚のビークルに乗ったユニットは1つに数える", () => sp(S({ battle: [...on(v(), u()), u(), x], rush: [k("XG3-069")] }), x), 1],
  ["敵軍のディエンド", () => sp(S({ battle: [u(), u(), x] }, { rush: [k("XG3-069")] }), x), 0],
]);
card("XG3-077", "これにライドしているユニットは、「仮面ライダーディケイド」なら「SP1」になる", (x) => [
  ...["XG1-077", "XG2-077", "XG3-068", "XG5-079", "XP-004", "XG7-042"].map((id): Case => { const r = k(id); return [`${id}`, () => sp(S({ battle: [u(), u(), u(), u(), ...on(x, r)] }), r), 1]; }),
  ["ほかのユニット", () => { const r = u(); return sp(S({ battle: on(x, r) }), r); }, 0],
]);
card("XG3-085", "自軍ターン中、WBを持つ自軍コマンド1つにつきBP+1000", (x) => {
  const p = bp(S({ rush: [x] }), x), cmd = () => [op(), op({}, H), u({ category: ["WB", "DA"] }), op({ category: "MA" })];
  return [["3つ", () => bp(S({ rush: [x], command: cmd() }), x) - p, 3000], ["敵軍ターン", () => bp(S({ rush: [x], command: cmd() }, {}, { turn: "敵軍" }), x) - p, 0], ["敵軍コマンド", () => bp(S({ rush: [x] }, { command: cmd() }), x) - p, 0]];
});
card("XG3-094", "これ以外の自軍バトルエリアのSユニット1体につきBP+1000", (x) => {
  const p = bp(S({ rush: [x] }), x);
  return [["S2体とM1体", () => bp(S({ battle: [x, u(), u(), u({ size: "M" })] }), x) - p, 2000], ["ラッシュエリア・敵軍・ビークル", () => bp(S({ battle: [x, v()], rush: [u()] }, { battle: [u()] }), x) - p, 0], ["これはラッシュエリアでもよい", () => bp(S({ rush: [x], battle: [u()] }), x) - p, 1000], ["敵軍ターンも", () => bp(S({ battle: [x, u()] }, {}, { turn: "敵軍" }), x) - p, 1000]];
});
card("XG4-007", "特徴「恐竜」を持つすべての自軍ユニットは、アタックするときBP+2000", (x) => {
  const d = u({ features: ["恐竜"] }), l = u({ features: ["恐竜"], size: "L" }), plain = u(), e = big();
  return [
    ["恐竜", () => fight({ rush: [x], battle: [d] }, { battle: [e] }, d, e).attacker, 3000],
    ["Lの恐竜", () => fight({ rush: [x], battle: [l] }, { battle: [e] }, l, e).attacker, 3000],
    ["恐竜でない", () => fight({ rush: [x], battle: [plain] }, { battle: [e] }, plain, e).attacker, 1000],
    ["アタックされるとき", () => attacked({ rush: [x], battle: [d] }, { battle: [e] }, e, d).defender, 1000],
  ];
});
card("XG4-008", "これはライドしている間「SP1」になる", (x) => [["ライド", () => sp(S({ battle: on(v(), x) }), x), 1], ["ライドしていない", () => sp(S({ battle: [x] }), x), 0]]);
card("XG4-046", "これはホールド状態のときBP-3000される", (x) => [["差", () => bp(S({ battle: [{ ...x, ...H }] }), x) - bp(S({ battle: [x] }), x), -3000]]);
card("XG4-057", "これは常駐置場にカードが1枚もなければ「SP1」（自軍・敵軍の指定がない）", (x) => {
  const free = sp(S({ battle: [x] }), x);
  return [["なし", () => free, 1], ["自軍に1枚", () => sp(S({ battle: [x], operation: [op({ text: "※常駐" })] }), x), 0], ["敵軍に1枚", () => sp(S({ battle: [x] }, { operation: [op({ text: "※常駐" })] }), x), 0]];
});
for (const [id, base] of [["XG4-063", 3000]] as const)
  card(id, "自軍捨札にSユニットのカードが5枚以上あるとき、アタックするときBP+3000", (x) => {
    const e = big(), s = (c: number) => many(c, () => u());
    return [
      ["5枚", () => fight({ battle: [x], discard: s(5) }, { battle: [e] }, x, e).attacker, base + 3000],
      ["4枚とMとビークル", () => fight({ battle: [x], discard: [...s(4), u({ size: "M" }), v()] }, { battle: [e] }, x, e).attacker, base],
      ["アタックされるとき", () => attacked({ battle: [x], discard: s(5) }, { battle: [e] }, e, x).defender, base],
      ["敵軍捨札", () => fight({ battle: [x] }, { battle: [e], discard: s(5) }, x, e).attacker, base],
    ];
  });
card("XG4-087", "ウイングを持たないSユニットはBP-500（自軍・敵軍とも）", (x) => {
  const s = u(), w = u({ text: "※ウイング" }), m = u({ size: "M" });
  return [["敵軍S", () => bp(S({ rush: [x] }, { battle: [s] }), s), 500], ["自軍S", () => bp(S({ rush: [x, s] }), s), 500], ["ウイング", () => bp(S({ rush: [x, w] }), w), 1000], ["M", () => bp(S({ rush: [x, m] }), m), 1000], ["これ自身（ウイング）", () => bp(S({ rush: [x] }), x), 2000]];
});
card("XG4-092", "これはカテゴリにDAを持つユニットにアタックするとき、BP+2000", (x) => {
  const d = big({ category: ["WB", "DA"] }), o = big(), p = bp(S({ battle: [x] }), x);
  return [["DAを含む", () => fight({ battle: [x] }, { battle: [d] }, x, d).attacker - p, 2000], ["DAでない", () => fight({ battle: [x] }, { battle: [o] }, x, o).attacker - p, 0], ["DAにアタックされる", () => attacked({ battle: [x] }, { battle: [d] }, d, x).defender - p, 0]];
});
card("XG4-097", "BP5000以上の、OTを持ち特徴「男」を持つSユニットと隣り合っている間 SP1", (x) => {
  const ok = (o: Over = {}) => u({ bp: 5000, category: "OT", features: ["男"], ...o });
  return [["右隣", () => sp(S({ battle: [x, ok()] }), x), 1], ["左隣", () => sp(S({ battle: [ok(), x] }), x), 1], ["2つ隣", () => sp(S({ battle: [x, u(), ok()] }), x), 0], ["BP4500", () => sp(S({ battle: [x, ok({ bp: 4500 })] }), x), 0], ["OTでない", () => sp(S({ battle: [x, ok({ category: "MA" })] }), x), 0], ["男でない", () => sp(S({ battle: [x, ok({ features: ["女"] })] }), x), 0], ["M", () => sp(S({ battle: [x, ok({ size: "M" })] }), x), 0], ["ラッシュエリア", () => sp(S({ rush: [x, ok()] }), x), 0]];
});
card("XG5-014", "自軍捨札にSユニットのカードが1枚もなければ「SP1」。自軍ターン中、自軍ラッシュエリアのSユニット1体につきBP+1000", (x) => {
  const p = bp(S({ battle: [x] }), x);
  return [["捨札にSなし（Mはある）", () => sp(S({ battle: [x], discard: [u({ size: "M" }), op()] }), x), 1], ["Sが1枚", () => sp(S({ battle: [x], discard: [u()] }), x), 0], ["ラッシュエリアにS2体・M1体・ビークル", () => bp(S({ battle: [x], rush: [u(), u(), u({ size: "M" }), v()] }), x) - p, 2000], ["バトルエリアのS", () => bp(S({ battle: [x, u()] }), x) - p, 0], ["敵軍ターン", () => bp(S({ battle: [x], rush: [u()] }, {}, { turn: "敵軍" }), x) - p, 0]];
});
card("XG5-034", "自軍ターン中、これ以外の特徴「侍」を持つSユニット1体につきBP+2000（自軍・敵軍とも）", (x) => {
  const p = bp(S({ battle: [x] }), x), s = (o: Over = {}) => u({ features: ["侍"], ...o });
  return [["自軍1体・敵軍1体", () => bp(S({ battle: [x], rush: [s()] }, { battle: [s()] }), x) - p, 4000], ["Mの侍", () => bp(S({ battle: [x, s({ size: "M" })] }), x) - p, 0], ["敵軍ターン", () => bp(S({ battle: [x, s()] }, {}, { turn: "敵軍" }), x) - p, 0]];
});
card("XG5-051", "カード名に「カブト」「ザビー」「ドレイク」「サソード」を含むオモテ向きの自軍パワーがそれぞれあれば SP1", (x) => {
  const names = ["A カブトB", "ザビー", "ドレイク", "サソード"], p = (skip = -1, at = {}) => names.map((name, i) => u({ name }, i === skip ? at : {}));
  return [["4種", () => sp(S({ battle: [x], power: p() }), x), 1], ["1種ウラ向き", () => sp(S({ battle: [x], power: p(2, DOWN) }), x), 0], ["1種足りない", () => sp(S({ battle: [x], power: p().slice(1) }), x), 0], ["敵軍パワー", () => sp(S({ battle: [x] }, { power: p() }), x), 0]];
});
card("XG5-054", "自軍パワーゾーンのオモテ向きのカードに、特徴「仮面ライダー」を持つ同名のカードが3枚以上あれば「SP1」（印刷は SP1/4）", (x) => {
  const r = (name: string, at = {}) => u({ name, features: ["仮面ライダー"] }, at);
  return [["同名3枚", () => sp(S({ battle: [x], power: [r("甲"), r("甲"), r("甲")] }), x), 1], ["2枚と別名1枚", () => sp(S({ battle: [x], power: [r("甲"), r("甲"), r("乙")] }), x), 0], ["1枚ウラ向き", () => sp(S({ battle: [x], power: [r("甲"), r("甲"), r("甲", DOWN)] }), x), 0], ["特徴なしの同名3枚", () => sp(S({ battle: [x], power: many(3, () => u({ name: "甲" })) }), x), 0]];
});
card("XG5-059", "自分の手札が1枚以下のとき、BP+3000", (x) => [["1枚", () => bp(S({ battle: [x], hand: [op()] }), x), 6000], ["2枚", () => bp(S({ battle: [x], hand: [op(), op()] }), x), 3000], ["0枚", () => bp(S({ battle: [x], hand: [] }), x), 6000]]);
for (const id of ["XG5-069", "XG5-070"] as const)
  card(id, "リードMAを持つ自軍ユニットがあればBP+1000される", (x) => {
    const p = bp(S({ battle: [x] }), x), l = () => k("XG5-071");
    return [["1体", () => bp(S({ battle: [x], rush: [l()] }), x) - p, 1000], ["2体でも+1000", () => bp(S({ battle: [x], rush: [l(), l()] }), x) - p, 1000], ["敵軍", () => bp(S({ battle: [x] }, { rush: [l()] }), x) - p, 0], ["コマンドゾーン", () => bp(S({ battle: [x], command: [l()] }), x) - p, 0]];
  });
card("XG5-089", "自軍ターン中BP+3000", (x) => [["差", () => bp(S({ rush: [x] }), x) - bp(S({ rush: [x] }, {}, { turn: "敵軍" }), x), 3000]]);
card("XG5-090", "自軍ターン中、これ以外の自軍バトルエリアのSユニット1体につきBP+2000", (x) => {
  const p = bp(S({ battle: [x] }), x);
  return [["S2体・M1体", () => bp(S({ battle: [x, u(), u(), u({ size: "M" })] }), x) - p, 4000], ["ラッシュエリア", () => bp(S({ battle: [x], rush: [u()] }), x) - p, 0], ["敵軍ターン", () => bp(S({ battle: [x, u()] }, {}, { turn: "敵軍" }), x) - p, 0]];
});
card("XG5-091", "自軍パワーゾーンにオモテ向きのカードが1枚もなければBP-5000", (x) => {
  const some = bp(S({ battle: [x], power: [op()] }), x);
  return [["ウラ向きだけ", () => bp(S({ battle: [x], power: [op({}, DOWN)] }), x) - some, -5000], ["1枚もない", () => bp(S({ battle: [x], power: [] }), x) - some, -5000], ["オモテとウラ", () => bp(S({ battle: [x], power: [op(), op({}, DOWN)] }), x) - some, 0]];
});
card("XG6-013", "「OT」以外のカテゴリを持つコマンド1つにつきBP-1000（自軍・敵軍とも）", (x) => {
  const p = bp(S({ battle: [x] }), x);
  return [["自軍WB・敵軍MA", () => bp(S({ battle: [x], command: [op()] }, { command: [op({ category: "MA" })] }), x) - p, -2000], ["OTだけ", () => bp(S({ battle: [x], command: [op({ category: "OT" })] }), x) - p, 0], ["OTとET", () => bp(S({ battle: [x], command: [op({ category: TWO })] }), x) - p, -1000]];
});
card("XG6-023", "敵軍Lユニットがあれば、これはBP+5000", (x) => {
  const p = bp(S({ battle: [x] }), x);
  return [["敵軍L", () => bp(S({ battle: [x] }, { rush: [u({ size: "L" })] }), x) - p, 5000], ["2体でも", () => bp(S({ battle: [x] }, { rush: [u({ size: "L" }), u({ size: "L" })] }), x) - p, 5000], ["自軍L", () => bp(S({ battle: [x, u({ size: "L" })] }), x) - p, 0], ["敵軍M", () => bp(S({ battle: [x] }, { rush: [u({ size: "M" })] }), x) - p, 0]];
});
card("XG6-029", "特徴「仮面ライダー」を持つ自軍コマンド1つにつきBP+500", (x) => {
  const p = bp(S({ battle: [x] }), x), r = (at = {}) => u({ features: ["仮面ライダー"] }, at);
  return [["2つ", () => bp(S({ battle: [x], command: [r(), r(H), op()] }), x) - p, 1000], ["敵軍・パワー", () => bp(S({ battle: [x], power: [r()] }, { command: [r()] }), x) - p, 0]];
});
card("XG6-032", "下にウラ向きで重ねたカードがあれば、敵軍ユニット1体につきBP+1000、BP12000以上のときSP2", (x) => {
  const y = { ...x, stackedCards: [u({}, DOWN)] }, foes = (c: number) => many(c, () => u());
  return [["3体", () => bp(S({ battle: [y] }, { rush: foes(2), battle: foes(1) }), x), 11000], ["重ねたカードなし", () => bp(S({ battle: [x] }, { rush: foes(3) }), x), 8000], ["4体で SP2", () => sp(S({ battle: [y] }, { rush: foes(4) }), x), 2], ["3体で SP1", () => sp(S({ battle: [y] }, { rush: foes(3) }), x), 1], ["ビークルは数えない", () => bp(S({ battle: [y] }, { rush: [v()] }), x), 8000]];
});
card("XG6-035", "これが持っているカテゴリ1つにつきBP+2000（自軍コマンドゾーンにあるカテゴリが追加される）", (x) => [["ETだけ", () => bp(S({ battle: [x] }), x), 5000], ["コマンドに WB・DA/ET", () => bp(S({ battle: [x], command: [op(), op({ category: ["DA", "ET"] })] }), x), 9000], ["5カテゴリ", () => bp(S({ battle: [x], command: ["WB", "MA", "OT", "DA"].map((category) => op({ category })) }), x), 13000], ["敵軍コマンド", () => bp(S({ battle: [x] }, { command: [op()] }), x), 5000]]);
card("XG6-044", "これはBP5000以上のとき「SP1」", (x) => {
  const p = bp(S({ battle: [x] }), x);
  return [["5000", () => sp(S({ battle: [{ ...x, bpModifier: 5000 - p }] }), x), 1], ["4500", () => sp(S({ battle: [{ ...x, bpModifier: 4500 - p }] }), x), 0]];
});
for (const id of ["XG6-044", "XG2-069", "XP-007"] as const)
  card("XG6-045", `このユニットからコンビネーションする「仮面ライダーNEW電王SF」（${id}）はBP+2000`, (x) => {
    const d = k(id);
    return [["次に並ぶ", () => bp(S({ battle: [x, d] }), d) - bp(S({ battle: [u(), d] }), d), 2000], ["前に並ぶ", () => bp(S({ battle: [d, x] }), d) - bp(S({ battle: [d] }), d), 0], ["ラッシュエリア", () => bp(S({ rush: [x, d] }), d) - bp(S({ rush: [d] }), d), 0]];
  });
card("XG6-046", "特徴「仮面ライダー」を持つ自軍ユニット1体につきBP+1000（これも数える）", (x) => {
  const r = () => u({ features: ["仮面ライダー"] }), p = bp(S({ battle: [x] }), x);
  return [["ほかに2体", () => bp(S({ battle: [x, r()], rush: [r()] }), x) - p, 2000], ["敵軍・コマンド・ビークル", () => bp(S({ battle: [x], command: [r()], rush: [v({ features: ["仮面ライダー"] })] }, { rush: [r()] }), x) - p, 0]];
});
card("XG6-053", "これ以外のユニットがSユニットだけなら、これはLユニットになり、BP+2000", (x) => {
  const p = bp(S({ battle: [x] }, { rush: [u({ size: "M" })] }), x);
  return [["自軍S・敵軍S", () => bp(S({ battle: [x, u()] }, { rush: [u()] }), x) - p, 2000], ["自軍M", () => bp(S({ battle: [x, u({ size: "M" })] }), x) - p, 0], ["敵軍L", () => bp(S({ battle: [x] }, { battle: [u({ size: "L" })] }), x) - p, 0]];
});
card("XG6-065", "このユニットと隣り合うETを持つLユニットはBP+1000", (x) => {
  const l = u({ size: "L", category: ["WB", "ET"] }), w = u({ size: "L" }), s = u({ category: "ET" });
  return [["右隣", () => bp(S({ battle: [x, l] }), l), 2000], ["左隣", () => bp(S({ battle: [l, x] }), l), 2000], ["両隣から2体", () => bp(S({ battle: [x, l, k("XG6-065")] }), l), 3000], ["離れている", () => bp(S({ battle: [x, u(), l] }), l), 1000], ["ETでないL", () => bp(S({ battle: [x, w] }), w), 1000], ["ETのS", () => bp(S({ battle: [x, s] }), s), 1000], ["ラッシュエリア", () => bp(S({ rush: [x, l] }), l), 1000]];
});
card("XG7-007", "捨札にある間、特徴「恐竜」を持つ自軍MユニットはアタックするときBP+1000。自軍ターン中、特徴「恐竜」を持つユニット1体につきBP+1000、BP8000以上でSP1", (x) => {
  const d = (o: Over = {}) => u({ features: ["恐竜"], size: "M", ...o }), a = d(), s = d({ size: "S" }), e = big();
  return [
    ["捨札・Mの恐竜", () => fight({ discard: [x], battle: [a] }, { battle: [e] }, a, e).attacker, 2000],
    ["捨札・Sの恐竜", () => fight({ discard: [x], battle: [s] }, { battle: [e] }, s, e).attacker, 1000],
    ["捨札・アタックされる", () => attacked({ discard: [x], battle: [a] }, { battle: [e] }, e, a).defender, 1000],
    ["自軍1体・敵軍1体", () => bp(S({ battle: [x, d()] }, { rush: [d({ size: "S" })] }), x), 5000],
    ["敵軍ターン", () => bp(S({ battle: [x, d()] }, {}, { turn: "敵軍" }), x), 3000],
    ["5体で SP1", () => sp(S({ battle: [x], rush: many(5, () => d()) }), x), 1],
    ["4体で SP なし", () => sp(S({ battle: [x], rush: many(4, () => d()) }), x), 0],
  ];
});
card("XG7-008", "MAの自軍コマンドがあれば、バトルエリアの2番目か3番目にある間 SP1。自軍ターン中、リリース状態の自軍コマンド1つにつきBP+1000", (x) => {
  const ma = (at = {}) => op({ category: "MA" }, at);
  return [
    ["2番目", () => sp(S({ battle: [u(), x], command: [ma(H)] }), x), 1],
    ["3番目", () => sp(S({ battle: [u(), u(), x], command: [ma()] }), x), 1],
    ["1番目", () => sp(S({ battle: [x], command: [ma()] }), x), 0],
    ["4番目", () => sp(S({ battle: [u(), u(), u(), x], command: [ma()] }), x), 0],
    ["MAがない", () => sp(S({ battle: [u(), x], command: [op()] }), x), 0],
    ["リリース2・ホールド1", () => bp(S({ battle: [x], command: [op(), ma(), op({}, H)] }), x), 7000],
    ["敵軍ターン", () => bp(S({ battle: [x], command: [op()] }, {}, { turn: "敵軍" }), x), 5000],
  ];
});
card("XG7-034", "これは、DAを持つかSPが空欄ではないユニットにアタックするとき、BP+2000", (x) => {
  const p = bp(S({ battle: [x] }), x), t = (o: Over) => { const e = big(o); return fight({ battle: [x] }, { battle: [e] }, x, e).attacker - p; };
  return [["DA・SP空欄", () => t({ category: "DA" }), 2000], ["WB・SP1", () => t({ sp: 1 }), 2000], ["WB・SP1/3", () => t({ sp: "1/3" }), 2000], ["WB・SP空欄", () => t({}), 0]];
});
card("XG7-047", "これは敵軍Sユニットにアタックするとき、BP+5000", (x) => {
  const p = bp(S({ battle: [x] }), x), t = (o: Over) => { const e = big(o); return fight({ battle: [x] }, { battle: [e] }, x, e).attacker - p; };
  return [["S", () => t({}), 5000], ["M", () => t({ size: "M" }), 0], ["L", () => t({ size: "L" }), 0]];
});
card("XG7-049", "カード名に「ガタ」を含む自軍ユニット1体につきBP+500（これも数える）", (x) => {
  const p = bp(S({ battle: [x] }), x), g = () => u({ name: "メガタガメ" });
  return [["ほかに2体", () => bp(S({ battle: [x, g()], rush: [g()] }), x) - p, 1000], ["敵軍・コマンド", () => bp(S({ battle: [x], command: [g()] }, { rush: [g()] }), x) - p, 0]];
});
card("XG7-053", "自分と相手の手札1枚につきBP+500", (x) => [["2枚と3枚", () => bp(S({ battle: [x], hand: many(2, () => op()) }, { hand: many(3, () => op()) }), x) - bp(S({ battle: [x], hand: [] }, { hand: [] }), x), 2500]]);
card("XG7-058", "これはホールド状態なら、アタックするときBP+2000", (x) => [["ふだん", () => bp(S({ battle: [{ ...x, ...H }] }), x) - bp(S({ battle: [x] }), x), 0]]);

/** 「自軍ターン中」の継続効果は、自軍ターンに相手が選んでいる・反応している間も続く（activePlayer は選ぶ側に移っている）。 */
describe("自軍ターン中のBP±は、相手の選択の間も変わらない", () => {
  const choosing = (s: GameState): GameState =>
    ({ ...s, activePlayer: "player2", pendingEffectChoice: { effectId: "stat_dummy", playerId: "player2", phasePlayerId: "player1", sourceCardId: "RS-001", kind: "confirm", validInstanceIds: [], selectCount: 1 } }) as unknown as GameState;
  const board = (x: CardInstance) => S({ battle: [x], rush: [u({ features: ["侍", "恐竜"] })], command: [op(), op()], power: [op()] }, { battle: [u({ features: ["侍", "恐竜"] })] });
  for (const id of ["XG2-046", "XG3-052", "XG3-085", "XG5-014", "XG5-034", "XG5-089", "XG5-090", "XG7-007", "XG7-008", "XG7-055", "XG7-057", "XG7-058"])
    it(id, () => {
      const x = k(id);
      const s = board(x);
      expect([bp(choosing(s), x), sp(choosing(s), x)]).toEqual([bp(s, x), sp(s, x)]);
    });
});
