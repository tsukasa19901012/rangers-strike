/**
 * 効果で選んだウラ向きのカード（ダメージになっているパワー・常駐置き場やユニットの下のウラ向きのカード）が、捨札になったりオモテになったりして
 * 見えるようになったとき、どのカードだったかを両プレイヤーに公開する（GameState.lastReveal。UI の公開の窓に出る）。
 *
 * 2026-12-23 報告: XG7-060 ドデカブタック【射手座のスターピース】で捨札にしたダメージのカードが何だったのか、画面で分からなかった。
 * ウラ向きのカードは持ち主も見られない（atwiki/page-109 Q4「基本的にだれも見ることはできません」）ので、選ぶ窓では裏のままにし、
 * 選んだあとに見せる。カードごとには書かず、いちばん外側の操作の前後を比べて見つける（パワーのダメージを捨札にする・オモテにする
 * 効果すべてに効く）。
 *
 * 手札・山札に入ったカードは公開しない（RS-088・RS-599「ウラ向きのまま1枚選び、手札に加える」。相手には見えない）。
 */
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId, RevealDestination, RevealedCardNotice, RevealNotice } from "../types/game";
import { updatePlayer } from "../core/helpers";
import { recordReveal, revealNotices } from "./revealNotice";

const PLAYERS: readonly PlayerId[] = ["player1", "player2"];
/** カードを重ねられるゾーン。 */
const STACK_ZONES = ["operation", "rush", "battle"] as const;
/** 移った先が両プレイヤーに見えるゾーンと、公開の記録に書く行き先。 */
const PUBLIC_DESTINATIONS = [
  ["power", "power"],
  ["discard", "discard"],
  ["command", "command"],
  ["rush", "rush"],
  ["battle", "battle"],
  ["exile", "exile"],
] as const satisfies ReadonlyArray<readonly [string, RevealDestination]>;

type FaceDownCard = { card: CardInstance; ownerId: PlayerId; from: "power" | "operation" | "stack" };

/** 操作の前にウラ向きだったカードのうち、公開の対象になるもの。常駐置き場のカードと重ねたカードは、選んだものだけ（捨札になる束を毎回は見せない）。 */
function faceDownCards(before: GameState, after: GameState, picked: ReadonlySet<string>): FaceDownCard[] {
  const found: FaceDownCard[] = [];
  for (const ownerId of PLAYERS) {
    const p = before.players[ownerId];
    if (p.power !== after.players[ownerId].power) {
      for (const card of p.power) if (card.faceDown) found.push({ card, ownerId, from: "power" });
    }
    if (picked.size === 0) continue;
    for (const zone of STACK_ZONES) {
      const from = zone === "operation" ? "operation" : "stack";
      for (const host of p[zone]) {
        for (const card of [host, ...(host.stackedCards ?? [])]) if (card.faceDown && picked.has(card.instanceId)) found.push({ card, ownerId, from });
      }
    }
  }
  return found;
}

/** 見えるところに移った（オモテになった）なら、その行き先。ウラ向きのまま・手札・山札なら null。 */
function publicDestination(after: GameState, instanceId: string): RevealDestination | null {
  for (const ownerId of PLAYERS) {
    const p = after.players[ownerId];
    for (const [zone, destination] of PUBLIC_DESTINATIONS) {
      const card = (p[zone] ?? []).find((c) => c.instanceId === instanceId);
      if (card) return card.faceDown ? null : destination;
    }
  }
  return null;
}

/** この操作（効果の選択の答え）で選んだカード。 */
function pickedIds(before: GameState, action: GameAction): Set<string> {
  const ids = new Set<string>(before.pendingEffectChoice?.selectedInstanceIds ?? []);
  if (action.type === "resolve_effect_choice") ids.add(action.instanceId);
  return ids;
}

/** 効果のカード: 答えた選択の効果か、コマンドを支払ったカード（オペレーション等）か、操作で使った場・手札のカード。分からなければ undefined。 */
function sourceCardIdOf(before: GameState, action: GameAction): string | undefined {
  if (before.pendingEffectChoice) return before.pendingEffectChoice.sourceCardId;
  if (before.pendingCommandPayment) return before.pendingCommandPayment.sourceCardId;
  const id = (action as { instanceId?: unknown }).instanceId;
  if (typeof id !== "string") return undefined;
  const p = before.players[action.playerId];
  return [...p.hand, ...p.rush, ...p.battle, ...p.command, ...p.operation, ...p.power].find((c) => c.instanceId === id)?.cardId;
}

/** 効果名（本文の最初の【…】。なければカード名）。 */
function effectLabelOf(state: GameState, cardId: string | undefined): string {
  const def = cardId ? state.definitions[cardId] : undefined;
  return /【([^】]+)】/.exec(def?.text ?? "")?.[1] ?? def?.name ?? "";
}

/**
 * ウラ向きのパワー・重ねたカードが捨札に置かれたのに、ウラ向きの印が残っていれば外す（捨札はオモテ向き）。追加条件の支払い（SK-004 クウガUF が
 * 重なりのある常駐カードを捨札にする、XG6-032 がウラ向きのパワーを捨札にする）で残り、捨札の一覧でも裏のまま描かれていた。
 * 捨札をウラ向きにしてシャッフルする効果（RS-389・RS-475・XG3-049）は、もう捨札にあったカードなので触らない。
 */
function turnUpDiscardedFaceDownCards(before: GameState, after: GameState): GameState {
  let next = after;
  for (const ownerId of PLAYERS) {
    const p = after.players[ownerId];
    if (p.discard === before.players[ownerId].discard || !p.discard.some((c) => c.faceDown)) continue;
    const wasDown = new Set<string>();
    for (const side of PLAYERS) {
      const q = before.players[side];
      for (const card of q.power) if (card.faceDown) wasDown.add(card.instanceId);
      for (const zone of STACK_ZONES) for (const host of q[zone]) for (const card of [host, ...(host.stackedCards ?? [])]) if (card.faceDown) wasDown.add(card.instanceId);
    }
    if (!p.discard.some((c) => c.faceDown && wasDown.has(c.instanceId))) continue;
    const discard = p.discard.map((c) => {
      if (!c.faceDown || !wasDown.has(c.instanceId)) return c;
      const { faceDown: _down, ...up } = c;
      return up;
    });
    next = { ...next, ...updatePlayer(next, ownerId, { ...p, discard }) };
  }
  return next;
}

/** いちばん外側の操作の前後で、ウラ向きだったカードが見えるようになっていれば公開として記録する。 */
export function revealTurnedUpFaceDownCards(before: GameState, moved: GameState, action: GameAction): GameState {
  const after = turnUpDiscardedFaceDownCards(before, moved);
  const candidates = faceDownCards(before, after, pickedIds(before, action));
  if (candidates.length === 0) return after;
  // カード自身の処理で公開を記録したもの（XG6-012【フラッシュターン】等）は重ねない。
  const seq0 = before.lastReveal?.seq ?? 0;
  const already = new Set(revealNotices(after).filter((n) => n.seq > seq0).flatMap((n) => n.cards.map((c) => c.instanceId)));
  const groups = new Map<string, { ownerId: PlayerId; from: RevealNotice["from"]; cards: RevealedCardNotice[] }>();
  for (const { card, ownerId, from } of candidates) {
    if (already.has(card.instanceId)) continue;
    const destination = publicDestination(after, card.instanceId);
    if (!destination) continue;
    const key = `${ownerId}:${from}`;
    const group = groups.get(key) ?? { ownerId, from, cards: [] };
    group.cards.push({ instanceId: card.instanceId, cardId: card.cardId, destination });
    groups.set(key, group);
  }
  if (groups.size === 0) return after;
  const sourceCardId = sourceCardIdOf(before, action);
  let next = after;
  for (const { ownerId, from, cards } of groups.values()) {
    next = recordReveal(next, {
      playerId: before.pendingEffectChoice?.playerId ?? action.playerId,
      ownerId,
      ...(sourceCardId ? { sourceCardId } : {}),
      effectLabel: effectLabelOf(after, sourceCardId),
      from,
      cards,
      faceDown: true,
    });
  }
  return next;
}
