// カード名を宣言する窓（XG2-011 気伝武人ウォンタイガー【虎の子大秘術】）の絞り込み（2026-12-22 案C 改のモックに合わせる）。
// 宣言できるカード名はゲームの全カード名（1,535件）なので、1列に並べると「次へ」を何百回も押すことになっていた。
// 最初の画面に、上から:
//   - 相手が見せたカード（多い順）: 場・コマンド・常駐・捨札・オモテ向きのパワーなどのカード名を、小さなボタンで横に並べる。
//   - ほかのカード名（読みで探す）: かなの行（ア〜ワ）→ 1文字目 → 候補に残る次の文字だけのボタン。続きが1通りの分は自動で入る。
//     漢字・英字の名前も読みで出る（engine の cardNameReading。英字の略号はルビの正式名で読む）。入れた読みの候補は、ルビを添えて
//     7件ずつ並べる（入らない分は「次へ」）。
//   - 作品から探す: スーパー戦隊・仮面ライダー・メタルヒーロー他 → 作品 → 名前。
//   - 「〜を宣言」「宣言しない」: 名前を押すと選ぶだけで、宣言は「〜を宣言」で決める。
// XG4-031 ロケットブースター（2026-12-27）も同じ窓。宣言した名前のSユニットに自分が使う効果なので、最初に並べるのは自分のSユニットで、
// 「自分のSユニットをすべて見る」「相手が見せたカード」からも探せる。宣言は必ず行うので「宣言しない」はない。
// 窓の状態は画面だけのもの（エンジンには名前を選ぶ手と見送る手しかない）。
import type { CardDefinition, EngineApi, GameState, PlayerId } from "../engineApi";

/** カード名を宣言する選択の effectId。 */
export const NAME_DECLARE_EFFECTS: ReadonlySet<string> = new Set(["xg2_011_tora_no_ko", "rocket_booster"]);
/** 自分のSユニットを先頭に並べる宣言（ほかは相手が見せたカード）。 */
export const OWN_UNITS_FIRST_EFFECTS: ReadonlySet<string> = new Set(["rocket_booster"]);

export type NamePickStage =
  /** 読みで探す（入力が空で行も選んでいなければ最初の画面）。page は候補の一覧の何ページ目か。 */
  | { stage: "kana"; prefix: string; history: string[]; row?: string; page?: number }
  | { stage: "works"; series?: string; work?: string; page?: number }
  /** 自分のSユニット／相手が見せたカードの一覧（自分のSユニットを先頭に並べる窓だけ）。 */
  | { stage: "list"; who: "own" | "enemy"; page?: number };

/** 最初の画面（相手が見せたカードと、かなの行のボタン）。 */
export const NAME_PICK_TOP: NamePickStage = { stage: "kana", prefix: "", history: [] };

/** 窓の並べ方: chip は文字の幅の小さなボタン（横に並ぶ）、row は窓の幅、half は窓の半分（下の「宣言する・宣言しない」）。 */
export type NamePickStyle = "chip" | "row" | "half";

export type NamePickEntry =
  /** 見出し・説明の行（ボタンではない）。 */
  | { kind: "heading"; text: string; tone: "head" | "body" | "dim" }
  /** カード名（押すとその名前を選ぶ。宣言は下の「〜を宣言」）。 */
  | { kind: "name"; name: string; label: string; style: NamePickStyle }
  /** 窓の中の移動（文字・行・作品・ページ・戻る）。 */
  | { kind: "nav"; label: string; next: NamePickStage; style: NamePickStyle }
  /** 選んだ名前を宣言する。 */
  | { kind: "declare"; name: string; label: string; style: NamePickStyle };

export type NamePickOptions = {
  /** 選んでいる名前（「〜を宣言」のボタンが出る）。 */
  selected?: string | null;
  /** 候補の一覧を1ページに何件並べるか。 */
  listLimit?: number;
  /** 相手が見せたカードを何件まで並べるか（0 なら見せたカードの欄を出さない）。 */
  seenLimit?: number;
  /** 先頭に並べるカード（省略時は相手が見せたカード）。 */
  lead?: "enemy" | "own";
};

/** 相手が見せたカードを最初の画面に並べる数の上限。 */
export const SEEN_LIMIT = 12;
/** 候補の一覧を1ページに並べる数（窓に入りきらないときは減らす）。 */
export const NAME_LIST_LIMIT = 7;
/** 次の文字がこれより多いときは、先に行を選ぶ。 */
const NEXT_KEYS_LIMIT = 15;

const KANA_ROWS: readonly [string, string][] = [
  ["ア", "ァアィイゥウヴェエォオ"],
  ["カ", "カガキギクグケゲコゴヵヶ"],
  ["サ", "サザシジスズセゼソゾ"],
  ["タ", "タダチヂッツヅテデトド"],
  ["ナ", "ナニヌネノ"],
  ["ハ", "ハバパヒビピフブプヘベペホボポ"],
  ["マ", "マミムメモ"],
  ["ヤ", "ャヤュユョヨ"],
  ["ラ", "ラリルレロ"],
  ["ワ", "ヮワヰヱヲンー"],
];

function rowOf(ch: string): string {
  return KANA_ROWS.find(([, chars]) => chars.includes(ch))?.[0] ?? "ワ";
}

const ROW_ORDER = KANA_ROWS.map(([, chars]) => chars).join("");
const byKana = (a: string, b: string) => ROW_ORDER.indexOf(a) - ROW_ORDER.indexOf(b);

/** ひらがなをカタカナにし、かな以外を除く（engine に読みの表がないときの読み）。 */
export function kanaOnly(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[^\u30a1-\u30faー]/g, "");
}

type NameIndex = {
  names: string[];
  reading: Map<string, string>;
  ruby: Map<string, string>;
  works: Map<string, string[]>;
  /** 作品の並び（カードデータに出てくる順）。 */
  workOrder: string[];
};

const indexCache = new WeakMap<readonly string[], NameIndex>();

function buildIndex(engine: EngineApi, state: GameState, names: readonly string[]): NameIndex {
  const cached = indexCache.get(names);
  if (cached) return cached;
  const reading = new Map<string, string>();
  const ruby = new Map<string, string>();
  for (const name of names) {
    reading.set(name, engine.cardNameReading ? kanaOnly(engine.cardNameReading(name)) : kanaOnly(name));
    const r = engine.cardNameRuby?.(name);
    if (r) ruby.set(name, r);
  }
  const wanted = new Set(names);
  const works = new Map<string, string[]>();
  const workOrder: string[] = [];
  for (const def of Object.values(state.definitions) as CardDefinition[]) {
    if (!def?.name || !wanted.has(def.name)) continue;
    for (const work of (def as { works?: string[] }).works ?? []) {
      if (!workOrder.includes(work)) workOrder.push(work);
      const list = works.get(work) ?? [];
      if (!list.includes(def.name)) list.push(def.name);
      works.set(work, list);
    }
  }
  const index = { names: [...names], reading, ruby, works, workOrder };
  indexCache.set(names, index);
  return index;
}

/** 作品のまとまり（スーパー戦隊・仮面ライダー・メタルヒーロー他）。 */
export const WORK_SERIES = ["スーパー戦隊", "仮面ライダー", "メタルヒーロー・その他"] as const;

const SENTAI_WITHOUT_WORD = new Set(["ジャッカー電撃隊", "バトルフィーバーJ", "超電子バイオマン", "超新星フラッシュマン"]);

export function workSeries(work: string): (typeof WORK_SERIES)[number] {
  if (work.includes("戦隊") || SENTAI_WITHOUT_WORD.has(work)) return "スーパー戦隊";
  if (work.includes("ライダー") || work.includes("電王")) return "仮面ライダー";
  return "メタルヒーロー・その他";
}

/** 相手が見せたカード名と枚数（多い順。同じ数なら見えた順）。宣言できる名前だけ。 */
export function seenEnemyNames(state: GameState, viewer: PlayerId, declarable: readonly string[]): { name: string; count: number }[] {
  const enemy = viewer === "player1" ? "player2" : "player1";
  const p = state.players[enemy] as unknown as Record<string, { cardId: string; faceDown?: boolean }[] | undefined>;
  const allowed = new Set(declarable);
  const counts = new Map<string, number>();
  for (const zone of ["battle", "rush", "command", "operation", "discard", "power", "exile", "commander"]) {
    for (const card of p[zone] ?? []) {
      if (card.faceDown) continue;
      const name = state.definitions[card.cardId]?.name;
      if (!name || !allowed.has(name)) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/**
 * 自分のSユニットのカード名（宣言できる名前だけ）。場 → 手札 → そのほか（読みの順）。
 * 「そのほか」は山札と、捨札・コマンド・パワー（ダメージを含む）などをまとめて読みの順に並べる（山札の並びや、どれがダメージになっているかが
 * 分からないように、置き場も枚数も書かない）。対人戦では山札の中身が送られないので、見えているカードだけになる。
 */
export function ownSmallUnitNames(state: GameState, viewer: PlayerId, declarable: readonly string[], readingOf: (name: string) => string): string[] {
  const p = state.players[viewer] as unknown as Record<string, { cardId: string }[] | undefined>;
  const allowed = new Set(declarable);
  const namesIn = (zones: string[]) => {
    const out: string[] = [];
    for (const zone of zones) {
      for (const card of p[zone] ?? []) {
        const def = state.definitions[card.cardId] as CardDefinition | undefined;
        if (def?.type === "unit" && def.size === "S" && allowed.has(def.name)) out.push(def.name);
      }
    }
    return out;
  };
  const rest = [...new Set(namesIn(["deck", "discard", "command", "power", "operation", "exile"]))].sort((a, b) => (readingOf(a) < readingOf(b) ? -1 : readingOf(a) > readingOf(b) ? 1 : 0));
  return [...new Set([...namesIn(["rush", "battle", "hand"]), ...rest])];
}

/** 名前のボタンの言葉（相手が見せた枚数・ルビの正式名を添える。選んでいる名前には ✓）。 */
function nameLabel(index: NameIndex, name: string, seen: Map<string, number>, selected: string | null | undefined, withRuby: boolean): string {
  const ruby = withRuby ? index.ruby.get(name) : undefined;
  return `${selected === name ? "✓ " : ""}${name}${seen.has(name) ? ` ×${seen.get(name)}` : ""}${ruby ? `（${rubyOnly(name, ruby)}）` : ""}`;
}

/** ルビの付いた部分だけ（「仮面ライダークウガTF」と「…タイタンフォーム」から「タイタンフォーム」）。 */
function rubyOnly(name: string, ruby: string): string {
  let head = 0;
  while (head < name.length && head < ruby.length && name[head] === ruby[head]) head++;
  let tail = 0;
  while (tail < name.length - head && tail < ruby.length - head && name[name.length - 1 - tail] === ruby[ruby.length - 1 - tail]) tail++;
  return ruby.slice(head, ruby.length - tail) || ruby;
}

/** 読みで探すときの、今の候補（読みが prefix で始まる名前、読みの順）。 */
export function kanaCandidates(index: NameIndex, prefix: string): string[] {
  return index.names
    .filter((n) => index.reading.get(n)!.startsWith(prefix))
    .sort((a, b) => (index.reading.get(a)! < index.reading.get(b)! ? -1 : index.reading.get(a)! > index.reading.get(b)! ? 1 : 0));
}

/** 文字を足したあと、候補の読みがみな同じ文字で続く分を自動で入れる（「カメ」→「カメンライダー」）。 */
function extendPrefix(index: NameIndex, prefix: string): string {
  const candidates = kanaCandidates(index, prefix).map((n) => index.reading.get(n)!);
  if (candidates.length <= 1) return prefix;
  let common = prefix;
  for (;;) {
    const next = candidates[0]![common.length];
    if (!next || !candidates.every((r) => r[common.length] === next)) return common;
    common += next;
  }
}

/** 候補の一覧の1ページと、前後のページへのボタン。 */
function pageOf(all: string[], page: number, limit: number, at: (page: number) => NamePickStage, name: (n: string) => NamePickEntry): NamePickEntry[] {
  const pages = Math.max(1, Math.ceil(all.length / limit));
  const p = Math.min(Math.max(0, page), pages - 1);
  const out: NamePickEntry[] = [];
  if (p > 0) out.push({ kind: "nav", label: `▲ 前へ（${p * limit}件）`, next: at(p - 1), style: "row" });
  out.push(...all.slice(p * limit, (p + 1) * limit).map(name));
  const rest = all.length - (p + 1) * limit;
  if (rest > 0) out.push({ kind: "nav", label: `▼ 次へ（あと${rest}件）`, next: at(p + 1), style: "row" });
  return out;
}

/**
 * 窓に並べるもの（上から順。最後に窓の「宣言しない」が続く）。2026-12-22 のモック（案C 改）の並び:
 *   相手が見せたカード（多い順） → ほかのカード名（読みで探す）: 入れた読み・行または次の文字のボタン → 候補の一覧（ルビ付き）
 *   → 作品から探す → 「〜を宣言」「宣言しない」。
 */
export function namePickEntries(
  engine: EngineApi,
  state: GameState,
  viewer: PlayerId,
  declarable: readonly string[],
  stage: NamePickStage,
  options: NamePickOptions = {},
): NamePickEntry[] {
  const index = buildIndex(engine, state, declarable);
  const seenList = seenEnemyNames(state, viewer, declarable);
  const ownFirst = options.lead === "own";
  // 枚数を添えるのは相手が見せたカードだけ。自分のSユニットを先頭に並べる窓では、相手の一覧でだけ添える。
  const seen = new Map(ownFirst && !(stage.stage === "list" && stage.who === "enemy") ? [] : seenList.map((s) => [s.name, s.count]));
  const own = ownFirst ? ownSmallUnitNames(state, viewer, declarable, (n) => index.reading.get(n) ?? n) : [];
  const selected = options.selected ?? null;
  const limit = Math.max(1, options.listLimit ?? NAME_LIST_LIMIT);
  const chipName = (n: string): NamePickEntry => ({ kind: "name", name: n, label: nameLabel(index, n, seen, selected, false), style: "chip" });
  const rowName = (n: string): NamePickEntry => ({ kind: "name", name: n, label: nameLabel(index, n, seen, selected, true), style: "row" });
  const declare: NamePickEntry[] = selected && declarable.includes(selected) ? [{ kind: "declare", name: selected, label: `${selected}を宣言`, style: "half" }] : [];
  const seenLimit = options.seenLimit ?? SEEN_LIMIT;
  const seenPart: NamePickEntry[] =
    seenLimit <= 0
      ? []
      : ownFirst
        ? own.length > 0
          ? [{ kind: "heading", text: "自分のSユニット", tone: "head" }, ...own.slice(0, seenLimit).map(chipName)]
          : []
      : seenList.length > 0
        ? [{ kind: "heading", text: "相手が見せたカード（多い順）", tone: "head" }, ...seenList.slice(0, seenLimit).map((s) => chipName(s.name))]
        : [{ kind: "heading", text: "相手が見せたカードはまだない", tone: "dim" }];
  if (stage.stage === "kana") {
    const out: NamePickEntry[] = [...seenPart, { kind: "heading", text: "ほかのカード名（読みで探す）", tone: "head" }];
    out.push({ kind: "heading", text: stage.prefix ? `読み: ${stage.prefix}${stage.row ? `　（${stage.row}行）` : ""}` : stage.row ? `読み: （${stage.row}行）` : "読み: 下の文字ボタンで入れる", tone: stage.prefix || stage.row ? "body" : "dim" });
    const candidates = kanaCandidates(index, stage.prefix);
    const nextChars = [...new Set(candidates.map((n) => index.reading.get(n)![stage.prefix.length]).filter((c): c is string => !!c))].sort(byKana);
    const press = (ch: string): NamePickEntry => ({
      kind: "nav",
      label: ch,
      style: "chip",
      next: { stage: "kana", prefix: extendPrefix(index, stage.prefix + ch), history: [...stage.history, stage.prefix] },
    });
    const rowKey = (row: string): NamePickEntry => ({ kind: "nav", label: stage.prefix ? `${row}行` : row, style: "chip", next: { ...stage, row, page: 0 } });
    if (!stage.prefix && !stage.row) {
      // 最初の画面: かなの行（ア〜ワ）。行 → 1文字目の順に入れる。
      out.push(...[...new Set(nextChars.map(rowOf))].map(rowKey));
      out.push({ kind: "heading", text: "行→1文字目の順。漢字や英字の名前も読みで出ます", tone: "dim" });
      if (ownFirst) {
        if (own.length > seenLimit) out.push({ kind: "nav", label: `自分のSユニットをすべて見る（${own.length}件）`, next: { stage: "list", who: "own" }, style: "chip" });
        if (seenList.length > 0) out.push({ kind: "nav", label: `相手が見せたカード（${seenList.length}件）`, next: { stage: "list", who: "enemy" }, style: "chip" });
      }
      out.push({ kind: "nav", label: "作品から探す", next: { stage: "works" }, style: ownFirst ? "chip" : "row" });
      return [...out, ...declare];
    }
    // 次の文字が多いときは、先に行を選ぶ（入力が空なら、行を選んだあとの1文字目）。
    const keys = stage.row !== undefined ? nextChars.filter((c) => rowOf(c) === stage.row) : nextChars.length > NEXT_KEYS_LIMIT ? null : nextChars;
    if (keys === null) {
      out.push({ kind: "heading", text: "次の文字の行（候補にあるものだけ）", tone: "head" });
      out.push(...[...new Set(nextChars.map(rowOf))].map(rowKey));
    } else if (keys.length > 0) {
      out.push({ kind: "heading", text: stage.prefix ? "次の文字（候補にあるものだけ）" : "1文字目", tone: "head" });
      out.push(...keys.map(press));
    }
    if (stage.row !== undefined && stage.prefix) out.push({ kind: "nav", label: "行を選び直す", next: { ...stage, row: undefined, page: 0 }, style: "chip" });
    if (stage.history.length > 0)
      out.push({ kind: "nav", label: "1字消す", next: { stage: "kana", prefix: stage.history[stage.history.length - 1]!, history: stage.history.slice(0, -1) }, style: "chip" });
    out.push({ kind: "nav", label: "最初から", next: NAME_PICK_TOP, style: "chip" });
    if (stage.prefix) {
      out.push({ kind: "heading", text: `${candidates.length}件（ルビも読みに含む）`, tone: "dim" });
      out.push(...pageOf(candidates, stage.page ?? 0, limit, (page) => ({ ...stage, page }), rowName));
    }
    return [...out, ...declare];
  }
  const top: NamePickEntry = { kind: "nav", label: "最初の画面に戻る", next: NAME_PICK_TOP, style: "chip" };
  if (stage.stage === "list") {
    const names = stage.who === "own" ? own : seenList.map((s) => s.name);
    return [
      { kind: "heading", text: `${stage.who === "own" ? "自分のSユニット" : "相手が見せたカード（多い順）"}: ${names.length}件`, tone: "head" },
      ...pageOf(names, stage.page ?? 0, limit, (page) => ({ ...stage, page }), rowName),
      top,
      ...declare,
    ];
  }
  // 作品から探す
  const out: NamePickEntry[] = [...seenPart, { kind: "heading", text: `作品から探す${stage.series ? `: ${stage.series}` : ""}${stage.work ? ` › ${stage.work}` : ""}`, tone: "head" }];
  if (!stage.series) {
    out.push(
      ...WORK_SERIES.filter((s) => index.workOrder.some((w) => workSeries(w) === s)).map(
        (s): NamePickEntry => ({ kind: "nav", label: s, next: { stage: "works", series: s }, style: "row" }),
      ),
      top,
    );
    return [...out, ...declare];
  }
  if (!stage.work) {
    const works = index.workOrder.filter((w) => workSeries(w) === stage.series);
    out.push(
      ...pageOf(works, stage.page ?? 0, limit, (page) => ({ ...stage, page }), (w) => ({ kind: "nav", label: `${w}（${index.works.get(w)!.length}件）`, next: { stage: "works", series: stage.series, work: w }, style: "row" })),
      { kind: "nav", label: "まとまりを選び直す", next: { stage: "works" }, style: "chip" },
      top,
    );
    return [...out, ...declare];
  }
  const inWork = [...(index.works.get(stage.work) ?? [])].sort((a, b) => (index.reading.get(a)! < index.reading.get(b)! ? -1 : 1));
  out.push(
    { kind: "heading", text: `${inWork.length}件`, tone: "dim" },
    ...pageOf(inWork, stage.page ?? 0, limit, (page) => ({ ...stage, page }), rowName),
    { kind: "nav", label: "作品を選び直す", next: { stage: "works", series: stage.series }, style: "chip" },
    top,
  );
  return [...out, ...declare];
}

/** 窓の題（2行目）。「宣言するカード名を選ぶ（任意）」。 */
export const NAME_PICK_QUESTION = "宣言するカード名を選ぶ（任意）";
/** 窓の題の下の説明。 */
export const NAME_PICK_HINT = "相手が見せた名前が先頭。ほかは文字ボタンで探します";
/** 自分のSユニットを先頭に並べる窓の、題（宣言は必ず行う）と説明。 */
export const NAME_PICK_QUESTION_OWN = "宣言するカード名を選ぶ";
export const NAME_PICK_HINT_OWN = "どのカード名でも宣言できます。場に無くてもかまいません";
