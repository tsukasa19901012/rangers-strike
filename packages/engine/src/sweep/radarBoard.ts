/** RS-124 超電子レーダーと「ラッシュしたとき」が重なる盤面（superRadarChoiceAllCards・rushInterceptAllCards）。 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../types/game";
import { allUnitCards, buildRushBoard, plainOperations, plainUnits } from "./rushBoard";

/** ラッシュしたときの効果が働くように、相手の場・捨札などを足した盤面。オモテ向きのパワーは3枚以上。 */
export function radarBoard(unit: CardDefinition, radarOwner: "player1" | "player2" | "none"): GameState {
  const s = buildRushBoard(unit, { commands: "unit", extraPower: 3 });
  let n = 0;
  const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}@${n++}`, cardId, ...extra });
  const units = (from: number, count: number) => Array.from({ length: count }, (_, i) => mk(plainUnits[(from + i) % plainUnits.length]!.id));
  const large = allUnitCards.find((d) => d.size === "L" && !d.text)?.id ?? allUnitCards.find((d) => d.size === "L")!.id;
  const { player1: p1, player2: p2 } = s.players;
  const player1 = {
    ...p1,
    power: [...p1.power, ...Array.from({ length: Math.max(0, 4 - p1.power.length) }, (_, i) => mk(plainUnits[i + 5]!.id, { faceDown: false })), mk(plainOperations[1]!.id, { faceDown: true })],
    discard: [...p1.discard, ...units(11, 6), mk(plainOperations[2]!.id)],
    operation: [...p1.operation, ...(radarOwner === "player1" ? [mk("RS-124")] : [])],
  };
  const player2 = {
    ...p2,
    rush: units(20, 1),
    battle: [...p2.battle, ...units(22, 2), mk(large)],
    command: units(25, 2).map((c) => ({ ...c, commandHeld: false })),
    power: units(28, 2).map((c) => ({ ...c, faceDown: false })),
    discard: units(31, 3),
    operation: radarOwner === "player2" ? [mk("RS-124")] : [],
  };
  return { ...s, players: { player1, player2 } };
}
