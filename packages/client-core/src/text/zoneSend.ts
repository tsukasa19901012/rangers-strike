// 「ゾーンに送る／置く」の送り先の選択（2026-12-08「コマンドゾーンかパワーゾーンかを選べるようにしたい」）。
// 「ゾーン」はパワーゾーンとコマンドゾーンの総称（atwiki/page-1517 Q1）。エンジンは前から両方を選ばせていたが、
//  - 追加条件「自軍Sユニット…を自軍ゾーンに送る」（XG2-005〜007）のゾードラッシュは、パワーゾーンを「行き先:捨札」と書いていた
//    （engine rules/zord.ts zordOffersCommandOrDiscard: 行き先 "discard" がパワーゾーン）。
//  - 「持ち主のゾーンに置く／送る」（XG2-001〜003・005・086、XG4-068）は「選ぶ: パワーゾーン」だけで、どのカードを置くのかが窓になかった。
// 窓の題とボタンに、送るカード・送り先・置き方（パワーゾーンはオモテ向き、コマンドゾーンはリリース状態）を書く。
import type { GameAction, GameState } from "../engineApi";
import { cardName, instanceName } from "./labels";

/** 「持ち主のゾーンに置く／送る」の行き先の選択（engine rules/xg2/xg2aEffects.ts・rules/xg4/xg4dEffects.ts）。 */
const OWNER_ZONE_CHOICES: Record<string, { verb: string; targetKey: "targetId" | "residentId"; ownerKey: "ownerId" | "owner"; meta: "xg2Meta" | "xg4Meta" }> = {
  xg2_owner_zone: { verb: "置く", targetKey: "targetId", ownerKey: "ownerId", meta: "xg2Meta" },
  xg4068_trigger_magnum_zone: { verb: "送る", targetKey: "residentId", ownerKey: "owner", meta: "xg4Meta" },
};

const ZONE_WORDS: Record<string, string> = {
  power: "パワーゾーン",
  command: "コマンドゾーン",
};
const ZONE_HOW: Record<string, string> = {
  power: "オモテ向き",
  command: "リリース状態",
};

/** 「コマンドゾーンに送るか捨札にする」の送り先・XG1-013 のホールド。 */
const OTHER_DESTINATIONS: Record<string, string> = {
  command: "コマンドゾーンに送る（リリース状態）",
  discard: "捨札にする",
  hold: "捨札にするかわりにホールドする",
};

/** ゾードラッシュの追加条件が「自軍ゾーンに送る」（パワーゾーンかコマンドゾーン）か。 */
export function isZoneSendZord(state: GameState, zordCardId: string | undefined): boolean {
  const def = zordCardId ? (state.definitions[zordCardId] as { rushAdditionalCondition?: { text?: string } } | undefined) : undefined;
  return /自軍ゾーンに送る/.test((def?.rushAdditionalCondition?.text ?? "").normalize("NFKC"));
}

/**
 * 効果ラッシュ（RS-605 異次元からの翼 等。engine rules/effectRush.ts）で追加条件を満たしている途中のユニット。
 * 送り先の窓（effect_rush_destination）と素材の窓（effect_rush_material）の題・ボタンに使う。
 */
function effectRushCurrent(state: GameState):
  | { cardId: string; needed: number; chosen: number; destination?: string; destinationChoice: boolean }
  | undefined {
  const choice = state.pendingEffectChoice;
  if (choice?.effectId !== "effect_rush_destination" && choice?.effectId !== "effect_rush_material") return undefined;
  const pending = state.pendingEffectRush;
  const current = pending?.current;
  if (!pending || !current) return undefined;
  const zone = state.players[pending.playerId]?.[pending.fromZone as "hand"] as { instanceId: string; cardId: string }[] | undefined;
  const card = zone?.find((c) => c.instanceId === current.instanceId);
  if (!card) return undefined;
  return {
    cardId: card.cardId,
    needed: current.needed,
    chosen: current.chosen.length,
    destination: current.destination,
    destinationChoice: current.destinationChoice === true,
  };
}

/** 送り先の言葉（「自軍ゾーンに送る」では "discard" がパワーゾーン）。 */
function destinationWords(state: GameState, cardId: string, dest: string | undefined): string | undefined {
  if (isZoneSendZord(state, cardId)) {
    const zone = zordZone(dest);
    return zone ? `${ZONE_WORDS[zone]}に送る（${ZONE_HOW[zone]}）` : undefined;
  }
  return dest === "command" || dest === "discard" ? OTHER_DESTINATIONS[dest] : undefined;
}

/** ゾードラッシュの行き先 "discard" / "command" を、その追加条件での本当の送り先（power / command）にする。 */
function zordZone(dest: string | undefined): string | undefined {
  return dest === "discard" ? "power" : dest === "command" ? "command" : undefined;
}

/** 窓のボタン: 「パワーゾーンに送る（オモテ向き）」など。当てはまらない手は undefined。 */
export function zoneSendButton(state: GameState, action: GameAction, index: Map<string, string>): string | undefined {
  const pending = state.pendingEffectChoice;
  const owner = pending ? OWNER_ZONE_CHOICES[pending.effectId] : undefined;
  if (pending && owner && action.type === "resolve_effect_choice") {
    const zone = action.instanceId;
    if (!ZONE_WORDS[zone]) return undefined;
    return `${ZONE_WORDS[zone]}に${owner.verb}（${ZONE_HOW[zone]}）`;
  }
  // 置き換え（ライダーパス等）の素材の送り先（engine rules/errataCardEffects.ts）。
  if (pending?.effectId === "rider_pass_destination" && action.type === "resolve_effect_choice") {
    return OTHER_DESTINATIONS[action.instanceId];
  }
  // 効果ラッシュの追加条件の送り先（2026-12-10 RS-605 でスカイアルファーを出すとき、パワーゾーンが「捨札」と出ていた）。
  if (pending?.effectId === "effect_rush_destination" && action.type === "resolve_effect_choice") {
    const current = effectRushCurrent(state);
    return current ? destinationWords(state, current.cardId, action.instanceId) : undefined;
  }
  const setup = state.pendingZordSetup;
  if (setup && action.type === "resolve_zord_setup" && action.destination && !isZoneSendZord(state, setup.zordCardId)) {
    // 「コマンドゾーンに送るか捨札にする」（RK-046 等）・XG1-013【巨大要塞】のホールド。
    return OTHER_DESTINATIONS[action.destination];
  }
  if (setup && action.type === "resolve_zord_setup" && isZoneSendZord(state, setup.zordCardId)) {
    if (action.destination) {
      const zone = zordZone(action.destination);
      return zone ? `${ZONE_WORDS[zone]}に送る（${ZONE_HOW[zone]}）` : undefined;
    }
    if (action.materialInstanceId) {
      const zone = zordZone(setup.materialDestination ?? setup.chosenMaterialDestinations?.at(-1));
      const name = instanceName(state, action.materialInstanceId, index);
      return zone ? `「${name}」を${ZONE_WORDS[zone]}に送る` : `送る: ${name}`;
    }
  }
  return undefined;
}

/** 窓の題。当てはまらない窓は undefined。 */
export function zoneSendTitle(state: GameState, index: Map<string, string>): { title: string; detail?: string } | undefined {
  const pending = state.pendingEffectChoice;
  const owner = pending ? OWNER_ZONE_CHOICES[pending.effectId] : undefined;
  if (pending && owner) {
    const meta = (pending as unknown as Record<string, Record<string, string> | undefined>)[owner.meta] ?? {};
    const target = meta[owner.targetKey];
    const ownerId = meta[owner.ownerKey] as string | undefined;
    const whose = ownerId ? (ownerId === pending.playerId ? "自軍" : "敵軍") : "持ち主";
    const name = target ? instanceName(state, target, index) : "?";
    return {
      title: `効果の選択「${cardName(state, pending.sourceCardId)}」: 「${name}」を${owner.verb}${whose}のゾーンを選ぶ`,
    };
  }
  const rushing = effectRushCurrent(state);
  if (rushing?.destinationChoice) {
    const def = state.definitions[rushing.cardId] as { rushAdditionalCondition?: { text?: string } } | undefined;
    const text = def?.rushAdditionalCondition?.text ?? "";
    const nth = rushing.needed > 1 ? `（${rushing.chosen + 1}体目）` : "";
    const name = cardName(state, rushing.cardId);
    if (state.pendingEffectChoice?.effectId === "effect_rush_destination") {
      return { title: `「${name}」の追加条件${nth}: 送るユニットと送り先を選ぶ`, detail: `追加条件：${text}` };
    }
    const how = destinationWords(state, rushing.cardId, rushing.destination)?.replace(/（.*）$/, "");
    return { title: `「${name}」の追加条件${nth}: ${how ?? "送る"}ユニットを選ぶ`, detail: `追加条件：${text}` };
  }
  const setup = state.pendingZordSetup;
  if (setup && isZoneSendZord(state, setup.zordCardId)) {
    const def = state.definitions[setup.zordCardId] as { rushAdditionalCondition?: { text?: string } } | undefined;
    const text = def?.rushAdditionalCondition?.text ?? "";
    const needed = /2体/.test(text) ? 2 : 1;
    const nth = needed > 1 ? `（${(setup.chosenMaterialIds?.length ?? 0) + 1}体目）` : "";
    const rushing = cardName(state, setup.zordCardId);
    if (setup.step === "destination") {
      // 窓ではユニットを先に選び、そのあと送るゾーンを選ぶ（app/guiMatch.ts unitFirstPicks）。
      return { title: `「${rushing}」の追加条件: 自軍ゾーンに送る自軍Sユニット${nth}を選ぶ（次に送るゾーンを選ぶ）`, detail: `追加条件：${text}` };
    }
    const zone = zordZone(setup.materialDestination ?? setup.chosenMaterialDestinations?.at(-1));
    return {
      title: `「${rushing}」の追加条件: ${zone ? `${ZONE_WORDS[zone]}に` : ""}送る自軍Sユニット${nth}を選ぶ`,
      detail: `追加条件：${text}`,
    };
  }
  return undefined;
}
