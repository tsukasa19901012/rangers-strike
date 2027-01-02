/**
 * プロモーションカード（PK・PM・SM・SK・SX・SR・XP・PR）のカード固有の効果の登録先（`promo::` キーワード・選択の解決）。
 *
 * 中央のファイル（dsl/grantKeyword.ts・rules/pendingChoices.ts・core/legalActions.ts）は rules/promo/index.ts の
 * `tryPromoCardEffect` / `tryResolvePromoChoice` / `trySkipPromoChoice` / `tryConfirmPromoChoice` / `isPromoChoiceEffect` だけを呼ぶ。
 * カードごとの実装（rules/promo/xp*.ts・promo*.ts）は registerPromoKeyword / registerPromoChoice で登録する。
 * 登録先は関数の中に持つ（循環 import でカードのモジュールが先に評価されても登録できる。rules/legend1/set8NamedEffectsA.ts tagResidents と同じ）。
 * 選択の組み立ての部品は rules/rm/rm1Effects.ts のもの（openAfter・close・proceed・simpleSkip 等）を使う。
 */
import { effectRushBlocks } from "../../core/helpers";
import { fieldNamedTextLive } from "../namedTextLive";
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingEffectChoice, PendingLeave, PlayerId } from "../../types/game";
import type { GrantKeywordContext, GrantKeywordResult } from "../../dsl/grantKeyword";
import type { ChoiceOutcome } from "../rm/rm1Effects";
import { openEffectChoice } from "../pendingChoices";
import { deferredForInterrupt } from "../choiceRefreshers";
import { openRevealGate } from "../revealGate";

export type PromoChoiceResolver = (state: GameState, playerId: PlayerId, instanceId: string) => ChoiceOutcome;
export type PromoChoiceSkipper = (state: GameState, playerId: PlayerId) => ChoiceOutcome;
export type PromoKeywordHandler = (state: GameState, ctx: GrantKeywordContext) => GrantKeywordResult;

export const PROMO_KEYWORD_PREFIX = "promo::";

type Store = {
  resolvers: Record<string, PromoChoiceResolver>;
  skippers: Record<string, PromoChoiceSkipper>;
  confirmers: Record<string, PromoChoiceSkipper>;
  keywords: Record<string, PromoKeywordHandler>;
};

function store(): Store {
  const holder = store as unknown as { s?: Store };
  return (holder.s ??= { resolvers: {}, skippers: {}, confirmers: {}, keywords: {} });
}

/** `promo::<name>` の grant_keyword の処理を登録する。 */
export function registerPromoKeyword(name: string, handler: PromoKeywordHandler): void {
  store().keywords[name] = handler;
}

/** このモジュール群が開く選択（effectId）の解決・見送り・確定を登録する。 */
export function registerPromoChoice(
  effectId: string,
  resolver: PromoChoiceResolver,
  skipper?: PromoChoiceSkipper,
  confirmer?: PromoChoiceSkipper,
): void {
  const s = store();
  s.resolvers[effectId] = resolver;
  if (skipper) s.skippers[effectId] = skipper;
  if (confirmer) s.confirmers[effectId] = confirmer;
}

export function tryPromoCardEffect(state: GameState, ctx: GrantKeywordContext, keyword: string): GrantKeywordResult | null {
  if (!keyword.startsWith(PROMO_KEYWORD_PREFIX)) return null;
  const handler = store().keywords[keyword.slice(PROMO_KEYWORD_PREFIX.length)];
  return handler ? handler(state, ctx) : { state, detail: keyword };
}

export function isPromoChoiceEffect(effectId: string): boolean {
  return effectId in store().resolvers;
}

export function tryResolvePromoChoice(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId) return null;
  const resolver = store().resolvers[pending.effectId];
  if (!resolver) return null;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  return resolver(state, playerId, instanceId);
}

export function trySkipPromoChoice(state: GameState, playerId: PlayerId): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId) return null;
  if (!(pending.effectId in store().resolvers)) return null;
  const skipper = store().skippers[pending.effectId];
  if (!skipper || !pending.optional) return { error: "not_optional" };
  return skipper(state, playerId);
}

export function canConfirmPromoChoice(pending: PendingEffectChoice): boolean {
  if (!(pending.effectId in store().confirmers)) return false;
  return pending.kind === "confirm" || (pending.mayConfirm === true && (pending.selectedInstanceIds?.length ?? 0) > 0);
}

export function tryConfirmPromoChoice(state: GameState, playerId: PlayerId): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId) return null;
  const confirmer = store().confirmers[pending.effectId];
  if (!confirmer) return null;
  if (!canConfirmPromoChoice(pending)) return { error: "no_selection" };
  return confirmer(state, playerId);
}

// ---------------------------------------------------------------------------
// applyAction の後処理（depth 0）: 前後の状態を比べて発動する効果（XP-013【キョウリュウマル】等）。
// 発動はキューに積み（GameState.promoPendingTriggers）、ほかの処理の途中でなければ1つずつ選択を開く（rules/rm/rm1Effects.ts applyRm1AfterAction と同じ）。

export type PromoTrigger = NonNullable<GameState["promoPendingTriggers"]>[number];
type TriggerDetector = (before: GameState, after: GameState) => PromoTrigger[];
type TriggerOpener = (state: GameState, trigger: PromoTrigger) => PendingEffectChoice | null;
type TriggerStore = { detectors: TriggerDetector[]; openers: Record<string, TriggerOpener> };

function triggerStore(): TriggerStore {
  const holder = triggerStore as unknown as { s?: TriggerStore };
  return (holder.s ??= { detectors: [], openers: {} });
}

export function registerPromoAfterAction(kind: string, detect: TriggerDetector, open: TriggerOpener): void {
  const s = triggerStore();
  s.detectors.push(detect);
  s.openers[kind] = open;
}

// バトルで撃破したとき（rules/operationCounters.ts のバトルの解決。RK-271 rk13OnBattleDestroy と同じ場所）: 発動をキューに積み、
// applyPromoAfterAction で選択を開く。
export type PromoBattleDestroyed = { ownerId: PlayerId; instanceId: string; cardId: string };
type BattleDestroyHook = (state: GameState, winnerId: PlayerId, winnerInstanceId: string, defeated: PromoBattleDestroyed) => PromoTrigger[];

function battleDestroyHooks(): BattleDestroyHook[] {
  const holder = battleDestroyHooks as unknown as { s?: BattleDestroyHook[] };
  return (holder.s ??= []);
}

export function registerPromoBattleDestroy(kind: string, hook: BattleDestroyHook, open: TriggerOpener): void {
  battleDestroyHooks().push(hook);
  triggerStore().openers[kind] = open;
}

export function promoOnBattleDestroy(
  state: GameState,
  winnerId: PlayerId,
  winnerInstanceId: string,
  defeatedOwner: PlayerId,
  defeatedInstanceId: string,
  defeatedCardId: string,
): GameState {
  const defeated: PromoBattleDestroyed = { ownerId: defeatedOwner, instanceId: defeatedInstanceId, cardId: defeatedCardId };
  const queued = battleDestroyHooks().flatMap((hook) => hook(state, winnerId, winnerInstanceId, defeated));
  if (queued.length === 0) return state;
  return { ...state, promoPendingTriggers: [...(state.promoPendingTriggers ?? []), ...queued] };
}

// アタックもストライクもできない制限（rules/restrictions.ts cannotAttackOrStrikeThisTurn から呼ぶ。SK-003【復讐の女詐欺師】等）。
type AttackStrikeBlock = (state: GameState, playerId: PlayerId, unit: CardInstance) => boolean;

function attackStrikeBlocks(): AttackStrikeBlock[] {
  const holder = attackStrikeBlocks as unknown as { s?: AttackStrikeBlock[] };
  return (holder.s ??= []);
}

export function registerPromoAttackStrikeBlock(block: AttackStrikeBlock): void {
  attackStrikeBlocks().push(block);
}

export function promoBlocksAttackStrike(state: GameState, playerId: PlayerId, unit: CardInstance): boolean {
  return attackStrikeBlocks().some((block) => block(state, playerId, unit));
}

// 能力の付与・BP の増減は rules/promo/promoHooks.ts（core からも呼ぶので import を持たない）。
// 「ターンを終えるとき」（XP-029【まだよ…】）。rules/turnEndingEffects.ts が終えるプレイヤーごとに集めて1件ずつ開く。
// entry は `<kind>|<instanceId>`。開いた選択・ダメージの支払いで止まり、解決後に残りを続ける。
type TurnEndHook = {
  collect: (state: GameState, endingPlayerId: PlayerId) => string[];
  open: (state: GameState, endingPlayerId: PlayerId, instanceId: string) => GameState;
};

function turnEndHooks(): Record<string, TurnEndHook> {
  const holder = turnEndHooks as unknown as { s?: Record<string, TurnEndHook> };
  return (holder.s ??= {});
}

export function registerPromoTurnEnd(kind: string, hook: TurnEndHook): void {
  turnEndHooks()[kind] = hook;
}

export function collectPromoTurnEndQueue(state: GameState, endingPlayerId: PlayerId): string[] {
  return Object.entries(turnEndHooks()).flatMap(([kind, hook]) => hook.collect(state, endingPlayerId).map((id) => `${kind}|${id}`));
}

export function openPromoTurnEndEntry(state: GameState, endingPlayerId: PlayerId, entry: string): GameState {
  const sep = entry.indexOf("|");
  const hook = turnEndHooks()[entry.slice(0, sep)];
  return hook ? hook.open(state, endingPlayerId, entry.slice(sep + 1)) : state;
}

// 自軍ラッシュフェイズの起動効果（XP-031【メダルと切符と40周年】）。rules/fieldActivatedAbilities.ts の表の1行から呼ぶ
// （このカードは捨札にしない・自軍ターンに1度だけ）。
export type PromoFieldAbility = {
  matches: (cardId: string) => boolean;
  canActivate: (state: GameState, playerId: PlayerId, card: CardInstance) => boolean;
  resolve: (state: GameState, playerId: PlayerId, card: CardInstance) => GameState;
};

function fieldAbilities(): PromoFieldAbility[] {
  const holder = fieldAbilities as unknown as { s?: PromoFieldAbility[] };
  return (holder.s ??= []);
}

export function registerPromoFieldAbility(ability: PromoFieldAbility): void {
  fieldAbilities().push(ability);
}

export function promoFieldAbilityFor(cardId: string): PromoFieldAbility | undefined {
  return fieldAbilities().find((a) => a.matches(cardId));
}

// 場を離れるときの置き換え（XP-027「重ねたユニットがユニットでなくなるとき、このカードを捨札にしてその場に留める」）。
// rules/operationCounters.ts tryLeaveField から呼ぶ。処理したら state、対象外なら null。
type StayOnLeave = (state: GameState, intent: PendingLeave) => GameState | null;

function stayOnLeaveHooks(): StayOnLeave[] {
  const holder = stayOnLeaveHooks as unknown as { s?: StayOnLeave[] };
  return (holder.s ??= []);
}

export function registerPromoStayOnLeave(hook: StayOnLeave): void {
  stayOnLeaveHooks().push(hook);
}

export function promoStayOnLeave(state: GameState, intent: PendingLeave): GameState | null {
  for (const hook of stayOnLeaveHooks()) {
    const next = hook(state, intent);
    if (next) return next;
  }
  return null;
}

// 自軍山札の上のカードが1枚オモテになったとき、オモテにしたカードを効果の対象にする前に割り込む効果（SR-006【超忍法・分身魔球】）。
// rules/pendingChoices.ts（RS-367【軍隊アリの遺伝子】）から呼ぶ。割り込んだら state、対象外なら null。
type DeckRevealIntercept = (state: GameState, pending: PendingEffectChoice, topInstanceId: string) => GameState | null;

function deckRevealIntercepts(): DeckRevealIntercept[] {
  const holder = deckRevealIntercepts as unknown as { s?: DeckRevealIntercept[] };
  return (holder.s ??= []);
}

export function registerPromoDeckRevealIntercept(hook: DeckRevealIntercept): void {
  deckRevealIntercepts().push(hook);
}

export function promoInterceptDeckReveal(state: GameState, pending: PendingEffectChoice, topInstanceId: string): GameState | null {
  for (const hook of deckRevealIntercepts()) {
    const next = hook(state, pending, topInstanceId);
    if (next) return next;
  }
  return null;
}

// 自軍山札の上から N 枚をオモテにして使う効果で、オモテにしたカードを使う前に 1 枚ずつ SR-006【超忍法・分身魔球】を挟む。
// 効果は山札の上を使う直前に startDeckTopSwaps を呼び、開いたら（state が返ったら）そこで止まる。差し替えが終わると
// registerDeckRevealContinuation で登録した続き（key ごと）が、元の効果の選択（pending）を受け取って山札の上から処理を続ける。
type DeckTopSwapsStarter = (state: GameState, pending: PendingEffectChoice, count: number, key: string, from?: number) => GameState | null;
type DeckRevealContinuation = (state: GameState, pending: PendingEffectChoice) => ChoiceOutcome;
type DeckTopSwapStore = { starter?: DeckTopSwapsStarter; continuations: Record<string, DeckRevealContinuation>; steps: Record<string, DeckRevealStep> };

function deckTopSwapStore(): DeckTopSwapStore {
  const holder = deckTopSwapStore as unknown as { s?: DeckTopSwapStore };
  return (holder.s ??= { continuations: {}, steps: {} });
}

export function registerDeckTopSwapsStarter(starter: DeckTopSwapsStarter): void {
  deckTopSwapStore().starter = starter;
}

/** 山札の上から count 枚の分身魔球を開いたら state、使えなければ null。pending は元の効果の選択（閉じたもの）。 */
export function startDeckTopSwaps(state: GameState, pending: PendingEffectChoice, count: number, key: string, from = 0): GameState | null {
  return deckTopSwapStore().starter?.(state, pending, count, key, from) ?? null;
}

export function registerDeckRevealContinuation(key: string, cont: DeckRevealContinuation): void {
  deckTopSwapStore().continuations[key] = cont;
}

export function runDeckRevealContinuation(key: string, state: GameState, pending: PendingEffectChoice): ChoiceOutcome {
  const cont = deckTopSwapStore().continuations[key];
  return cont ? cont(state, pending) : { state };
}

/**
 * 選択の解決の外（ラッシュしたとき・バトルエリアに出たとき・オペレーション等）で山札の上をオモテにする効果。
 * オモテにする直前に deckRevealSwapsFirst を呼び、分身魔球を開いたら（state が返ったら）そこで止まる。
 * 差し替えが終わると registerDeckRevealStep で登録した続き（key ごと）が ctx を受け取ってオモテにするところから処理し、
 * そのあと元の流れ（待っている選択・バトル進入）に戻る。ctx は共有コードに載るので、直列化できる値だけにする。
 * owner は山札の持ち主（その人の場の SR-006 を使う）。「お互いに山札の上から」は持ち主ごとに呼ぶ。
 */
export type DeckRevealStepCtx = { playerId: PlayerId; phasePlayerId: PlayerId; sourceCardId: string; sourceInstanceId?: string };
type DeckRevealStep = (state: GameState, ctx: never) => GameState;

export function registerDeckRevealStep<C extends DeckRevealStepCtx>(key: string, run: (state: GameState, ctx: C) => GameState): void {
  deckTopSwapStore().steps[key] = run as DeckRevealStep;
}

export function deckRevealStep(key: string): ((state: GameState, ctx: unknown) => GameState) | undefined {
  return deckTopSwapStore().steps[key] as ((state: GameState, ctx: unknown) => GameState) | undefined;
}

/**
 * キーワード効果（GrantKeywordContext を受ける applier）を、山札の上をオモテにする前に分身魔球を挟む形にする。
 * run は ctx（DeckRevealStepCtx）からオモテにするところを処理する。count は山札が空なら呼ばれない。owner は山札の持ち主（既定は効果の持ち主）。
 */
type KeywordCtxLike = { playerId: PlayerId; phasePlayerId: PlayerId; sourceCardId?: string; triggerSourceInstanceId?: string; operationInstanceId?: string };
type KeywordOutcome = { state: GameState; detail?: string };
export function keywordRevealWithSwaps(
  key: string,
  sourceCardId: string,
  count: number | ((state: GameState, ctx: DeckRevealStepCtx) => number),
  run: (state: GameState, ctx: DeckRevealStepCtx) => KeywordOutcome,
  guard?: (state: GameState, ctx: DeckRevealStepCtx) => KeywordOutcome | null,
  owner: (ctx: DeckRevealStepCtx) => PlayerId = (ctx) => ctx.playerId,
): (state: GameState, ctx: KeywordCtxLike) => KeywordOutcome {
  registerDeckRevealStep(key, (state: GameState, ctx: DeckRevealStepCtx) => run(state, ctx).state);
  return (state, kctx) => {
    const ctx: DeckRevealStepCtx = { playerId: kctx.playerId, phasePlayerId: kctx.phasePlayerId, sourceCardId: kctx.sourceCardId ?? sourceCardId, sourceInstanceId: kctx.triggerSourceInstanceId ?? kctx.operationInstanceId };
    const stop = guard?.(state, ctx);
    if (stop) return stop;
    const ownerId = owner(ctx);
    if (state.players[ownerId].deck.length === 0) return run(state, ctx);
    const n = Math.min(typeof count === "number" ? count : count(state, ctx), state.players[ownerId].deck.length);
    const swapped = n > 0 ? deckRevealSwapsFirst(state, ownerId, ctx, n, key) : null;
    return swapped ? { state: swapped, detail: `${sourceCardId}:shuriken` } : run(state, ctx);
  };
}

/**
 * 自軍山札の上から count 枚をオモテにする前に割り込みがあるか: 分身魔球（SR-006 が場にある）か、
 * オモテにするカードの中の XG5-085 グランナスカ【ワープ】（rules/promo/promo2Effects.ts）。
 */
export function deckTopSwapsAvailable(state: GameState, playerId: PlayerId, count = 1): boolean {
  const p = state.players[playerId];
  if (p.deck.length === 0) return false;
  if ([...p.rush, ...p.battle].some((c) => isSameCardIdentity(c.cardId, "SR-006") && fieldNamedTextLive(state, c))) return true;
  return p.deck.slice(0, count).some((c) => isSameCardIdentity(c.cardId, "XG5-085"));
}

/** 分身魔球が使えれば先に開き（続きは key の step）、使えなければそのまま run（オモテにするところから）。 */
export function revealWithSwaps<C extends DeckRevealStepCtx>(state: GameState, owner: PlayerId, ctx: C, count: number, key: string, run: (state: GameState, ctx: C) => GameState): GameState {
  return deckRevealSwapsFirst(state, owner, ctx, count, key) ?? run(state, ctx);
}

/** 山札の持ち主 owner の上から count 枚の分身魔球を開いたら（ほかの選択が開いていればその後に積んだら）state、使えなければ null。 */
export function deckRevealSwapsFirst<C extends DeckRevealStepCtx>(state: GameState, owner: PlayerId, ctx: C, count: number, key: string): GameState | null {
  const orig: PendingEffectChoice = {
    playerId: owner,
    phasePlayerId: ctx.phasePlayerId,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.sourceInstanceId,
    effectId: key,
    kind: "confirm",
    validInstanceIds: [],
    selectedInstanceIds: [],
    promoMeta: { stepCtx: ctx as unknown as Record<string, unknown> },
  };
  return startDeckTopSwaps(state, orig, count, key);
}

/**
 * 選択の解決（resolver・confirmer）の中で山札の上をオモテにする効果を、分身魔球が先に挟まるように包む。
 * 元の解決関数はそのまま。分身魔球を開いたらそこで止まり、差し替えが終わると元の選択を開き直して元の解決関数を呼ぶ
 * （promoMeta.deckTopSwapsDone に key を記録して二度目は挟まない。「お互いに」は持ち主ごとに重ねて包む）。count が 0 なら挟まない。owner は山札の持ち主（既定は選ぶ人）。
 */
type SwapCount = (state: GameState, pending: PendingEffectChoice, instanceId: string) => number;
type SwapOwner = (state: GameState, pending: PendingEffectChoice, instanceId: string) => PlayerId;
type WrappedResolver = (state: GameState, playerId: PlayerId, instanceId: string) => ChoiceOutcome;
type WrappedConfirmer = (state: GameState, playerId: PlayerId) => ChoiceOutcome;

/** 差し替える前の山札の上（ids）のうち、差し替えで位置が別のカードになったものの対応（元 → 今そこにあるカード）。 */
function swappedDeckIds(state: GameState, owner: PlayerId, ids: string[], from = 0): Map<string, string> {
  const deck = state.players[owner].deck;
  const out = new Map<string, string>();
  ids.forEach((id, i) => {
    const now = deck[from + i];
    if (now && now.instanceId !== id && !deck.some((c) => c.instanceId === id)) out.set(id, now.instanceId);
  });
  return out;
}

/**
 * registerOptionalEffect の apply（「行う」を選んだあと山札の上をオモテにする）を、オモテにする前に分身魔球を挟む形にする。
 * owner は山札の持ち主、count はオモテにする枚数（0 なら挟まない）。差し替えが終わると元の apply をそのまま呼ぶ。
 */
type OptionalApply = (state: GameState, pending: PendingEffectChoice) => GameState;
type OptionalStepCtx = DeckRevealStepCtx & { pending: PendingEffectChoice };
export function optionalApplyWithSwaps(
  key: string,
  count: number | ((state: GameState, pending: PendingEffectChoice) => number),
  owner: (state: GameState, pending: PendingEffectChoice) => PlayerId,
  apply: OptionalApply,
): OptionalApply {
  registerDeckRevealStep(key, (state: GameState, ctx: OptionalStepCtx) => apply(state, ctx.pending));
  return (state, pending) => {
    const n = typeof count === "number" ? count : count(state, pending);
    const ownerId = owner(state, pending);
    if (n <= 0 || state.players[ownerId].deck.length === 0) return apply(state, pending);
    const ctx: OptionalStepCtx = { playerId: pending.playerId, phasePlayerId: pending.phasePlayerId, sourceCardId: pending.sourceCardId, sourceInstanceId: pending.sourceInstanceId, pending };
    return deckRevealSwapsFirst(state, ownerId, ctx, Math.min(n, state.players[ownerId].deck.length), key) ?? apply(state, pending);
  };
}

/**
 * 「発動するか」の確認（rules/revealGate.ts）が付いた選択で、発動すると山札の上をオモテにするもの。発動すると決めたとき、
 * オモテにする前に分身魔球（SR-006）を挟む。差し替えが終わると、候補を差し替えたカードに置き換えて確認を外した選択を続ける。
 */
type GateSwaps = { count: number; owner?: (pending: PendingEffectChoice) => PlayerId };
const GATE_REVEAL_SWAPS = new Map<string, GateSwaps>();
export function registerGateRevealSwaps(effectId: string, count: number, owner?: (pending: PendingEffectChoice) => PlayerId): void {
  GATE_REVEAL_SWAPS.set(effectId, { count, owner });
  const key = `gate_swaps:${effectId}`;
  registerDeckRevealContinuation(key, (state, pending) => {
    const meta = (pending.promoMeta ?? {}) as Record<string, unknown>;
    const chooser = (meta.swapChooser as PlayerId | undefined) ?? pending.playerId;
    const swapped = swappedDeckIds(state, pending.playerId, (meta.swapTopIds as string[] | undefined) ?? []);
    const re = (id: string) => swapped.get(id) ?? id;
    const reopened: PendingEffectChoice = {
      ...pending,
      playerId: chooser,
      validInstanceIds: pending.validInstanceIds.map(re),
      viewedInstanceIds: pending.viewedInstanceIds?.map(re),
      selectedInstanceIds: pending.selectedInstanceIds?.map(re),
      promoMeta: { ...meta, deckTopSwapsDone: [...((meta.deckTopSwapsDone as string[] | undefined) ?? []), key] },
    };
    const next: GameState = { ...state, pendingEffectChoice: reopened, activePlayer: chooser };
    const opened = openRevealGate(next);
    return { state: opened && !opened.empty ? opened.state : next };
  });
}
/** 確認の選択を「発動する」で開く前に分身魔球を挟むなら、その状態（挟まなければ null）。 */
export function gateRevealSwaps(state: GameState): GameState | null {
  const pending = state.pendingEffectChoice;
  if (!pending?.revealGate) return null;
  const reg = GATE_REVEAL_SWAPS.get(pending.effectId);
  if (!reg) return null;
  const key = `gate_swaps:${pending.effectId}`;
  if (((pending.promoMeta as Record<string, unknown> | undefined)?.deckTopSwapsDone as string[] | undefined)?.includes(key)) return null;
  const ownerId = reg.owner ? reg.owner(pending) : pending.playerId;
  const n = Math.min(reg.count, state.players[ownerId].deck.length);
  if (n <= 0) return null;
  const closed: GameState = { ...state, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId };
  const swapTopIds = state.players[ownerId].deck.slice(0, n).map((c) => c.instanceId);
  const orig: PendingEffectChoice = { ...pending, playerId: ownerId, promoMeta: { ...(pending.promoMeta ?? {}), swapChooser: pending.playerId, swapTopIds, swapMarker: key } };
  return startDeckTopSwaps(closed, orig, n, key);
}

function swapsWrapper(effectId: string, count: number | SwapCount, owner: SwapOwner | undefined, call: (state: GameState, playerId: PlayerId, instanceId: string) => ChoiceOutcome, from?: SwapCount) {
  const key = `resolve_swaps:${effectId}${owner ? ":owner" : ""}`;
  registerDeckRevealContinuation(key, (state, pending) => {
    const meta = (pending.promoMeta ?? {}) as Record<string, unknown>;
    const chooser = (meta.swapChooser as PlayerId | undefined) ?? pending.playerId;
    const done = [...((meta.deckTopSwapsDone as string[] | undefined) ?? []), (meta.swapMarker as string | undefined) ?? key];
    // 差し替えた位置のカード（元の選択の候補・見ているカードに入っていれば）を、差し替えた手札のカードに置き換える。
    const swapped = swappedDeckIds(state, pending.playerId, (meta.swapTopIds as string[] | undefined) ?? [], (meta.swapFrom as number | undefined) ?? 0);
    const re = (id: string) => swapped.get(id) ?? id;
    const reList = (ids: string[] | undefined) => ids?.map(re);
    const reopened: PendingEffectChoice = {
      ...pending,
      playerId: chooser,
      validInstanceIds: reList(pending.validInstanceIds) ?? [],
      viewedInstanceIds: reList(pending.viewedInstanceIds),
      selectedInstanceIds: reList(pending.selectedInstanceIds),
      promoMeta: { ...meta, deckTopSwapsDone: done },
    };
    return call({ ...state, pendingEffectChoice: reopened }, chooser, re((meta.swapInstanceId as string | undefined) ?? ""));
  });
  return (state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome | null => {
    const pending = state.pendingEffectChoice;
    if (!pending) return null;
    // from（山札の上から何枚目から。1枚ずつオモテにする効果）があれば、その位置ごとに一度だけ挟む。
    const f = from ? from(state, pending, instanceId) : 0;
    const marker = f > 0 ? `${key}@${f}` : key;
    if (((pending.promoMeta as Record<string, unknown> | undefined)?.deckTopSwapsDone as string[] | undefined)?.includes(marker)) return null;
    const n = typeof count === "function" ? count(state, pending, instanceId) : count;
    if (n <= 0) return null;
    const ownerId = owner ? owner(state, pending, instanceId) : playerId;
    const closed: GameState = { ...state, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId };
    const swapTopIds = state.players[ownerId].deck.slice(f, f + n).map((c) => c.instanceId);
    const orig: PendingEffectChoice = { ...pending, playerId: ownerId, promoMeta: { ...(pending.promoMeta ?? {}), swapChooser: playerId, swapInstanceId: instanceId, swapTopIds, swapFrom: f, swapMarker: marker } };
    const swaps = startDeckTopSwaps(closed, orig, n, key, f);
    return swaps ? { state: swaps } : null;
  };
}

export function swapsBeforeResolve(map: Record<string, WrappedResolver>, effectId: string, count: number | SwapCount, owner?: SwapOwner, from?: SwapCount): void {
  const original = map[effectId]!;
  const first = swapsWrapper(effectId, count, owner, original, from);
  map[effectId] = (state, playerId, instanceId) => first(state, playerId, instanceId) ?? original(state, playerId, instanceId);
}

export function swapsBeforeConfirm(map: Record<string, WrappedConfirmer>, effectId: string, count: number | SwapCount, owner?: SwapOwner, from?: SwapCount): void {
  const original = map[effectId]!;
  const first = swapsWrapper(effectId, count, owner, (state, playerId) => original(state, playerId), from);
  map[effectId] = (state, playerId) => first(state, playerId, "") ?? original(state, playerId);
}

/** registerPromoChoice で登録したプロモの選択の解決の前に分身魔球を挟む。 */
export function swapsBeforePromoChoice(effectId: string, count: number | SwapCount): void {
  swapsBeforeResolve(store().resolvers as Record<string, WrappedResolver>, effectId, count);
}

/** 共通の選択の入口（rules/pendingChoices.ts applyEffectChoiceSelect）で解決する効果を、effectId ごとに分身魔球が先に挟まるよう登録する。 */
const selectSwapHooks: Record<string, (state: GameState, playerId: PlayerId, instanceId: string) => ChoiceOutcome | null> = {};

export function registerSwapsBeforeSelect(effectId: string, count: number | SwapCount, again: WrappedResolver, owner?: SwapOwner): void {
  selectSwapHooks[effectId] = swapsWrapper(effectId, count, owner, again);
}

export function swapsBeforeSelect(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  const hook = pending ? selectSwapHooks[pending.effectId] : undefined;
  return hook ? hook(state, playerId, instanceId) : null;
}

export { promoGrantsKeyword, registerPromoBpBonus, registerPromoKeywordGrant } from "./promoHooks";

function blocked(state: GameState): boolean {
  return !!(
    state.pendingStrike ||
    state.pendingBattle ||
    state.pendingRush ||
    state.pendingMorph ||
    state.pendingLeave ||
    state.pendingChase ||
    state.pendingRideOffChoice ||
    state.pendingRegister ||
    state.pendingCommandPayment ||
    state.pendingZordSetup ||
    state.pendingDamagePayment ||
    state.pendingScry ||
    effectRushBlocks(state)
  );
}

export function applyPromoAfterAction(before: GameState, after: GameState): GameState {
  const s = triggerStore();
  const queue = [...(after.promoPendingTriggers ?? [])];
  for (const detect of s.detectors) queue.push(...detect(before, after));
  return openQueued(after, queue);
}

/** 積んである発動（バトルで撃破したとき等）を1つ開く。撃破した相手がレジスト等で残れるときは、その前に rules/operationCounters.ts から呼ぶ。 */
export function openPromoTriggers(state: GameState): GameState {
  return state.promoPendingTriggers?.length ? openQueued(state, [...state.promoPendingTriggers]) : state;
}

function openQueued(after: GameState, queue: PromoTrigger[]): GameState {
  const s = triggerStore();
  if (queue.length === 0) return after.promoPendingTriggers ? { ...after, promoPendingTriggers: undefined } : after;
  let next: GameState = after;
  if (blocked(next) || next.winner) return { ...next, promoPendingTriggers: queue };
  while (queue.length > 0) {
    const trigger = queue.shift()!;
    const choice = s.openers[trigger.kind]?.(next, trigger);
    if (!choice) continue;
    const existing = next.pendingEffectChoice;
    next = existing
      ? { ...next, pendingEffectChoice: { ...choice, resumeChoice: deferredForInterrupt(existing) }, activePlayer: choice.playerId }
      : openEffectChoice(next, choice);
    break;
  }
  return { ...next, promoPendingTriggers: queue.length > 0 ? queue : undefined };
}
