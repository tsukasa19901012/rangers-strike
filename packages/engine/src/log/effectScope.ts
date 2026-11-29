import type { CardInstance, GameState, PlayerId } from "../types/game";

/**
 * 効果の結果のログ（log/effectResult.ts）を、盤面の差分ではなく「その場で」記録する仕組み。
 *
 * カードを動かす処理（いまは場を離れる処理 rules/operationCounters.ts finalizeLeavePending、山札の上に戻す
 * rules/pendingChoices.ts applyUnitLeave、RK-008 メカニック忍者）が、動かした瞬間に `recordCardMove` で記録する。記録には通し番号（seq）が付き、
 * 効果の結果を書く区切り（DSL の効果1つ・効果の選択の解決・イベントの処理1つ・入れ子の操作1つ・効果を順に解決する関数の1処理）は、
 * 区切りの始めの番号（`effectResultSeq()`）から終わりまでの記録を、その区切りの効果の行の結果にする（`recordedSince`）。
 * 書いた記録は `consumeRecorded` で使い済みにし、外側の区切りに二重に書かない。書けなかった記録（区切りに効果の行が無い・2つ以上）は
 * 外側の区切りに回る（外側の区切りは内側の番号を含む）。
 *
 * ルールの処理で動いたカードは効果の結果ではないので `rule` にして書かない: アタックのバトルの撃破の離場（registerEligible・
 * battleOpponentInstanceId）、`withRuleScope` の中（BP 0 の撃破）、この操作で始めていない離場（前の操作で反応の窓を開いて
 * 待っていた離場）。イベントの処理は `withEffectScope` で開き直す（ルールの処理の中の「撃破されたとき」等は効果の結果）。
 * 効果で行うバトル（`withEffectBattleScope`）の撃破は、そのバトルを始めた効果の行にだけ書く（`identifiedOnly`）。
 *
 * 記録した移動は、差分の結果（describeEffectResult）からは外す（同じカードの移動を二度書かない。記録の方が正しい: 解決の途中の
 * 移動も、同じ区切りのほかの効果の移動と混ざらずに書ける）。カードを動かす処理を少しずつ記録する形に移していき、
 * 差分で作る結果を減らしていく（2026-11-29 の方針。1つの PR で 1 つの処理の系統）。
 *
 * いちばん外側の applyAction の始めに `resetEffectScope` で空にする。CPU の探索の中では記録しない（`setEffectScopeDisabled`）。
 * 状態には何も残さない（ログの行の中身だけが変わる）。
 */

export type RecordedZone =
  | "deck"
  | "hand"
  | "discard"
  | "power"
  | "command"
  | "rush"
  | "battle"
  | "operation"
  | "exile"
  | "commander";

export type RecordedMove = {
  seq: number;
  instanceId: string;
  from: { owner: PlayerId; zone: RecordedZone };
  to: { owner: PlayerId; zone: RecordedZone; spot?: "top" | "bottom" };
  /** ウラ向きで置いた（ダメージ）。 */
  faceDown: boolean;
  /** 撃破として場を離れた（R-DESTROY-02）。 */
  destroyed: boolean;
  /** 記録したときの山札のシャッフルの通し番号（このあとシャッフルされたら上・下を書かない）。 */
  epoch: number;
  /** ルールの処理で動いた（効果の結果ではない）。 */
  rule: boolean;
  /** もう効果の行に書いた。 */
  consumed: boolean;
  /**
   * 効果で行うバトルの撃破。そのバトルを始めた効果の行（DSL の効果・効果の選択の解決）にだけ書く（バトルの処理の区切りの
   * ただ1つの効果の行は、撃破で発動したほかの効果のことがある: RS-508【ロードサーベル】で負けたときの敵軍の効果）。
   */
  identifiedOnly: boolean;
  /** 記録の行き先でウラ向きか（書くときに盤面から決める）。 */
  faceDownNow?: boolean;
};

let records: RecordedMove[] = [];
/** いま開いている区切りの種類（内側ほど後ろ）。空なら効果の区切り。 */
let modes: ("rule" | "effect" | "effect_battle")[] = [];
/** この操作で場を離れ始めたユニットと、そのときの区切りの種類（反応の窓をはさんで後で離れるとき用）。 */
let leaveCauses = new Map<string, "rule" | "effect" | "effect_battle">();
let disabled: () => boolean = () => false;

/** CPU の探索の中かどうかを返す関数を登録する（core/applyAction.ts。import の循環を避けるため）。 */
export function setEffectScopeDisabled(fn: () => boolean): void {
  disabled = fn;
}

export function resetEffectScope(): void {
  if (records.length > 0) records = [];
  if (modes.length > 0) modes = [];
  if (leaveCauses.size > 0) leaveCauses = new Map();
}

/** 区切りの始めに取っておく番号。 */
export function effectResultSeq(): number {
  return records.length;
}

function inRuleScope(): boolean {
  return modes[modes.length - 1] === "rule";
}

function within<T>(mode: "rule" | "effect" | "effect_battle", fn: () => T): T {
  modes.push(mode);
  const depth = modes.length;
  try {
    return fn();
  } finally {
    // 例外で抜けても、開いた区切りは必ず閉じる（入れ子の区切りが閉じ忘れていても、ここまで戻す）。
    modes.length = depth - 1;
  }
}

/** ルールの処理（BP 0 の撃破など）。この中で動いたカードは効果の結果に書かない。 */
export function withRuleScope<T>(fn: () => T): T {
  return within("rule", fn);
}

/** 効果を解決する区切り（ルールの処理の中で解決する「撃破されたとき」などのイベントの処理）。 */
export function withEffectScope<T>(fn: () => T): T {
  return within("effect", fn);
}

/**
 * 効果で行うバトル（XG7-023【大大砕大斬】「選んだユニットとこのユニットでバトルする」等。アタックではない）。このバトルで
 * 撃破したユニットは、その効果の結果として書く。
 */
export function withEffectBattleScope<T>(fn: () => T): T {
  return within("effect_battle", fn);
}

/**
 * 場を離れる処理を始めた（tryLeaveField）。`battle` はバトルの撃破（アタックのバトルはルールの処理。効果で行うバトルの中なら
 * その効果の結果）。
 */
export function noteLeaveStarted(instanceId: string, battle: boolean): void {
  if (disabled()) return;
  const top = modes[modes.length - 1];
  if (top === "rule") leaveCauses.set(instanceId, "rule");
  else if (battle) leaveCauses.set(instanceId, top === "effect_battle" ? "effect_battle" : "rule");
  else leaveCauses.set(instanceId, "effect");
}

/**
 * カードを動かした。`rule` を渡さなければ、いまの区切りがルールの処理かどうかで決まる。
 * `leave` のとき、場を離れる処理をこの操作の中で効果として始めていなければ（前の操作で反応の窓を開いて待っていた離場など）
 * ルールの処理として扱う（その効果の行はもう前の操作で書いてある）。
 */
export function recordCardMove(
  move: Omit<RecordedMove, "seq" | "consumed" | "rule" | "epoch" | "identifiedOnly" | "faceDownNow">,
  opts: { epoch: number; rule?: boolean; leave?: boolean },
): void {
  if (disabled()) return;
  let rule = opts.rule ?? inRuleScope();
  let identifiedOnly = false;
  if (opts.leave) {
    const cause = leaveCauses.get(move.instanceId);
    leaveCauses.delete(move.instanceId);
    if (cause === "effect_battle") identifiedOnly = true;
    else if (cause !== "effect") rule = true;
  }
  records.push({ ...move, seq: records.length, epoch: opts.epoch, rule, consumed: false, identifiedOnly });
}

function locate(state: GameState, instanceId: string): { owner: PlayerId; zone: RecordedZone; index: number; size: number; card: CardInstance } | null {
  for (const owner of ["player1", "player2"] as const) {
    const p = state.players[owner];
    for (const zone of ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "commander"] as const) {
      const cards = (p as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
      const index = cards.findIndex((c) => c.instanceId === instanceId);
      if (index >= 0) return { owner, zone, index, size: cards.length, card: cards[index]! };
    }
  }
  return null;
}

/**
 * `fromSeq` からいままでの、まだ書いていない効果の記録（同じカードは最後の記録だけ）。`after` で記録の行き先にないカード
 * （あとでまた動いた・試しに解決して捨てた盤面の記録）は外す。
 */
export function recordedSince(fromSeq: number, after: GameState, opts: { anonymous?: boolean } = {}): RecordedMove[] {
  const last = new Map<string, RecordedMove>();
  for (let i = fromSeq; i < records.length; i++) {
    const r = records[i]!;
    if (r.consumed || r.rule || (opts.anonymous && r.identifiedOnly)) continue;
    last.delete(r.instanceId);
    last.set(r.instanceId, r);
  }
  const out: RecordedMove[] = [];
  for (const r of last.values()) {
    const at = locate(after, r.instanceId);
    if (!at || at.owner !== r.to.owner || at.zone !== r.to.zone) continue;
    out.push({ ...r, faceDownNow: at.card.faceDown === true });
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/**
 * `fromSeq` からいままでに記録で動いたカードと、その最初の記録の動く前の場所（効果の結果かどうかを問わない）。差分の結果は、
 * 記録の前の動き（手札からバトルエリアに出したあと、バトルで撃破された等）だけを書く。
 */
export function recordedCardsSince(fromSeq: number): Map<string, { owner: PlayerId; zone: RecordedZone }> {
  const first = new Map<string, { owner: PlayerId; zone: RecordedZone }>();
  for (let i = fromSeq; i < records.length; i++) {
    const r = records[i]!;
    if (!first.has(r.instanceId)) first.set(r.instanceId, r.from);
  }
  return first;
}

/** `fromSeq` からいままでの記録を、この区切りのものとして使い済みにする（書かなかったものも外側の区切りには回さない）。 */
export function consumeRecorded(fromSeq: number, opts: { anonymous?: boolean } = {}): void {
  for (let i = fromSeq; i < records.length; i++) {
    const r = records[i]!;
    if (opts.anonymous && r.identifiedOnly) continue;
    r.consumed = true;
  }
}
