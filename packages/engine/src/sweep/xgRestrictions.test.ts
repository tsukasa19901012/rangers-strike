/**
 * XG の「アタックされない」「アタックできない」「バトルエリアに出られない」「ストライクできない」「可能なら…」を、文面から
 * 1つずつ作った盤面で確かめる表（2026-12-23 全カード確認）。期待値は文面から決める。
 * 盤面の書き方は xgStatConditions.test.ts と同じ（xgBoard.ts）。
 */
import { H, canHit, canMove, canStrike, card, k, many, must, on, op, u, v } from "./xgBoard";

const S1 = () => u({ sp: 1 });
const HELD = { commandHeld: true };
const COND = { conditionId: "state_gate", text: "特徴「レッド」を持つ自軍Sユニットがある" };
const UP = { spModifier: 1 };

card("XG1-014", "ホールド状態のユニットにアタックすることができない", (x) => {
  const d = u(); const h = u({}, HELD);
  return [
    ["リリース状態", () => canHit({ battle: [x] }, { battle: [d] }, x, d), true],
    ["ホールド状態", () => canHit({ battle: [x] }, { battle: [h, d] }, x, h), false],
  ];
});
card("XG1-017", "Sユニットは、追加条件を持つMかSCユニットにアタックすることができない（自分も相手も）", (x) => {
  const a = u(); const m = u({ size: "M", rushAdditionalCondition: COND, powerCost: "4+" }); const sc = u({ size: "SC", powerCost: "4+", rushAdditionalCondition: COND }); const plain = u({ size: "M" }); const big = u({ size: "L", powerCost: "4+", rushAdditionalCondition: COND }); const am = u({ size: "M" }); const s = u({ powerCost: "4+", rushAdditionalCondition: COND });
  return [
    ["自軍S→追加条件持ちM", () => canHit({ battle: [x, a] }, { battle: [m] }, a, m), false],
    ["自軍S→追加条件持ちSC", () => canHit({ rush: [x], battle: [a] }, { battle: [sc] }, a, sc), false],
    ["これ自身も制限される", () => canHit({ battle: [x] }, { battle: [m] }, x, m), false],
    ["相手のSも制限される（場は敵軍エリア）", () => canHit({ battle: [a] }, { rush: [x], battle: [m] }, a, m), false],
    ["追加条件のないM", () => canHit({ battle: [x, a] }, { battle: [plain] }, a, plain), true],
    ["追加条件持ちL", () => canHit({ battle: [x, a] }, { battle: [big] }, a, big), true],
    ["追加条件持ちS", () => canHit({ battle: [x, a] }, { battle: [s] }, a, s), true],
    ["M→追加条件持ちM", () => canHit({ battle: [x, am] }, { battle: [m] }, am, m), true],
    ["コマンドゾーンにあるだけ", () => canHit({ battle: [a], command: [x] }, { battle: [m] }, a, m), true],
  ];
});
card("XG1-018", "相手のSユニットは、M・SC・Lユニットにアタックすることができない", (x) => {
  const a = u(); const m = u({ size: "M" }); const sc = u({ size: "SC" }); const l = u({ size: "L" }); const xl = u({ size: "XL" }); const s = u(); const am = u({ size: "M" });
  return [
    ["S→M", () => canHit({ battle: [a] }, { battle: [x, m] }, a, m), false],
    ["S→SC", () => canHit({ battle: [a] }, { battle: [x, sc] }, a, sc), false],
    ["S→L", () => canHit({ battle: [a] }, { battle: [x, l] }, a, l), false],
    ["S→これ（L）", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false],
    ["S→XL", () => canHit({ battle: [a] }, { battle: [x, xl] }, a, xl), true],
    ["S→S", () => canHit({ battle: [a] }, { battle: [x, s] }, a, s), true],
    ["M→M", () => canHit({ battle: [am] }, { battle: [x, m] }, am, m), true],
    ["ラッシュエリアにあるだけ", () => canHit({ battle: [a] }, { rush: [x], battle: [m] }, a, m), true],
    ["自分のSは制限されない", () => canHit({ battle: [x, a] }, { battle: [m] }, a, m), true],
  ];
});
card("XG1-028", "ホールド状態のときストライクできない", (x) => [
  ["リリース状態", () => canStrike({ battle: [x] }, {}, x), true],
  ["ホールド状態（レジスト）", () => canStrike({ battle: [{ ...x, ...HELD, activatedKeywords: ["resist"] }] }, {}, x), false],
]);
card("XG1-043", "ホールド状態のとき敵軍ラッシュエリアのユニットにアタックできる", (x) => {
  const d = u(); const b = u();
  return [["リリース状態ではラッシュエリアに届かない", () => canHit({ battle: [x] }, { rush: [d], battle: [b] }, x, d), false], ["リリース状態でバトルエリア", () => canHit({ battle: [x] }, { rush: [d], battle: [b] }, x, b), true]];
});
for (const [id, clause] of [["XG1-049", "ウイングを持たないユニットにアタックされない"]] as const)
  card(id, clause, (x) => {
    const a = u(); const w = u({ text: "※ウイング" });
    return [["ウイングなし", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false], ["ウイング持ち", () => canHit({ battle: [w] }, { battle: [x] }, w, x), true]];
  });
card("XG4-013", "これはライド中、ウイングを持たないユニットにアタックされない", (x) => {
  const a = u(); const w = u({ text: "※ウイング" }); const veh = v({ bp: undefined });
  return [
    ["ライド中・ウイングなし", () => canHit({ battle: [a] }, { battle: on(veh, x) }, a, x), false],
    ["ライド中・ウイング持ち", () => canHit({ battle: [w] }, { battle: on(veh, x) }, w, x), true],
    ["ライドしていない", () => canHit({ battle: [a] }, { battle: [x, veh] }, a, x), true],
  ];
});
for (const id of ["XG1-070", "XG2-071", "XG3-088", "XG4-079"])
  card(id, "敵軍Sユニットにアタックされない", (x) => {
    const a = u(); const m = u({ size: "M" }); const sc = u({ size: "SC" });
    return [["S", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false], ["M", () => canHit({ battle: [m] }, { battle: [x] }, m, x), true], ["SC", () => canHit({ battle: [sc] }, { battle: [x] }, sc, x), true]];
  });
for (const id of ["XG3-018", "XG3-019", "XG4-019"])
  card(id, "Sユニットにアタックされない", (x) => {
    const a = u(); const m = u({ size: "M" });
    return [["S", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false], ["M", () => canHit({ battle: [m] }, { battle: [x] }, m, x), true]];
  });
card("XG1-071", "敵軍バトルエリアにユニットがあるとき、これはストライクできない", (x0, x = { ...x0, ...UP }) => [
  ["敵軍バトルエリアが空", () => canStrike({ battle: [x, u()] }, { rush: [u()] }, x), true],
  ["敵軍バトルエリアにユニット", () => canStrike({ battle: [x] }, { battle: [u()] }, x), false],
  ["敵軍バトルエリアにビークルだけ", () => canStrike({ battle: [x] }, { battle: [v()] }, x), true],
]);
card("XG5-073", "敵軍バトルエリアにユニットがあるとき、これはストライクできない", (x) => [
  ["敵軍バトルエリアが空", () => canStrike({ battle: [x, u()] }, { rush: [u()] }, x), true],
  ["敵軍バトルエリアにユニット", () => canStrike({ battle: [x] }, { battle: [u()] }, x), false],
  ["敵軍バトルエリアにビークルだけ", () => canStrike({ battle: [x] }, { battle: [v()] }, x), true],
]);
card("XG1-074", "これ以外の自軍ラッシュエリアのユニットはアタックされない", (x) => {
  const a = { ...k("XG2-038"), activatedNcEffects: ["xg2_038_suiryu"] }; const r = u(); const b = u();
  const other = k("XG1-074");
  return [
    ["味方（ラッシュエリア）", () => canHit({ battle: [a] }, { rush: [x, r] }, a, r), false],
    ["これがバトルエリアにいても守る", () => canHit({ battle: [a] }, { rush: [r], battle: [x] }, a, r), false],
    ["これ自身はアタックされる", () => canHit({ battle: [a] }, { rush: [x, r] }, a, x), true],
    ["もう1枚のザビーがこれを守る", () => canHit({ battle: [a] }, { rush: [x, other] }, a, x), false],
    ["バトルエリアの味方は守らない", () => canHit({ battle: [a] }, { rush: [x], battle: [b] }, a, b), true],
    ["コマンドゾーンにあるだけ", () => canHit({ battle: [a] }, { rush: [r], command: [x] }, a, r), true],
  ];
});
card("XG1-077", "リリース状態のユニットにアタックすることができない", (x) => {
  const d = u(); const h = u({}, HELD);
  return [["リリース状態", () => canHit({ battle: [x] }, { battle: [d, h] }, x, d), false], ["ホールド状態", () => canHit({ battle: [x] }, { battle: [d, h] }, x, h), true]];
});
card("XG1-094", "ホールド状態のユニットにアタックされない", (x) => {
  const a = u(); const res = u({ text: "※レジスト" });
  return [["リリース状態", () => canHit({ battle: [a] }, { battle: [x] }, a, x), true], ["これがホールド状態でも、リリース状態のユニットにはアタックされる", () => canHit({ battle: [a] }, { battle: [{ ...x, ...HELD }] }, a, x), true], ["ホールド状態のユニット（ウイングで1度目のアタックのあと等）", () => canHit({ battle: [{ ...res, ...HELD }] }, { battle: [x, a] }, res, x), false], ["（同じユニットがほかのユニットには届く）", () => canHit({ battle: [{ ...res, ...HELD }] }, { battle: [x, a] }, res, a), true]];
});
card("XG1-084", "手札を1枚捨札にしなければ、このユニットにアタックすることができない", (x) => {
  const a = u(); const o = u();
  return [
    ["手札なし", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false],
    ["手札なし・別のユニットへ", () => canHit({ battle: [a] }, { battle: [x, o] }, a, o), true],
    ["手札あり", () => canHit({ battle: [a], hand: [op()] }, { battle: [x] }, a, x), true],
  ];
});
for (const id of ["XG1-079", "XG2-022", "XG2-054", "XG3-013", "XG3-015", "XG3-016", "XG3-027", "XG3-028", "XG3-073", "XG4-055", "XG4-058", "XG6-015", "XG6-016", "XG6-030", "XG6-033", "XG6-034"])
  card(id, "自軍コマンドを1つホールドしなければバトルエリアに出られない", (x) => [
    ["コマンドなし", () => canMove({ rush: [x] }, { command: [op()] }, x), false],
    ["全部ホールド状態", () => canMove({ rush: [x], command: [op({}, H), op({}, H)] }, {}, x), false],
    ["リリース状態が1つ", () => canMove({ rush: [x], command: [op({}, H), op()] }, {}, x), true],
  ]);
for (const id of ["XG2-046", "XG4-020"])
  card(id, "自軍コマンドを2つホールドしなければバトルエリアに出られない", (x) => [
    ["リリース状態が1つ", () => canMove({ rush: [x], command: [op(), op({}, H)] }, { command: [op(), op()] }, x), false],
    ["リリース状態が2つ", () => canMove({ rush: [x], command: [op(), op()] }, {}, x), true],
  ]);
for (const id of ["XG6-033", "XG6-034"])
  card(id, "（リードMAを持つ自軍ユニットがあるとき無効になる）", (x) => {
    const lead = () => k("XG5-041");
    return [
      ["リードMAの自軍ユニット", () => canMove({ rush: [x, lead()] }, {}, x), true],
      ["リードMAの敵軍ユニット", () => canMove({ rush: [x] }, { rush: [lead()] }, x), false],
      ["別のリード", () => canMove({ rush: [x, k("RK-065")] }, {}, x), false],
      ["リードMAがコマンドゾーン", () => canMove({ rush: [x], command: [k("XG5-041", H)] }, {}, x), false],
    ];
  });
for (const id of ["XG1-099", "XG3-009", "XG4-095", "XG5-046", "XG5-087", "XG6-064"])
  card(id, "（自軍ターン中）バトルエリアに出られない", (x) => {
    const o = u();
    return [["これ", () => canMove({ rush: [x, o], command: many(3, () => op()) }, {}, x), false], ["ほかのユニット", () => canMove({ rush: [x, o] }, {}, o), true]];
  });
for (const id of ["XG2-069", "XG2-093"])
  card(id, "これはアタックすることができない", (x) => {
    const d = u(); const a = u();
    return [["これ", () => canHit({ battle: [x, a] }, { battle: [d] }, x, d), false], ["ほかのユニット", () => canHit({ battle: [x, a] }, { battle: [d] }, a, d), true]];
  });
card("XG2-084", "これはSユニットにアタックすることができない", (x) => {
  const s = u(); const m = u({ size: "M" }); const sc = u({ size: "SC" });
  return [["S", () => canHit({ battle: [x] }, { battle: [s] }, x, s), false], ["M", () => canHit({ battle: [x] }, { battle: [m] }, x, m), true], ["SC", () => canHit({ battle: [x] }, { battle: [sc] }, x, sc), true]];
});
card("XG2-065", "自軍常駐置き場にカードが5枚以上あるとき、特徴「加速」を持たないユニットにアタックされない", (x) => {
  const a = u(); const f = u({ features: ["加速"] }); const res = (c: number) => many(c, () => op({ text: "※常駐" }));
  return [
    ["4枚", () => canHit({ battle: [a] }, { battle: [x], operation: res(4) }, a, x), true],
    ["5枚", () => canHit({ battle: [a] }, { battle: [x], operation: res(5) }, a, x), false],
    ["5枚・加速", () => canHit({ battle: [f] }, { battle: [x], operation: res(5) }, f, x), true],
    ["相手の常駐置き場は数えない", () => canHit({ battle: [a], operation: res(5) }, { battle: [x] }, a, x), true],
  ];
});
card("XG2-074", "自軍「仮面ライダーディケイド」があれば、ライドされていなくてもバトルエリアに出ることができる", (x) => {
  const dk = () => u({ name: "仮面ライダーディケイド" });
  return [
    ["いない", () => canMove({ rush: [x] }, { rush: [dk()] }, x), false],
    ["ラッシュエリアにいる", () => canMove({ rush: [x, dk()] }, {}, x), true],
    ["バトルエリアにいる", () => canMove({ rush: [x], battle: [dk()] }, {}, x), true],
    ["コマンドゾーンにあるだけ", () => canMove({ rush: [x], command: [dk()] }, {}, x), false],
  ];
});
card("XG3-078", "特徴「ダブルドライバー」を持つ自軍ユニットがあれば、このビークルはライドされていなくてもバトルエリアに出ることができる", (x) => {
  const w = () => u({ features: ["ダブルドライバー"] });
  return [
    ["いない", () => canMove({ rush: [x] }, { battle: [w()] }, x), false],
    ["いる", () => canMove({ rush: [x, w()] }, {}, x), true],
    ["同じ特徴のビークル", () => canMove({ rush: [x, v({ features: ["ダブルドライバー"] })] }, {}, x), false],
  ];
});
for (const id of ["XG4-049", "XG4-062"])
  card(id, "ライドされていなくてもバトルエリアに出ることができる", (x) => {
    const o = v();
    return [["これ", () => canMove({ rush: [x, o] }, {}, x), true], ["ほかのビークル", () => canMove({ rush: [x, o] }, {}, o), false]];
  });
card("XG4-062", "ライドされているこのビークルがバトルエリアにある間、「加速」を持たない敵軍Sユニットは、コマンドを1つホールドしなければバトルエリアに出られない", (x) => {
  const m = u(); const f = u({ features: ["加速"] }); const big = u({ size: "M" }); const rider = u();
  const foe = { battle: on(x, rider) };
  return [
    ["S・コマンドなし", () => canMove({ rush: [m] }, foe, m), false],
    ["S・リリース状態のコマンド", () => canMove({ rush: [m], command: [op()] }, foe, m), true],
    ["加速", () => canMove({ rush: [f] }, foe, f), true],
    ["M", () => canMove({ rush: [big] }, foe, big), true],
    ["ライドされていない", () => canMove({ rush: [m] }, { battle: [x, rider] }, m), true],
    ["自分のSは制限されない", () => canMove({ rush: [m], battle: on(x, rider) }, {}, m), true],
  ];
});
card("XG2-101", "特徴「メカ」を持つ敵軍ユニットがあるとき、これはストライクできない", (x) => {
  const m = () => u({ features: ["メカ"] });
  return [
    ["いない", () => canStrike({ battle: [x, m()] }, { battle: [u()] }, x), true],
    ["バトルエリア", () => canStrike({ battle: [x] }, { battle: [m()] }, x), false],
    ["ラッシュエリア", () => canStrike({ battle: [x] }, { rush: [m()] }, x), false],
    ["メカのビークル", () => canStrike({ battle: [x] }, { rush: [v({ features: ["メカ"] })] }, x), true],
    ["コマンドゾーン", () => canStrike({ battle: [x] }, { command: [m()] }, x), true],
  ];
});
card("XG2-102", "DAを持つ自軍コマンドがないとき、特徴「男」または「女」を持つユニットにアタックできない", (x) => {
  const man = u({ features: ["男"] }); const woman = u({ features: ["女"] }); const none = u(); const DA = () => op({ category: "DA" });
  return [
    ["男", () => canHit({ battle: [x] }, { battle: [man] }, x, man), false],
    ["女", () => canHit({ battle: [x] }, { battle: [woman] }, x, woman), false],
    ["どちらもない", () => canHit({ battle: [x] }, { battle: [none] }, x, none), true],
    ["DAコマンドあり", () => canHit({ battle: [x], command: [DA()] }, { battle: [man] }, x, man), true],
    ["DAを含む2カテゴリ・ホールド状態", () => canHit({ battle: [x], command: [op({ category: ["OT", "DA"] }, H)] }, { battle: [man] }, x, man), true],
    ["敵軍のDAコマンド", () => canHit({ battle: [x] }, { battle: [man], command: [DA()] }, x, man), false],
  ];
});
card("XG3-007", "ホールド状態の間、ウイングを持たないユニットにアタックされない", (x) => {
  const a = u(); const w = u({ text: "※ウイング" }); const h = { ...x, ...HELD };
  return [
    ["リリース状態", () => canHit({ battle: [a] }, { battle: [x] }, a, x), true],
    ["ホールド状態", () => canHit({ battle: [a] }, { battle: [h] }, a, h), false],
    ["ホールド状態・ウイング", () => canHit({ battle: [w] }, { battle: [h] }, w, h), true],
  ];
});
card("XG3-030", "「SP1」以上のユニットにしかアタックできない", (x) => {
  const s1 = u({ sp: 1 }); const s2 = u({ sp: 2 }); const half = u({ sp: "1/2" }); const none = u();
  return [
    ["SP1", () => canHit({ battle: [x] }, { battle: [s1] }, x, s1), true],
    ["SP2", () => canHit({ battle: [x] }, { battle: [s2] }, x, s2), true],
    ["SP1/2", () => canHit({ battle: [x] }, { battle: [half] }, x, half), false],
    ["空欄", () => canHit({ battle: [x] }, { battle: [none] }, x, none), false],
  ];
});
card("XG3-054", "MAを持たない敵軍Sユニットにアタックされない", (x) => {
  const a = u(); const ma = u({ category: "MA" }); const two = u({ category: ["OT", "MA"] }); const m = u({ size: "M" });
  return [
    ["WBのS", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false],
    ["MAのS", () => canHit({ battle: [ma] }, { battle: [x] }, ma, x), true],
    ["MAを含むS", () => canHit({ battle: [two] }, { battle: [x] }, two, x), true],
    ["WBのM", () => canHit({ battle: [m] }, { battle: [x] }, m, x), true],
  ];
});
for (const id of ["XG3-054", "XG5-052", "XG6-057", "XG6-059", "XG7-051"])
  card(id, "毎ターン、可能ならバトルエリアに出る", (x) => [
    ["ラッシュエリアにいる間は終えられない", () => must({ rush: [x, u()] }, {}), true],
    ["バトルエリアにいれば終えられる", () => must({ battle: [{ ...x, ...HELD }], rush: [u()] }, {}), false],
    ["ラッシュフェイズは縛らない", () => canStrike({ battle: [S1()] }, {}, x), false],
  ]);
card("XG5-059", "自分の手札が1枚以下のとき、毎ターン可能ならバトルエリアに出る", (x) => [
  ["手札1枚", () => must({ rush: [x], hand: [op()] }, {}), true],
  ["手札2枚", () => must({ rush: [x], hand: [op(), op()] }, { hand: [] }), false],
]);
card("XG5-096", "特徴に「メカ」と「人型」を持つすべてのユニットは、毎ターン可能ならバトルエリアに出る", (x) => {
  const both = () => u({ features: ["メカ", "人型"] });
  return [
    ["両方持つ", () => must({ rush: [both()], operation: [x] }, {}), true],
    ["相手が置いていても", () => must({ rush: [both()] }, { operation: [x] }), true],
    ["メカだけ", () => must({ rush: [u({ features: ["メカ"] })], operation: [x] }, {}), false],
    ["両方持つビークル", () => must({ rush: [v({ features: ["メカ", "人型"] })], operation: [x] }, {}), false],
  ];
});
card("XG2-068", "重ねたユニットが自軍バトルエリアにある間、すべての敵軍Sユニットは、可能ならバトルエリアに出る", (x) => {
  const host = (at = {}) => u({}, { stackedCards: [x], ...at });
  return [
    ["敵軍S", () => must({ rush: [u()] }, { battle: [host()] }), true],
    ["敵軍M", () => must({ rush: [u({ size: "M" })] }, { battle: [host()] }), false],
    ["ラッシュエリアにいるだけ", () => must({ rush: [u()] }, { rush: [host()] }), false],
    ["自分のSは縛らない", () => must({ rush: [u()], battle: [{ ...host(), ...HELD }] }, {}), false],
  ];
});
card("XG4-007", "ラッシュフェイズ中に自分のカードが捨札に置かれたターンにしかバトルエリアに出られない", (x) => [
  ["置かれていない", () => canMove({ rush: [x], discard: [op()] }, {}, x), false],
]);
card("XG4-084", "自軍ユニットがホールドされたターンにしかバトルエリアに出られない", (x) => [
  ["ホールドされていない", () => canMove({ rush: [x] }, {}, x), false],
]);
card("XG4-015", "自軍捨札が5枚以上なければバトルエリアに出られない", (x) => [
  ["4枚", () => canMove({ rush: [x], discard: many(4, () => op()) }, { discard: many(5, () => op()) }, x), false],
  ["5枚（種類は問わない）", () => canMove({ rush: [x], discard: [...many(3, () => op()), u(), v()] }, {}, x), true],
]);
card("XG4-034", "これがバトルエリアにある間、これ以外のLユニットとMユニットは、敵軍ユニットにアタックされない", (x) => {
  const a = u(); const s = u(); const m = u({ size: "M" }); const l = u({ size: "L" }); const xl = u({ size: "XL" }); const other = k("XG4-034");
  return [
    ["M", () => canHit({ battle: [a] }, { battle: [x, m] }, a, m), false],
    ["L", () => canHit({ battle: [a] }, { battle: [x, l] }, a, l), false],
    ["S", () => canHit({ battle: [a] }, { battle: [x, s] }, a, s), true],
    ["XL", () => canHit({ battle: [a] }, { battle: [x, xl] }, a, xl), true],
    ["これ自身", () => canHit({ battle: [a] }, { battle: [x, m] }, a, x), true],
    ["2体いれば互いに守る", () => canHit({ battle: [a] }, { battle: [x, other] }, a, x), false],
    ["ラッシュエリアにあるだけ", () => canHit({ battle: [a] }, { battle: [m], rush: [x] }, a, m), true],
    ["敵軍のMは守らない（公式Q&A Q1）", () => canHit({ battle: [a, x] }, { battle: [m] }, a, m), true],
  ];
});
card("XG4-046", "レジストを持たないBP3000以下のユニットにアタックできない", (x) => {
  const low = u({ bp: 3000 }); const high = u({ bp: 3500 }); const res = u({ bp: 1000, text: "※レジスト" });
  return [
    ["BP3000", () => canHit({ battle: [x] }, { battle: [low] }, x, low), false],
    ["BP3500", () => canHit({ battle: [x] }, { battle: [high] }, x, high), true],
    ["レジスト持ちBP1000", () => canHit({ battle: [x] }, { battle: [res] }, x, res), true],
  ];
});
card("XG4-058", "これが自軍バトルエリアの最後に並んでいる間、これ以外の自軍Sユニットはアタックされない", (x) => {
  const a = u(); const s = u(); const m = u({ size: "M" }); const veh = v();
  return [
    ["最後・味方S", () => canHit({ battle: [a] }, { battle: [s, x] }, a, s), false],
    ["最後・味方M", () => canHit({ battle: [a] }, { battle: [m, x] }, a, m), true],
    ["最後・これ自身", () => canHit({ battle: [a] }, { battle: [s, x] }, a, x), true],
    ["最後でない", () => canHit({ battle: [a] }, { battle: [x, s] }, a, s), true],
    ["うしろにビークルが並んでいる", () => canHit({ battle: [a] }, { battle: [s, x, veh] }, a, s), true],
  ];
});
card("XG4-092", "カテゴリにDAを持たない、特徴「男」または「女」を持つユニットにアタックできない", (x) => {
  const man = u({ features: ["男"] }); const woman = u({ features: ["女"] }); const da = u({ features: ["男"], category: ["OT", "DA"] }); const none = u();
  return [
    ["男", () => canHit({ battle: [x] }, { battle: [man] }, x, man), false],
    ["女", () => canHit({ battle: [x] }, { battle: [woman] }, x, woman), false],
    ["男・DAを含む", () => canHit({ battle: [x] }, { battle: [da] }, x, da), true],
    ["どちらもない", () => canHit({ battle: [x] }, { battle: [none] }, x, none), true],
  ];
});
card("XG5-091", "特徴「男」または「女」を持つユニットにアタックすることができない", (x) => {
  const man = u({ features: ["男"], category: "DA" }); const woman = u({ features: ["女"] }); const none = u();
  return [["男（DAでも）", () => canHit({ battle: [x], command: [op({ category: "DA" })] }, { battle: [man] }, x, man), false], ["女", () => canHit({ battle: [x] }, { battle: [woman] }, x, woman), false], ["どちらもない", () => canHit({ battle: [x] }, { battle: [none] }, x, none), true]];
});
for (const id of ["XG5-018", "XG5-019"])
  card(id, "DAを持たないユニットにアタックすることができない", (x) => {
    const n = u(); const da = u({ category: "DA" }); const two = u({ category: ["MA", "DA"] });
    return [["WB", () => canHit({ battle: [x] }, { battle: [n] }, x, n), false], ["DA", () => canHit({ battle: [x] }, { battle: [da] }, x, da), true], ["DAを含む", () => canHit({ battle: [x] }, { battle: [two] }, x, two), true]];
  });
card("XG6-012", "自軍「タイタンボーイ」があるとき、これはアタックすることができない", (x) => {
  const d = u(); const t = () => u({ name: "タイタンボーイ" });
  return [
    ["いない", () => canHit({ battle: [x] }, { battle: [d, t()] }, x, d), true],
    ["ラッシュエリア", () => canHit({ battle: [x], rush: [t()] }, { battle: [d] }, x, d), false],
    ["バトルエリア", () => canHit({ battle: [x, t()] }, { battle: [d] }, x, d), false],
    ["コマンドゾーンにあるだけ", () => canHit({ battle: [x], command: [t()] }, { battle: [d] }, x, d), true],
  ];
});
for (const id of ["XG6-022", "XG7-029"])
  card(id, "敵軍ユニットにアタックされない", (x) => {
    const a = u(); const w = u({ size: "L", text: "※ウイング" });
    return [["S", () => canHit({ battle: [a] }, { battle: [x] }, a, x), false], ["ウイングのL", () => canHit({ battle: [w] }, { battle: [x] }, w, x), false]];
  });
card("XG6-030", "自軍コマンドがすべてホールド状態なら、敵軍Sユニットにアタックされない", (x) => {
  const a = u(); const m = u({ size: "M" });
  return [
    ["全部ホールド", () => canHit({ battle: [a] }, { battle: [x], command: [op({}, H), op({}, H)] }, a, x), false],
    ["全部ホールド・M", () => canHit({ battle: [m] }, { battle: [x], command: [op({}, H)] }, m, x), true],
    ["1つリリース", () => canHit({ battle: [a] }, { battle: [x], command: [op({}, H), op()] }, a, x), true],
    ["相手のコマンドは見ない", () => canHit({ battle: [a], command: [op()] }, { battle: [x], command: [op({}, H)] }, a, x), false],
  ];
});
for (const id of ["XG6-057", "XG6-059", "XG7-051"])
  card(id, "BP3000以上のユニットにアタックされない", (x) => {
    const a = u({ bp: 2500 }); const b = u({ bp: 3000 }); const up = u({ bp: 2500 }, { bpModifier: 500 });
    return [["BP2500", () => canHit({ battle: [a] }, { battle: [x] }, a, x), true], ["BP3000", () => canHit({ battle: [b] }, { battle: [x] }, b, x), false], ["2500に+500", () => canHit({ battle: [up] }, { battle: [x] }, up, x), false]];
  });
card("XG6-063", "DAを持つコマンドがないとき、アタックすることができない", (x) => {
  const d = u();
  return [
    ["ない", () => canHit({ battle: [x], command: [op()] }, { battle: [d] }, x, d), false],
    ["自軍のDA", () => canHit({ battle: [x], command: [op({ category: "DA" }, H)] }, { battle: [d] }, x, d), true],
    ["敵軍のDA（自軍の限定がない）", () => canHit({ battle: [x] }, { battle: [d], command: [op({ category: "DA" })] }, x, d), true],
  ];
});
for (const id of ["XG6-065", "XG7-009"])
  card(id, "自軍Lユニットがあれば、敵軍ユニットにアタックされない", (x) => {
    const a = u(); const l = () => u({ size: "L" });
    return [
      ["Lがラッシュエリア", () => canHit({ battle: [a] }, { battle: [x], rush: [l()] }, a, x), false],
      ["Lがバトルエリア", () => canHit({ battle: [a] }, { battle: [x, l()] }, a, x), false],
      ["いない", () => canHit({ battle: [a, l()] }, { battle: [x], command: [l()] }, a, x), true],
      ["XLはLではない", () => canHit({ battle: [a] }, { battle: [x], rush: [u({ size: "XL" })] }, a, x), true],
    ];
  });
card("XG7-043", "これ以外の自軍ユニットがあれば、これはストライクできない", (x) => [
  ["1体だけ", () => canStrike({ battle: [x] }, { battle: [u()] }, x), true],
  ["ラッシュエリアの味方", () => canStrike({ battle: [x], rush: [u()] }, {}, x), false],
  ["ビークルだけ", () => canStrike({ battle: [x], rush: [v()] }, {}, x), true],
]);
card("XG1-061", "これはライドオフしたときストライクできない", (x0, x = { ...x0, ...UP }) => [["ライドオフしていない", () => canStrike({ battle: [x] }, {}, x), true]]);
card("XG4-081", "これはライドオフしたときストライクできない", (x0, x = { ...x0, ...UP }) => [["ライドオフしていない", () => canStrike({ battle: [x] }, {}, x), true]]);
for (const id of ["XG3-079"])
  card(id, "敵軍ラッシュエリアのユニットにアタックできる", (x) => {
    const r = u(); const b = u(); const o = u();
    return [["ラッシュエリア", () => canHit({ battle: [x, o] }, { rush: [r], battle: [b] }, x, r), true], ["バトルエリアも", () => canHit({ battle: [x] }, { rush: [r], battle: [b] }, x, b), true], ["ほかのユニットは届かない", () => canHit({ battle: [x, o] }, { rush: [r], battle: [b] }, o, r), false]];
  });
card("XG1-021", "敵軍ラッシュエリアのホールド状態のユニットにアタックできる", (x) => {
  const r = u(); const h = u({}, HELD);
  return [["リリース状態", () => canHit({ battle: [x] }, { rush: [r, h] }, x, r), false], ["ホールド状態", () => canHit({ battle: [x] }, { rush: [r, h] }, x, h), true]];
});
card("XG1-035", "このカードに重ねたユニットは、敵軍ラッシュエリアのユニットにアタックできる", (x) => {
  const r = u(); const host = u({ size: "L" }, { stackedCards: [x] }); const o = u({ size: "L" });
  return [["重ねたユニット", () => canHit({ battle: [host, o] }, { rush: [r] }, host, r), true], ["ほかのユニット", () => canHit({ battle: [host, o] }, { rush: [r] }, o, r), false]];
});
