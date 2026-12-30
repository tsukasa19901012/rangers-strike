// 手順の中の「コンボの部品」になる出来事を、エンジンのログから取り出す。
export type KeyEvent = { kind: "NC" | "JC" | "RC" | "OP" | "RESIDENT" | "ABILITY" | "MORPH" | "ZORD" | "RUSH"; cardId: string; name: string };

const KINDS: Record<string, KeyEvent["kind"]> = {
  number_combo: "NC",
  xg2_042_number_two: "NC",
  joint_combo_l: "JC",
  joint_combo_r: "JC",
  riding_combo: "RC",
  play_operation: "OP",
  activate_resident_operation: "RESIDENT",
  activate_field_unit_ability: "ABILITY",
  morph_swap: "MORPH",
  kamen_ride_morph: "MORPH",
  active_morph_swap: "MORPH",
  rush: "RUSH",
  self_rush_from_zone: "RUSH",
};

export const eventId = (e: KeyEvent) => `${e.kind}:${e.cardId}`;

/**
 * player1 の出来事（同じものは 1 つにまとめる）。素材を捨てるなど、追加条件を満たしたラッシュは ZORD にする。
 * gated は、必要パワーが「＋」で追加条件を必ず満たすカード（合体や「自軍捨札が7枚以上ある」は、ログに素材が出ないことがある）。
 */
export function keyEvents(log: readonly string[], gated: ReadonlySet<string> = new Set()): KeyEvent[] {
  const out = new Map<string, KeyEvent>();
  for (const line of log) {
    const [player, action, cardId, name] = line.split("|");
    let kind = KINDS[action ?? ""];
    if (player !== "player1" || !kind || !cardId) continue;
    if (kind === "RUSH" && (gated.has(cardId) || line.split("|").slice(4).some((x) => x !== "" && !x.startsWith("res=")))) kind = "ZORD";
    const e = { kind, cardId, name: name ?? "" };
    out.set(eventId(e), e);
  }
  return [...out.values()];
}
