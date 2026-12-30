import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { promoteDeferredBattleEntry } from "./battleEntry";
import { refreshesWhileWaiting } from "./choiceRefreshers";
import { openEffectChoice } from "./pendingChoices";

/**
 * 後に回した選択（resumeChoice 等で、ほかの選択の後ろで待つ選択）の候補が、待っている間に場から消えたら候補から外す。
 *
 * 選択の候補（validInstanceIds）は選択を作ったときの盤面で決まる。同時に誘発した効果や割り込んだ効果の後ろで待つ間に、
 * 候補のカードがほかのゾーンへ移ったり（撃破・手札に戻す・山札に戻す等）、なくなったりしても、開くときにそのまま
 * 候補に残っていた（2026-12-11 全カードの確認: 選択を開く効果の候補は、待っている間の盤面の変化を見ていなかった）。
 *
 * - 毎回のアクションの終わりに、待っている選択へ、候補のカードがいまいる場所（waitingFrom）を書いておく。
 * - その選択が開いたアクションの終わりに、書いておいた場所にもういない候補を外す。全部外れたら開かずに次へ進む
 *   （refreshOnOpen の作り直しで候補がなくなったときと同じ。rules/pendingChoices.ts openEffectChoice）。
 *
 * 場所は、ラッシュエリアとバトルエリアをまとめて「場」とし、ほかはゾーンごと（場の中の移動では外さない）。常駐やユニットに
 * 重ねたカードは「重ねた所」とする（先の選択で重ねたカードか常駐オペレーションを捨札にしたら、次の選択の候補から外す。2026-12-30:
 * ドラス2体が同時にホールドされると、1体目で捨札にした重ねたカードが2体目の候補に残り、選んでも進まなかった）。
 * 待っている間に新しく候補になるカードを足すのは効果ごとの作り直し（rules/choiceRefreshers.ts）の担当。
 * 作り直しを登録した効果（registerWaitingChoiceRefresher）は、待っている選択に refreshOnOpen も付け、開くときの盤面で候補を作り直す。
 */

/** カードを選ぶ選択の種類（候補がカードのインスタンスID）。言葉で答える選択や処理の順番（simultaneous_order）は見ない。 */
const CARD_PICK_KINDS = new Set([
  "select_unit",
  "select_unit_step",
  "select_units_bp_budget",
  "select_command",
  "select_commands",
  "select_hand",
  "select_power",
  "select_discard",
  "scry_keep_one",
]);

const ZONES = ["rush", "battle", "command", "hand", "power", "discard", "deck", "operation"] as const;

function locate(state: GameState): Map<string, string> {
  const at = new Map<string, string>();
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = state.players[pid];
    for (const zone of ZONES) {
      const where = `${pid}:${zone === "rush" || zone === "battle" ? "field" : zone}`;
      for (const c of p[zone]) {
        at.set(c.instanceId, where);
        for (const stacked of c.stackedCards ?? []) at.set(stacked.instanceId, `${where}:stack`);
      }
    }
  }
  return at;
}

function isChoice(v: unknown): v is PendingEffectChoice {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.effectId === "string" && typeof o.kind === "string" && Array.isArray(o.validInstanceIds) && typeof o.playerId === "string";
}

function stampChoice(choice: PendingEffectChoice, at: Map<string, string>): PendingEffectChoice {
  // 作り直しを登録した効果は、確認だけの選択（XG1-054 の「オモテにする」）でも開くときに作り直す。
  if (choice.waitingFrom || (!CARD_PICK_KINDS.has(choice.kind) && !refreshesWhileWaiting(choice.effectId))) return choice;
  const from: Record<string, string> = {};
  for (const id of choice.validInstanceIds) {
    if (id === choice.sourceInstanceId) continue;
    const where = at.get(id);
    if (where) from[id] = where;
  }
  const refresh = !choice.refreshOnOpen && refreshesWhileWaiting(choice.effectId);
  if (Object.keys(from).length === 0 && !refresh) return choice;
  return {
    ...choice,
    ...(Object.keys(from).length > 0 ? { waitingFrom: from } : {}),
    ...(refresh ? { refreshOnOpen: { key: choice.effectId } } : {}),
  };
}

/** v の中の待っている選択に印を付ける（変わったところだけ新しいオブジェクトにする）。open は開いている選択（印を付けない）。 */
function stampDeep(v: unknown, at: Map<string, string>, open: unknown, depth: number): unknown {
  if (!v || typeof v !== "object" || depth > 12) return v;
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => {
      const y = stampDeep(x, at, open, depth + 1);
      if (y !== x) changed = true;
      return y;
    });
    return changed ? out : v;
  }
  let obj = v as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(obj)) {
    const y = stampDeep(x, at, open, depth + 1);
    next[k] = y;
    if (y !== x) changed = true;
  }
  if (changed) obj = { ...obj, ...next };
  if (v !== open && isChoice(obj)) {
    const stamped = stampChoice(obj, at);
    if (stamped !== obj) return stamped;
  }
  return changed ? obj : v;
}

/** 状態のうち、選択がしまわれうるところ（カードの定義・プレイヤーのゾーン・ログは見ない）。 */
const SKIP_KEYS = new Set(["definitions", "players", "log", "rngState"]);

export function stampWaitingChoices(state: GameState): GameState {
  let at: Map<string, string> | undefined;
  let out: GameState | undefined;
  const open = state.pendingEffectChoice;
  for (const [k, v] of Object.entries(state)) {
    if (SKIP_KEYS.has(k) || !v || typeof v !== "object") continue;
    at ??= locate(state);
    const y = stampDeep(v, at, open, 0);
    if (y !== v) {
      out ??= { ...state };
      (out as Record<string, unknown>)[k] = y;
    }
  }
  return out ?? state;
}

/** 開いた選択に待っていたときの印があれば、その場所にもういない候補を外して印を消す。 */
export function dropLeftWaitingCandidates(state: GameState): GameState {
  const choice = state.pendingEffectChoice;
  if (!choice?.waitingFrom) return state;
  const from = choice.waitingFrom;
  const at = locate(state);
  const stays = (id: string) => !(id in from) || at.get(id) === from[id];
  const kept = choice.validInstanceIds.filter(stays);
  const { waitingFrom: _drop, ...rest } = choice;
  if (kept.length === choice.validInstanceIds.length) return { ...state, pendingEffectChoice: rest };
  if (kept.length === 0) {
    const closed = { ...state, pendingEffectChoice: undefined, activePlayer: choice.phasePlayerId };
    if (choice.resumeChoice) return openEffectChoice(closed, choice.resumeChoice);
    return promoteDeferredBattleEntry(closed);
  }
  return {
    ...state,
    pendingEffectChoice: { ...rest, validInstanceIds: kept, selectedInstanceIds: (rest.selectedInstanceIds ?? []).filter(stays) },
  };
}

/** アクションの終わりに呼ぶ: 開いた選択から消えた候補を外し、待っている選択に候補の場所を書く。 */
export function settleWaitingChoiceCandidates(state: GameState): GameState {
  let s = dropLeftWaitingCandidates(state);
  // 全部外れて次の選択を開いたときは、その選択も（待っていたなら）同じように見る。
  for (let i = 0; i < 8 && s.pendingEffectChoice?.waitingFrom; i++) s = dropLeftWaitingCandidates(s);
  return stampWaitingChoices(s);
}
