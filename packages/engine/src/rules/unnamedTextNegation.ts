/**
 * 「敵軍バトルエリアにあるユニットの効果名を持たないテキストは無効になり、発動もできない」
 * （SX-003 仮面ライダーW・FJ の※、XG6-052 仮面ライダーコーカサス【ハイパークロックアップ】）の共通の判定。
 *
 * どのユニットが無効かは rules/promo/promoHooks.ts の `promoNegatesUnnamedText`。ここでは、カード番号で書かれた※の効果
 * （BP・SP の増減、アタックされない、バトルに勝っても撃破される 等）をまとめて外すために、「無効のユニットを、効果のない同じ
 * カードに置き換えた盤面」を作る。名前・BP・特徴・カテゴリなどの印刷値は変わらない。効果名を持つテキスト（【…】）は無効に
 * ならないので、同じ種類の働きが【…】の側にもあるカードは置き換えない（※の側だけにあるときに限る）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { turnPlayerOf } from "../core/helpers";
import { promoNegatesUnnamedText } from "./promo/promoHooks";

const MUTED_PREFIX = "unnamed-text-off:";

/** ※の働きの種類。無効になる※のうち、盤面から読むもの。 */
export type UnnamedTextKind = "bp" | "sp" | "defend";

const KIND_RE: Record<UnnamedTextKind, RegExp> = {
  bp: /BP[+＋\-－-]|BP\d+(?:を得る|になる)/,
  sp: /「?SP\d(?:\/\d)?」?に(?:なる|なり)|ストライクできない/,
  defend: /アタックされない|選ばれない/,
};

/** 文面を、効果名のない文（※）と、効果名のある文（【…】）に分ける。 */
export function splitUnnamedText(text: string | undefined): { unnamed: string; named: string } {
  const plain = (text ?? "").normalize("NFKC");
  const at = plain.indexOf("【");
  return at < 0 ? { unnamed: plain, named: "" } : { unnamed: plain.slice(0, at), named: plain.slice(at) };
}

const kindCache: Record<UnnamedTextKind, Map<string, boolean>> = { bp: new Map(), sp: new Map(), defend: new Map() };

function onlyUnnamedDoes(definitions: GameState["definitions"], cardId: string, kind: UnnamedTextKind): boolean {
  const cache = kindCache[kind];
  const definition = getDefinition(definitions, cardId);
  if (!definition || !definition.text) return false;
  let hit = cache.get(definition.text);
  if (hit === undefined) {
    const { unnamed, named } = splitUnnamedText(definition.text);
    hit = KIND_RE[kind].test(unnamed) && !KIND_RE[kind].test(named);
    cache.set(definition.text, hit);
  }
  return hit;
}

const mutedDefinitions = new WeakMap<object, Record<string, CardDefinition>>();

/** 元の一覧に、効果のない同じカードを足したもの（一覧ごとに 1 つだけ作り、必要なカードを足していく）。 */
function withMutedDefinitions(definitions: GameState["definitions"], cardIds: string[]): GameState["definitions"] {
  let muted = mutedDefinitions.get(definitions);
  if (!muted) {
    muted = { ...definitions };
    mutedDefinitions.set(definitions, muted);
  }
  for (const cardId of cardIds) {
    const id = MUTED_PREFIX + cardId;
    muted[id] ??= { ...getDefinition(definitions, cardId)!, id, text: "", keywords: [] } as CardDefinition;
  }
  return muted;
}

/**
 * kind の働きを持つ※が無効になっているユニット（ターンプレイヤーの相手のバトルエリア）を、すべて効果のない同じカードに
 * 置き換えた盤面。無効のユニットがなければ null（ほとんどの盤面はここで終わる）。
 */
export function muteUnnamedTexts(state: GameState, kind: UnnamedTextKind): GameState | null {
  const ownerId: PlayerId = turnPlayerOf(state) === "player1" ? "player2" : "player1";
  const owner = state.players[ownerId];
  const muted = owner.battle.filter(
    (c) => !c.cardId.startsWith(MUTED_PREFIX) && onlyUnnamedDoes(state.definitions, c.cardId, kind) && promoNegatesUnnamedText(state, ownerId, c.instanceId),
  );
  if (muted.length === 0) return null;
  const ids = new Set(muted.map((c) => c.instanceId));
  return {
    ...state,
    definitions: withMutedDefinitions(state.definitions, muted.map((c) => c.cardId)),
    players: {
      ...state.players,
      [ownerId]: { ...owner, battle: owner.battle.map((c) => (ids.has(c.instanceId) ? { ...c, cardId: MUTED_PREFIX + c.cardId } : c)) },
    },
  };
}

/** 置き換えた盤面での同じユニット（置き換わっていなければ、渡したカードのまま）。 */
export function mutedUnitIn(muted: GameState, ownerId: PlayerId, card: CardInstance): CardInstance {
  const twin = muted.players[ownerId].battle.find((c) => c.instanceId === card.instanceId);
  return twin?.cardId === MUTED_PREFIX + card.cardId ? { ...card, cardId: twin.cardId } : card;
}
