import type { CardDefinition } from "@rangers-strike/cards";
import type { PlayerId } from "../types/game";
import { cardNameOf } from "./effectResult";

/**
 * 相手にカードを1枚選ばせる効果のログの行（利用者の依頼 2026-12-24「相手が選んだカードが何かわからない」「残り4枚も直して」）。
 * 前はどれも「…の効果が発動」だけか、行が出なかった。RS-013 シーロンの光は log/shironLightLog.ts。
 *
 * - RS-389 ゴーブルー【人命検索】: `named_effect|…|life_search:shuffle` → 「あなたが「ゴーブルー」（人命検索）で捨札をウラ向きにして
 *   シャッフル → CPUが1枚選ぶ」、`life_search:カード名` / `life_search_hand:カード名` → 「CPUが「ゴーブルー」（人命検索）であなたの捨札から
 *   「X」を選んだ」（手札に加えたら「 → 手札に加えた」）
 * - RS-475 ガオハンタージャスティス: `rs475_revolver_phantom:shuffle`・`rs475_revolver_phantom_pick:カード名:必要パワー`
 * - XG3-049 ストレンジベント: `xg3049_strange_vent:インスタンス`
 * - RS-183 黒子ロボの記憶操作: `named_effect|…|kuroko_memory:return:カード番号`。「相手に見せずに」選ばせるので、カードの名前は
 *   持ち主が「あなた」のログにだけ出す。前の版のログ（カード番号なし）は枚数だけ書く。
 *
 * 当てはまらない行は null。
 */
export function formatOpponentPickLine(
  parts: readonly string[],
  labels: Readonly<Record<PlayerId, string>>,
  definitions: Record<string, CardDefinition>,
): string | null {
  const [actorId, action, cardId, , detail] = parts as [PlayerId, string, string, string, string | undefined];
  if (!detail || (action !== "named_effect" && action !== "resolve_effect_choice")) return null;
  const actor = labels[actorId] ?? actorId;
  const other = labels[actorId === "player1" ? "player2" : "player1"];
  const rest = detail.slice(detail.indexOf(":") + 1);
  const shuffled = (owner: string, picker: string, source: string) => `${owner}が${source}で捨札をウラ向きにしてシャッフル → ${picker}が1枚選ぶ`;
  const picked = (owner: string, picker: string, source: string, name: string) => `${picker}が${source}で${owner}の捨札から「${name}」を選んだ`;

  if (cardId === "RS-389") {
    // 行を書くのはゴーブルーの持ち主。
    const source = "「ゴーブルー」（人命検索）";
    if (detail === "life_search:shuffle") return shuffled(actor, other, source);
    if (detail.startsWith("life_search:")) return picked(actor, other, source, rest);
    if (detail.startsWith("life_search_hand:")) return `${picked(actor, other, source, rest)} → 手札に加えた`;
  }
  if (cardId === "RS-475") {
    const source = "「ガオハンタージャスティス」（悪鬼突貫リボルバーファントム）";
    if (detail === "rs475_revolver_phantom:shuffle") return shuffled(actor, other, source);
    // 行を書くのは選んだ相手。後ろは選ばれたカードの必要パワー。
    if (detail.startsWith("rs475_revolver_phantom_pick:")) {
      const at = rest.lastIndexOf(":");
      return `${picked(other, actor, source, rest.slice(0, at))}（必要パワー${rest.slice(at + 1)}）`;
    }
  }
  if (cardId === "XG3-049" && detail.startsWith("xg3049_strange_vent:")) {
    // 行を書くのは選んだ相手。
    const name = cardNameOf(rest, definitions);
    return name ? picked(other, actor, "「ストレンジベント」", name) : null;
  }
  if (cardId === "RS-183" && detail.startsWith("kuroko_memory:return")) {
    // 行を書くのは手札を戻した持ち主。
    const name = actor === "あなた" && detail !== "kuroko_memory:return" ? cardNameOf(detail.slice("kuroko_memory:return:".length), definitions) : null;
    return `${other}が「黒子ロボの記憶操作」で${actor}の手札から${name ? `「${name}」を` : "1枚"}選んだ → 山札の上に戻した`;
  }
  return null;
}
