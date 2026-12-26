/**
 * RS-359 デンジ犬アイシー【最後の手段】（手札からのラッシュ）
 * 「これが自軍ラッシュエリアにある間、自分がOTのLユニットをラッシュするとき、これを捨札にして次の効果を発動できる⇒
 *  自軍山札から、そのLユニットの追加条件を満たすために必要なユニットのカードを1枚選び捨札にすれば、
 *  必要なユニットの1体を捨札にしたことにできる。その後、山札をシャッフルする。」（atwiki/page-549）
 *
 * - 2体あればそれぞれ使える（grnrngr/faq-card-6 RS-359 Q1: アイシー2体でバイオジェット1号・2号を1枚ずつ）。
 * - ラッシュエリアから捨札にするのと同じユニットのカードを山札から選んでも、足りないユニットは補えない（同 Q2）。
 * - 効果でラッシュするとき（RS-249 Vコマンダー等）は rules/effectRush.ts で扱う。
 *
 * 実装: 追加条件（「自軍「X」1体を捨札にする」・合体ユニットを捨札にする・「特徴「X」を持つ自軍Lユニット1体を捨札にする」）を満たす手続きの間だけ、山札の候補のカードを
 * ラッシュエリアに置いた状態（icyPhantomDeckIndex 付き）で通常の追加条件の手続き（素材の選択・支払い・ラッシュ）を行う。
 * 手続きが終わったら（settleIcyPhantoms）、素材として捨札になった候補1枚につきアイシーを1体捨札にして山札をシャッフルし、
 * 選ばれなかった候補は山札の元の位置に戻す。
 *
 * どの素材を【最後の手段】で補うかはプレイヤーが選ぶ（「これを捨札にして次の効果を発動できる」「必要なユニットの1体を捨札にしたことにできる」。
 * 2026-12-26 の報告 ?s=MrWobbMk: 場にバイオジェット1号がいると、アイシー2体で1号・2号の両方を補う組み合わせを選べなかった）。
 * 合体ユニットは、素材を選ぶ窓（rules/fusionMaterialPick.ts）に、補えば合体がそろう山札の候補をすべて並べる（withIcyFusionChoices）。
 * 自動で決めるとき（CPU・組み合わせが1通り）は、今までどおり場のユニットを優先して、アイシーを使う数を最少にする（withIcyPhantoms）。
 */
import { getZordCondition, resolveRushAdditionalCondition } from "@rangers-strike/cards";
import type { GameAction } from "../../types/actions";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../../types/game";
import { cardCategories, getDefinition, unitSizeOf } from "../../core/catalog";
import { updatePlayer } from "../../core/helpers";
import { buildLogEntry } from "../../log/formatLog";
import { shuffleCards } from "../errataCardEffects";
import { withEffectiveRushConditionDefinitions } from "../rushAdditionalCondition";
import { withZordFeatureContext } from "../zordFeatureContext";
import {
  ICY_CARD_ID,
  fusionMaterialsGoToPower,
  fusionPickCandidates,
  fusionPickStep,
  hasAllRequiredFusionMaterials,
  isIcyPhantom,
  isValidZordUpMaterial,
  requiresAllFusionPartners,
} from "../zord";

export { isIcyPhantom };

const ICY_CONDITIONS = new Set(["discard_named_unit", "discard_fusion_unit", "discard_feature_unit"]);

function icyIds(player: PlayerState): string[] {
  return player.rush.filter((c) => c.cardId === ICY_CARD_ID && !isIcyPhantom(c)).map((c) => c.instanceId);
}

/** 手札のこのカードのラッシュに【最後の手段】を使えるか（OT の L ユニットで、追加条件が「捨札にする」ユニット）。 */
function icyRushCondition(state: GameState, playerId: PlayerId, card: CardInstance): string | null {
  const def = getDefinition(state.definitions, card.cardId);
  if (!def || def.type !== "unit" || unitSizeOf(state.definitions, card) !== "L" || !cardCategories(def).includes("OT")) return null;
  const conditionId = resolveRushAdditionalCondition(card.cardId, def)?.conditionId ?? getZordCondition(card.cardId);
  if (!conditionId || !ICY_CONDITIONS.has(conditionId)) return null;
  // 「自軍合体ユニットをパワーゾーンに送る」（RS-569・RS-592・RS-663・RS-664・XG2-035）は「捨札にしたことに」しても満たせない
  // （atwiki/page-549 のカード評価と、使えるカードの一覧「エンジンオーG9（追加条件変更時）」）。
  if (conditionId === "discard_fusion_unit" && fusionMaterialsGoToPower(state.definitions, card.cardId)) return null;
  return icyIds(state.players[playerId]).length > 0 ? conditionId : null;
}

function withPhantoms(player: PlayerState, deckIndexes: number[]): PlayerState {
  const set = new Set(deckIndexes);
  const phantoms = deckIndexes.map((i) => ({ ...player.deck[i]!, icyPhantomDeckIndex: i }));
  return {
    ...player,
    deck: player.deck.filter((_, i) => !set.has(i)),
    rush: [...player.rush, ...phantoms],
  };
}

/** 山札にある、追加条件に必要なユニットのカード（同じカードは1枚）の位置。 */
function deckCandidates(view: GameState, player: PlayerState, card: CardInstance): number[] {
  const seen = new Set<string>();
  const candidates: number[] = [];
  player.deck.forEach((c, i) => {
    if (seen.has(c.cardId) || c.instanceId === card.instanceId) return;
    // 「必要なユニットのカード」— デカバイクロボ（RS-571）の「デカバイク」はビークルなので補えない（atwiki/page-1214 のカード評価）。
    if (getDefinition(view.definitions, c.cardId)?.type !== "unit") return;
    if (!isValidZordUpMaterial(view.definitions, card.cardId, card.instanceId, c)) return;
    seen.add(c.cardId);
    candidates.push(i);
  });
  return candidates;
}

function combinations(items: number[], k: number, limit = 200): number[][] {
  const out: number[][] = [];
  const walk = (start: number, acc: number[]) => {
    if (out.length >= limit) return;
    if (acc.length === k) {
      out.push(acc);
      return;
    }
    for (let i = start; i < items.length; i += 1) walk(i + 1, [...acc, items[i]!]);
  };
  walk(0, []);
  return out;
}

/**
 * 【最後の手段】を使うときの状態（山札の候補をラッシュエリアに置いた状態）。使えなければ null。
 * - 「自軍「X」1体」: 候補のカード（同じカードは1枚）をすべて置く（素材として選べるのは1枚）。
 * - 合体ユニット: アイシーの数まで、合体ユニットがそろう最少の組み合わせを置く（場のユニットを優先）。
 */
export function withIcyPhantoms(state: GameState, playerId: PlayerId, zordInstanceId: string): GameState | null {
  const player = state.players[playerId];
  const card = player.hand.find((c) => c.instanceId === zordInstanceId);
  // 「※このカードの追加条件は、…のとき、次のように変更される」（RS-663 炎神大将軍 等）は変更後の追加条件で判定する
  // （applyAction の入口では元の定義の state で呼ばれるため、ここで変更を反映する）。
  const view = withEffectiveRushConditionDefinitions(state);
  const conditionId = card ? icyRushCondition(view, playerId, card) : null;
  if (!card || !conditionId) return null;
  if (player.rush.some(isIcyPhantom)) return null;
  const candidates = deckCandidates(view, player, card);
  if (candidates.length === 0) return null;
  const icyCount = icyIds(player).length;
  let chosen: number[] | null = null;
  // 変更後の追加条件が合体ユニット以外なら、合体の素材はそろえなくてよい（候補のカードを1枚選ぶ）。
  if (conditionId === "discard_fusion_unit" && requiresAllFusionPartners(card.cardId)) {
    for (let k = 1; k <= Math.min(icyCount, candidates.length) && !chosen; k += 1) {
      for (const combo of combinations(candidates, k)) {
        const virtual = withPhantoms(player, combo);
        if (hasAllRequiredFusionMaterials(virtual, view.definitions, card.cardId, card.instanceId)) {
          chosen = combo;
          break;
        }
      }
    }
  } else {
    chosen = candidates;
  }
  if (!chosen) return null;
  return { ...state, ...updatePlayer(state, playerId, withPhantoms(player, chosen)) };
}

/**
 * 合体の素材を選ぶ窓のための状態: 山札の候補のうち、場のユニットとアイシーの数までの候補で合体がそろう組み合わせに入るものを、
 * すべてラッシュエリアに置く（どの素材をアイシーで補うかは窓で選ぶ）。そういう候補がなければ null（ふつうの素材だけの窓でよい）。
 */
export function withIcyFusionChoices(state: GameState, playerId: PlayerId, rushing: CardInstance): GameState | null {
  const player = state.players[playerId];
  if (player.rush.some(isIcyPhantom)) return null;
  const view = withEffectiveRushConditionDefinitions(state);
  if (icyRushCondition(view, playerId, rushing) !== "discard_fusion_unit") return null;
  const valid = withZordFeatureContext(view, () => {
    if (!requiresAllFusionPartners(rushing.cardId)) return [];
    const all = withPhantoms(player, deckCandidates(view, player, rushing));
    const picks = fusionPickCandidates(all, view.definitions, rushing.cardId, rushing.instanceId);
    return fusionPickStep(all, view.definitions, rushing.cardId, rushing.instanceId, picks, []).valid;
  });
  const candidates = deckCandidates(view, player, rushing);
  const usable = candidates.filter((i) => valid.includes(player.deck[i]!.instanceId));
  if (usable.length === 0) return null;
  return { ...state, ...updatePlayer(state, playerId, withPhantoms(player, usable)) };
}

/** 素材を選ぶ窓で確定したら、選ばなかった候補を先に山札の元の位置に戻す（選んだ候補は、ラッシュの手続きが終わるまで置いておく）。 */
export function returnUnpickedIcyPhantoms(player: PlayerState, pickedIds: readonly string[]): PlayerState {
  const phantoms = player.rush.filter(isIcyPhantom);
  const kept = phantoms.filter((c) => pickedIds.includes(c.instanceId));
  if (phantoms.length === kept.length) return player;
  const deck = [...player.deck];
  const unpicked = phantoms.filter((c) => !kept.includes(c)).sort((a, b) => a.icyPhantomDeckIndex! - b.icyPhantomDeckIndex!);
  for (const { icyPhantomDeckIndex, ...card } of unpicked) {
    // まだ置いてある候補の分だけ、山札の前のほうが詰まっている。
    const index = icyPhantomDeckIndex! - kept.filter((c) => c.icyPhantomDeckIndex! < icyPhantomDeckIndex!).length;
    deck.splice(Math.min(index, deck.length), 0, card);
  }
  return { ...player, deck, rush: player.rush.filter((c) => !unpicked.includes(c)) };
}

/** 手札のユニットのラッシュを始めるアクションの対象（begin_zord_setup・カテゴリの支払い・rush）。 */
function rushStartTarget(action: GameAction): string | null {
  if (action.type === "begin_zord_setup") return action.zordInstanceId;
  if (action.type === "initiate_command_payment" && action.kind === "category_use") return action.sourceInstanceId;
  if (action.type === "rush") return action.instanceId;
  return null;
}

/**
 * このアクションを【最後の手段】を使う状態で行うなら、その状態を返す。
 * begin_zord_setup は（場の素材でもラッシュできるときも）候補を加えた状態で始める（素材の選択でアイシーを使うか選べる）。
 * それ以外は、そのままでは行えず候補を加えれば行えるときだけ。
 */
export function icyStateForAction(
  state: GameState,
  action: GameAction,
  isLegal: (s: GameState, a: GameAction) => boolean,
): GameState | null {
  if (state.phase !== "rush" || state.pendingZordSetup || state.pendingCommandPayment) return null;
  if (action.type === "pick_fusion_materials") {
    // 合体の素材を選ぶ窓は、アイシーで補える候補も並べて開く（ふつうの素材だけで窓を開けるときも）。
    const rushing = state.players[action.playerId].hand.find((c) => c.instanceId === action.instanceId);
    return rushing && isLegal(state, action) ? withIcyFusionChoices(state, action.playerId, rushing) : null;
  }
  const target = rushStartTarget(action);
  if (!target) return null;
  const virtual = withIcyPhantoms(state, action.playerId, target);
  if (!virtual) return null;
  // 変更後の追加条件（RS-663 等）を反映した定義・素材の判定の状態で合法か調べる（applyAction の本体と同じ）。
  const view = withEffectiveRushConditionDefinitions(virtual);
  if (!withZordFeatureContext(view, () => isLegal(view, action))) return null;
  if (action.type !== "begin_zord_setup" && isLegal(state, action)) return null;
  return virtual;
}

/**
 * 【最後の手段】で置いた候補のアクションを、通常の合法手に加える（同じアクションがなければ）。
 * collect は与えた状態の、そのカードのラッシュを始める合法手を返す。
 */
export function appendIcyRushActions(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
  collect: (s: GameState) => GameAction[],
): void {
  if (state.phase !== "rush" || state.pendingZordSetup || state.pendingCommandPayment) return;
  const player = state.players[playerId];
  if (icyIds(player).length === 0) return;
  const key = (a: GameAction) => JSON.stringify(a);
  const existing = new Set(actions.map(key));
  for (const card of player.hand) {
    const virtual = withIcyPhantoms(state, playerId, card.instanceId);
    if (!virtual) continue;
    for (const a of collect(virtual)) {
      if (rushStartTarget(a) !== card.instanceId || a.playerId !== playerId) continue;
      const k = key(a);
      if (existing.has(k)) continue;
      existing.add(k);
      actions.push(a);
    }
  }
}

/**
 * ラッシュの手続きが終わったら（追加条件の手続き・支払いの途中でなければ）、候補を片付ける:
 * 素材として捨札になった候補1枚につきアイシーを1体捨札にし、山札をシャッフルする。選ばれなかった候補は山札の元の位置に戻す。
 */
export function settleIcyPhantoms(state: GameState): GameState {
  if (state.pendingZordSetup || state.pendingCommandPayment) return state;
  // 合体の素材を選ぶ窓が開いている間は、候補を並べておく（rules/fusionMaterialPick.ts FUSION_PICK_EFFECT_ID）。
  if (state.pendingEffectChoice?.effectId === "fusion_material_pick") return state;
  let next = state;
  for (const pid of ["player1", "player2"] as const) {
    const player = next.players[pid];
    const zones = ["rush", "battle", "discard", "command", "power", "hand"] as const;
    if (!zones.some((z) => player[z].some(isIcyPhantom))) continue;
    const strip = (c: CardInstance): CardInstance => {
      const { icyPhantomDeckIndex: _i, ...rest } = c;
      return rest as CardInstance;
    };
    // 選ばれなかった候補（ラッシュエリアに残ったもの）を山札の元の位置に戻す。
    const unused = [...player.rush, ...player.battle].filter(isIcyPhantom).sort((a, b) => a.icyPhantomDeckIndex! - b.icyPhantomDeckIndex!);
    const deck = [...player.deck];
    for (const c of unused) deck.splice(Math.min(c.icyPhantomDeckIndex!, deck.length), 0, strip(c));
    // 素材として場を離れた候補（捨札にしたことにした）。
    const used = (["discard", "command", "power", "hand"] as const).reduce((n, z) => n + player[z].filter(isIcyPhantom).length, 0);
    let rush = player.rush.filter((c) => !isIcyPhantom(c));
    const discard = player.discard.map((c) => (isIcyPhantom(c) ? strip(c) : c));
    const icys = rush.filter((c) => c.cardId === ICY_CARD_ID).slice(0, used);
    const icySet = new Set(icys.map((c) => c.instanceId));
    rush = rush.filter((c) => !icySet.has(c.instanceId));
    const updated: PlayerState = {
      ...player,
      rush,
      battle: player.battle.filter((c) => !isIcyPhantom(c)),
      deck: used > 0 ? shuffleCards(deck) : deck,
      discard: [...discard, ...icys.map(strip)],
      command: player.command.map((c) => (isIcyPhantom(c) ? strip(c) : c)),
      power: player.power.map((c) => (isIcyPhantom(c) ? strip(c) : c)),
      hand: player.hand.map((c) => (isIcyPhantom(c) ? strip(c) : c)),
    };
    next = { ...next, ...updatePlayer(next, pid, updated) };
    if (used > 0) {
      next = { ...next, log: [...next.log, buildLogEntry(pid, "named_effect", ICY_CARD_ID, next.definitions, `last_resort:${used}`)] };
    }
  }
  return next;
}
