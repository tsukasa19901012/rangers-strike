/**
 * 同じ「バトルエリアに出たとき」の選択が先に開き、その間にコマンド・手札が増えたとき、後ろで待っていた選択が増えたカードも数える・選べる（#190）。
 *
 * 実戦で待ちが起きる組み合わせ（2026-12-11 の決定）の2枚を、出たときの効果を持つ全ユニットと組み合わせる。
 *  - RM-017 オメデトロフィー: 山札の上のカードをコマンドゾーンにホールド状態で置く
 *  - RM-059 異次元調達屋カブト: 常駐に重ねたカードを手札に加える
 * 増えた後の盤面から始めたとき（2枚がなく、増えるカードが最初からある）と、そのユニットの選択の候補・枚数が同じことを見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { GameState, PendingEffectChoice } from "../types/game";
import { allEffectUnits, hasEnterBattleTrigger, mk } from "./effectBoard";
import { placed } from "./triggerBoard";

const GAIN = "GAINED";
/** 増えるカード: 同じカードの写し（カード名が合う）と、特徴を全部持つカード（「特徴「X」を持つ自軍コマンド」等に合う）。 */
const GAINS = ["copy", "features"] as const;
type Gain = (typeof GAINS)[number];
const allFeatures = [...new Set(allEffectUnits.flatMap((d) => d.features ?? []))];
/** 先に自分の効果で山札の上のカードを動かし、そのあと RM-017 が次のカードを見る（どちらを先にしてもよい。R-SIM-01）。 */
const DECK_FIRST: Record<string, string> = { "RK-259": "【トランプ占い】のカードは RM-017 より先にオモテにして山札の下に戻す" };
type Combo = "RM-017" | "RM-059";

function start(card: CardDefinition, combo: Combo, gainKind: Gain, waited: boolean): { s: GameState; id: string } {
  const { s: p, card: unit } = placed(card, "rush", "player1", "battle");
  const p1 = p.players.player1;
  // 増えるカードは同じカード（カテゴリ・特徴・大きさが、そのカードの効果の条件に合いやすい）。
  const gain = mk(gainKind === "copy" ? card.id : "TST-GAIN", { instanceId: GAIN });
  const command = p1.command.slice(0, 3);
  const op = mk("TST-OP", { instanceId: "RESIDENT" });
  const definitions = { ...p.definitions, "TST-GAIN": { ...card, id: "TST-GAIN", name: "ためしのカード", text: "", features: allFeatures } };
  const player1 =
    combo === "RM-017"
      ? { ...p1, command: waited ? command : [...command, { ...gain, commandHeld: true }], operation: [...p1.operation, ...(waited ? [mk("RM-017", { instanceId: "TROPHY" })] : [])], deck: waited ? [gain, ...p1.deck] : p1.deck }
      : { ...p1, command, hand: waited ? p1.hand : [...p1.hand, gain], operation: [...p1.operation, { ...op, ...(waited ? { stackedCards: [gain] } : {}) }], rush: [...p1.rush, ...(waited ? [mk("RM-059", { instanceId: "KABUTO" })] : [])] };
  return { s: { ...p, definitions, players: { ...p.players, player1 } }, id: unit.instanceId };
}

/** そのユニットの最初の選択。waited なら、先に開く RM-017・RM-059 の選択でカードを加える。 */
function firstChoice(card: CardDefinition, combo: Combo, gainKind: Gain, waited: boolean): { choice?: PendingEffectChoice; gained: boolean; before: boolean } {
  const { s: s0, id } = start(card, combo, gainKind, waited);
  let s = s0;
  let gained = !waited;
  let before = false;
  let next: GameAction | undefined = getLegalActions(s).find((a) => a.type === "move_to_battle" && a.instanceId === id);
  for (let i = 0; i < 12 && next; i++) {
    const r = applyAction(s, next);
    if (!r.ok) break;
    s = r.state;
    const c = s.pendingEffectChoice;
    const mine = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
    if (c?.sourceCardId === combo && waited) {
      next = mine.find((a) => a.type === "resolve_effect_choice" && [GAIN, "to_command"].includes((a as { instanceId: string }).instanceId)) ?? mine[0];
      gained = true;
      continue;
    }
    if (c?.sourceInstanceId === id) {
      before = waited && !gained;
      return { choice: c, gained, before };
    }
    next = s.pendingBattleEntry ? undefined : mine.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? undefined;
  }
  return { gained, before };
}

/** 候補の比べ方。2枚とその支度のために盤面に足したカードは除く。 */
const EXTRA = new Set(["TROPHY", "KABUTO"]);
const seen = (c?: PendingEffectChoice) =>
  // 候補が足した2枚だけの選択（XG4-068 が RM-017 を選ぶ等）は、選択がないのと同じ。
  c && !(c.validInstanceIds.length > 0 && c.validInstanceIds.every((x) => EXTRA.has(x))) ? `${c.effectId} ${c.kind} ${c.selectCount ?? ""} ${c.validInstanceIds.filter((x) => !EXTRA.has(x)).map((x) => x.replace(/~\d+$/, "")).sort().join(",")}` : "選択なし";

describe.each(["RM-017", "RM-059"] as const)("%s の後ろで待っていた選択は、その間に増えたカードも数える・選べる", (combo) => {
  it("「バトルエリアに出たとき」の効果を持つ全ユニット", async () => {
    const problems: string[] = [];
    let compared = 0;
    let withGain = 0;
    for (const card of allEffectUnits.filter((d) => d.type === "unit" && hasEnterBattleTrigger(d))) {
      await yieldToEventLoop();
      if (combo === "RM-017" && card.id in DECK_FIRST) continue;
      for (const gain of GAINS) {
      const waited = firstChoice(card, combo, gain, true);
      if (!waited.gained || waited.before) continue;
      const fresh = firstChoice(card, combo, gain, false);
      if (!fresh.choice && !waited.choice) continue;
      compared += 1;
      if (fresh.choice?.validInstanceIds.includes(GAIN)) withGain += 1;
      if (seen(waited.choice) !== seen(fresh.choice)) problems.push(`${card.id} ${card.name}（${gain}）: 待った後「${seen(waited.choice)}」／最初からあれば「${seen(fresh.choice)}」`);
      }
    }
    if (process.env.SWEEP_SHOW) console.log(combo, compared, withGain);
    expect(problems).toEqual([]);
    expect(compared).toBeGreaterThan(combo === "RM-017" ? 150 : 10);
    expect(withGain).toBeGreaterThan(2);
  }, 300_000);
});
