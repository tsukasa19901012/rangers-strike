// カード名を宣言する窓（XG2-011 気伝武人ウォンタイガー【虎の子大秘術】）の絞り込み（2026-12-22 案C）。
// 宣言できるカード名はゲームの全カード名（1,535件）なので、1列に並べると「次へ」を何百回も押すことになっていた。
// 窓は3つの入口から名前に行き着く:
//   - 最初の画面: 相手が見せたカード名（場・コマンド・常駐・捨札・オモテ向きのパワーなど）を多い順に並べる。
//   - 読みで探す: かなの行 → 1文字目 → 候補に残る次の文字だけのボタン。続きが1通りの分は自動で入る（「カ」「メ」で
//     「カメンライダー」）。漢字・英字の名前も読みで出る（engine の cardNameReading。英字の略号はルビの正式名で読む）。
//   - 作品から探す: スーパー戦隊・仮面ライダー・メタルヒーロー他 → 作品 → 名前。
// 窓の状態は画面だけのもの（エンジンには名前を選ぶ手と見送る手しかない）。
import type { CardDefinition, EngineApi, GameState, PlayerId } from "../engineApi";

/** カード名を宣言する選択の effectId。 */
export const NAME_DECLARE_EFFECTS: ReadonlySet<string> = new Set(["xg2_011_tora_no_ko"]);

export type NamePickStage =
  | { stage: "top" }
  | { stage: "kana"; prefix: string; history: string[]; row?: string }
  | { stage: "works"; series?: string; work?: string };

export type NamePickEntry =
  /** 宣言するカード名（ボタンを押すとその名前を宣言する）。 */
  | { kind: "name"; name: string; label: string }
  /** 窓の中の移動（文字・行・作品・戻る）。key は文字ボタン（小さく並べる）。 */
  | { kind: "nav"; label: string; next: NamePickStage; key?: boolean };

/** 名前をこれ以下まで絞れたら、文字のボタンをやめて名前を並べる。 */
export const NAME_LIST_LIMIT = 8;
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

/** 名前のボタンの言葉（ルビの正式名と、相手が見せた枚数を添える）。 */
function nameLabel(index: NameIndex, name: string, seen: Map<string, number>, withRuby = true): string {
  const ruby = withRuby ? index.ruby.get(name) : undefined;
  // 見せた枚数を先に（狭い画面では行の後ろが切れるので）。
  return `宣言: ${name}${seen.has(name) ? ` ×${seen.get(name)}` : ""}${ruby ? `（${rubyOnly(name, ruby)}）` : ""}`;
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

/** 窓に並べるもの（上から順。最後に窓の「宣言しない」が続く）。 */
export function namePickEntries(engine: EngineApi, state: GameState, viewer: PlayerId, declarable: readonly string[], stage: NamePickStage): NamePickEntry[] {
  const index = buildIndex(engine, state, declarable);
  const seenList = seenEnemyNames(state, viewer, declarable);
  const seen = new Map(seenList.map((s) => [s.name, s.count]));
  const name = (n: string, withRuby = true): NamePickEntry => ({ kind: "name", name: n, label: nameLabel(index, n, seen, withRuby) });
  const top: NamePickStage = { stage: "top" };
  if (stage.stage === "top") {
    // 探す入口を先に（相手が見せたカードが多いと、窓に入りきらない分は「次へ」になるので）。
    return [
      { kind: "nav", label: "読みで探す（かなのボタン）", next: { stage: "kana", prefix: "", history: [] } },
      { kind: "nav", label: "作品から探す", next: { stage: "works" } },
      // 最初の画面はルビを添えない（見せた枚数が行に入りきるように）。
      ...seenList.map((s) => name(s.name, false)),
    ];
  }
  if (stage.stage === "kana") {
    const back: NamePickEntry[] = [];
    if (stage.row !== undefined) back.push({ kind: "nav", label: "行を選び直す", next: { ...stage, row: undefined } });
    if (stage.history.length > 0) back.push({ kind: "nav", label: "1文字消す", next: { stage: "kana", prefix: stage.history[stage.history.length - 1]!, history: stage.history.slice(0, -1) } });
    if (stage.prefix) back.push({ kind: "nav", label: "最初から入れ直す", next: { stage: "kana", prefix: "", history: [] } });
    back.push({ kind: "nav", label: "最初の画面に戻る", next: top });
    const candidates = kanaCandidates(index, stage.prefix);
    if (candidates.length <= NAME_LIST_LIMIT) return [...candidates.map((n) => name(n)), ...back];
    // 読みが今の文字までで終わる名前（「カメンライダー」を入れたときの「仮面ライダー」）は先に出す。
    const exact = candidates.filter((n) => index.reading.get(n) === stage.prefix);
    const nextChars = [...new Set(candidates.map((n) => index.reading.get(n)![stage.prefix.length]).filter((c): c is string => !!c))].sort(byKana);
    const press = (ch: string): NamePickEntry => ({
      kind: "nav",
      label: ch,
      key: true,
      next: { stage: "kana", prefix: extendPrefix(index, stage.prefix + ch), history: [...stage.history, stage.prefix] },
    });
    if (stage.row === undefined && nextChars.length > NEXT_KEYS_LIMIT) {
      const rows = [...new Set(nextChars.map(rowOf))];
      return [
        ...exact.map((n) => name(n)),
        ...rows.map((row): NamePickEntry => ({ kind: "nav", label: `${row}行`, key: true, next: { ...stage, row } })),
        ...back,
      ];
    }
    const keys = stage.row === undefined ? nextChars : nextChars.filter((c) => rowOf(c) === stage.row);
    return [...exact.map((n) => name(n)), ...keys.map(press), ...back];
  }
  // 作品から探す
  if (!stage.series) {
    return [
      ...WORK_SERIES.filter((s) => index.workOrder.some((w) => workSeries(w) === s)).map(
        (s): NamePickEntry => ({ kind: "nav", label: s, next: { stage: "works", series: s } }),
      ),
      { kind: "nav", label: "最初の画面に戻る", next: top },
    ];
  }
  if (!stage.work) {
    return [
      ...index.workOrder
        .filter((w) => workSeries(w) === stage.series)
        .map((w): NamePickEntry => ({ kind: "nav", label: `${w}（${index.works.get(w)!.length}件）`, next: { stage: "works", series: stage.series, work: w } })),
      { kind: "nav", label: "まとまりを選び直す", next: { stage: "works" } },
      { kind: "nav", label: "最初の画面に戻る", next: top },
    ];
  }
  const inWork = [...(index.works.get(stage.work) ?? [])].sort((a, b) => (index.reading.get(a)! < index.reading.get(b)! ? -1 : 1));
  return [
    ...inWork.map((n) => name(n)),
    { kind: "nav", label: "作品を選び直す", next: { stage: "works", series: stage.series } },
    { kind: "nav", label: "最初の画面に戻る", next: top },
  ];
}

/** 窓の題の下に出す、今どこを見ているか（読みの入力・作品）。 */
export function namePickHeading(stage: NamePickStage, seenCount = 0): string | null {
  if (stage.stage === "top") return seenCount > 0 ? "相手が見せたカード（多い順・×は見せた枚数）" : "相手が見せたカードはまだない";
  if (stage.stage === "kana") return `読み: ${stage.prefix || "（ボタンで入れる）"}${stage.row ? `　${stage.row}行` : ""}`;
  return `作品から探す${stage.series ? `: ${stage.series}` : ""}${stage.work ? ` › ${stage.work}` : ""}`;
}
