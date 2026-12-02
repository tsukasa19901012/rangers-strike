import type { CardDefinition } from "@rangers-strike/cards";
import type { PlayerId } from "../types/game";

/**
 * RM-045 ガンギブソン【ホーミングブリッド】のログの行（rules/rm/rm3Effects.ts）。相手が選んだユニットは公開情報なので、
 * どのユニットを選んだか・選びなおさせたかを書く（2026-12-02「相手が選んだユニットが何か分からない」）。
 *
 * - `resolve_effect_choice|…|rm045_homing_bullet:confirm` → 「あなたの「ガンギブソン」がホーミングブリッドを発動 → CPUに自軍Sユニットを1体選ばせる」
 * - `resolve_effect_choice|…|rm045_homing_bullet_pick:インスタンス:battle` → 「CPUがホーミングブリッドで自軍の「X」（バトルエリア）を選んだ」
 *   （前の版のログは `rm045_homing_bullet_pick:カード名`）
 * - `resolve_effect_choice|…|rm045_homing_bullet_repick:confirm` → 「あなたがホーミングブリッドでCPUに選びなおさせる」（ホールドしたコマンドは結果か次の行）
 * - `resolve_effect_choice|…|rm045_homing_bullet_hold:hold` → 「あなたがホーミングブリッドで選びなおさせるために自軍コマンドを1つホールドした」
 * - `skip_effect_choice|…|rm045_homing_bullet_repick:skipped:インスタンス` → 「あなたは選びなおさせなかった → 「X」を撃破する」
 *
 * 当てはまらない行は null。`result` は処理の結果（撃破した・ホールドした。log/effectResult.ts）で、あれば「 → 結果」を足す。
 */
export function formatHomingBulletLine(
  parts: readonly string[],
  labels: Readonly<Record<PlayerId, string>>,
  definitions: Record<string, CardDefinition>,
  result: string | null,
): string | null {
  const [playerId, action, cardId, , detail] = parts as [PlayerId, string, string, string, string | undefined];
  if (cardId !== "RM-045" || !detail?.startsWith("rm045_homing_bullet")) return null;
  const player = labels[playerId] ?? playerId;
  const other = labels[playerId === "player1" ? "player2" : "player1"];
  const then = (text: string) => (result ? `${text} → ${result}` : text);
  const [effectId, ...rest] = detail.split(":");
  if (action === "resolve_effect_choice" && effectId === "rm045_homing_bullet" && rest[0] === "confirm") {
    return then(`${player}の「ガンギブソン」がホーミングブリッドを発動 → ${other}に自軍Sユニットを1体選ばせる`);
  }
  if (action === "resolve_effect_choice" && effectId === "rm045_homing_bullet_pick") {
    const area = rest.length > 1 ? AREA[rest[rest.length - 1]!] : undefined;
    const id = (area ? rest.slice(0, -1) : rest).join(":");
    const name = unitName(id, definitions);
    return then(`${player}がホーミングブリッドで自軍の「${name}」${area ? `（${area}）` : ""}を選んだ`);
  }
  if (action === "resolve_effect_choice" && effectId === "rm045_homing_bullet_repick" && rest[0] === "confirm") {
    return then(`${player}がホーミングブリッドで${other}に選びなおさせる`);
  }
  if (action === "resolve_effect_choice" && effectId === "rm045_homing_bullet_hold") {
    return then(`${player}がホーミングブリッドで選びなおさせるために自軍コマンドを1つホールドした`);
  }
  if (action === "skip_effect_choice" && effectId === "rm045_homing_bullet_repick") {
    // `…:skipped:インスタンス` — 相手が最後に選んだユニット（この後に撃破する）。
    const id = rest.slice(1).join(":");
    return then(id ? `${player}は選びなおさせなかった → 「${unitName(id, definitions)}」を撃破する` : `${player}は選びなおさせなかった`);
  }
  return null;
}

const AREA: Record<string, string> = { battle: "バトルエリア", rush: "ラッシュエリア" };

/** インスタンス id（RS-091-93。テストでは SPEC-ES:a）か、前の版のログのカード名。 */
function unitName(id: string, definitions: Record<string, CardDefinition>): string {
  if (definitions[id]) return definitions[id]!.name;
  const card = /^(.+)[-:][^-:]+$/.exec(id)?.[1];
  return (card && definitions[card]?.name) || id;
}
