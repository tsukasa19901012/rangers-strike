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
  /**
   * プレイヤーのゾーンを書き換える共通の処理（core/helpers.ts updatePlayer）が、1回の書き換えの前後から見つけた移動。
   * 操作そのもののカードの動き（ラッシュしたユニット等）やルールの処理の動きも入るので、差分の結果と同じ扱いにする（ルールの処理の
   * 行がある区切りには書かない・操作そのもののカードを外す）。
   */
  generic?: boolean;
  /** 動く前にウラ向きだった（山札・手札に入ったときに名前を出すかを決める）。 */
  fromFaceDown?: boolean;
  /** 同じ移動を効果の処理が記録した（共通の書き換えの記録は使わない）。 */
  superseded?: boolean;
};

const sameMove = (a: RecordedMove, from: RecordedMove["from"], to: RecordedMove["to"]) =>
  a.from.owner === from.owner && a.from.zone === from.zone && a.to.owner === to.owner && a.to.zone === to.zone;

/** そのカードのいちばん新しい記録。 */
function lastRecordOf(instanceId: string): RecordedMove | undefined {
  for (let i = records.length - 1; i >= 0; i--) if (records[i]!.instanceId === instanceId) return records[i];
  return undefined;
}

let records: RecordedMove[] = [];
/** いま開いている区切りの種類（内側ほど後ろ）。空なら効果の区切り。 */
let modes: ("rule" | "effect" | "effect_battle")[] = [];
/** この操作で場を離れ始めたユニットと、そのときの区切りの種類（反応の窓をはさんで後で離れるとき用）。 */
let leaveCauses = new Map<string, "rule" | "effect" | "effect_battle">();
let disabled: () => boolean = () => false;
/**
 * 1回の書き換えでゾーンから消えて、どこにも入らなかったカード（相手のゾーンへの移動・2回に分けた書き換えの前半）。あとの
 * 書き換えでどこかのゾーンに入ったら、その移動として記録する（recordPlayerUpdate）。
 */
let orphans = new Map<string, { from: { owner: PlayerId; zone: RecordedZone }; fromFaceDown: boolean }>();

/** CPU の探索の中かどうかを返す関数を登録する（core/applyAction.ts。import の循環を避けるため）。 */
export function setEffectScopeDisabled(fn: () => boolean): void {
  disabled = fn;
}

export function resetEffectScope(): void {
  if (records.length > 0) records = [];
  if (modes.length > 0) modes = [];
  if (leaveCauses.size > 0) leaveCauses = new Map();
  if (orphans.size > 0) orphans = new Map();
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
  move: Omit<RecordedMove, "seq" | "consumed" | "rule" | "epoch" | "identifiedOnly" | "faceDownNow" | "generic" | "fromFaceDown">,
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
  // 同じ移動を共通の書き換え（updatePlayer）がもう記録していれば、そちらは使わない（撃破か・ルールの処理かはこちらで決まる）。
  const prev = lastRecordOf(move.instanceId);
  if (prev?.generic && !prev.consumed && sameMove(prev, move.from, move.to)) prev.superseded = true;
  records.push({ ...move, seq: records.length, epoch: opts.epoch, rule, consumed: false, identifiedOnly });
}

function inZone(state: GameState, owner: PlayerId, zone: RecordedZone, instanceId: string): CardInstance | undefined {
  const cards = (state.players[owner] as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
  return cards.find((c) => c.instanceId === instanceId);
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
  const byCard = new Map<string, RecordedMove[]>();
  for (let i = fromSeq; i < records.length; i++) {
    const r = records[i]!;
    if (r.superseded) continue;
    const list = byCard.get(r.instanceId);
    if (list) list.push(r);
    else byCard.set(r.instanceId, [r]);
  }
  const out: RecordedMove[] = [];
  for (const [id, list] of byCard) {
    // いまの場所（記録の行き先にあればそこ。同じ ID のカードがほかのゾーンにもある盤面でも、記録の行き先を先に見る）。
    const end = [...list].reverse().find((r) => inZone(after, r.to.owner, r.to.zone, id));
    const at = end ? { owner: end.to.owner, zone: end.to.zone, card: inZone(after, end.to.owner, end.to.zone, id)! } : locate(after, id);
    if (!at) continue;
    // いまの場所から記録をさかのぼり、つながる移動だけを使う（試しに解決して捨てた盤面の記録は、つながらないので外れる）。
    // 「手札からバトルエリアに出した」あと「バトルで撃破された（ルールの処理）」のように、途中まで効果の結果のこともある。
    const chain: RecordedMove[] = [];
    let where: { owner: PlayerId; zone: RecordedZone } = { owner: at.owner, zone: at.zone };
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i]!;
      if (r.to.owner !== where.owner || r.to.zone !== where.zone) continue;
      chain.unshift(r);
      where = r.from;
    }
    chain.forEach((r, i) => {
      if (r.consumed || r.rule || (opts.anonymous && r.identifiedOnly)) return;
      out.push(i === chain.length - 1 ? { ...r, faceDownNow: at.card.faceDown === true } : r);
    });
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

/**
 * この操作の中で、コマンドゾーンを離れてから同じ側のコマンドゾーンに置き直されたカード（テストの見張り用。testing/applyAudit.setup.ts）。
 * 前後の盤面だけでは「ずっと置かれていた」ように見えるので、置き直す効果は rules/commandZoneChanges.ts の印を付ける。
 */
export function recordedCommandReturns(): string[] {
  const left = new Set<string>();
  const back = new Set<string>();
  for (const r of records) {
    if (r.from.zone === "command" && r.to.zone !== "command") left.add(`${r.from.owner}|${r.instanceId}`);
    else if (r.to.zone === "command" && r.from.zone !== "command" && left.has(`${r.to.owner}|${r.instanceId}`)) back.add(r.instanceId);
  }
  return [...back];
}

/** `fromSeq` からいままでの記録を、この区切りのものとして使い済みにする（書かなかったものも外側の区切りには回さない）。 */
export function consumeRecorded(fromSeq: number, opts: { anonymous?: boolean; keepGeneric?: boolean } = {}): void {
  for (let i = fromSeq; i < records.length; i++) {
    const r = records[i]!;
    if (opts.anonymous && r.identifiedOnly) continue;
    // 差分を書けない区切り（ルールの処理の行がある等）は共通の書き換えの記録を書かないので、外側の区切りに回す。
    if (opts.keepGeneric && r.generic) continue;
    r.consumed = true;
  }
}

/** 書いた記録だけを使い済みにする（recordedSince が返したもの。seq で元の記録を探す）。 */
export function consumeRecordedMoves(moves: readonly RecordedMove[]): void {
  for (const m of moves) {
    const r = records[m.seq];
    if (r) r.consumed = true;
  }
}

type ZoneCards = Partial<Record<RecordedZone, readonly CardInstance[] | undefined>>;
const ZONES: readonly RecordedZone[] = ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "commander"];

/**
 * プレイヤー1人分のゾーンの書き換え（core/helpers.ts updatePlayer）で、あるゾーンから消えて別のゾーンに入ったカードを記録する。
 * 手書きのカードの移動（`rush: [...p.rush, card]` のような書き換え）も、書き換えたその場で記録できる。別のプレイヤーのゾーンへの
 * 移動・2回に分けた書き換えは見つけられないので、差分の結果に任せる。
 */
export function recordPlayerUpdate(owner: PlayerId, before: unknown, after: unknown): void {
  if (before === after || !before || !after || disabled()) return;
  const b = before as ZoneCards;
  const a = after as ZoneCards;
  let removed: Map<string, { zone: RecordedZone; card: CardInstance }> | undefined;
  for (const zone of ZONES) {
    const was = b[zone];
    const now = a[zone];
    if (was === now || !was) continue;
    const kept = new Set((now ?? []).map((c) => c.instanceId));
    for (const card of was) {
      if (kept.has(card.instanceId)) continue;
      (removed ??= new Map()).set(card.instanceId, { zone, card });
    }
  }
  if (!removed && orphans.size === 0) return;
  const epoch = currentEpoch();
  const placed = new Set<string>();
  for (const zone of ZONES) {
    const was = b[zone];
    const now = a[zone];
    if (was === now || !now) continue;
    const had = new Set((was ?? []).map((c) => c.instanceId));
    now.forEach((card, index) => {
      if (had.has(card.instanceId)) return;
      const here = removed?.get(card.instanceId);
      const orphan = here ? undefined : orphans.get(card.instanceId);
      if (!here && !orphan) return;
      placed.add(card.instanceId);
      if (orphan) orphans.delete(card.instanceId);
      // 同じゾーンに戻しただけ（山札から抜いてシャッフルしてから上に戻す等）は移動にしない。
      if (orphan && orphan.from.owner === owner && orphan.from.zone === zone) return;
      const spot: "top" | "bottom" | undefined = zone !== "deck" ? undefined : index === 0 ? "top" : index === now.length - 1 ? "bottom" : undefined;
      const fromLoc = here ? { owner, zone: here.zone } : orphan!.from;
      const fromFaceDown = here ? here.card.faceDown === true : orphan!.fromFaceDown;
      const toLoc = { owner, zone, ...(spot ? { spot } : {}) };
      // 効果の処理がこの移動を先に記録していれば（RK-008 等）、そちらを使う。
      const prev = lastRecordOf(card.instanceId);
      if (prev && !prev.generic && !prev.consumed && sameMove(prev, fromLoc, toLoc)) return;
      records.push({
        seq: records.length,
        instanceId: card.instanceId,
        from: fromLoc,
        to: toLoc,
        faceDown: false,
        destroyed: false,
        epoch,
        rule: inRuleScope(),
        consumed: false,
        identifiedOnly: false,
        generic: true,
        ...(fromFaceDown ? { fromFaceDown: true } : {}),
      });
    });
  }
  for (const [id, { zone, card }] of removed ?? []) {
    if (!placed.has(id)) orphans.set(id, { from: { owner, zone }, fromFaceDown: card.faceDown === true });
  }
}

let currentEpoch: () => number = () => 0;
/** 山札のシャッフルの通し番号を返す関数を登録する（core/applyAction.ts。core/deckShuffle.ts currentShuffleEpoch）。 */
export function setEffectScopeEpoch(fn: () => number): void {
  currentEpoch = fn;
}
