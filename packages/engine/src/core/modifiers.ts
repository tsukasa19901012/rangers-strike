import type { CardInstance, PlayerState } from "../types/game";
import { clearTurnScopedModifiers } from "./scopedModifiers";

export function clearTurnModifiers(player: PlayerState): PlayerState {
  const clear = (cards: CardInstance[]) =>
    cards.map((card) => {
      if (
        card.bpModifier === undefined &&
        card.spModifier === undefined &&
        card.spOverride === undefined &&
        card.battleActed === undefined &&
        card.activatedNcEffects === undefined &&
        card.bpSetValue === undefined &&
        card.sizeOverride !== "S" &&
        card.xg7Turn === undefined
      ) {
        return card;
      }
      const next = { ...card };
      delete next.bpModifier;
      delete next.spModifier;
      delete next.spOverride;
      delete next.battleActed;
      delete next.activatedNcEffects;
      delete next.bpSetValue;
      // 「このターン」のサイズは RK-154【頭が高い！】の「Sユニットになる」だけ。L・M は場の状況で決まる継続効果（rules/sizeSync.ts・
      // rules/xg3/xg3bEffects.ts）で、ターンが変わっても続く。消すと、選んで決めた XG6-053 アークの L もターンごとに選び直しになる。
      if (next.sizeOverride === "S") delete next.sizeOverride;
      delete next.xg7Turn;
      return next;
    });

  const cleared = clearTurnScopedModifiers({
    ...player,
    hand: clear(player.hand),
    rush: clear(player.rush),
    battle: clear(player.battle),
  });
  delete cleared.sUnitsRecoveredFromDiscardThisTurn;
  return cleared;
}

export function findCardInPlayer(
  player: PlayerState,
  instanceId: string,
): { zone: keyof Pick<PlayerState, "hand" | "power" | "rush" | "battle" | "discard" | "operation">; index: number; card: CardInstance } | null {
  const zones: Array<keyof Pick<PlayerState, "hand" | "power" | "rush" | "battle" | "discard" | "operation">> = [
    "hand",
    "power",
    "rush",
    "battle",
    "discard",
    "operation",
  ];

  for (const zone of zones) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) {
      return { zone, index, card: player[zone][index]! };
    }
  }

  return null;
}

export function findOwnUnit(
  player: PlayerState,
  instanceId: string,
): { zone: "rush" | "battle"; index: number; card: CardInstance } | null {
  for (const zone of ["rush", "battle"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}
