/**
 * 合体ユニット（「合体―」の行があるユニット）をラッシュするとき、素材にするカードをプレイヤーが選ぶ窓。
 *
 * 2026-12-16 の要望「合体を必要とするユニットを出す場合、素材は選択できるようにしたい。正しく合体できるものが選択されてるかの
 * チェックもお願い。」— これまでは素材を自動で決めていた（rules/zord.ts collectRequiredFusionMaterials）。素材の組み合わせが
 * 2通り以上あるとき（同名のユニットが2体いる、「X（または、A＋B＋…）」の別の組み合わせもそろう等）だけ、pick_fusion_materials
 * （core/legalActions.ts getFusionPickActions。getLegalActions には入れない）で、カードをチェックして選ぶ窓を開く。
 *
 * - 選べるカード（validInstanceIds）は、いま選んだカードと合わせて、合体がそろう組み合わせに入るものだけ（正しく合体できない
 *   カードは選べない）。
 * - 確定できるのは、選んだカードがちょうど合体がそろう組み合わせになったときだけ。
 * - 確定すると、選んだ素材を PlayerState.fusionMaterialPick に記録してラッシュする（ラッシュの処理は記録した素材だけを使う）。
 *
 * 2026-12-16「効果の合体でも出す」「1通りしか無い場合は自動でオッケー」: 効果で合体ユニットを出すとき（パーツキャリアー等。
 * rules/effectRush.ts continuePendingEffectRush）も、組み合わせが2通り以上なら同じ窓を開く（openEffectRushFusionPick）。
 * 効果の処理の途中で開くので、開くのは GameState.fusionPickPlayers のプレイヤー（CPU 戦の人の側、対人戦の両者）だけ。CPU は自動のまま。
 *
 * 2026-12-16「対人戦にも入れて」: 対人戦（match/match.ts）は、サーバーが選べる手に pick_fusion_materials を足し
 * （matchLegalActions）、盤面の fusionPickPlayers を両者にする。それより前に作った部屋は自動のまま（操作の記録を作り直せるように）。
 *
 * 2026-12-17 の報告「クウガUFをラッシュしようとした際、通常の窓ではなく選択行の一覧が出てくる」: 追加条件で2枚以上のカードを
 * 選ぶラッシュ（SK-004 クウガUF の「常駐置き場のカードを4枚選び捨札にする」など）は、組み合わせ1通りごとに1行の手
 * （zordMaterialInstanceIds の違うラッシュ）になっていて、35行の一覧になっていた。こうしたラッシュも、組み合わせが2通り以上あれば
 * 同じ窓でカードを選ぶ（追加条件の窓。fusionPickMeta.payment に、組み合わせのほかは同じラッシュの手を持つ）。確定すると、
 * 選んだカードの組み合わせのラッシュの手（合法手そのもの）を行う。合法手の一覧から作るので、CPU や getLegalActions は変わらない。
 */
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { fusionPickCandidates, fusionPickIsLarge, fusionPickStep, listFusionMaterialSets, requiresAllFusionPartners } from "./zord";
import { returnUnpickedIcyPhantoms, withIcyFusionChoices } from "./legend1/icyLastResort";
import { registerPromoChoice } from "./promo/promoRegistry";
import { withEffectiveRushConditionDefinitions } from "./rushAdditionalCondition";
import { withZordFeatureContext } from "./zordFeatureContext";
import { withoutRushCategoryHold } from "./xg4/xg4Fields";

export const FUSION_PICK_EFFECT_ID = "fusion_material_pick";

let collapseSuppressed = 0;

/** 確定後のラッシュを探すあいだは、pick_fusion_materials を数えない（素材の組み合わせを数え直さない）。 */
export function withoutFusionPickCollapse<T>(fn: () => T): T {
  collapseSuppressed++;
  try {
    return fn();
  } finally {
    collapseSuppressed--;
  }
}

function rushSourceId(action: GameAction): string | undefined {
  if (action.type === "rush") return action.instanceId;
  if (action.type === "initiate_command_payment" && action.kind === "category_use") return action.sourceInstanceId;
  if (action.type === "begin_zord_setup") return action.zordInstanceId;
  return undefined;
}

/** プリズムパワーの2つのホールドで払うラッシュの手か。 */
export const paysWithPrism = (action: GameAction): boolean => (action as { prismSubstitute?: boolean }).prismSubstitute === true;

/** 出すカード（手札。効果で出すときは山札・コマンドゾーン・パワーゾーン・捨札のこともある）。 */
function findRushingCard(state: GameState, playerId: PlayerId, instanceId: string): CardInstance | undefined {
  const player = state.players[playerId];
  for (const zone of ["hand", "deck", "command", "power", "discard"] as const) {
    const card = player[zone].find((c) => c.instanceId === instanceId);
    if (card) return card;
  }
  return undefined;
}

/**
 * 追加条件で2枚以上のカードを選ぶラッシュ（組み合わせごとに zordMaterialInstanceIds が違う手）の、組み合わせとひな形。
 * そのカードのラッシュの手がすべて「2枚以上の組み合わせ」で、組み合わせのほかは同じ（支払いの種類や行き先などが同じ）で、
 * 組み合わせが2通り以上あるときだけ返す（そうでなければ今までどおり一覧で選ぶ）。
 */
export function paymentMaterialSets(
  legal: readonly GameAction[],
  playerId: PlayerId,
  instanceId: string,
  prismSubstitute = false,
): { sets: string[][]; template: GameAction } | null {
  // 追加条件のカードを2枚以上選ぶ手だけを集める。パワーで払う手・ゾードラッシュ準備など、素材を持たない手は一覧に残す。
  const forCard = legal.filter(
    (a) =>
      (a as { playerId?: PlayerId }).playerId === playerId &&
      rushSourceId(a) === instanceId &&
      paysWithPrism(a) === prismSubstitute &&
      ((a as { zordMaterialInstanceIds?: string[] }).zordMaterialInstanceIds?.length ?? 0) >= 2,
  );
  if (forCard.length < 2) return null;
  let key: string | undefined;
  let template: GameAction | undefined;
  const seen = new Set<string>();
  const sets: string[][] = [];
  for (const action of forCard) {
    const ids = (action as { zordMaterialInstanceIds?: string[] }).zordMaterialInstanceIds!;
    const { zordMaterialInstanceIds: _ids, ...rest } = action as GameAction & { zordMaterialInstanceIds?: string[] };
    const k = JSON.stringify(rest);
    if (key === undefined) {
      key = k;
      template = rest as GameAction;
    } else if (k !== key) return null;
    const sorted = [...ids].sort().join(",");
    if (seen.has(sorted)) continue;
    seen.add(sorted);
    sets.push([...ids]);
  }
  return sets.length >= 2 ? { sets, template: template! } : null;
}

/** 確定した追加条件の窓: 選んだカードの組み合わせのラッシュの手（合法手そのもの）。 */
export function paymentActionForPick(legal: readonly GameAction[], state: GameState, playerId: PlayerId): GameAction | null {
  const pending = state.pendingEffectChoice;
  const payment = pending?.fusionPickMeta?.payment;
  if (!pending || !payment || pending.effectId !== FUSION_PICK_EFFECT_ID || pending.playerId !== playerId || !pending.mayConfirm) return null;
  const want = [...(pending.selectedInstanceIds ?? [])].sort().join(",");
  const key = JSON.stringify(payment);
  return (
    legal.find((a) => {
      const ids = (a as { zordMaterialInstanceIds?: string[] }).zordMaterialInstanceIds;
      if (!ids || [...ids].sort().join(",") !== want) return false;
      const { zordMaterialInstanceIds: _ids, ...rest } = a as GameAction & { zordMaterialInstanceIds?: string[] };
      return JSON.stringify(rest) === key;
    }) ?? null
  );
}

/**
 * RS-359 デンジ犬アイシー【最後の手段】で補える山札の候補も並べた盤面（使えなければそのまま）。候補を置いた窓は、確定・見送りのあと
 * applyAction の後処理が片付ける（rules/legend1/icyLastResort.ts settleIcyPhantoms）。
 */
function withIcyChoices(state: GameState, playerId: PlayerId, instanceId: string): GameState {
  const card = findRushingCard(state, playerId, instanceId);
  return (card && withIcyFusionChoices(state, playerId, card)) ?? state;
}

function materialSets(state: GameState, playerId: PlayerId, instanceId: string): string[][] {
  const player = state.players[playerId];
  const card = findRushingCard(state, playerId, instanceId);
  if (!card) return [];
  // 「※このカードの追加条件は、…のとき、次のように変更される」（RS-663 エンジンオーG12・RS-664 G9・XG6-019 ダイボウケン）で合体以外の
  // 追加条件に変わっていれば、合体の素材は選ばない（変更前の定義で数えていたため、合体の素材も2組そろうと、開けない窓だけが出てラッシュできなかった）。
  const view = withEffectiveRushConditionDefinitions(state);
  return withZordFeatureContext(view, () =>
    requiresAllFusionPartners(card.cardId) ? listFusionMaterialSets(player, view.definitions, card.cardId, instanceId) : [],
  );
}

/**
 * legal（いまの合法手）のうち、素材の組み合わせが2通り以上ある合体ユニットのラッシュ（rush / 支払いの開始 / ゾードラッシュ準備）について、
 * 素材を選ぶ窓を開く pick_fusion_materials を返す（core/legalActions.ts getFusionPickActions）。カテゴリの合うコマンドでも
 * プリズムパワーでも払えるときは、払い方ごとに1つずつ返す。
 */
export function fusionPickActionsFrom(
  state: GameState,
  legal: readonly GameAction[],
): Extract<GameAction, { type: "pick_fusion_materials" }>[] {
  if (collapseSuppressed > 0) return [];
  const out: Extract<GameAction, { type: "pick_fusion_materials" }>[] = [];
  const seen = new Set<string>();
  const setCounts = new Map<string, number>();
  for (const action of legal) {
    const id = rushSourceId(action);
    const playerId = (action as { playerId?: PlayerId }).playerId;
    const prism = paysWithPrism(action);
    const key = `${id}${prism ? ":prism" : ""}`;
    if (!id || !playerId || seen.has(key)) continue;
    seen.add(key);
    if (!state.players[playerId].hand.some((c) => c.instanceId === id)) continue;
    let sets = setCounts.get(id);
    if (sets === undefined) setCounts.set(id, (sets = materialSets(withIcyChoices(state, playerId, id), playerId, id).length));
    if (sets < 2 && !paymentMaterialSets(legal, playerId, id, prism)) continue;
    out.push({ type: "pick_fusion_materials", playerId, instanceId: id, ...(prism ? { prismSubstitute: true } : {}) });
  }
  return out;
}

function refreshPick(state: GameState, pending: PendingEffectChoice, selected: string[]): PendingEffectChoice {
  const meta = pending.fusionPickMeta!;
  if (meta.candidates) {
    // 候補が多いとき（組を全部は作れない）: 選んだカードと合わせて合体がそろう組があるかを、その都度確かめる。
    const candidates = meta.candidates;
    const step = () =>
      fusionPickStep(
        state.players[pending.playerId],
        state.definitions,
        pending.sourceCardId!,
        pending.sourceInstanceId!,
        candidates,
        selected,
      );
    const { valid, complete } = meta.effectRush ? withoutRushCategoryHold(step) : step();
    return { ...pending, selectedInstanceIds: selected, validInstanceIds: valid, mayConfirm: complete || undefined };
  }
  const sets = meta.sets;
  const fits = sets.filter((set) => selected.every((id) => set.includes(id)));
  const valid = [...new Set(fits.flat())].filter((id) => !selected.includes(id));
  const complete = fits.some((set) => set.length === selected.length);
  return { ...pending, selectedInstanceIds: selected, validInstanceIds: valid, mayConfirm: complete || undefined };
}

/**
 * 素材を選ぶ窓を開く。組み合わせが2通り以上なければ null。合体ユニットでないときは、legal（いまの合法手）から
 * 追加条件で選ぶカードの組み合わせを探して、追加条件の窓を開く（paymentMaterialSets）。
 */
export function openFusionMaterialPick(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  opts: { effectRush?: boolean; optional?: boolean; legal?: readonly GameAction[]; prismSubstitute?: boolean } = {},
): GameState | null {
  const sets = materialSets(state, playerId, instanceId);
  if (sets.length < 2) {
    const payment = !opts.effectRush && opts.legal ? paymentMaterialSets(opts.legal, playerId, instanceId, opts.prismSubstitute) : null;
    return payment ? openPaymentPick(state, playerId, instanceId, payment) : null;
  }
  const card = findRushingCard(state, playerId, instanceId)!;
  const candidates = fusionPickCandidates(state.players[playerId], state.definitions, card.cardId, instanceId);
  const large = fusionPickIsLarge(candidates);
  const max = large ? candidates.length : Math.max(...sets.map((s) => s.length));
  const pending: PendingEffectChoice = refreshPick(
    state,
    {
      playerId,
      phasePlayerId: state.activePlayer,
      effectId: FUSION_PICK_EFFECT_ID,
      sourceCardId: card.cardId,
      sourceInstanceId: instanceId,
      kind: "select_unit",
      validInstanceIds: [],
      selectCount: 1,
      multiPick: { limit: max },
      optional: opts.optional ?? true,
      fusionPickMeta: {
        sets,
        ...(large ? { candidates } : {}),
        ...(opts.effectRush ? { effectRush: true as const } : {}),
        ...(opts.prismSubstitute ? { prismSubstitute: true as const } : {}),
      },
    },
    [],
  );
  const player = state.players[playerId];
  const { fusionMaterialPick: _drop, ...rest } = player;
  return { ...state, players: { ...state.players, [playerId]: rest }, pendingEffectChoice: pending };
}

function openPaymentPick(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  payment: { sets: string[][]; template: GameAction },
): GameState | null {
  const card = findRushingCard(state, playerId, instanceId);
  if (!card) return null;
  const max = Math.max(...payment.sets.map((s) => s.length));
  const pending: PendingEffectChoice = refreshPick(
    state,
    {
      playerId,
      phasePlayerId: state.activePlayer,
      effectId: FUSION_PICK_EFFECT_ID,
      sourceCardId: card.cardId,
      sourceInstanceId: instanceId,
      kind: "select_unit",
      validInstanceIds: [],
      selectCount: 1,
      multiPick: { limit: max },
      optional: true,
      fusionPickMeta: { sets: payment.sets, payment: payment.template },
    },
    [],
  );
  return { ...state, pendingEffectChoice: pending };
}

/**
 * 効果で合体ユニットを出す直前（rules/effectRush.ts）: そのプレイヤーが素材を選ぶ側（GameState.fusionPickPlayers）で、
 * まだ素材を選んでおらず、組み合わせが2通り以上あれば、素材を選ぶ窓を開いた状態を返す。それ以外は null（素材は自動で決める）。
 * 窓を閉じるまで、効果のラッシュは止まる（窓は効果の処理を止める選択として扱われる）。
 */
export function openEffectRushFusionPick(state: GameState, playerId: PlayerId, instanceId: string, forced: boolean): GameState | null {
  if (!state.fusionPickPlayers?.includes(playerId)) return null;
  if (state.players[playerId].fusionMaterialPick?.instanceId === instanceId) return null;
  return openFusionMaterialPick(withIcyChoices(state, playerId, instanceId), playerId, instanceId, { effectRush: true, optional: !forced });
}

/** 確定: 選んだ素材を記録して窓を閉じる。ラッシュは呼び出し側（core/applyAction.ts）が行う。 */
export function confirmFusionMaterialPick(state: GameState, playerId: PlayerId): { state: GameState; instanceId: string; prismSubstitute: boolean } | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.effectId !== FUSION_PICK_EFFECT_ID || pending.playerId !== playerId || !pending.mayConfirm) return null;
  const instanceId = pending.sourceInstanceId!;
  const picked = [...(pending.selectedInstanceIds ?? [])];
  const player = returnUnpickedIcyPhantoms(state.players[playerId], picked);
  return {
    instanceId,
    prismSubstitute: pending.fusionPickMeta?.prismSubstitute === true,
    state: {
      ...state,
      pendingEffectChoice: undefined,
      players: {
        ...state.players,
        [playerId]: { ...player, fusionMaterialPick: { instanceId, materialInstanceIds: picked } },
      },
    },
  };
}

registerPromoChoice(
  FUSION_PICK_EFFECT_ID,
  (state, playerId, instanceId) => {
    const pending = state.pendingEffectChoice!;
    if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
    const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
    return { state: { ...state, pendingEffectChoice: refreshPick(state, pending, selected) } };
  },
  // 選ぶのをやめる: ラッシュしない（カードは手札のまま）。効果で出すときは、そのカードを出す予定から外す。
  (state) => {
    const pending = state.pendingEffectChoice!;
    const rush = state.pendingEffectRush;
    if (pending.fusionPickMeta?.effectRush && rush) {
      const queue = rush.queue.filter((id) => id !== pending.sourceInstanceId);
      return { state: { ...state, pendingEffectChoice: undefined, pendingEffectRush: { ...rush, queue } } };
    }
    return { state: { ...state, pendingEffectChoice: undefined } };
  },
  // 確定は core/applyAction.ts（ラッシュまで続ける）。ここは確定できるかの判定（canConfirmPromoChoice）のための登録。
  () => ({ error: "fusion_pick_confirm_in_apply_action" }),
);
