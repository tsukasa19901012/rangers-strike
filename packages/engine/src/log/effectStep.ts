import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { lineText } from "./lineTextRegistry";

/**
 * 何段かある効果の選択の途中の行（2026-12-02 タカカンの報告からの横展開）。
 *
 * 効果の選択を解決したあと、同じカードの次の選択がすぐ開くとき（コマンドを選ぶ → カテゴリを選ぶ、順番を1枚ずつ選ぶ等）、
 * その選択の行が「…の効果を解決」としか書けない（結果はまだない）なら、行の後ろに `|step` を足す。formatGameLog はこの印の
 * 行を ""（表示しない）にし、効果の結果は最後の選択の行が書く。選んだ選択肢（`opt=`）・結果（`res=`）・対象の付いた行・
 * 選ばなかった行は、それ自体が分かることなので印を付けない。ログの行の数は変えない（行の数は乱数・ID に使われる）。
 */
export const EFFECT_STEP_MARK = "step";

const CHOICE_ACTIONS = new Set(["resolve_effect_choice", "confirm_effect_choice", "skip_effect_choice"]);

/** 文が中身のない「…の効果を解決」「…の効果」だけか。 */
export function isBareEffectChoiceText(text: string): boolean {
  return /の効果(を解決)?$/.test(text) && !text.includes("→");
}

export function noteIntermediateEffectStep(before: GameState, after: GameState, action: GameAction): GameState {
  if (!CHOICE_ACTIONS.has(action.type)) return after;
  const pending = before.pendingEffectChoice;
  const next = after.pendingEffectChoice;
  if (!pending || !next || pending.playerId !== (action as { playerId?: string }).playerId) return after;
  const sameSource = pending.sourceInstanceId ? next.sourceInstanceId === pending.sourceInstanceId : next.sourceCardId === pending.sourceCardId;
  if (!sameSource || next === pending) return after;
  const start = before.log.length;
  const head = `${pending.playerId}|resolve_effect_choice|${pending.sourceCardId}|`;
  const at = after.log.findIndex((line, i) => i >= start && line.startsWith(head));
  if (at < 0) return after;
  const line = after.log[at]!;
  const parts = line.split("|");
  if (parts.includes(EFFECT_STEP_MARK) || parts[4]?.endsWith(":skipped")) return after;
  if (!isBareEffectChoiceText(lineText(line, after.definitions))) return after;
  const log = [...after.log];
  log[at] = parts.length >= 5 ? `${line}|${EFFECT_STEP_MARK}` : `${line}||${EFFECT_STEP_MARK}`;
  return { ...after, log };
}

/** 選択の最後の行に足す、選んだ対象（`|tg=instanceId,持ち主`）の印。 */
export const EFFECT_TARGET_PREFIX = "tg=";

/** 公開されているゾーン（ここにあるカードは名前を出せる）。パワーはオモテ向きのときだけ。 */
const PUBLIC_ZONES = ["battle", "rush", "command", "discard", "exile", "operation", "power"] as const;

function publicOwner(state: GameState, instanceId: string): string | null {
  for (const pid of ["player1", "player2"] as const) {
    const p = state.players[pid] as unknown as Record<string, { instanceId: string; faceDown?: boolean }[] | undefined>;
    for (const zone of PUBLIC_ZONES) {
      const card = p[zone]?.find((c) => c.instanceId === instanceId);
      if (card && !card.faceDown) return pid;
    }
  }
  return null;
}

/**
 * 選択の最後の行（次に同じカードの選択が開かない）が、結果を書けずに「…の効果を解決」だけのとき、選んだカードが公開されている
 * （場・コマンド・捨札など。選ぶ前か後）なら、その行に `|tg=instanceId,持ち主` を足す。formatGameLog が「→ 対象：あなたのバトルエリアの…」
 * ではなく「→ 対象：あなたの「X」」と書く（このターンの能力の付与など、盤面の差分に出ない効果。2026-12-02 横展開）。
 */
export function noteFinalEffectTarget(before: GameState, after: GameState, action: GameAction): GameState {
  if (action.type !== "resolve_effect_choice") return after;
  const pending = before.pendingEffectChoice;
  if (!pending || pending.playerId !== action.playerId) return after;
  const target = action.instanceId;
  const owner = publicOwner(before, target) ?? publicOwner(after, target);
  if (!owner) return after;
  const start = before.log.length;
  const head = `${pending.playerId}|resolve_effect_choice|${pending.sourceCardId}|`;
  const at = after.log.findIndex((line, i) => i >= start && line.startsWith(head));
  if (at < 0) return after;
  const line = after.log[at]!;
  const parts = line.split("|");
  if (parts.includes(EFFECT_STEP_MARK) || parts.some((p) => p.startsWith(EFFECT_TARGET_PREFIX))) return after;
  if (!isBareEffectChoiceText(lineText(line, after.definitions))) return after;
  const mark = `${EFFECT_TARGET_PREFIX}${target},${owner}`;
  const log = [...after.log];
  log[at] = parts.length >= 5 ? `${line}|${mark}` : `${line}||${mark}`;
  return { ...after, log };
}
