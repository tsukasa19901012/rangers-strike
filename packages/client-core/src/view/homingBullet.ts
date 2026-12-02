// RM-045 ガンギブソン【ホーミングブリッド】の選択の窓（engine rules/rm/rm3Effects.ts）。
// 1回目の「選ばせるか」と、相手が選んだあとの「選びなおさせるか」が同じ題・同じ「選択を確定／選ばない」で、相手がどのユニットを
// 選んだかも出ていなかった（2026-12-02）。窓の題に相手が選んだユニットを書き、ボタンを効果の言葉にする。
import type { GameAction, GameState } from "../engineApi";
import { instanceName } from "../text/labels";

const HOMING = "rm045_homing_bullet";
const PICK = "rm045_homing_bullet_pick";
const REPICK = "rm045_homing_bullet_repick";
const HOLD = "rm045_homing_bullet_hold";

/** 相手が今選んでいるユニット（とそのエリア）: 「ゴーレッド」（バトルエリア）。 */
function currentPick(state: GameState, index: Map<string, string>): string | null {
  const id = state.pendingEffectChoice?.rm3Meta?.current;
  if (!id) return null;
  const owner = (["player1", "player2"] as const).find((p) => [...state.players[p].battle, ...state.players[p].rush].some((c) => c.instanceId === id));
  const area = owner ? (state.players[owner].battle.some((c) => c.instanceId === id) ? "バトルエリア" : "ラッシュエリア") : "";
  return `「${instanceName(state, id, index)}」${area ? `（${area}）` : ""}`;
}

/** ホーミングブリッドの選択の窓の題。ほかの選択は null。 */
export function homingBulletTitle(state: GameState, index: Map<string, string>): string | null {
  const choice = state.pendingEffectChoice;
  if (!choice || choice.sourceCardId !== "RM-045") return null;
  const current = currentPick(state, index);
  switch (choice.effectId) {
    case HOMING:
      return "ホーミングブリッド: 相手に、相手のSユニットを1体選ばせるか（発動するか）選ぶ（任意）";
    case PICK: {
      const chosen = (choice.rm3Meta?.chosen ?? []).map((id) => `「${instanceName(state, id, index)}」`).join("");
      return chosen
        ? `ホーミングブリッド（相手の効果）: 選びなおし。撃破されるSユニットを、まだ選んでいないものから1体選ぶ（前に選んだ: ${chosen}）`
        : "ホーミングブリッド（相手の効果）: 撃破されるSユニットを1体選ぶ（相手はコマンドをホールドして選びなおさせることがある）";
    }
    case REPICK:
      return `ホーミングブリッド: 相手は${current ?? "ユニット"}を選んだ。選びなおさせるか選ぶ（任意）`;
    case HOLD:
      return `ホーミングブリッド: 選びなおさせるためにホールドする自軍コマンドを1つ選ぶ（相手は${current ?? "ユニット"}を選んでいる）`;
    default:
      return null;
  }
}

/** ホーミングブリッドの確認のボタン（発動する／選びなおさせる…）。ほかは null。 */
export function homingBulletButton(state: GameState, action: GameAction, index: Map<string, string>): string | null {
  const choice = state.pendingEffectChoice;
  if (!choice || choice.sourceCardId !== "RM-045") return null;
  const yes = action.type === "confirm_effect_choice";
  if (!yes && action.type !== "skip_effect_choice") return null;
  if (choice.effectId === HOMING) return yes ? "発動する（相手にSユニットを1体選ばせる）" : "発動しない";
  if (choice.effectId === REPICK) {
    // ボタンはスマホの幅に収まるよう名前だけ（エリアは題に書く）。
    const id = choice.rm3Meta?.current;
    const name = id ? `「${instanceName(state, id, index)}」` : "選んだユニット";
    return yes ? "選びなおさせる（自軍コマンドを1つホールド）" : `選びなおさせない（${name}を撃破）`;
  }
  return null;
}
