/**
 * クロスギャザーのシークレットレア SX-001〜SX-010・レンジャーズストライクのシークレットレア SR-001〜SR-008 のカード固有の効果
 * （cardSpec PROMO2-SX-SR の監査）。起点は DSL の grant_keyword（`promo::<ID>::name`。rules/promo/promoRegistry.ts）と、
 * rules/promo/promoHooks.ts の継続効果の登録。
 */
import { commandsHeldToUse } from "../heldToUse";
import { awaitsLeaveAfterDestroy, redirectDestroyedUnit, registerDestroyedUnitChoice } from "../battleDestroyStep";
import { fieldNamedTextLive } from "../namedTextLive";
import { payMirrorWorldTarget } from "../mirrorWorldSelection";
import { openDeckLook } from "../deckLook";
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../../types/game";
import { fieldCategories, cardCategories, cardWorks, effectiveCommandCategories, getDefinition, parsePowerCost, unitSizeOf } from "../../core/catalog";
import { drawOne, opponent } from "../../core/helpers";
import { countAvailablePower } from "../../core/power";
import { addTurnRuleModifier, getPlayerModifiers } from "../../core/scopedModifiers";
import type { GrantKeywordContext, GrantKeywordResult } from "../../dsl/grantKeyword";
import { cardHasBattleKeyword } from "../../keywords/battleKeywords";
import { unitFeatures } from "../addedFeatures";
import { startEffectRush } from "../effectRush";
import { spBecomesInZone } from "../fractionalSp";
import { isSmallUnitNow, turnPlayerOf } from "../legend1/set6NamedEffectsB";
import { applyUnitLeave, openEffectChoice } from "../pendingChoices";
import { recordReveal } from "../revealNotice";
import { finalizeEffectRush } from "../../events/emitUnitRushed";
import type { ChoiceOutcome } from "../rm/rm1Effects";
import { patchPlayer } from "../playerPatches";
import {
  appendResume,
  base,
  close,
  ctxBase,
  fieldUnits,
  genericPick,
  logFor,
  moveFieldUnit,
  openAfter,
  openNext,
  proceed,
  selectableEnemy,
  shuffleDeck,
  simpleSkip,
  skipLog,
  stripForZone,
} from "../rm/rm1Effects";
import { applyZorobTopDeckReveal } from "../batch06FieldEffects";
import { plasmaShockwaveActive, srBigBatonHasFeature } from "../srEffects";
import { SUPER_FORMATION_RULE } from "../zord";
import {
  registerPromoAttackerBpBonus,
  registerPromoDefenderBpBonus,
  registerPromoForcesAttack,
  registerPromoSpFloor,
  registerPromoUnnamedTextNegation,
} from "./promoHooks";
import {
  registerPromoAfterAction,
  registerPromoAttackStrikeBlock,
  registerPromoBattleDestroy,
  registerPromoBpBonus,
  registerPromoChoice,
  registerPromoDeckRevealIntercept,
  deckRevealStep,
  registerDeckTopSwapsStarter,
  registerPromoFieldAbility,
  registerPromoKeyword,
  registerPromoKeywordGrant,
  runDeckRevealContinuation,
} from "./promoRegistry";
import { powerCostOf } from "../fieldUnitPowerCost";

function onField(state: GameState, playerId: PlayerId, unit: Pick<CardInstance, "instanceId">): boolean {
  const p = state.players[playerId];
  return p.battle.some((c) => c.instanceId === unit.instanceId) || p.rush.some((c) => c.instanceId === unit.instanceId);
}

function fieldZoneOf(state: GameState, playerId: PlayerId, instanceId: string): "battle" | "rush" | null {
  const p = state.players[playerId];
  if (p.battle.some((c) => c.instanceId === instanceId)) return "battle";
  if (p.rush.some((c) => c.instanceId === instanceId)) return "rush";
  return null;
}

/** このターン「SP1」になる（場のユニット）。 */
function sp1ThisTurn(state: GameState, playerId: PlayerId, instanceId: string): GameState {
  const zone = fieldZoneOf(state, playerId, instanceId);
  return zone ? spBecomesInZone(state, playerId, zone, instanceId, 1) : state;
}

/** 場・捨札のカードをゲームから除外する（持ち主の除外ゾーン）。 */
function exileCard(state: GameState, ownerId: PlayerId, instanceId: string): GameState {
  return patchPlayer(state, ownerId, (p) => {
    const card = [...p.battle, ...p.rush, ...p.discard].find((c) => c.instanceId === instanceId);
    if (!card) return p;
    const drop = (cards: CardInstance[]) =>
      cards.filter((c) => c.instanceId !== instanceId).map((c) => (c.mountedOnInstanceId === instanceId ? { ...c, mountedOnInstanceId: undefined } : c));
    return {
      ...p,
      battle: drop(p.battle),
      rush: drop(p.rush),
      discard: [...drop(p.discard), ...(card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }))],
      exile: [...(p.exile ?? []), { instanceId: card.instanceId, cardId: card.cardId }],
    };
  });
}

function enemySUnits(state: GameState, playerId: PlayerId, sourceCardId: string): string[] {
  const enemyId = opponent(playerId);
  return fieldUnits(state, enemyId)
    .filter((c) => isSmallUnitNow(state, enemyId, c) && selectableEnemy(state, playerId, sourceCardId, c))
    .map((c) => c.instanceId);
}

// ---------------------------------------------------------------------------
// SX-001 仮面ライダー電王超CF【超ボイスターズキック】（自軍ターン中、バトルエリアに出たとき）
// 「自軍パワーゾーンから、オモテ向きのカードとウラ向きのカードをそれぞれ1枚ずつ選び捨札にしてもよい。そうしたとき、このターン、これは「SP1」になる。」
// （atwiki/page-1681）。オモテ向き→ウラ向きの順に選ぶ（1枚目を選ぶことが発動）。どちらかがなければ発動しない。
// ウラ向き（ダメージ）を捨札にした分、ダメージは1減る。

const VOICE = "sx001_voice_kick";
const VOICE_DOWN = "sx001_voice_kick_down";

registerPromoKeyword("SX-001::voice_kick", (state, ctx) => {
  if (turnPlayerOf(state) !== ctx.playerId) return { state, detail: `${VOICE}:not_own_turn` };
  const p = state.players[ctx.playerId];
  const up = p.power.filter((c) => !c.faceDown).map((c) => c.instanceId);
  const down = p.power.filter((c) => c.faceDown).map((c) => c.instanceId);
  if (up.length === 0 || down.length === 0) return { state, detail: `${VOICE}:no_targets` };
  return {
    state: openAfter(state, { ...base(ctxBase(ctx), ctx.sourceCardId), effectId: VOICE, kind: "select_power", validInstanceIds: up, selectCount: 1, optional: true }),
    detail: VOICE,
  };
});

registerPromoChoice(
  VOICE,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const down = state.players[playerId].power.filter((c) => c.faceDown).map((c) => c.instanceId);
    return {
      state: openNext(close(state, pending), pending, { ...pending, effectId: VOICE_DOWN, validInstanceIds: down, selectedInstanceIds: [], optional: false, promoMeta: { up: instanceId } }),
      log: logFor(state, playerId, pending.sourceCardId, `${VOICE}:${instanceId}`),
    };
  },
  simpleSkip(),
);

registerPromoChoice(VOICE_DOWN, (state, playerId, instanceId) => {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const ids = new Set([(pending.promoMeta?.up as string | undefined) ?? "", instanceId]);
  let next = patchPlayer(close(state, pending), playerId, (p) => {
    const picked = p.power.filter((c) => ids.has(c.instanceId));
    const removedDamage = picked.filter((c) => c.faceDown).length;
    return {
      ...p,
      power: p.power.filter((c) => !ids.has(c.instanceId)),
      discard: [...p.discard, ...picked.map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }))],
      damage: Math.max(0, p.damage - removedDamage),
    };
  });
  if (pending.sourceInstanceId) next = sp1ThisTurn(next, playerId, pending.sourceInstanceId);
  return { state: proceed(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${VOICE_DOWN}:${instanceId}`) };
});

// ---------------------------------------------------------------------------
// SX-002 仮面ライダークウガRU【黒い瞳に映るもの】
// 「これが自軍バトルエリアにある間、特徴「仮面ライダー」を持つユニットは、アタックかストライクを選ぶとき、可能ならアタックを選ぶ。」（atwiki/page-1831）
// 敵味方を問わない。アタックできる相手がいればストライクの行動を出さない（何もしないことはできる。core/legalActions.ts）。

registerPromoForcesAttack(
  (state, ownerId, unit) =>
    (["player1", "player2"] as const).some((pid) => state.players[pid].battle.some((c) => isSameCardIdentity(c.cardId, "SX-002"))) &&
    unitFeatures(state, ownerId, unit).includes("仮面ライダー"),
);

// ---------------------------------------------------------------------------
// SX-003 仮面ライダーW・FJ
// ※「自軍ターン中、これが自軍バトルエリアにある間、敵軍バトルエリアにあるユニットの効果名を持たないテキストは無効になり、発動もできない。」
// （atwiki/page-2017）。無効にするのは※のうち、アタックされない等の守り（dsl/promotedKeywordBridge.ts）と※レジスト（rules/resist.ts）。
// 【アーム・ファング】「これはバトルするとき、BP+3000される。」— アタックしてもアタックされても。

function fjActiveAgainst(state: GameState, ownerId: PlayerId): boolean {
  const fjOwner = opponent(ownerId);
  return turnPlayerOf(state) === fjOwner && state.players[fjOwner].battle.some((c) => isSameCardIdentity(c.cardId, "SX-003"));
}
registerPromoUnnamedTextNegation((state, ownerId) => fjActiveAgainst(state, ownerId));

registerPromoAttackerBpBonus((state, battle) => {
  const attacker = (state.players[battle.attackerPlayerId].battle.find((c) => c.instanceId === battle.attackerInstanceId) ?? state.players[battle.attackerPlayerId].rush.find((c) => c.instanceId === battle.attackerInstanceId));
  return attacker && isSameCardIdentity(attacker.cardId, "SX-003") ? 3000 : 0;
});
registerPromoDefenderBpBonus((_state, _ownerId, unit) => (isSameCardIdentity(unit.cardId, "SX-003") ? 3000 : 0));
registerPromoKeyword("SX-003::arm_fang", (state) => ({ state, detail: "sx003_arm_fang:battle_bp" }));

// ---------------------------------------------------------------------------
// SX-004 ハイパーゴーオンレッド【音速の赤き侍】（NC。CN4、ライドオフしたときはナンバーに関係なく発動する）
// 「「SP1」 敵軍バトルエリアから、ライドされている敵軍ビークルを1体選び、持ち主のパワーゾーンに送る。」（atwiki/page-2157）
// 「SP1」は DSL の grant_keyword。ビークルのサイズは問わない（カード評価）。

const SONIC = "sx004_sonic_samurai";
registerPromoKeyword("SX-004::sonic_samurai", (state, ctx) => {
  const enemyId = opponent(ctx.playerId);
  const enemy = state.players[enemyId];
  const ids = enemy.battle
    .filter(
      (c) =>
        getDefinition(state.definitions, c.cardId)?.type === "vehicle" &&
        enemy.battle.some((u) => u.mountedOnInstanceId === c.instanceId) &&
        selectableEnemy(state, ctx.playerId, ctx.sourceCardId, c),
    )
    .map((c) => c.instanceId);
  if (ids.length === 0) return { state, detail: `${SONIC}:no_targets` };
  return { state: openAfter(state, genericPick(ctxBase(ctx), ctx.sourceCardId, SONIC, ids, false, "power")), detail: SONIC };
});

// ---------------------------------------------------------------------------
// SX-005 仮面ライダーW・CJX【ビッカーファイナリュージョン】
// 「このユニットは自軍コマンドゾーンにあるカードのカテゴリごとに次の能力を得る⇒WBがあればレジストを得る。MAがあれば、これが敵軍ユニットを
//  バトルで撃破したとき、撃破したユニットを捨札にするかわりに持ち主のパワーゾーンにダメージにして置いてもよい。ETがあればBP+3000される。
//  DAがあれば「SP1」になる。」（atwiki/page-2267）
// カテゴリはコマンドゾーンのカード（リリース・ホールドを問わない。マルチカテゴリはそれぞれ）。MA の置き換えは、撃破したところで
// 持ち主のパワーゾーンにウラ向きで移す（任意）。捨札にしないので、撃破したユニットはレジストを使えない（rules/battleDestroyStep.ts）。

function commandCats(state: GameState, playerId: PlayerId): Set<string> {
  const p = state.players[playerId];
  return new Set(p.command.flatMap((c) => effectiveCommandCategories(p, state.definitions, c) as string[]));
}

function isCjx(state: GameState, playerId: PlayerId, unit: CardInstance): boolean {
  return isSameCardIdentity(unit.cardId, "SX-005") && onField(state, playerId, unit);
}

registerPromoKeywordGrant((state, ownerId, unit, keyword) => keyword === "register" && isCjx(state, ownerId, unit) && commandCats(state, ownerId).has("WB"));
registerPromoBpBonus((state, playerId, unit) => (isCjx(state, playerId, unit) && commandCats(state, playerId).has("ET") ? 3000 : 0));
registerPromoSpFloor((state, playerId, unit) => (isCjx(state, playerId, unit) && commandCats(state, playerId).has("DA") ? 1 : 0));

const CJX_DAMAGE = registerDestroyedUnitChoice("sx005_finalization_damage");
registerPromoBattleDestroy(
  CJX_DAMAGE,
  (state, winnerId, winnerInstanceId, defeated) => {
    if (defeated.ownerId === winnerId) return [];
    const winner = fieldUnits(state, winnerId).find((c) => c.instanceId === winnerInstanceId);
    if (!winner || !isSameCardIdentity(winner.cardId, "SX-005") || !commandCats(state, winnerId).has("MA")) return [];
    return [{ kind: CJX_DAMAGE, playerId: winnerId, sourceInstanceId: winnerInstanceId, phasePlayerId: turnPlayerOf(state), data: { target: defeated.instanceId, owner: defeated.ownerId, sourceCardId: winner.cardId } }];
  },
  (state, trigger) => {
    const { target, owner, sourceCardId } = (trigger.data ?? {}) as { target: string; owner: PlayerId; sourceCardId: string };
    if (!awaitsLeaveAfterDestroy(state, target) && !state.players[owner].discard.some((c) => c.instanceId === target)) return null;
    const ctx = { playerId: trigger.playerId, phasePlayerId: trigger.phasePlayerId, sourceInstanceId: trigger.sourceInstanceId };
    return { ...base(ctx, sourceCardId), effectId: CJX_DAMAGE, kind: "select_unit", validInstanceIds: [target], selectCount: 1, optional: true, promoMeta: { owner } };
  },
);

registerPromoChoice(
  CJX_DAMAGE,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    const owner = (pending.promoMeta?.owner as PlayerId | undefined) ?? opponent(playerId);
    if (pending.validInstanceIds.includes(instanceId) && awaitsLeaveAfterDestroy(state, instanceId)) {
      const redirected = redirectDestroyedUnit(close(state, pending), instanceId, { toZone: "power", powerDamage: true });
      return { state: proceed(redirected, pending), log: logFor(state, playerId, pending.sourceCardId, `${CJX_DAMAGE}:${instanceId}`) };
    }
    const card = state.players[owner].discard.find((c) => c.instanceId === instanceId);
    if (!card || !pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const next = patchPlayer(close(state, pending), owner, (p) => ({
      ...p,
      discard: p.discard.filter((c) => c.instanceId !== instanceId),
      power: [...p.power, { instanceId: card.instanceId, cardId: card.cardId, faceDown: true }],
      damage: p.damage + 1,
    }));
    return { state: proceed(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${CJX_DAMAGE}:${instanceId}`) };
  },
  simpleSkip(),
);

// ---------------------------------------------------------------------------
// SX-006 仮面ライダーG電王【時間警察の使者】（ラッシュしたとき）
// 「必要パワーを満たしていないSユニットとSビークルを可能な限りすべて選び、捨札にする。」（atwiki/page-2269）
// 敵味方を問わない。満たしているかは持ち主のパワーの数（R-POW-01）と印刷の必要パワーの数字で比べる。「選び」なので選ばれない敵軍のカード
// （ブレイカー等）は残る。捨札は撃破ではない。
// RK-016 ミラーワールドの能力を持つ敵軍ユニットも「選ぶ」ので、選ぶにはコマンドのホールドが要る（ユーザー決定 2026-12-09）。
// 「可能な限りすべて」なので、払えるうちは並び順（バトルエリア→ラッシュエリア）に払って選び、払えなくなったら残す。

registerPromoKeyword("SX-006::time_police", (state, ctx) => {
  let next = state;
  const hits: string[] = [];
  for (const pid of ["player1", "player2"] as const) {
    const power = countAvailablePower(state, pid);
    for (const c of [...state.players[pid].battle, ...state.players[pid].rush]) {
      const d = getDefinition(state.definitions, c.cardId);
      if (!d || (d.type !== "unit" && d.type !== "vehicle") || unitSizeOf(state.definitions, c) !== "S") continue;
      if (powerCostOf(state, c) <= power) continue;
      if (pid !== ctx.playerId && !selectableEnemy(state, ctx.playerId, ctx.sourceCardId, c)) continue;
      if (pid !== ctx.playerId) {
        const paid = payMirrorWorldTarget(next, ctx.playerId, c.instanceId);
        if (!paid) continue;
        next = paid;
      }
      hits.push(`${pid}|${c.instanceId}`);
    }
  }
  for (const hit of hits) {
    const [pid, id] = hit.split("|") as [PlayerId, string];
    next = moveFieldUnit(next, pid, id, ctx.phasePlayerId, "discard");
  }
  return { state: next, detail: `sx006_time_police:${hits.length}` };
});

// ---------------------------------------------------------------------------
// SX-007 スーパーゴセイレッド【スーパースカイダイナミック】（NC。CN1）
// 「敵軍Sユニットを1体選び持ち主のパワーゾーンにダメージにして置く。そうしたとき、これをリリースしてもよい。」（atwiki/page-2356）
// 敵軍 S ユニットはエリアを問わない（L は選べない）。これがホールド状態のときだけ、リリースするかを尋ねる。

const SKY = "sx007_sky_dynamic";
const SKY_RELEASE = "sx007_sky_dynamic_release";
registerPromoKeyword("SX-007::sky_dynamic", (state, ctx) => {
  const ids = enemySUnits(state, ctx.playerId, ctx.sourceCardId);
  if (ids.length === 0) return { state, detail: `${SKY}:no_targets` };
  return {
    state: openAfter(state, { ...base(ctxBase(ctx), ctx.sourceCardId), effectId: SKY, kind: "select_unit", validInstanceIds: ids, selectCount: 1, optional: false }),
    detail: SKY,
  };
});

registerPromoChoice(SKY, (state, playerId, instanceId) => {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const next = moveFieldUnit(close(state, pending), opponent(playerId), instanceId, pending.phasePlayerId, "power_damage");
  const log = logFor(state, playerId, pending.sourceCardId, `${SKY}:${instanceId}`);
  const self = fieldUnits(next, playerId).find((c) => c.instanceId === pending.sourceInstanceId);
  if (!self?.commandHeld) return { state: proceed(next, pending), log };
  return {
    state: openAfter(next, { ...pending, effectId: SKY_RELEASE, kind: "confirm", validInstanceIds: ["release"], selectedInstanceIds: [], optional: true }),
    log,
  };
});

registerPromoChoice(
  SKY_RELEASE,
  (state, playerId) => {
    const pending = state.pendingEffectChoice!;
    const id = pending.sourceInstanceId;
    const release = (cards: CardInstance[]) => cards.map((c) => (c.instanceId === id ? { ...c, commandHeld: false } : c));
    const next = patchPlayer(close(state, pending), playerId, (p) => ({ ...p, battle: release(p.battle), rush: release(p.rush) }));
    return { state: proceed(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${SKY_RELEASE}:release`) };
  },
  simpleSkip(),
);

// ---------------------------------------------------------------------------
// SX-008 超・電王トリロジー（オペレーション）
// 「これを使用するためにホールドしたコマンドのカテゴリごとに、次の効果を発動できる→ ◎WBなら、敵軍Sユニットを１体選び、ゲームから除外する。
//  ◎OTなら、自軍Sユニットを１体選ぶ。このターン、選んだユニットは「SP1」になる。 ◎MAなら、自分は３枚ドローする。」（atwiki/page-2357）
// ホールドしたコマンドは支払いの記録（state.rk12OpPaid）。コマンドゾーンのカードはそのカテゴリ（マルチカテゴリはそれぞれ）、リードで
// ホールドしたユニットはそのユニットのカテゴリ（Q1「ＭＡとＷＢになります」）。WB→OT→MA の順に処理し、WB・OT は選ばずに見送れる。
// MA のドローは選択を開かずに行う。「OTなら」はホールドしたコマンドの条件で、選ぶ自軍 S ユニットのカテゴリは問わない（WB の敵軍 S ユニットも同じ）。
// RS-010・RS-248 プリズムパワーで2つホールドして使ったときは、その2つのカテゴリは見ない。「効果はプリズムパワーで指定した1カテゴリ分しか発動しない。
// コマンド2つのホールドはプリズムパワーの効果を得るためにされたもので、これを使用するためのものではない」（atwiki/page-2357 カード評価。
// 同じ考え方の公式Q&A: atwiki/page-276 Q2・page-2245 Q1）ので、WB・OT・MA のどれのかわりにしたかを聞く。

const TRI_WB = "sx008_trilogy_wb";
const TRI_OT = "sx008_trilogy_ot";
const TRI_PRISM = "sx008_trilogy_category";
const TRI_CATS = ["WB", "OT", "MA"];

function trilogyCats(state: GameState, ctx: GrantKeywordContext): Set<string> {
  const paid = commandsHeldToUse(state, ctx.operationInstanceId);
  const p = state.players[ctx.playerId];
  const cats = new Set<string>();
  for (const id of paid) {
    const command = p.command.find((c) => c.instanceId === id);
    if (command) {
      for (const c of effectiveCommandCategories(p, state.definitions, command)) cats.add(c);
      continue;
    }
    const unit = [...p.battle, ...p.rush].find((c) => c.instanceId === id);
    if (unit) for (const c of fieldCategories(state, ctx.playerId, unit)) cats.add(c);
  }
  return cats;
}

function trilogyStep(state: GameState, choiceBase: PendingEffectChoice | null, ctx: { playerId: PlayerId; phasePlayerId: PlayerId; sourceInstanceId?: string; sourceCardId: string }, steps: string[]): GameState {
  let next = state;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const rest = steps.slice(i + 1);
    if (step === "WB") {
      const ids = enemySUnits(next, ctx.playerId, ctx.sourceCardId);
      if (ids.length === 0) continue;
      const choice: PendingEffectChoice = { ...base(ctx, ctx.sourceCardId), effectId: TRI_WB, kind: "select_unit", validInstanceIds: ids, selectCount: 1, optional: true, promoMeta: { rest } };
      return choiceBase ? openNext(next, choiceBase, choice) : openAfter(next, choice);
    }
    if (step === "OT") {
      const ids = fieldUnits(next, ctx.playerId).filter((c) => isSmallUnitNow(next, ctx.playerId, c)).map((c) => c.instanceId);
      if (ids.length === 0) continue;
      const choice: PendingEffectChoice = { ...base(ctx, ctx.sourceCardId), effectId: TRI_OT, kind: "select_unit", validInstanceIds: ids, selectCount: 1, optional: true, promoMeta: { rest } };
      return choiceBase ? openNext(next, choiceBase, choice) : openAfter(next, choice);
    }
    if (step === "MA") {
      for (let n = 0; n < 3; n++) next = patchPlayer(next, ctx.playerId, (p) => drawOne(p));
    }
  }
  return choiceBase ? proceed(next, choiceBase) : next;
}

registerPromoKeyword("SX-008::trilogy", (state, ctx) => {
  const c = { ...ctxBase(ctx), sourceCardId: ctx.sourceCardId };
  if (state.rk12OpPaid?.prism && state.rk12OpPaid.instanceId === ctx.operationInstanceId) {
    const choice: PendingEffectChoice = { ...base(c, ctx.sourceCardId), effectId: TRI_PRISM, kind: "pick_effect_branch", validInstanceIds: TRI_CATS, selectCount: 1, optional: false };
    return { state: openAfter(state, choice), detail: TRI_PRISM };
  }
  const cats = trilogyCats(state, ctx);
  const steps = TRI_CATS.filter((x) => cats.has(x));
  return { state: trilogyStep(state, null, c, steps), detail: `sx008_trilogy:${steps.join("+")}` };
});

function trilogyResume(state: GameState, pending: PendingEffectChoice): GameState {
  const rest = (pending.promoMeta?.rest as string[] | undefined) ?? [];
  return trilogyStep(state, pending, { playerId: pending.playerId, phasePlayerId: pending.phasePlayerId, sourceInstanceId: pending.sourceInstanceId, sourceCardId: pending.sourceCardId }, rest);
}

registerPromoChoice(TRI_PRISM, (state, playerId, category) => {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(category)) return { error: "invalid_target" };
  const ctx = { playerId: pending.playerId, phasePlayerId: pending.phasePlayerId, sourceInstanceId: pending.sourceInstanceId, sourceCardId: pending.sourceCardId };
  return { state: trilogyStep(close(state, pending), pending, ctx, [category]), log: logFor(state, playerId, pending.sourceCardId, `${TRI_PRISM}:${category}`) };
});

registerPromoChoice(
  TRI_WB,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const next = exileCard(close(state, pending), opponent(playerId), instanceId);
    return { state: trilogyResume(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${TRI_WB}:${instanceId}`) };
  },
  (state, playerId) => {
    const pending = state.pendingEffectChoice!;
    return { state: trilogyResume(close(state, pending), pending), log: logFor(state, playerId, pending.sourceCardId, `${TRI_WB}:skip`) };
  },
);

registerPromoChoice(
  TRI_OT,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const next = sp1ThisTurn(close(state, pending), playerId, instanceId);
    return { state: trilogyResume(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${TRI_OT}:${instanceId}`) };
  },
  (state, playerId) => {
    const pending = state.pendingEffectChoice!;
    return { state: trilogyResume(close(state, pending), pending), log: logFor(state, playerId, pending.sourceCardId, `${TRI_OT}:skip`) };
  },
);

// ---------------------------------------------------------------------------
// SX-009 ゴセイレッド×ゴーカイレッド【バトンタッチ】（起動。自軍ラッシュフェイズごとに1度だけ）
// 「これ以外の自軍Sユニットを捨札にしてもよい。そうしたとき、自軍山札を見て、捨札にしたユニットと作品名が異なるSユニットのカードを1枚選び
//  自軍ラッシュエリアに出す（必要パワーと追加条件は満たすこと）。このとき、捨札にしたユニットの作品名が「天装戦隊ゴセイジャー」、
//  ラッシュしたユニットの作品名が「海賊戦隊ゴーカイジャー」だったなら、敵軍Sユニットを1体選び撃破する。その後、山札をシャッフルする。」
// （atwiki/page-2457）。作品名はカタログの works（atwiki の「作品：」）。「作品名が異なる」は作品名を 1 つも共有しないこと
// （SX-009 のように 2 作品を持つカードは、どちらかが同じなら異なるとしない）。作品名の分からないカード（works なし）は除かない。

const BATON = "sx009_baton_touch";
const BATON_PICK = "sx009_baton_touch_pick";
const BATON_DESTROY = "sx009_baton_touch_destroy";

const GOSEIGER = "天装戦隊ゴセイジャー";
const GOKAIGER = "海賊戦隊ゴーカイジャー";

function batonOthers(state: GameState, playerId: PlayerId, selfId: string): string[] {
  return fieldUnits(state, playerId)
    .filter((c) => c.instanceId !== selfId && isSmallUnitNow(state, playerId, c))
    .map((c) => c.instanceId);
}

registerPromoFieldAbility({
  matches: (cardId) => isSameCardIdentity(cardId, "SX-009"),
  canActivate: (state, playerId, card) => state.phase === "rush" && turnPlayerOf(state) === playerId && batonOthers(state, playerId, card.instanceId).length > 0,
  resolve: (state, playerId, card) =>
    openAfter(state, {
      ...base({ playerId, phasePlayerId: playerId, sourceInstanceId: card.instanceId }, card.cardId),
      effectId: BATON,
      kind: "select_unit",
      validInstanceIds: batonOthers(state, playerId, card.instanceId),
      selectCount: 1,
      optional: true,
    }),
});

registerPromoChoice(
  BATON,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    const discarded = fieldUnits(state, playerId).find((c) => c.instanceId === instanceId);
    if (!discarded || !pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const works = cardWorks(state.definitions, discarded.cardId);
    const next = moveFieldUnit(close(state, pending), playerId, instanceId, pending.phasePlayerId, "discard");
    const log = logFor(state, playerId, pending.sourceCardId, `${BATON}:${instanceId}`);
    const ids = next.players[playerId].deck
      .filter((c) => {
        const d = getDefinition(next.definitions, c.cardId);
        return d?.type === "unit" && unitSizeOf(next.definitions, c) === "S" && !cardWorks(next.definitions, c.cardId).some((w) => works.includes(w));
      })
      .map((c) => c.instanceId);
    // 選べるカードがなくても山札を見る窓を開く（rules/deckLook.ts）。
    if (ids.length === 0) return { state: proceed(openDeckLook(shuffleDeck(next, playerId), pending, pending.sourceCardId), pending), log };
    return {
      state: openNext(next, pending, { ...pending, effectId: BATON_PICK, validInstanceIds: ids, selectedInstanceIds: [], optional: false, promoMeta: { gosei: works.includes(GOSEIGER) } }),
      log,
    };
  },
  simpleSkip(),
);

registerPromoChoice(BATON_PICK, (state, playerId, instanceId) => {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const card = state.players[playerId].deck.find((c) => c.instanceId === instanceId)!;
  let next = startEffectRush(close(state, pending), {
    playerId,
    phasePlayerId: pending.phasePlayerId,
    effectId: `${BATON}_rush`,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.sourceInstanceId,
    fromZone: "deck",
    candidates: [instanceId],
    maxCount: 1,
    requireConditions: true,
    mandatory: true,
    forced: true,
  });
  const rushed = onField(next, playerId, card);
  next = shuffleDeck(next, playerId);
  const log = logFor(state, playerId, pending.sourceCardId, `${BATON_PICK}:${instanceId}:${rushed ? "rushed" : "not_rushed"}`);
  const combo = rushed && pending.promoMeta?.gosei === true && cardWorks(next.definitions, card.cardId).includes(GOKAIGER);
  const targets = combo ? enemySUnits(next, playerId, pending.sourceCardId) : [];
  if (targets.length === 0) return { state: proceed(next, pending), log };
  const ctx = { playerId, phasePlayerId: pending.phasePlayerId, sourceInstanceId: pending.sourceInstanceId };
  return { state: openAfter(next, { ...genericPick(ctx, pending.sourceCardId, BATON_DESTROY, targets, false, "discard"), resumeChoice: pending.resumeChoice }), log };
});

// ---------------------------------------------------------------------------
// SX-010 オーズ・タトバ×W・CJ【MOVIE大戦】（NC。CN2）
// 「「SP1」 自軍捨札からクロスを持つカードを1枚選び、山札の下に戻すか、ゲームから除外してもよい。そうしたとき、山札の下に戻したなら、
//  このターン、これはBP+4000される。ゲームから除外したなら、敵軍Sユニット1体か敵軍捨札1枚を選びゲームから除外する。」（atwiki/page-2459）
// 「SP1」は DSL の grant_keyword。カードを選んだあと、戻すか除外するかを選ぶ（deck_bottom / exile）。

const MOVIE = "sx010_movie_war";
const MOVIE_MODE = "sx010_movie_war_mode";
const MOVIE_EXILE = "sx010_movie_war_exile";

registerPromoKeyword("SX-010::movie_war", (state, ctx) => {
  const ids = state.players[ctx.playerId].discard.filter((c) => cardHasBattleKeyword(state.definitions, c.cardId, "cross1")).map((c) => c.instanceId);
  if (ids.length === 0) return { state, detail: `${MOVIE}:no_targets` };
  return {
    state: openAfter(state, { ...base(ctxBase(ctx), ctx.sourceCardId), effectId: MOVIE, kind: "select_unit", validInstanceIds: ids, selectCount: 1, optional: true }),
    detail: MOVIE,
  };
});

registerPromoChoice(
  MOVIE,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    return {
      state: openNext(close(state, pending), pending, { ...pending, effectId: MOVIE_MODE, kind: "confirm", validInstanceIds: ["deck_bottom", "exile"], selectedInstanceIds: [], optional: false, promoMeta: { card: instanceId } }),
      log: logFor(state, playerId, pending.sourceCardId, `${MOVIE}:${instanceId}`),
    };
  },
  simpleSkip(),
);

registerPromoChoice(MOVIE_MODE, (state, playerId, mode) => {
  const pending = state.pendingEffectChoice!;
  const cardId = (pending.promoMeta?.card as string | undefined) ?? "";
  const log = logFor(state, playerId, pending.sourceCardId, `${MOVIE_MODE}:${mode}`);
  if (mode === "deck_bottom") {
    const selfId = pending.sourceInstanceId;
    const buff = (cards: CardInstance[]) => cards.map((c) => (c.instanceId === selfId ? { ...c, bpModifier: (c.bpModifier ?? 0) + 4000 } : c));
    const next = patchPlayer(close(state, pending), playerId, (p) => {
      const card = p.discard.find((c) => c.instanceId === cardId);
      if (!card) return p;
      return { ...p, discard: p.discard.filter((c) => c.instanceId !== cardId), deck: [...p.deck, card], battle: buff(p.battle), rush: buff(p.rush) };
    });
    return { state: proceed(next, pending), log };
  }
  if (mode !== "exile") return { error: "invalid_target" };
  const next = exileCard(close(state, pending), playerId, cardId);
  const enemyId = opponent(playerId);
  const ids = [...enemySUnits(next, playerId, pending.sourceCardId), ...next.players[enemyId].discard.map((c) => c.instanceId)];
  if (ids.length === 0) return { state: proceed(next, pending), log };
  return {
    state: openNext(next, pending, { ...pending, effectId: MOVIE_EXILE, kind: "select_unit", validInstanceIds: ids, selectedInstanceIds: [], optional: false, promoMeta: undefined }),
    log,
  };
});

registerPromoChoice(MOVIE_EXILE, (state, playerId, instanceId) => {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const next = exileCard(close(state, pending), opponent(playerId), instanceId);
  return { state: proceed(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${MOVIE_EXILE}:${instanceId}`) };
});

// ---------------------------------------------------------------------------
// SR-002 スーパーフォーメーション（RS-347 と同じ本文）— このターン、合体ユニットの不足分を自軍コマンドゾーンのリリース状態の同名カードで
// 補える（rules/zord.ts の SUPER_FORMATION_RULE。atwiki/page-388）。

registerPromoKeyword("SR-002::super_formation", (state, ctx) => ({
  state: patchPlayer(state, ctx.playerId, (p) => addTurnRuleModifier(p, SUPER_FORMATION_RULE, { sourceCardId: ctx.sourceCardId })),
  detail: "sr002_super_formation",
}));

// ---------------------------------------------------------------------------
// SR-007 大神龍【プラズマ衝撃波】の「そのかわりに、自分自身のバトルエリアのユニットを好きな数選び撃破できる」（atwiki/page-1235）。
// スタートフェイズに入ったとき、バトルエリアにユニットがあれば選択を開く（先頭の "plasma_done" で終える）。選ばずに残したユニットは、
// このターン、アタックもストライクもできない（Q2）。山札に戻す処理は rules/srEffects.ts applyPlasmaShockwaveShuffleBack。

const PLASMA = "sr007_plasma_destroy";
const PLASMA_DONE = "plasma_done";
const PLASMA_STAY_RULE = "sr007_plasma_stay";

function plasmaIds(state: GameState, playerId: PlayerId): string[] {
  return state.players[playerId].battle.filter((c) => getDefinition(state.definitions, c.cardId)?.type === "unit").map((c) => c.instanceId);
}

function plasmaChoice(state: GameState, playerId: PlayerId): PendingEffectChoice {
  return {
    ...base({ playerId, phasePlayerId: playerId }, "SR-007"),
    effectId: PLASMA,
    kind: "select_unit",
    validInstanceIds: [PLASMA_DONE, ...plasmaIds(state, playerId)],
    selectCount: 1,
    multiPick: {},
    optional: true,
  };
}

function markPlasmaStay(state: GameState, playerId: PlayerId): GameState {
  const ids = plasmaIds(state, playerId);
  if (ids.length === 0) return state;
  return patchPlayer(state, playerId, (p) => addTurnRuleModifier(p, PLASMA_STAY_RULE, { sourceCardId: "SR-007", payload: ids }));
}

registerPromoAfterAction(
  PLASMA,
  (before, after) => {
    if (after.phase !== "start" || (before.phase === "start" && before.activePlayer === after.activePlayer)) return [];
    // スタートフェイズの始めの別の選択（XG3-009【戦いの記録】等）が開いていても、発動は積んでおき、その選択のあとで開く（promoRegistry.ts openPromoTriggers）。
    if (!plasmaShockwaveActive(after)) return [];
    const pid = after.activePlayer;
    return plasmaIds(after, pid).length > 0 ? [{ kind: PLASMA, playerId: pid, sourceInstanceId: "", phasePlayerId: pid }] : [];
  },
  (state, trigger) => (state.phase === "start" && plasmaIds(state, trigger.playerId).length > 0 ? plasmaChoice(state, trigger.playerId) : null),
);

registerPromoChoice(
  PLASMA,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const closed = close(state, pending);
    if (instanceId === PLASMA_DONE) return { state: proceed(markPlasmaStay(closed, playerId), pending), log: logFor(state, playerId, "SR-007", `${PLASMA}:done`) };
    const r = applyUnitLeave(closed, instanceId, "discard", playerId);
    if ("error" in r) return r;
    const log = logFor(state, playerId, "SR-007", `${PLASMA}:${instanceId}`);
    if (plasmaIds(r.state, playerId).length === 0) return { state: proceed(r.state, pending), log };
    return { state: openAfter(r.state, plasmaChoice(r.state, playerId)), log };
  },
  simpleSkip((state, pending) => markPlasmaStay(state, pending.playerId)),
);

registerPromoAttackStrikeBlock((state, playerId, unit) =>
  getPlayerModifiers(state.players[playerId]).some(
    (m) => m.kind === "rule" && m.ruleId === PLASMA_STAY_RULE && Array.isArray(m.payload) && (m.payload as string[]).includes(unit.instanceId),
  ),
);

// ---------------------------------------------------------------------------
// SR-008 ビッグワン【ビッグ・バトン】の「特徴「レッド」があればレジストを得る」（atwiki/page-1524。ほかの能力は rules/srEffects.ts）。

registerPromoKeywordGrant(
  (state, ownerId, unit, keyword) => keyword === "register" && isSameCardIdentity(unit.cardId, "SR-008") && srBigBatonHasFeature(state, ownerId, "レッド"),
);

// ---------------------------------------------------------------------------
// SR-006 シュリケンジャーFM【超忍法・分身魔球】（atwiki/page-811）
// 「これが自軍エリアにある間、自軍山札の上のカードが1枚オモテになるたび、オモテにしたカードを効果の対象にする前に次の効果を発動できる⇒
//  オモテにしたカードを手札に加える。そして、自分の手札からカードを1枚選び相手に見せ、オモテにしたカードのかわりに効果の対象にする。」
// 割り込むのは RS-367【軍隊アリの遺伝子】（rules/pendingChoices.ts）。手札のカード（加えたオモテのカードを含む）を選ぶことが発動、
// 見送れば元の効果がオモテのカードを対象にする。選んだカードは山札の上に置いたものとして元の効果（applyZorobTopDeckReveal）を処理する。

const BUNSHIN = "sr006_bunshin_makyu";

registerPromoDeckRevealIntercept((state, pending, topInstanceId) => {
  if (pending.effectId !== "arino") return null;
  const playerId = pending.playerId;
  const p = state.players[playerId];
  const fm = [...p.rush, ...p.battle].find((c) => isSameCardIdentity(c.cardId, "SR-006") && fieldNamedTextLive(state, c));
  if (!fm) return null;
  const choice: PendingEffectChoice = {
    ...base({ playerId, phasePlayerId: pending.phasePlayerId, sourceInstanceId: fm.instanceId }, "SR-006"),
    effectId: BUNSHIN,
    kind: "select_hand",
    // 先頭はオモテにしたカード自身（それを選べば元の効果の対象は変わらない）。
    validInstanceIds: [topInstanceId, ...p.hand.map((c) => c.instanceId)],
    selectCount: 1,
    optional: true,
    promoMeta: { top: topInstanceId },
  };
  return openNext(close(state, pending), pending, choice);
});

registerPromoChoice(
  BUNSHIN,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    const topId = (pending.promoMeta?.top as string | undefined) ?? "";
    // オモテにしたカードを手札に加え、選んだ手札のカードを（山札の上にあるものとして）元の効果の対象にする。
    const next = patchPlayer(close(state, pending), playerId, (p) => {
      const top = p.deck.find((c) => c.instanceId === topId);
      const hand = top ? [...p.hand, { ...top, faceDown: false }] : p.hand;
      const chosen = hand.find((c) => c.instanceId === instanceId);
      if (!chosen) return p;
      return { ...p, deck: [chosen, ...p.deck.filter((c) => c.instanceId !== topId)], hand: hand.filter((c) => c.instanceId !== instanceId) };
    });
    return { state: proceed(applyZorobTopDeckReveal(next, playerId, instanceId), pending), log: logFor(state, playerId, "SR-006", `${BUNSHIN}:${instanceId}`) };
  },
  simpleSkip((state, pending) => applyZorobTopDeckReveal(state, pending.playerId, (pending.promoMeta?.top as string | undefined) ?? "")),
);

// 山札の上から N 枚をオモテにして使う効果（RK-190 フォッグマザー【孵化を迎える厄災】ほか。promoRegistry.ts startDeckTopSwaps）では、
// 1 枚オモテになるたびに分身魔球を発動できる。i 枚目（山札の上から i 番目）について選ぶ。選んだ手札のカードはその位置に置いた
// ものとして元の効果が処理する（上の RS-367 と同じ）。見送れば次の 1 枚へ。count 枚終わったら元の効果の続きへ。
//
// XG5-085 超時空戦闘母艦グランナスカ【ワープ】も同じ時点に割り込む（atwiki/page-2220）:
// 「これが自軍山札にある間、このカードがオモテになったとき、これを効果の対象にする前に自軍ラッシュエリアに出してもよい。
//  そうしたとき、自軍山札の上から1枚をオモテにして、かわりに効果の対象にする。」
// オモテにするカードの中にグランナスカがあれば、その持ち主に【ワープ】を先に確かめる（見送れば同じカードに分身魔球。page-2220 Q1・page-811 Q1）。
// 出したら、オモテにする範囲のすぐ下のカード（山札の上から次の1枚）をグランナスカの位置に置き、元の効果はそれを対象にする。
// かわりにオモテにしたカードにも、同じ位置でもう一度【ワープ】・分身魔球が割り込める（ids に足す。2026-12-22 利用者の決定）。
// 利用者の報告（2026-12-22 ?s=uGt4hc3C）: 乗車拒否でオモテにしたグランナスカがワープせずに山札の下に戻っていた（ゾロー兵だけ対応していた）。
const BUNSHIN_EACH = "sr006_bunshin_makyu_each";
const WARP_EACH = "xg5_085_warp_each";

type BunshinEachMeta = { i: number; count: number; key: string; orig: PendingEffectChoice; ids?: string[]; warpDone?: boolean };

function isWarpTarget(state: GameState, meta: BunshinEachMeta, card: CardInstance | undefined): boolean {
  return !!card && !meta.warpDone && isSameCardIdentity(card.cardId, "XG5-085") && (!meta.ids || meta.ids.includes(card.instanceId));
}

function openRevealEach(state: GameState, meta: BunshinEachMeta, resume?: PendingEffectChoice): GameState | null {
  const { orig } = meta;
  const playerId = orig.playerId;
  const p = state.players[playerId];
  const top = p.deck[meta.i];
  if (!top || meta.i >= meta.count) return null;
  // 割り込めるのは、オモテにしたカード（最初の ids と、【ワープ】でかわりにオモテにしたカード）だけ。分身魔球で置いた手札のカードには割り込ませない。
  if (meta.ids && !meta.ids.includes(top.instanceId)) return null;
  let choice: PendingEffectChoice | null = null;
  if (isWarpTarget(state, meta, top)) {
    choice = {
      ...base({ playerId, phasePlayerId: orig.phasePlayerId, sourceInstanceId: top.instanceId }, "XG5-085"),
      effectId: WARP_EACH,
      kind: "confirm",
      validInstanceIds: [],
      viewedInstanceIds: [top.instanceId],
      optional: true,
      promoMeta: { ...meta, top: top.instanceId },
      resumeChoice: resume,
    };
  } else {
    const fm = [...p.rush, ...p.battle].find((c) => isSameCardIdentity(c.cardId, "SR-006") && fieldNamedTextLive(state, c));
    if (!fm) return null;
    choice = {
      ...base({ playerId, phasePlayerId: orig.phasePlayerId, sourceInstanceId: fm.instanceId }, "SR-006"),
      effectId: BUNSHIN_EACH,
      kind: "select_hand",
      // 先頭はオモテにしたカード自身（それを選べば元の効果の対象は変わらない）。
      validInstanceIds: [top.instanceId, ...p.hand.map((c) => c.instanceId)],
      viewedInstanceIds: [top.instanceId],
      selectCount: 1,
      optional: true,
      promoMeta: { ...meta, top: top.instanceId },
      resumeChoice: resume,
    };
  }
  // ほかの選択が開いていれば（同時に誘発した効果等）、その後に積む。
  if (state.pendingEffectChoice) return { ...state, pendingEffectChoice: appendResume(state.pendingEffectChoice, choice) };
  return openEffectChoice(state, choice);
}

/** i 枚目から順に、割り込める最初のカードの選択を開く。どれにも割り込めなければ null。 */
function openRevealFrom(state: GameState, meta: BunshinEachMeta, resume?: PendingEffectChoice): GameState | null {
  for (let i = meta.i; i < meta.count; i++) {
    const opened = openRevealEach(state, { ...meta, i, warpDone: i === meta.i ? meta.warpDone : undefined }, resume);
    if (opened) return opened;
  }
  return null;
}

/** 元の効果の続き（resume は割り込みの後で待っていた選択）。 */
function finishRevealEach(state: GameState, meta: BunshinEachMeta, resume?: PendingEffectChoice): ChoiceOutcome {
  const orig: PendingEffectChoice = resume ? { ...meta.orig, resumeChoice: meta.orig.resumeChoice ? appendResume(resume, meta.orig.resumeChoice) : resume } : meta.orig;
  const step = deckRevealStep(meta.key);
  if (step) return { state: proceed(step(state, orig.promoMeta?.stepCtx), orig) };
  return runDeckRevealContinuation(meta.key, state, orig);
}

/** 次のカードの割り込みを開く。最後まで済んだら元の効果の続き。 */
function nextBunshinEach(state: GameState, meta: BunshinEachMeta, resume?: PendingEffectChoice): ChoiceOutcome {
  const opened = openRevealFrom(state, { ...meta, i: meta.i + 1, warpDone: undefined }, resume);
  if (opened) return { state: opened };
  return finishRevealEach(state, meta, resume);
}

registerDeckTopSwapsStarter((state, pending, count, key, from = 0) => {
  const ids = state.players[pending.playerId].deck.slice(from, from + count).map((c) => c.instanceId);
  return openRevealFrom(state, { i: from, count: from + count, key, orig: pending, ids });
});

/** 【ワープ】を見送ったら、同じカードに分身魔球、なければ次のカードへ。 */
function afterWarpDeclined(state: GameState, meta: BunshinEachMeta, resume?: PendingEffectChoice): ChoiceOutcome {
  const opened = openRevealEach(state, { ...meta, warpDone: true }, resume);
  if (opened) return { state: opened };
  return nextBunshinEach(state, meta, resume);
}

registerPromoChoice(
  WARP_EACH,
  () => ({ error: "invalid_target" }),
  (state, playerId) => {
    const pending = state.pendingEffectChoice!;
    const meta = pending.promoMeta as unknown as BunshinEachMeta & { top: string };
    const next = close(state, pending);
    return afterWarpDeclined({ ...next, log: [...next.log, skipLog(state, playerId, "XG5-085", WARP_EACH)] }, meta, pending.resumeChoice);
  },
);

registerPromoChoice(WARP_EACH, () => ({ error: "invalid_target" }), undefined, (state, playerId) => {
  const pending = state.pendingEffectChoice!;
  const meta = pending.promoMeta as unknown as BunshinEachMeta & { top: string };
  let next = close(state, pending);
  const deck = next.players[playerId].deck;
  const self = deck[meta.i];
  if (!self || self.instanceId !== meta.top) return nextBunshinEach(next, meta, pending.resumeChoice);
  // 自軍山札の上から次の1枚（オモテにする範囲のすぐ下）を、グランナスカの位置に置いて元の効果の対象にする。
  const replacement = deck[meta.count];
  next = patchPlayer(next, playerId, (p) => {
    const rest = p.deck.filter((c, i) => i !== meta.i && i !== meta.count);
    const out = [...rest];
    if (replacement) out.splice(meta.i, 0, replacement);
    return { ...p, deck: out, rush: [...p.rush, { ...stripForZone(self), faceDown: false }] };
  });
  next = recordReveal(next, {
    playerId,
    ownerId: playerId,
    sourceCardId: "XG5-085",
    effectLabel: "ワープ",
    from: "deck_top",
    cards: [{ instanceId: self.instanceId, cardId: self.cardId, destination: "rush" }],
  });
  const rushed = finalizeEffectRush(next, playerId, [self.instanceId], pending.phasePlayerId);
  next = { ...rushed.state, log: [...rushed.state.log, ...rushed.logs, logFor(state, playerId, "XG5-085", `${WARP_EACH}:${self.instanceId}`)] };
  // かわりにオモテにしたカードも「オモテになった」カードなので、同じ位置でもう一度割り込める（それもグランナスカなら続けて【ワープ】、
  // そうでなければ分身魔球。利用者の決定 2026-12-22「1でお願い」）。山札が足りず置けなければ、この位置から次を見る。
  if (replacement) {
    const again = { ...meta, ids: [...(meta.ids ?? []), replacement.instanceId], warpDone: undefined };
    const opened = openRevealFrom(next, again, pending.resumeChoice);
    if (opened) return { state: opened };
    return finishRevealEach(next, again, pending.resumeChoice);
  }
  return nextBunshinEach(next, { ...meta, i: meta.i - 1, count: meta.count - 1 }, pending.resumeChoice);
});

registerPromoChoice(
  BUNSHIN_EACH,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    const meta = pending.promoMeta as unknown as BunshinEachMeta & { top: string };
    let next = close(state, pending);
    const p = next.players[playerId];
    const top = p.deck[meta.i];
    if (top && top.instanceId === meta.top && instanceId !== meta.top) {
      // オモテにしたカードを手札に加え、選んだ手札のカードを相手に見せて、その位置に（オモテにしたカードのかわりに）置く。
      const chosen = p.hand.find((c) => c.instanceId === instanceId);
      if (!chosen) return { error: "invalid_target" };
      next = patchPlayer(next, playerId, (q) => ({
        ...q,
        deck: q.deck.map((c, i) => (i === meta.i ? { ...chosen, faceDown: false } : c)),
        hand: [...q.hand.filter((c) => c.instanceId !== instanceId), { ...top, faceDown: false }],
      }));
      next = recordReveal(next, {
        playerId,
        ownerId: playerId,
        sourceCardId: "SR-006",
        effectLabel: "超忍法・分身魔球",
        from: "hand",
        cards: [{ instanceId: chosen.instanceId, cardId: chosen.cardId, destination: "deck_top" }],
      });
    }
    next = { ...next, log: [...next.log, logFor(state, playerId, "SR-006", `${BUNSHIN_EACH}:${instanceId}`)] };
    return nextBunshinEach(next, meta, pending.resumeChoice);
  },
  (state, playerId) => {
    const pending = state.pendingEffectChoice!;
    const meta = pending.promoMeta as unknown as BunshinEachMeta;
    const next = close(state, pending);
    return nextBunshinEach({ ...next, log: [...next.log, skipLog(state, playerId, "SR-006", BUNSHIN_EACH)] }, meta, pending.resumeChoice);
  },
);
