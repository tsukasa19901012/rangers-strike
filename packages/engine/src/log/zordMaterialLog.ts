// ラッシュの追加条件で動かした素材の行き先をラッシュのログに書く（2026-12-09「ゾーンに送る」送り先の選択）。
// 素材は場のカード（S ユニット等）かパワーゾーンのカードで、どこへ動いたか（パワーゾーン・コマンドゾーン・捨札…）は
// ルール上公開の情報なので、お互いのログに残す（利用者のルール 2026-11-29 public-info-logging-rule）。
// ログの部品: `zs=<cardId>><zone>,<cardId>><zone>`（zone は power / command / discard / hold / hand / deck / exile）。
import type { CardDefinition } from "@rangers-strike/cards";
import type { PlayerState } from "../types/game";

export const ZORD_SEND_PREFIX = "zs=";

const ZONE_TEXT: Record<string, string> = {
  power: "パワーゾーンに送った",
  command: "コマンドゾーンに送った",
  discard: "捨札にした",
  hold: "ホールドした",
  hand: "手札に戻した",
  deck: "山札に戻した",
  exile: "除外した",
};

/** 素材の ID ごとに、ラッシュの後どこにあるか。見つからない素材は書かない。 */
export function zordSendPart(before: PlayerState, after: PlayerState, materialIds: readonly string[]): string | undefined {
  const entries: string[] = [];
  for (const id of materialIds) {
    const cardId = (["rush", "battle", "power", "command", "hand", "discard"] as const)
      .flatMap((z) => before[z] ?? [])
      .find((c) => c.instanceId === id)?.cardId;
    if (!cardId) continue;
    const zone = zoneOf(after, id);
    if (zone) entries.push(`${cardId}>${zone}`);
  }
  return entries.length > 0 ? `${ZORD_SEND_PREFIX}${entries.join(",")}` : undefined;
}

function zoneOf(p: PlayerState, id: string): string | undefined {
  const has = (cards: readonly { instanceId: string }[] | undefined) => (cards ?? []).some((c) => c.instanceId === id);
  if (has(p.power)) return "power";
  if (has(p.command)) return "command";
  if (has(p.discard)) return "discard";
  if (has(p.exile)) return "exile";
  if (has(p.hand)) return "hand";
  if (has(p.deck)) return "deck";
  const field = [...p.rush, ...p.battle].find((c) => c.instanceId === id);
  if (field?.commandHeld) return "hold";
  return undefined;
}

/** `zs=` の部品を「（追加条件：「A」をパワーゾーンに送った、「B」を捨札にした）」にする。 */
export function formatZordSendPart(parts: readonly string[], definitions: Record<string, CardDefinition>): string {
  const part = parts.find((p) => p.startsWith(ZORD_SEND_PREFIX));
  if (!part) return "";
  const lines = part
    .slice(ZORD_SEND_PREFIX.length)
    .split(",")
    .map((entry) => {
      const [cardId, zone] = entry.split(">");
      const text = zone ? ZONE_TEXT[zone] : undefined;
      if (!cardId || !text) return null;
      return `「${definitions[cardId]?.name ?? cardId}」を${text}`;
    })
    .filter((x): x is string => !!x);
  return lines.length > 0 ? `（追加条件：${lines.join("、")}）` : "";
}
