/**
 * カード名の読み（カタカナ）とルビ。
 *
 * - 読み: カード名を選ぶ窓（XG2-011 気伝武人ウォンタイガー【虎の子大秘術】など）で、かなの文字ボタンから探すのに使う。
 *   漢字・英字・数字を含むカード名だけ cardNameReadings.json に持ち、ほかはカード名をカタカナにしたものを読みにする。
 *   英字の略号はルビの正式名で読む（「仮面ライダー電王SF」→「カメンライダーデンオウソードフォーム」。英字の読み「エスエフ」は持たない。
 *   2026-12-22 利用者の決定）。
 * - ルビ: 略号に振られたルビを正式名に置き換えたカード名（「仮面ライダークウガTF」→「仮面ライダークウガタイタンフォーム」）。
 *   「カード名に「X」を含む」はルビも含めて読む（XG6-010 グレートタイタン Q1「カード名はルビを含む」。atwiki/page-2313）。
 *   漢字の読みはルビではないので、名前を含むかの判定には使わない。
 */
import readings from "./cardNameReadings.json";

type ReadingEntry = string | [reading: string, ruby: string];
const TABLE = readings as unknown as Record<string, ReadingEntry>;

/** ひらがなをカタカナにし、かな以外（中黒・空白・括弧・記号）を除く。読みどうしを比べる形。 */
export function normalizeKanaReading(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[^\u30a1-\u30faー]/g, "");
}

/** カード名の読み（カタカナだけ）。 */
export function cardNameReading(name: string): string {
  const entry = TABLE[name];
  const reading = entry === undefined ? name : typeof entry === "string" ? entry : entry[0];
  return normalizeKanaReading(reading);
}

/** 略号のルビを正式名に置き換えたカード名。ルビがないカードは undefined。 */
export function cardNameRuby(name: string): string | undefined {
  const entry = TABLE[name];
  return Array.isArray(entry) ? entry[1] : undefined;
}

/**
 * 「カード名に「part」を含む」か。カード名そのものか、ルビを正式名に置き換えたカード名に含まれていればよい
 * （XG6-010 グレートタイタン Q1: RK-104 仮面ライダークウガTF「タイタンフォーム」は「タイタン」を含む）。
 * 全角・半角の違いは無視する。
 */
export function cardNameContains(name: string | undefined, part: string): boolean {
  if (!name || !part) return false;
  const needle = part.normalize("NFKC");
  if (name.normalize("NFKC").includes(needle)) return true;
  const ruby = cardNameRuby(name);
  return !!ruby && ruby.normalize("NFKC").includes(needle);
}
