/**
 * 「※これはラッシュするとき、可能ならホールド状態で置く。」（RK-245 仮面ライダーキバ・RK-321 仮面ライダーサガ）のユニットが、どのカードの効果で
 * エリアに出てもホールド状態になるか（エリアに出たユニットはラッシュされたユニット。R-RUSH-01。効果のラッシュでも atwiki/page-876 Q2）。
 * 全ユニットにこの文を足して、ユニットを場に出す・置き換える文を持つカード全部の効果を進める。
 * 2027-01-02: リリース状態のユニットとモーフ等で置き換えたときと、RK-313 仮面ライダーキバDGBKF の※・XG3-069【カメンライド】等で出したときに、
 * リリース状態で出ていた。置き換え方ごとの確認は battleEntryInPlaceAllCards.test.ts。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState, PlayerId } from "../types/game";
import { runAllWays } from "./allTriggers";
import type { ChoicePolicy, Probe } from "./effectBoard";
import { withMarkers } from "./effectRushWatch";

const PIDS: PlayerId[] = ["player1", "player2"];
export const HELD_TEXT = "※これはラッシュするとき、可能ならホールド状態で置く。";
const field = (s: GameState, p: PlayerId) => [...s.players[p].rush, ...s.players[p].battle];
const isUnit = (s: GameState, cardId: string) => s.definitions[cardId]?.type === "unit";

const cache = new WeakMap<object, GameState["definitions"]>();
const withHeldText = (s: GameState): GameState => {
  let defs = cache.get(s.definitions);
  if (!defs) {
    defs = Object.fromEntries(Object.entries(s.definitions).map(([id, d]) => [id, d.type === "unit" ? { ...d, text: `${d.text ?? ""}\n${HELD_TEXT}` } : d]));
    cache.set(s.definitions, defs);
  }
  return { ...s, definitions: defs };
};

/** ホールド状態で置くユニットが、リリース状態で場に出たもの。 */
export function enteredReleased(card: CardDefinition, policy: ChoicePolicy, seen: { entered: number }): string[] {
  const bad = new Set<string>();
  runAllWays(card, policy, (s, ...rest) => withHeldText(withMarkers("battle")(s, ...rest)), (way): Probe => ({
    afterAction: (before, after) => {
      for (const p of PIDS) {
        const was = new Set(field(before, p).map((c) => c.instanceId));
        for (const c of field(after, p)) {
          if (was.has(c.instanceId) || !isUnit(after, c.cardId)) continue;
          seen.entered += 1;
          if (!c.commandHeld) bad.add(`${way}: ${c.cardId}`);
        }
      }
    },
  }));
  return [...bad];
}
