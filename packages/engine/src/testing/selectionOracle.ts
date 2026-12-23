/**
 * カードの文面の「…を1体選び」から、選べるカードの条件を読み取る（エンジンの実装とは別に読む）。
 * 選択が開いた場面に「条件を全部満たすカード」と「条件を1つだけ外したカード」を足して、候補が文面どおりかを見る
 * （testing/selectionAudit.ts）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance } from "../types/game";

export type Zone = "battle" | "rush" | "command" | "power" | "hand" | "discard" | "deck" | "operation";
export type Side = "own" | "enemy" | "any";
export type Attr = {
  type: "unit" | "vehicle" | "operation";
  size: string;
  cats: string[];
  bp: number;
  cost: number;
  plus?: boolean;
  features: string[];
  cn?: number | string;
  sp?: number | string;
  words: string[];
  name?: string;
  resident?: boolean;
  held?: boolean;
  faceDown?: boolean;
  addCond?: boolean;
};
export type Atom = { label: string; ok: (a: Attr) => boolean; make: (a: Attr) => void; miss: Array<(a: Attr) => void>; /** ほかの満たし方（※「X」としてつかえる 等） */ also?: Array<(a: Attr) => void>; ladder?: "cost" | "bp"; dynamic?: "le" | "ge" | "eq" };
export type Phrase = { alt?: Phrase; raw: string; side: Side; zones: Zone[]; atoms: Atom[]; leftover: string; count: string; optional: boolean; byOpponent: boolean };

const CATS = ["WB", "MA", "OT", "ET", "DA"];
const FILLER_FEATURE = "見張り用";
export const baseAttr = (): Attr => ({ type: "unit", size: "S", cats: ["WB"], bp: 3000, cost: 2, features: [FILLER_FEATURE], words: [] });

export const normalizeText = (t: string) =>
  t
    .normalize("NFKC")
    .replace(/\([^()]*\)/g, "")
    .replace(/\s+/g, "");

type Rule = [RegExp, (m: RegExpExecArray) => Atom | Atom[] | null];
const others = (cats: string[]) => CATS.filter((c) => !cats.includes(c));
const setSize = (size: string) => (a: Attr) => { a.type = "unit"; a.size = size; };
const sizeAtom = (sizes: string[], type: "unit" | "vehicle" = "unit"): Atom => ({
  label: `${sizes.join("/")}${type}`,
  ok: (a) => a.type === type && sizes.includes(a.size),
  make: (a) => { a.type = type; a.size = sizes[0]!; if (type === "vehicle") a.bp = 0; },
  miss: ["S", "M", "SC", "L", "XL"].filter((s) => !sizes.includes(s)).map((s) => (a: Attr) => { a.size = s; }),
});
const typeAtom = (type: Attr["type"], misses: Attr["type"][]): Atom => ({ label: type, ok: (a) => a.type === type, make: (a) => { a.type = type; }, miss: misses.map((t) => (a: Attr) => { a.type = t; }) });
const featureAtom = (names: string[]): Atom => ({ label: `特徴${names.join("|")}`, ok: (a) => names.some((n) => a.features.includes(n)), make: (a) => { a.features = [names[0]!]; }, miss: [(a) => { a.features = [FILLER_FEATURE]; }] });
const noFeatureAtom = (names: string[]): Atom => ({ label: `特徴でない${names.join("|")}`, ok: (a) => !names.some((n) => a.features.includes(n)), make: (a) => { a.features = [FILLER_FEATURE]; }, miss: names.map((n) => (a: Attr) => { a.features = [n]; }) });
const wordAtom = (w: string): Atom => ({ label: w, ok: (a) => a.words.includes(w), make: (a) => { a.words.push(w); }, miss: [(a) => { a.words = a.words.filter((x) => x !== w); }] });
const noWordAtom = (w: string): Atom => ({ label: `${w}なし`, ok: (a) => !a.words.includes(w), make: () => {}, miss: [(a) => { a.words.push(w); }] });
const quoted = (s: string) => [...s.matchAll(/「([^」]*)」/g)].map((m) => m[1]!);

/** 文面の語 → 条件。先に書いたものから順に当て、当たった語は文から消す。 */
const RULES: Rule[] = [
  [/((?:特徴)?「[^」]*」(?:または|か)?)+を持たない/, (m) => noFeatureAtom(quoted(m[0]))],
  [/カテゴリを(\d)つ以上持つ/, (m) => ({ label: `カテゴリ${m[1]}つ以上`, ok: (a) => a.cats.length >= +m[1]!, make: (a) => { a.cats = ["MA", "ET", "DA"].slice(0, +m[1]!); }, miss: [(a) => { a.cats = a.cats.slice(0, +m[1]! - 1); }] })],
  [/(?:カテゴリに)?(WB|MA|OT|ET|DA)と(WB|MA|OT|ET|DA)の両方を持つ/, (m) => ({ label: `${m[1]}と${m[2]}`, ok: (a) => a.cats.includes(m[1]!) && a.cats.includes(m[2]!), make: (a) => { a.cats = [m[1]!, m[2]!]; }, miss: [(a) => { a.cats = [m[1]!]; }, (a) => { a.cats = [m[2]!]; }] })],
  [/(WB|MA|OT|ET|DA)のみを持つ/, (m) => ({ label: `${m[1]}のみ`, ok: (a) => a.cats.length === 1 && a.cats[0] === m[1], make: (a) => { a.cats = [m[1]!]; }, miss: [(a) => { a.cats = [m[1]!, others([m[1]!])[0]!]; }, (a) => { a.cats = [others([m[1]!])[0]!]; }] })],
  [/(?:カテゴリに)?(WB|MA|OT|ET|DA)を持たない/, (m) => ({ label: `${m[1]}なし`, ok: (a) => !a.cats.includes(m[1]!), make: (a) => { a.cats = [others([m[1]!])[0]!]; }, miss: [(a) => { a.cats = [m[1]!]; }, (a) => { a.cats = [m[1]!, others([m[1]!])[0]!]; }] })],
  [/(?:カテゴリに)?((?:WB|MA|OT|ET|DA)(?:(?:または|か|、)(?:WB|MA|OT|ET|DA))*)(?:を持つ|の(?=[SMLカ自敵オユビ常]))/, (m) => { const cs = m[1]!.match(/WB|MA|OT|ET|DA/g)!; return { label: cs.join("|"), ok: (a) => cs.some((c) => a.cats.includes(c)), make: (a) => { a.cats = [cs[0]!, ...(cs.length === 1 ? [others(cs)[0]!] : [])]; }, miss: [(a) => { a.cats = [others(cs)[0]!]; }] }; }],
  [/本来のBPが(\d+)以下の/, (m) => ({ label: `本来BP${m[1]}以下`, ok: (a) => a.type === "unit" && a.bp <= +m[1]!, make: (a) => { a.bp = +m[1]!; }, miss: [(a) => { a.bp = +m[1]! + 500; }] })],
  [/BP(\d+)またはBP(\d+)またはBP(\d+)の/, (m) => { const v = [+m[1]!, +m[2]!, +m[3]!]; return { label: `BP${v.join("|")}`, ok: (a) => v.includes(a.bp), make: (a) => { a.bp = v[0]!; }, miss: [(a) => { a.bp = v[0]! + 500; }, (a) => { a.bp = v[1]! + 500; }] }; }],
  [/BPの下三桁が500の/, () => ({ label: "BP下三桁500", ok: (a) => a.bp % 1000 === 500, make: (a) => { a.bp = 2500; }, miss: [(a) => { a.bp = 3000; }] })],
  [/BP(\d+)以下の/, (m) => ({ label: `BP${m[1]}以下`, ok: (a) => a.type === "unit" && a.bp <= +m[1]!, make: (a) => { a.bp = +m[1]!; }, miss: [(a) => { a.bp = +m[1]! + 500; }] })],
  [/BP(\d+)以上の/, (m) => ({ label: `BP${m[1]}以上`, ok: (a) => a.type === "unit" && a.bp >= +m[1]!, make: (a) => { a.bp = +m[1]!; }, miss: [(a) => { a.bp = +m[1]! - 500; }] })],
  [/BP(\d+)の/, (m) => ({ label: `BP${m[1]}`, ok: (a) => a.bp === +m[1]!, make: (a) => { a.bp = +m[1]!; }, miss: [(a) => { a.bp = +m[1]! + 500; }, (a) => { a.bp = Math.max(500, +m[1]! - 500); }] })],
  [/(?:本来の)?必要パワーの数字が(\d+)以下の/, (m) => ({ label: `コスト${m[1]}以下`, ok: (a) => a.cost <= +m[1]!, make: (a) => { a.cost = +m[1]!; }, miss: [(a) => { a.cost = +m[1]! + 1; }] })],
  [/必要パワーに「\+」を持つ/, () => ({ label: "コスト+", ok: (a) => !!a.plus, make: (a) => { a.plus = true; }, miss: [(a) => { a.plus = false; }] })],
  [/(?:(?!エリア|から|ゾーン|敵軍|自軍|自分)[^、])*?同じ必要パワー(?:の数字)?(?:を持つ)?/, () => ({ label: "コスト=?", ok: () => true, make: () => {}, miss: [], ladder: "cost", dynamic: "eq" })],
  [/(?:自分の手札|自軍コマンド|自軍)?(?:(?!エリア|から|ゾーン|敵軍|自軍|自分)[^、])*?(?:数字|数|枚数|回数)以下の必要パワー(?:の数字)?を持(?:つ|ち)/, () => ({ label: "コスト≦?", ok: () => true, make: () => {}, miss: [], ladder: "cost", dynamic: "le" })],
  [/(?:自分の手札|自軍コマンド|自軍)?(?:(?!エリア|から|ゾーン|敵軍|自軍|自分)[^、])*?以上の必要パワーの数字を持つ/, () => ({ label: "コスト≧?", ok: () => true, make: () => {}, miss: [], ladder: "cost", dynamic: "ge" })],
  [/(?:(?!エリア|から|ゾーン|敵軍|自軍|自分)[^、])*?(?:BP(?:の合計)?|その合計|その)以下の(?:本来の)?BPを持つ|(?:そのBP|合計したBP|これのBP|戻したユニット)以下の(?:BPを持つ)?/, () => ({ label: "BP≦?", ok: () => true, make: () => {}, miss: [], ladder: "bp", dynamic: "le" })],
  [/追加条件を持たない/, () => ({ label: "追加条件なし", ok: (a) => !a.addCond, make: () => {}, miss: [(a) => { a.addCond = true; a.plus = true; }] })],
  [/追加条件を持つ/, () => ({ label: "追加条件あり", ok: (a) => !!a.addCond, make: (a) => { a.addCond = true; a.plus = true; }, miss: [(a) => { a.addCond = false; a.plus = false; }] })],
  [/ナンバーを持たない/, () => ({ label: "ナンバーなし", ok: (a) => a.cn === undefined, make: () => {}, miss: [(a) => { a.cn = 3; }, (a) => { a.cn = "RC"; }] })],
  [/ナンバーに数字を持つ/, () => ({ label: "ナンバー数字", ok: (a) => typeof a.cn === "number", make: (a) => { a.cn = 3; }, miss: [(a) => { a.cn = undefined; }, (a) => { a.cn = "RC"; }] })],
  [/(?:ナンバーに)?RCを持(?:つ|ち)/, () => ({ label: "RC", ok: (a) => a.cn === "RC", make: (a) => { a.cn = "RC"; }, miss: [(a) => { a.cn = undefined; }, (a) => { a.cn = 3; }] })],
  [/ホールド状態の/, () => ({ label: "ホールド", ok: (a) => !!a.held, make: (a) => { a.held = true; }, miss: [(a) => { a.held = false; }] })],
  [/リリース状態の/, () => ({ label: "リリース", ok: (a) => !a.held, make: (a) => { a.held = false; }, miss: [(a) => { a.held = true; }] })],
  [/「?SP1」?以上の/, () => ({ label: "SP1以上", ok: (a) => a.sp === 1, make: (a) => { a.sp = 1; }, miss: [(a) => { a.sp = undefined; }] })],
  [/特徴を(\d)つ以上持つ/, (m) => ({ label: `特徴${m[1]}つ以上`, ok: (a) => a.features.length >= +m[1]!, make: (a) => { a.features = ["甲", "乙", "丙", "丁"].slice(0, +m[1]!); }, miss: [(a) => { a.features = a.features.slice(0, +m[1]! - 1); }] })],
  [/((?:「[^」]*」(?:または|か)?)+)以外の/, (m) => { const ns = quoted(m[1]!); return { label: `名でない${ns.join("|")}`, ok: (a) => !ns.includes(a.name ?? ""), make: () => {}, miss: ns.map((n) => (a: Attr) => { a.name = n; }) }; }],
  [/数字を含む特徴を持つ/, () => ({ label: "数字の特徴", ok: (a) => a.features.some((f) => /[0-9一二三四五六七八九十]/.test(f)), make: (a) => { a.features = ["五人組"]; }, miss: [(a) => { a.features = [FILLER_FEATURE]; }] })],
  [/特徴「([^」]*)」または(ホワイト|ブラック)を持つ/, (m) => featureAtom([m[1]!, m[2]!])],
  [/カード名に「([^」]*)」を含まない/, (m) => ({ label: `名に${m[1]}なし`, ok: (a) => !(a.name ?? "").includes(m[1]!), make: () => {}, miss: [(a) => { a.name = `見張り${m[1]}`; }] })],
  [/カード名に「([^」]*)」を含む/, (m) => ({ label: `名に${m[1]}`, ok: (a) => (a.name ?? "").includes(m[1]!), make: (a) => { a.name = `見張り${m[1]}`; }, miss: [(a) => { a.name = undefined; }] })],
  [/特徴に色を持つ/, () => ({ label: "色の特徴", ok: (a) => a.features.some((f) => /レッド|ブルー|イエロー|ピンク|グリーン|ブラック|ホワイト/.test(f)), make: (a) => { a.features = ["レッド"]; }, miss: [(a) => { a.features = [FILLER_FEATURE]; }] })],
  [/モーフと特徴「([^」]*)」を持つ/, (m) => [wordAtom("モーフ"), featureAtom([m[1]!])]],
  [/(レジスト|ウイング|モーフ|チェイス|ブラスト)を持つ/, (m) => wordAtom(m[1]!)],
  [/(レジスト|ウイング|モーフ|チェイス|ブラスト)を持たない/, (m) => noWordAtom(m[1]!)],
  [/(?:本来の)?特徴(?:に)?((?:「[^」]*」(?:または|か|、)?)+)を持(?:つ|ち)/, (m) => featureAtom(quoted(m[1]!))],
];

/** 選ばれるものの名詞（最後に見る）。 */
const NOUNS: Rule[] = [
  [/SユニットまたはMユニット/, () => sizeAtom(["S", "M"])],
  [/Sユニット(?:の)?/, () => sizeAtom(["S"])],
  [/Mユニット(?:の)?/, () => sizeAtom(["M"])],
  [/(?<!X)Lユニット(?:の)?/, () => sizeAtom(["L"])],
  [/Sビークル(?:カード|の)?/, () => sizeAtom(["S"], "vehicle")],
  [/Mビークル(?:カード|の)?/, () => sizeAtom(["M"], "vehicle")],
  [/オペレーション(?:カード)?/, () => typeAtom("operation", ["unit"])],
  [/ビークル(?:カード)?/, () => ({ ...typeAtom("vehicle", ["unit"]), make: (a) => { a.type = "vehicle"; a.bp = 0; } })],
  [/ユニット(?:カード|の)?/, () => typeAtom("unit", ["vehicle"])],
];

const BOUNDARY = /。|⇒|→|◎|】|そうしたとき、|(?:た|る|い)とき、|なら、|ば、|(?:その|この)(?:後|あと|とき)、|してから、|かわりに|ホールドしなければ/g;

export function parseSelections(text: string): Phrase[] {
  const t = normalizeText(text);
  const out: Phrase[] = [];
  for (const m of t.matchAll(/選(び|ぶ|んで|ばせ|んだ後)/g)) {
    const before = t.slice(0, m.index);
    let start = 0;
    for (const b of before.matchAll(BOUNDARY)) start = b.index! + b[0].length;
    let raw = before.slice(start);
    // 「…を見て、…」「自軍コマンドゾーンから、…」の前の文は残す
    const countM = /を?((?:\d+(?:~\d+)?(?:体|枚|つ|台)(?:まで|ずつ)?|好きな(?:数|枚数)|すべて|それぞれ\d枚ずつ|まで))(?:相手に)?(?:ウラ向きのまま)?$/.exec(raw);
    const count = countM?.[1] ?? "";
    if (countM) raw = raw.slice(0, countM.index);
    const tail = t.slice(m.index);
    const sentenceEnd = tail.search(/。|$/);
    const optional = /てもよい|できる/.test(tail.slice(0, sentenceEnd < 0 ? undefined : sentenceEnd));
    out.push({ ...parseObject(stripPreamble(raw)), count, optional });
  }
  return out;
}

/** 選ぶものの前に付く「…ある間、」「…の数を数えて、」等を落とす。 */
const PREAMBLE = [
  /^.*?(?:を数えて|を数え|を合計して|を計算し|合計して?|必要パワーの数字を見て|ナンバーの数字を見て|カテゴリを見て|として)、/,
  /^.*?(?:ある|ない|いる|されている|している)間、/,
  /^.*?(?:フェイズ(?:中|開始時|終了時|を終えるとき)?|ターン(?:中|開始時)|ごとに1度だけ|1度だけ|(?:終える|勝つ|撃破する|置かれる)たび)、/,
  /^(?:「SP1」|SP1(?!以上)|※常駐|※|ただし、|また、|さらに|そして、|その後、|そうしたき、|SP\d+)/,
  /^.*?(?:手札に戻して|捨札にして|送って|シャッフルし)(?:から)?、/,
  /^.*?1枚につき、/,
];
export function stripPreamble(raw: string): string {
  let rest = raw;
  for (let i = 0; i < 4; i++) for (const re of PREAMBLE) rest = rest.replace(re, "");
  return rest;
}

/** 文面を読むときに空白を消すので、空白のあるカード名を戻す。 */
const SPACED: Record<string, string> = { 隊員コード153ショウ: "隊員コード153 ショウ" };
const asName = (n: string) => `これは「${n}」としてつかえる。`;
/** 「※これは「X」としてつかえる」で X を名乗るカードがあり、XG のカードの効果が X を選ぶ名前。 */
const ALIASED = new Set(["仮面ライダー1号", "仮面ライダー2号", "仮面ライダーアギトGF", "仮面ライダー龍騎", "仮面ライダー響鬼", "仮面ライダーカブトRF", "仮面ライダークウガ", "仮面ライダーディケイド", "仮面ライダーブレイド", "仮面ライダーファイズ", "仮面ライダーキバ", "仮面ライダー電王SF"]);

export function parseObject(raw: string): Omit<Phrase, "count" | "optional"> {
  let rest = raw;
  const byOpponent = /相手は|自分自身の|相手に/.test(rest);
  const atoms: Atom[] = [];
  const zones: Zone[] = [];
  const zone = (re: RegExp, z: Zone[]) => { if (re.test(rest)) { zones.push(...z); rest = rest.replace(re, ""); return true; } return false; };
  const up: Atom = { label: "オモテ", ok: (a) => !a.faceDown, make: () => {}, miss: [(a) => { a.faceDown = true; }] };
  const down: Atom = { label: "ウラ", ok: (a) => !!a.faceDown, make: (a) => { a.faceDown = true; }, miss: [(a) => { a.faceDown = false; }] };
  for (const [re, make] of RULES) {
    for (let i = 0; i < 3; i++) {
      const m = re.exec(rest);
      if (!m) break;
      const made = make(m);
      if (made) atoms.push(...(Array.isArray(made) ? made : [made]));
      rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
      if (i === 0 && atoms[atoms.length - 1]?.dynamic) break;
    }
  }
  // 条件の語（「自分の手札の枚数以上の必要パワー」等）を消した残りで、名詞の直前の軍を見る
  const sides = [...rest.matchAll(/敵軍|自軍|自分の|自分自身の|相手の/g)].map((x) => x[0]);
  const side: Side = sides.length === 0 ? "any" : /敵軍|自分自身|相手/.test(sides[sides.length - 1]!) ? "enemy" : "own";
  if (/オモテ向きの/.test(rest)) { atoms.push(up); rest = rest.replace(/オモテ向きの/g, ""); }
  if (/ウラ向きの/.test(rest)) { atoms.push(down); rest = rest.replace(/ウラ向きの/g, ""); }
  const S = "(?:自軍|敵軍|自分の|自分自身の|相手の)?";
  zone(new RegExp(`${S}バトルエリア(?:から|の|にある)?`), ["battle"]);
  zone(new RegExp(`${S}ラッシュエリア(?:から|の|にある)?`), ["rush"]);
  zone(new RegExp(`${S}コマンドゾーン(?:から|の|にある|か)?`), ["command"]);
  zone(new RegExp(`${S}パワーゾーン(?:から|の|にある|か)?`), ["power"]);
  zone(new RegExp(`${S}ゾーン(?:から|の|にある|か)?`), ["power", "command"]);
  zone(new RegExp(`${S}捨札(?:から|の|にある|か|を見て、)?`), ["discard"]);
  zone(new RegExp(`${S}手札(?:から|の|にある|か)?`), ["hand"]);
  zone(new RegExp(`${S}山札(?:から|の|を見て、?)`), ["deck"]);
  zone(new RegExp(`${S}常駐置き場(?:から|の|にある)?`), ["operation"]);
  for (const [re, make] of NOUNS) {
    const m = re.exec(rest);
    if (!m) continue;
    const made = make(m);
    if (made) atoms.push(...(Array.isArray(made) ? made : [made]));
    rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
    if (zones.length === 0 && !/カード/.test(m[0]) && !/^カード/.test(rest.slice(m.index)) && !/コマンド|パワー(?!の数字|を)/.test(rest)) zones.push("battle", "rush");
    break;
  }
  zone(new RegExp(`${S}コマンド$`), ["command"]);
  zone(new RegExp(`${S}パワー$`), ["power"]);
  zone(new RegExp(`${S}パワーから`), ["power"]);
  zone(/常駐している/, ["operation"]);
  const name = /((?:「[^」]+」(?:または|か)?)+)(?:のカード|のユニット|があれば|を|$)/.exec(rest);
  if (name) {
    const ns = quoted(name[1]!).map((n) => SPACED[n] ?? n);
    atoms.push({ label: `名${name[1]}`, ok: (a) => ns.includes(a.name ?? "") || ns.some((n) => a.words.includes(asName(n))), make: (a) => { a.name = ns[0]!; }, miss: [(a) => { a.name = undefined; }, (a) => { a.name = `${ns[0]}改`; }], also: [...ns.slice(1).map((n) => (a: Attr) => { a.name = n; }), ...ns.filter((n) => ALIASED.has(n)).map((n) => (a: Attr) => { a.name = undefined; a.words = [asName(n)]; })] });
    rest = rest.replace(name[0], "");
  }
  if (/エリアに/.test(rest)) { zones.push("battle", "rush"); rest = rest.replace(/エリアに|があれば/g, ""); }
  rest = rest.replace(/自軍|敵軍|自分の|自分自身の|相手の|相手は|カード|から|、|があれば|これ以外の|このユニット以外の|ライドされていない|ライドしていない|ライドしている|^の|の$|^を|を$|^に/g, "");
  return { raw, side, zones: [...new Set(zones)], atoms, leftover: rest, byOpponent };
}

/** 条件を全部満たすカードと、1つだけ外したカード。 */
export function witnesses(p: Phrase): Attr[] {
  const perfect = () => { const a = baseAttr(); for (const x of p.atoms) x.make(a); return a; };
  const all = [perfect()];
  for (const x of p.atoms) {
    for (const other of x.also ?? []) { const a = perfect(); other(a); all.push(a); }
    for (const miss of x.miss) { const a = perfect(); miss(a); all.push(a); }
    if (x.ladder === "cost") for (let c = 0; c <= 9; c++) all.push({ ...perfect(), cost: c });
    if (x.ladder === "bp") for (let b = 1000; b <= 16000; b += 1500) all.push({ ...perfect(), bp: b });
  }
  return all;
}

export function toDefinition(a: Attr, id: string): CardDefinition {
  return {
    id,
    name: a.name ?? id,
    type: a.type,
    category: a.cats.length === 1 ? a.cats[0] : a.cats,
    rarity: "N",
    expansion: "selection-audit",
    powerCost: a.addCond ? `${a.cost}+` : a.plus ? `${a.cost}+` : a.cost,
    ...(a.type === "operation" ? {} : { size: a.size }),
    ...(a.type === "unit" ? { bp: a.bp, sp: a.sp } : {}),
    ...(a.cn !== undefined ? { comboNumber: a.cn } : {}),
    features: a.features,
    text: a.words.map((w) => `※${w}`).join(" "),
    ...(a.addCond ? { rushAdditionalCondition: { conditionId: "send_s_unit_to_discard", text: "自軍Sユニット1体を捨札にする" } } : {}),
  } as unknown as CardDefinition;
}

export function toInstance(a: Attr, defId: string, instanceId: string, zone: Zone): CardInstance {
  return { instanceId, cardId: defId, ...(zone === "power" ? { faceDown: !!a.faceDown } : {}), ...(zone === "command" || zone === "battle" || zone === "rush" ? { commandHeld: !!a.held } : {}) } as CardInstance;
}

/** 文面の条件を満たすか（動く数字の条件は見ない）。「AかB」は alt で足す。 */
export function matches(p: Phrase, a: Attr, side: "own" | "enemy", zone: Zone): boolean {
  if ((p.side === "any" || side === p.side) && p.zones.includes(zone) && p.atoms.every((x) => x.ok(a))) return true;
  return !!p.alt && matches(p.alt, a, side, zone);
}
/** 「A|B」と書いた対象を読む（本文の「…か…」を、選択ごとに書き直したもの）。 */
export function phraseOf(object: string): Phrase {
  const [head, ...rest] = object.split("|");
  const p: Phrase = { ...parseObject(head!), count: "", optional: false };
  if (rest.length) p.alt = phraseOf(rest.join("|"));
  return p;
}
