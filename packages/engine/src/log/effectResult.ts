import type { CardDefinition } from "@rangers-strike/cards";
import { effectiveBp, unitSizeOf } from "../core/catalog";
import { currentShuffleEpoch, deckShuffledSince } from "../core/deckShuffle";
import { activeSearchCache } from "../core/searchCache";
import { unitFeatures } from "../rules/addedFeatures";
import { strikeDamageFor } from "../rules/combo";
import { revealNotices } from "../rules/revealNotice";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { destroyedInThisAction } from "./destroyTracker";
import { lineText } from "./lineTextRegistry";
import { isNoteworthyResolveEffectChoice } from "./effectChoiceNotice";
import { consumeRecorded, consumeRecordedMoves, effectResultSeq, recordedCardsSince, recordedSince, type RecordedMove } from "./effectScope";

/**
 * 効果の選択（resolve_effect_choice・confirm_effect_choice）で、解決の前後に盤面がどう変わったか（処理の結果）を、その選択の行の
 * 後ろに `|res=…` として書く。formatGameLog が「あなたの「赤射」の効果 → 「X」の特徴に「レッド」を追加」のような文にする。
 *
 * 1枚ずつ文言を書かずに済むよう、結果は盤面の差分から作る: カードの移動（どこからどこへ）、重ねた、コマンドのホールド・リリース、
 * ダメージ、BP・SP の変化、特徴の追加、山札のシャッフル。項目は `;` 区切り、各項目は `,` 区切り（カードは instanceId で書く。
 * 対人戦の相手のログでは view/viewFor.ts redactNewLogLines が見えないカードを「?」にする）。
 *
 * 新しい行は足さない（ログの行数を数える処理がある: rules/simultaneousEffects.ts 等）。CPU の探索の中では何もしない。
 */
export const EFFECT_RESULT_PREFIX = "res=";

type Zone = "deck" | "hand" | "discard" | "power" | "command" | "rush" | "battle" | "operation" | "exile" | "commander";
const ZONES: readonly Zone[] = ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "commander"];
const FIELD: ReadonlySet<Zone> = new Set(["rush", "battle"]);
const HIDDEN_ZONES: ReadonlySet<Zone> = new Set(["deck", "hand"]);

type Place = { owner: PlayerId; zone: Zone; index: number; size: number; base?: string; card: CardInstance };

function places(state: GameState): Map<string, Place> {
  const found = new Map<string, Place>();
  for (const owner of ["player1", "player2"] as const) {
    const p = state.players[owner];
    for (const zone of ZONES) {
      const cards = (p as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
      cards.forEach((card, index) => {
        found.set(card.instanceId, { owner, zone, index, size: cards.length, card });
        for (const stacked of card.stackedCards ?? []) {
          found.set(stacked.instanceId, { owner, zone, index, size: cards.length, base: card.instanceId, card: stacked });
        }
      });
    }
  }
  return found;
}

const clean = (text: string) => text.replace(/[|;,]/g, " ");

function deckSpot(place: Place): string {
  if (place.index === 0) return "deck_top";
  if (place.index === place.size - 1) return "deck_bottom";
  return "deck";
}

/** この操作で新しく公開された（両プレイヤーに見せた）カード。 */
function newlyRevealed(before: GameState, after: GameState): Set<string> {
  const seq = before.lastReveal?.seq ?? 0;
  const ids = new Set<string>();
  for (const notice of revealNotices(after)) {
    if (notice.seq <= seq || notice.onlyFor) continue;
    for (const c of notice.cards) ids.add(c.instanceId);
  }
  return ids;
}

/** 解決の前後の差分を `res=` の中身にする。変化がなければ null。 */
export function describeEffectResult(
  before: GameState,
  after: GameState,
  shuffleEpoch?: number,
  destroyed?: ReadonlySet<string>,
  /** その場で記録した移動のカードと最初の記録の前の場所（log/effectScope.ts）。差分の移動は、記録の前の動きだけ書く。 */
  recorded?: ReadonlyMap<string, { owner: PlayerId; zone: string }>,
): string | null {
  const from = places(before);
  const to = places(after);
  const revealed = newlyRevealed(before, after);
  const items: string[] = [];
  const moves: string[] = [];
  const loc = (p: Place) => `${p.owner}.${p.zone}`;
  for (const [id, now] of to) {
    const was = from.get(id);
    // 重ねたカード（解決中のオペレーションのように、前はどのゾーンにもなかったカードも含む）。
    if (now.base && now.base !== was?.base) {
      moves.push(`st,${id},${was && !was.base ? loc(was) : "-"},${now.base},${loc(now)}`);
      continue;
    }
    if (!was || now.base || was.base) continue;
    const zoneChanged = was.owner !== now.owner || was.zone !== now.zone;
    const firstRecorded = zoneChanged ? recorded?.get(id) : undefined;
    if (firstRecorded) {
      // 記録の前に、記録していない処理で動いていた（手札からバトルエリアに出した等）なら、その分だけ書く。
      if (firstRecorded.owner !== was.owner || firstRecorded.zone !== was.zone) {
        moves.push(`mv,${id},${loc(was)},${firstRecorded.owner}.${firstRecorded.zone},${HIDDEN_ZONES.has(firstRecorded.zone as Zone) ? "h" : "p"}`);
      }
      continue;
    }
    if (zoneChanged) {
      // シャッフルした山札に戻したカードは、上・下を書かない（位置は分からない）。
      const shuffled = shuffleEpoch !== undefined && deckShuffledSince(after, now.owner, shuffleEpoch);
      const dest = now.zone === "deck" ? (shuffled ? "deck" : deckSpot(now)) : now.zone;
      // 山札・手札に入ったカードは、もともと見えていて（場・捨札など）公開されたままか、この操作で公開されたときだけ名前を出す。
      const hidden = HIDDEN_ZONES.has(now.zone) && (HIDDEN_ZONES.has(was.zone) || was.card.faceDown === true) && !revealed.has(id);
      // 撃破（R-DESTROY-02。rules/leaveEffects.ts が撃破として扱った離場）。撃破されて捨札以外に置かれたときも「撃破」。
      const wasDestroyed = FIELD.has(was.zone) && destroyed?.has(id);
      // ウラ向きで置いた（ダメージなど）カードは、だれのログでも名前を出さない（f）。
      const vis = now.card.faceDown ? "f" : hidden ? "h" : "p";
      moves.push(`mv,${id},${loc(was)},${now.owner}.${dest},${vis}${wasDestroyed ? ",d" : ""}`);
      continue;
    }
    // コマンドのホールド・リリースと、場のユニットのホールド（R-HOLD。デストワイルダー・ワイルドサイクロン等。2026-12-02 横展開）。
    if (now.zone === "command" || FIELD.has(now.zone)) {
      if (!was.card.commandHeld && now.card.commandHeld) items.push(`hd,${id},${loc(now)}`);
      else if (was.card.commandHeld && !now.card.commandHeld) items.push(`rl,${id},${loc(now)}`);
    }
    if (FIELD.has(now.zone)) {
      if (now.card.spOverride && now.card.spOverride !== was.card.spOverride) items.push(`sp,${id},${loc(now)},${clean(String(now.card.spOverride))}`);
      else {
        // 「SP1」などで変わったストライクのダメージ（SP の数字）。
        const sp0 = strikeDamageFor(before.definitions, was.card, before, was.owner);
        const sp1 = strikeDamageFor(after.definitions, now.card, after, now.owner);
        if (sp0 !== sp1) items.push(`sv,${id},${loc(now)},${sp0},${sp1}`);
      }
      const size0 = unitSizeOf(before.definitions, was.card);
      const size1 = unitSizeOf(after.definitions, now.card);
      if (size1 && size0 !== size1) items.push(`sz,${id},${loc(now)},${size1}`);
      const addedFeatures = unitFeatures(after, now.owner, now.card).filter((f) => !unitFeatures(before, was.owner, was.card).includes(f));
      for (const f of [...new Set(addedFeatures)]) items.push(`ft,${id},${loc(now)},${clean(f)}`);
      const bp0 = effectiveBp(before, was.owner, was.card);
      const bp1 = effectiveBp(after, now.owner, now.card);
      if (bp0 !== bp1) items.push(`bp,${id},${loc(now)},${bp0},${bp1}`);
    }
  }
  for (const pid of ["player1", "player2"] as const) {
    const damage = (s: GameState) => s.players[pid].power.filter((c) => c.faceDown).length;
    const d = damage(after) - damage(before);
    if (d !== 0) items.push(`dm,${pid},${d}`);
    if (shuffleEpoch !== undefined && deckShuffledSince(after, pid, shuffleEpoch)) items.push(`sh,${pid}`);
  }
  const all = [...moves, ...items];
  return all.length > 0 ? all.join(";") : null;
}

let fallbackMoves: string[] = [];
/**
 * 差分の結果がカードの移動（`mv`）を作ったこと（その場で記録しなかった移動。log/effectScope.ts）。移動はすべてその場で記録するので、
 * 差分の移動は予備（記録し忘れた処理の目印）。テストでは src/testing/effectResultGuard.setup.ts が、これが出たテストを失敗にする。
 */
function noteFallbackMoves(diff: string | null): void {
  if (!diff) return;
  for (const item of diff.split(";")) if (item.startsWith("mv,")) fallbackMoves.push(item);
}

/** 差分で作った移動（予備）を取り出して空にする（テスト用）。 */
export function takeFallbackMoves(): string[] {
  const out = fallbackMoves;
  fallbackMoves = [];
  return out;
}

/** その場で記録した移動（log/effectScope.ts）を `res=` の項目にする（describeEffectResult の `mv` と同じ形）。 */
export function recordedMoveItems(moves: readonly RecordedMove[], before: GameState | undefined, after: GameState, shuffleEpoch?: number): string[] {
  const revealed = before ? newlyRevealed(before, after) : new Set<string>();
  let found: Map<string, Place> | undefined;
  const afterPlaces = () => (found ??= places(after));
  return moves.map((m) => {
    // 共通の書き換えの記録は、山札に戻してシャッフルした書き換えの中で記録することがある（記録の時点でもうシャッフル済み）ので、区切りの始めから見る。
    const sinceEpoch = m.generic && shuffleEpoch !== undefined ? Math.min(m.epoch, shuffleEpoch) : m.epoch;
    const shuffled = m.to.zone === "deck" && deckShuffledSince(after, m.to.owner, sinceEpoch);
    // 汎用の記録（updatePlayer）は、山札のどこに入ったかを書いた時点の盤面で決める（下に入れてから上に並べ直す処理がある）。
    const place = m.generic && m.to.zone === "deck" ? afterPlaces().get(m.instanceId) : undefined;
    const genericSpot = place && place.owner === m.to.owner && place.zone === "deck" ? deckSpot(place) : "deck";
    const dest = m.to.zone !== "deck" ? m.to.zone : shuffled ? "deck" : m.generic ? genericSpot : !m.to.spot ? "deck" : m.to.spot === "top" ? "deck_top" : "deck_bottom";
    // 山札・手札に入ったカードは、もともと見えていて公開されたままか、この操作で公開されたときだけ名前を出す（差分の結果と同じ）。
    const hidden = HIDDEN_ZONES.has(m.to.zone) && (HIDDEN_ZONES.has(m.from.zone) || m.fromFaceDown === true) && !revealed.has(m.instanceId);
    const vis = m.faceDown || m.faceDownNow ? "f" : hidden ? "h" : "p";
    // 撃破（rules/leaveEffects.ts が撃破として扱った離場。log/destroyTracker.ts）。
    const destroyed = m.destroyed || (FIELD.has(m.from.zone as Zone) && !FIELD.has(m.to.zone as Zone) && destroyedInThisAction().has(m.instanceId));
    return `mv,${m.instanceId},${m.from.owner}.${m.from.zone},${m.to.owner}.${dest},${vis}${destroyed ? ",d" : ""}`;
  });
}

/**
 * その場で記録した移動と差分の項目を1つにする。差分にある同じカードの移動（記録の前の動き: 手札からバトルエリアに出した等）は、
 * そのカードの記録の前に置く（起きた順）。
 */
function mergeResultItems(recorded: readonly string[], diff: string | null): string[] {
  const rest = diff ? diff.split(";") : [];
  const out: string[] = [];
  for (const item of recorded) {
    const id = item.split(",")[1];
    for (let i = 0; i < rest.length; ) {
      const d = rest[i]!.split(",");
      if (d[0] === "mv" && d[1] === id) out.push(...rest.splice(i, 1));
      else i++;
    }
    out.push(item);
  }
  return [...out, ...rest];
}

/** 行の後ろに `|res=…` を足す（`res=` がもうある行・変化がないときはそのまま）。 */
export function withResultPart(line: string, result: string | null): string {
  if (!result || line.split("|").some((p) => p.startsWith(EFFECT_RESULT_PREFIX))) return line;
  const mark = `${EFFECT_RESULT_PREFIX}${result}`;
  return line.split("|").length >= 5 ? `${line}|${mark}` : `${line}||${mark}`;
}

/**
 * 自動で解決した効果（選択なし）の1つ分の前後の差分を、その効果の行に書く（dsl/triggerResolver.ts から効果ごとに呼ぶ）。
 * CPU の探索の中では何もしない。
 */
export function noteResultOnLine(line: string, before: GameState, after: GameState, shuffleEpoch?: number, fromSeq?: number): string {
  if (activeSearchCache()) return line;
  // この効果の解決の間にその場で記録した移動（log/effectScope.ts）。この効果のものなので、書けなくても外側の区切りには回さない。
  // 選択待ちで止まったときは書かず、記録は外側の区切り（選択の解決の行）に回す。
  if (after.pendingEffectChoice) return line;
  const recorded = fromSeq === undefined ? [] : recordedSince(fromSeq, after);
  if (fromSeq !== undefined) consumeRecorded(fromSeq);
  const diff = describeEffectResult(before, after, shuffleEpoch, destroyedInThisAction(), fromSeq === undefined ? undefined : recordedCardsSince(fromSeq));
  if (fromSeq !== undefined) noteFallbackMoves(diff);
  const items = mergeResultItems(recordedMoveItems(recorded, before, after, shuffleEpoch), diff);
  if (items.length === 0) return line;
  const raw = items.join(";");
  const [, kind = "", sourceCardId = ""] = line.split("|");
  const from = places(before);
  const text = lineText(line, after.definitions);
  const kept = raw.split(";").filter((item) => {
    const f = item.split(",");
    // 手札から使ったカウンター・オペレーションのカードそのものが捨札に置かれたこと（使ったことは行の文が書く）。
    if (f[0] === "mv" && from.get(f[1] ?? "")?.card.cardId === sourceCardId && (f[2] ?? "").endsWith(".hand")) return false;
    // 「ライディングコンボを発動（SP+1）」のように SP・BP の変化をもう文に書いている行。
    if ((f[0] === "sv" || f[0] === "sp") && (SP_IN_TEXT_KINDS.has(kind) || text.includes("SP"))) return false;
    if (f[0] === "bp" && text.includes("BP")) return false;
    return true;
  });
  return withResultPart(line, kept.length > 0 && !kept.every((i) => i.startsWith("sh,")) ? kept.join(";") : null);
}

const RESULT_ACTIONS = new Set(["resolve_effect_choice", "confirm_effect_choice"]);

/**
 * 効果の選択を解決した操作（いちばん外側）の、選んだプレイヤーの選択の行に `|res=…` を足す。行がカードの付かない
 * `player|resolve_effect_choice` だけのときは、効果のカード付きの行に書き換える（行の数は変えない）。
 * 対象の名前と行き先をもう書いている行（log/effectChoiceNotice.ts の対象付きの効果）には足さない。
 */
export function noteEffectResult(before: GameState, after: GameState, action: GameAction, shuffleEpoch?: number, fromSeq?: number): GameState {
  if (!RESULT_ACTIONS.has(action.type) || activeSearchCache()) return after;
  const pending = before.pendingEffectChoice;
  if (!pending || pending.playerId !== action.playerId) return after;
  const start = before.log.length;
  const lines = after.log.slice(start);
  const kinds = [`${action.playerId}|resolve_effect_choice`, `${action.playerId}|confirm_effect_choice`];
  const isChoiceLine = (line: string) => kinds.some((k) => line === k || line.startsWith(`${k}|`));
  const withCard = (line: string) => line.startsWith(`${kinds[0]}|`) && line.split("|").length >= 4;
  let at = lines.findIndex((line) => withCard(line) && line.split("|")[2] === pending.sourceCardId);
  if (at < 0) at = lines.findIndex(withCard);
  const bare = at < 0 ? lines.findIndex((line) => isChoiceLine(line) && line.split("|").length <= 3) : -1;
  if (at < 0 && bare < 0) return after;
  if (at >= 0 && isNoteworthyResolveEffectChoice(lines[at]!.split("|")[4])) return after;
  // その場で記録した移動のうち、選択の解決の中のほかの効果の行に書いていないもの（log/effectScope.ts）。
  const recorded = fromSeq === undefined ? [] : recordedSince(fromSeq, after);
  if (fromSeq !== undefined) consumeRecorded(fromSeq);
  const diff = describeEffectResult(before, after, shuffleEpoch, destroyedInThisAction(), fromSeq === undefined ? undefined : recordedCardsSince(fromSeq));
  if (fromSeq !== undefined) noteFallbackMoves(diff);
  const items = mergeResultItems(recordedMoveItems(recorded, before, after, shuffleEpoch), diff);
  if (items.length === 0) return after;
  const result = items.join(";");
  const mark = `${EFFECT_RESULT_PREFIX}${result}`;
  const log = [...after.log];
  if (at >= 0) {
    const line = lines[at]!;
    log[start + at] = line.split("|").length >= 5 ? `${line}|${mark}` : `${line}||${mark}`;
  } else {
    const name = after.definitions[pending.sourceCardId]?.name ?? pending.sourceCardId;
    log[start + bare] = `${action.playerId}|resolve_effect_choice|${pending.sourceCardId}|${name}|${pending.effectId}|${mark}`;
  }
  return { ...after, log };
}

// ---------------------------------------------------------------------------
// 自動で解決した効果（選択なし）: 効果1つ分の区切り（処理・イベント・操作）の差分を、その区切りでただ1つの効果の行に書く

/** 効果の行（結果を書く行）の種類。 */
const EFFECT_LOG_KINDS = new Set([
  "named_effect", "number_combo", "enter_battle", "play_operation", "riding_combo", "destroy_effect", "play_counter",
  "activate_field_unit_ability", "activate_resident_operation", "rush_effect", "strike_effect", "operation_effect",
  "joint_combo_l", "joint_combo_r", "s_combo_finisher", "five_tech", "courage_magic", "battle_dance", "shiron_light",
  "morph_swap", "kamen_ride_morph", "active_morph_swap", "reveal",
]);

/** 文に SP の変化をもう書いている行の種類。 */
const SP_IN_TEXT_KINDS = new Set(["riding_combo", "joint_combo_l", "joint_combo_r"]);

/** 自分の行が自分の動きを書く操作の種類（その行のカードの移動は効果の結果に入れない）。 */
const SELF_MOVE_KINDS = new Set(["rush", "move_to_battle", "play_operation", "play_counter", "charge_power", "charge_command", "morph_swap", "kamen_ride_morph", "active_morph_swap"]);
/** 入れ替えの行（log/morphSwapLog.ts）: 文が入れ替わった2枚とそのゾーンを書くので、入ってきたカード（4つ目）の移動も結果に入れない。 */
const SWAP_KINDS = new Set(["morph_swap", "kamen_ride_morph", "active_morph_swap"]);

/**
 * 結果を書く操作。バトル・ストライク・フェイズの進行などは、ルールの処理（バトルの撃破・ダメージ・ターンの始まりの処理）が
 * 効果の結果に混ざるので入れない。
 */
const AUTO_RESULT_ACTIONS = new Set([
  "rush", "self_rush_from_zone", "move_to_battle", "mount_ride", "play_operation", "use_magi_ticket", "play_counter",
  "activate_resident_operation", "activate_field_unit_ability", "resolve_command_payment", "resolve_zord_setup",
  "use_register", "use_super_shield", "use_juu_kun_do", "use_plasma_energy", "resolve_chase", "five_tech_intercept",
  "shiron_light", "hidora_egg", "select_morph_unit", "resolve_ride_off_choice", "pass_battle_entry", "pass_rush_reaction",
  "pass_battle_reaction", "pass_leave_reaction", "pass_morph_reaction", "pass_register", "pass_chase",
]);


/**
 * ルールの処理の行（バトル・ストライク・ドロー・フェイズの終わりなど）。区切りにこの行があると、その処理の変化（バトルの撃破・
 * ストライクのダメージなど）が効果の結果に混ざるので書かない（2026-11-29: 隠流忍術のかわりのバトルの撃破がカウンターの結果に入った）。
 */
const RULE_LOG_KINDS = new Set([
  "battle", "battle_pending", "strike", "strike_pending", "strike_pending_damage", "damage_payment", "draw", "bonus_draw", "deck_out",
  "end_phase", "end_turn", "turn_ending_effects", "rule_destroy", "return_all_battle_to_rush", "release_start_commands",
]);

const kindOf = (line: string) => line.split("|")[1] ?? "";
const hasResult = (line: string) => line.split("|").some((p) => p.startsWith(EFFECT_RESULT_PREFIX));

/**
 * 1つの区切り（操作・イベントの処理）で書かれた行 `lines` のうち、結果の付いていない効果の行がちょうど1つなら、その区切りの
 * 前後の差分（区切りそのものの移動・支払いのホールド・ほかの行がもう書いた結果を除く）を書く行の位置と中身を返す。
 * 2つ以上あるときはどれの結果か分けられないので書かない（もっと細かい区切りで書く: 効果を解決するイベントの処理ごと・
 * 入れ子の操作ごと・DSL の効果ごと）。`strict` のときは、効果の行でない行（バトル・ストライク・フェイズなどのルールの処理）が
 * 1つでもあれば書かない（その処理の変化が混ざるため）。
 */
function resultForStep(
  before: GameState,
  after: GameState,
  lines: readonly string[],
  opts: { action?: GameAction; shuffleEpoch?: number; strict?: boolean; fromSeq?: number },
): { index: number; line: string } | null {
  // その場で記録した移動（log/effectScope.ts）。ルールの処理で動いたカードは記録の時点で外してあるので、ルールの処理の行がある
  // 区切りでも書ける（差分の結果は書かない）。
  const allRecorded = opts.fromSeq === undefined ? [] : recordedSince(opts.fromSeq, after, { anonymous: true });
  // ダメージ0のストライク（ファイブテクターの迎撃などで無効になったストライク）は、変化を混ぜない。
  const ruleLines = lines.some((l) => RULE_LOG_KINDS.has(kindOf(l)) && !(kindOf(l) === "strike" && l.split("|")[4] === "0"));
  const strictFail = opts.strict === true && lines.some((l) => !EFFECT_LOG_KINDS.has(kindOf(l)) && !hasResult(l));
  const diffAllowed = !ruleLines && !strictFail;
  // 共通の書き換えの記録（generic）は、ルールの処理や操作そのもののカードの動きも入るので、差分の結果と同じ扱い。
  const recorded = diffAllowed ? allRecorded : allRecorded.filter((m) => !m.generic);
  if (!diffAllowed && recorded.length === 0) return null;
  const candidates = lines
    .map((line, i) => ({ line, i }))
    // 「…の対象選択」（choice:）の行は選択を開いただけで、結果は選択を解決した行に書く。
    .filter(({ line }) => line.split("|").length >= 4 && EFFECT_LOG_KINDS.has(kindOf(line)) && !hasResult(line) && !(line.split("|")[4] ?? "").startsWith("choice:"));
  // 効果の行が無い・2つ以上: 記録はそのまま外側の区切りに回す。
  if (candidates.length !== 1) return null;
  // この区切りのただ1つの効果の行のもの。書かなくても外側の区切りには回さない。
  // 共通の書き換えの記録（generic）は、この行に書いたものだけを使い済みにする（書かなかったものは差分の結果と同じく外側の区切りに回す）。
  if (opts.fromSeq !== undefined) consumeRecorded(opts.fromSeq, { anonymous: true, keepGeneric: true });
  const text = lineText(candidates[0]!.line, after.definitions);
  if (text.includes("→")) return null;
  const diff = diffAllowed
    ? describeEffectResult(before, after, opts.shuffleEpoch, destroyedInThisAction(), opts.fromSeq === undefined ? undefined : recordedCardsSince(opts.fromSeq))
    : null;
  if (opts.fromSeq !== undefined) noteFallbackMoves(diff);
  const recordedItems = recordedMoveItems(recorded, before, after, opts.shuffleEpoch);
  // 効果の処理が記録した移動は効果が動かしたカード（操作そのもののカードの動きではない）。共通の書き換えの記録は除く。
  const fromRecord = new Set(recordedMoveItems(recorded.filter((m) => !m.generic), before, after, opts.shuffleEpoch));
  const items = mergeResultItems(recordedItems, diff);
  if (items.length === 0) return null;
  const raw = items.join(";");
  // ほかの行がもう書いた結果のカード・操作そのもので動いたカード。
  const described = new Set<string>();
  for (const line of lines) {
    const res = line.split("|").find((p) => p.startsWith(EFFECT_RESULT_PREFIX));
    for (const item of res?.slice(EFFECT_RESULT_PREFIX.length).split(";") ?? []) described.add(item.split(",")[1] ?? "");
  }
  const selfCards = new Set(lines.filter((l) => SELF_MOVE_KINDS.has(kindOf(l))).map((l) => l.split("|")[2] ?? ""));
  for (const l of lines) if (SWAP_KINDS.has(kindOf(l)) && l.split("|")[4]) selfCards.add(l.split("|")[4]!);
  // 操作そのもののカード（ラッシュしたユニット・ライドしたユニットとビークルなど）と、この区切りでラッシュしたゾードの素材。
  const subject = new Set<string>();
  for (const [key, value] of Object.entries(opts.action ?? {})) {
    // 効果の対象（パワーバズーカで撃破する敵軍 L ユニットなど）は結果に書く。
    if (/^target/i.test(key)) continue;
    if (typeof value === "string" && /instanceId$/i.test(key)) subject.add(value);
    if (Array.isArray(value) && /instanceIds$/i.test(key)) for (const v of value) if (typeof v === "string") subject.add(v);
  }
  for (const pid of ["player1", "player2"] as const) {
    const zord = after.players[pid].lastZordExecuted;
    if (zord && zord !== before.players[pid].lastZordExecuted) for (const id of zord.instanceIds) subject.add(id);
  }
  // 「撃破されたとき」の行では、そのカード自身が撃破されたこと（効果のきっかけ）は結果ではない。
  const destroyedSources = new Set(lines.filter((l) => kindOf(l) === "destroy_effect").map((l) => l.split("|")[2] ?? ""));
  const now = places(after);
  const was = places(before);
  const cardIdOf = (id: string) => now.get(id)?.card.cardId ?? was.get(id)?.card.cardId;
  const { line, i } = candidates[0]!;
  const sourceCardId = line.split("|")[2] ?? "";
  const kept = raw.split(";").filter((item) => {
    const f = item.split(",");
    const id = f[1] ?? "";
    if (f[0] === "dm" || f[0] === "sh") return true;
    if (described.has(id)) return false;
    if (f[0] === "mv" && !fromRecord.has(item) && selfCards.has(cardIdOf(id) ?? "")) return false;
    if ((f[0] === "mv" || f[0] === "bp") && !fromRecord.has(item) && subject.has(id)) return false;
    // 手札から使ったカウンター・オペレーションのカードそのものが捨札に置かれたこと（使ったことは行の文が書く）。
    if (f[0] === "mv" && cardIdOf(id) === sourceCardId && (f[2] ?? "").endsWith(".hand")) return false;
    // 「ライディングコンボを発動（SP+1）」「NCを発動（SP1）」のように SP・BP の変化をもう文に書いている行。
    if ((f[0] === "sv" || f[0] === "sp") && (SP_IN_TEXT_KINDS.has(kindOf(line)) || text.includes("SP"))) return false;
    if (f[0] === "bp" && text.includes("BP")) return false;
    if (f[0] === "mv" && f[5] === "d" && destroyedSources.has(cardIdOf(id) ?? "")) return false;
    if (f[0] === "hd" && now.get(id)?.card.paymentHeld) return false;
    return true;
  });
  if (kept.length === 0 || kept.every((item) => item.startsWith("sh,"))) return null;
  const written = new Set(kept.filter((item) => item.startsWith("mv,")).map((item) => item.split(",")[1] ?? ""));
  consumeRecordedMoves(recorded.filter((m) => m.generic && written.has(m.instanceId)));
  return { index: i, line: withResultPart(line, kept.join(";")) };
}

/**
 * いちばん外側・入れ子の操作で、結果の付いていない効果の行がちょうど1つなら、その操作の差分をその行に書く（resultForStep）。
 */
export function noteAutoEffectResult(
  before: GameState,
  after: GameState,
  action: GameAction,
  shuffleEpoch: number | undefined,
  fromSeq?: number,
): GameState {
  if (!AUTO_RESULT_ACTIONS.has(action.type) || activeSearchCache()) return after;
  return noteStepResult(before, after, { action, shuffleEpoch, ...(fromSeq !== undefined ? { fromSeq } : {}) });
}

/** 区切りの前後で state.log に足された行に、効果の結果を書く（resultForStep）。 */
export function noteStepResult(
  before: GameState,
  after: GameState,
  opts: { action?: GameAction; shuffleEpoch?: number; strict?: boolean; fromSeq?: number } = {},
): GameState {
  if (activeSearchCache() || after.log.length <= before.log.length) return after;
  const start = before.log.length;
  const found = resultForStep(before, after, after.log.slice(start), opts);
  if (!found) return after;
  const log = [...after.log];
  log[start + found.index] = found.line;
  return { ...after, log };
}

/**
 * イベントの処理（Listener 1つ分。events/EventDispatcher.ts）の前後の差分を、その処理で書いた効果の行に書く。行は state.log に
 * 足したものと、まだ返すだけの `logs` の両方を見る。ルールの処理の行があれば書かない（strict）。
 */
export function noteListenerResult<T extends { state: GameState; logs?: string[] }>(before: GameState, outcome: T, shuffleEpoch: number, fromSeq?: number): T {
  if (activeSearchCache()) return outcome;
  const after = outcome.state;
  const start = before.log.length;
  const inState = after.log.length >= start ? after.log.slice(start) : [];
  const pending = outcome.logs ?? [];
  if (inState.length + pending.length === 0) return outcome;
  const found = resultForStep(before, after, [...inState, ...pending], { shuffleEpoch, strict: true, ...(fromSeq !== undefined ? { fromSeq } : {}) });
  if (!found) return outcome;
  if (found.index < inState.length) {
    const log = [...after.log];
    log[start + found.index] = found.line;
    return { ...outcome, state: { ...after, log } };
  }
  const logs = [...pending];
  logs[found.index - inState.length] = found.line;
  return { ...outcome, logs };
}

/**
 * 1つの関数の中で、効果を1つずつ解決する処理（rules/combo.ts の「バトルエリアに出たとき」など）を区切る。
 * `const cut = createResultCutter(state, logs)` のあと、処理を1つ終えるたびに `nextState = cut(nextState)` と呼ぶと、前回から
 * 今回までに書いた効果の行（state.log と、あとでまとめて返す `logs` の両方）に、その区切りの結果を書く（`logs` はその場で書き換える）。
 * 1つの区切りに効果の行が2つ以上あるときは書かない（resultForStep）。CPU の探索の中では何もしない。
 */
export function createResultCutter(start: GameState, logs: string[]): (state: GameState) => GameState {
  if (activeSearchCache()) return (state) => state;
  let prev = start;
  let prevLogs = logs.length;
  let epoch = currentShuffleEpoch();
  let seq = effectResultSeq();
  return (state) => {
    const segmentStart = prev;
    const inState = state.log.length >= segmentStart.log.length ? state.log.slice(segmentStart.log.length) : [];
    const pending = logs.slice(prevLogs);
    let next = state;
    if (inState.length + pending.length > 0) {
      const found = resultForStep(segmentStart, state, [...inState, ...pending], { shuffleEpoch: epoch, strict: true, fromSeq: seq });
      if (found && found.index < inState.length) {
        const log = [...state.log];
        log[segmentStart.log.length + found.index] = found.line;
        next = { ...state, log };
      } else if (found) {
        logs[prevLogs + found.index - inState.length] = found.line;
      }
    }
    prev = next;
    prevLogs = logs.length;
    epoch = currentShuffleEpoch();
    seq = effectResultSeq();
    return next;
  };
}

// ---------------------------------------------------------------------------
// 文にする（formatGameLog から呼ぶ）

const ZONE_NAME: Record<string, string> = {
  deck: "山札",
  hand: "手札",
  discard: "捨札",
  power: "パワーゾーン",
  command: "コマンドゾーン",
  rush: "ラッシュエリア",
  battle: "バトルエリア",
  operation: "常駐オペレーション置き場",
  exile: "除外ゾーン",
  commander: "コマンダーゾーン",
};

/** 行き先: [場所（持ち主を前に付けられる）, 動詞]。 */
function destination(fromZone: string, dest: string): [string, string] {
  switch (dest) {
    case "rush":
      return ["ラッシュエリアに", fromZone === "battle" ? "戻した" : "出した"];
    case "battle":
      return ["バトルエリアに", "出した"];
    case "hand":
      return ["手札に", FIELD.has(fromZone as Zone) || fromZone === "power" || fromZone === "command" ? "戻した" : "加えた"];
    case "discard":
      return ["捨札に", "置いた"];
    case "power":
      return ["パワーゾーンに", "置いた"];
    case "command":
      return ["コマンドゾーンに", "置いた"];
    case "deck_top":
      return ["山札の上に", "置いた"];
    case "deck_bottom":
      return ["山札の下に", "置いた"];
    case "deck":
      return ["山札に", "戻した"];
    case "exile":
      return ["ゲームから", "除外した"];
    case "operation":
      return ["常駐オペレーション置き場に", "置いた"];
    default:
      return ["", "移動した"];
  }
}

export function cardNameOf(id: string, definitions: Record<string, CardDefinition>): string | null {
  if (!id || id === "?") return null;
  if (definitions[id]) return definitions[id]!.name;
  // instanceId: 「XG7-055-4」（対戦）・「RK-096~14832」（全カードのテストの盤面）・「TST-OP:e」（テスト）。
  const m = /^(.+)[-:~][^-:~]+$/.exec(id);
  return (m && definitions[m[1]!]?.name) || null;
}

/**
 * `res=…` → 「CPUのバトルエリアの「X」を撃破した、…」。印でなければ null。
 * カードには必ずどのプレイヤーのどのエリアのカードかを付ける（2026-11-29「どのエリアのカードかも記載して」）。
 */
export function effectResultNotice(
  part: string | undefined,
  _actor: PlayerId,
  definitions: Record<string, CardDefinition>,
  labels: Readonly<Record<PlayerId, string>>,
): string | null {
  if (!part?.startsWith(EFFECT_RESULT_PREFIX)) return null;
  const viewer = (Object.keys(labels) as PlayerId[]).find((p) => labels[p] === "あなた");
  const who = (owner: string) => labels[owner as PlayerId] ?? owner;
  const where = (l: string | undefined) => {
    const [owner, zone] = (l ?? "").split(".");
    return owner && zone ? `${who(owner)}の${ZONE_NAME[zone] ?? zone}の` : "";
  };
  const quote = (id: string) => {
    const name = cardNameOf(id, definitions);
    return name ? `「${name}」` : "カード";
  };
  // 同じカードの2つ目からの項目では、エリアを繰り返さない（「あなたのラッシュエリアの「X」がLユニットになった、「X」の特徴に…」）。
  const mentioned = new Set<string>();
  const at = (id: string, l: string | undefined) => {
    const first = !mentioned.has(id);
    mentioned.add(id);
    return `${first ? where(l) : ""}${quote(id)}`;
  };
  // 同じ場所から同じ行き先への移動はまとめる（あなたの捨札の「A」「B」を山札の下に置いた）。
  type Group = { from: string; fromZone: string; toOwner: string; dest: string; destroyed: boolean; faceDown: boolean; named: string[]; hidden: number };
  const groups = new Map<string, Group>();
  const out: string[] = [];
  let shuffled = false;
  for (const item of part.slice(EFFECT_RESULT_PREFIX.length).split(";")) {
    const f = item.split(",");
    switch (f[0]) {
      case "mv": {
        const from = f[2] ?? "";
        const [fromOwner, fromZone] = from.split(".");
        const [toOwner, dest] = (f[3] ?? "").split(".");
        const destroyed = f[5] === "d";
        const key = `${from}|${toOwner}.${dest}|${destroyed}`;
        const g = groups.get(key) ?? { from, fromZone: fromZone ?? "", toOwner: toOwner ?? fromOwner ?? "", dest: dest ?? "", destroyed, faceDown: f[4] === "f", named: [], hidden: 0 };
        // 非公開の行き先（山札・手札）に入った見えないカードは、持ち主が自分（あなた）のときだけ名前を出す。
        const name = cardNameOf(f[1] ?? "", definitions);
        if (name && f[4] !== "f" && (f[4] !== "h" || g.toOwner === viewer)) g.named.push(`「${name}」`);
        else g.hidden += 1;
        groups.set(key, g);
        if (!out.includes(`@${key}`)) out.push(`@${key}`);
        break;
      }
      case "st":
        out.push(`${f[2] && f[2] !== "-" ? at(f[1] ?? "", f[2]) : quote(f[1] ?? "")}を${at(f[3] ?? "", f[4])}に重ねた`);
        break;
      case "hd":
        out.push(`${at(f[1] ?? "", f[2])}をホールドした`);
        break;
      case "rl":
        out.push(`${at(f[1] ?? "", f[2])}をリリースした`);
        break;
      case "sp":
        out.push(`${at(f[1] ?? "", f[2])}をSP${f[3]}にした`);
        break;
      case "sv":
        out.push(`${at(f[1] ?? "", f[2])}のSP ${f[3]}→${f[4]}`);
        break;
      case "sz":
        out.push(`${at(f[1] ?? "", f[2])}が${f[3]}ユニットになった`);
        break;
      case "ft":
        out.push(`${at(f[1] ?? "", f[2])}の特徴に「${f[3]}」を追加`);
        break;
      case "bp":
        out.push(`${at(f[1] ?? "", f[2])}のBP ${f[3]}→${f[4]}`);
        break;
      case "dm": {
        const n = Number(f[2]);
        out.push(n > 0 ? `${who(f[1] ?? "")}に${n}ダメージ` : `${who(f[1] ?? "")}のダメージを${-n}回復`);
        break;
      }
      case "sh":
        shuffled = true;
        break;
    }
  }
  const texts = out.map((entry) => {
    if (!entry.startsWith("@")) return entry;
    const g = groups.get(entry.slice(1))!;
    const cards = [...g.named, ...(g.hidden > 0 ? [`カード${g.hidden}枚`] : [])].join("");
    const fromOwner = g.from.split(".")[0];
    const [place, plainVerb] = destination(g.fromZone, g.dest);
    const verb = g.faceDown ? `ウラ向きで${plainVerb}` : plainVerb;
    // 行き先の持ち主が元の持ち主と違うときだけ、行き先にも持ち主を付ける。
    const toPlace = g.toOwner !== fromOwner && g.dest !== "exile" ? `${who(g.toOwner)}の${place}` : place;
    if (g.destroyed) {
      return g.dest === "discard" ? `${where(g.from)}${cards}を撃破した` : `${where(g.from)}${cards}を撃破した（${toPlace}${verb}）`;
    }
    return `${where(g.from)}${cards}を${toPlace}${verb}`;
  });
  if (texts.length === 0 && !shuffled) return null;
  if (texts.length === 0) return "山札をシャッフルした";
  return `${texts.join("、")}${shuffled ? "（山札をシャッフル）" : ""}`;
}
