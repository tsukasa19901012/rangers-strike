/** XG6-060 タカカンが効果でコマンドゾーンに置かれたとき、「手札に加えてもよい」が開くかの見張り（takakanArrivalAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState, PlayerId } from "../../types/game";
import { mk, type DriveResult, type Probe, type Tweak } from "../effectBoard";

const TAKAKAN = "XG6-060";

export const placesIntoCommand = (c: CardDefinition) => /コマンドゾーンに[^。]{0,12}置/.test((c.text ?? "").normalize("NFKC"));

/**
 * 両軍の手札（使うカードの後ろ）・山札の上と下・捨札・パワーゾーン（オモテ向き）にタカカンを足す。
 * 盤面のコマンドゾーンは埋まっていることが多いので、置ける空きを作る（両軍とも先頭の4枚だけ残す）。
 */
export const withTakakan: Tweak = (s) => {
  const players = { ...s.players };
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = players[pid];
    players[pid] = {
      ...p,
      hand: [...p.hand.slice(0, 1), mk(TAKAKAN), ...p.hand.slice(1)],
      deck: [mk(TAKAKAN), ...p.deck, mk(TAKAKAN)],
      discard: [mk(TAKAKAN), ...p.discard],
      power: [...p.power, mk(TAKAKAN, { faceDown: false })],
      command: p.command.slice(0, 4),
    };
  }
  return { ...s, players };
};

export type TakakanWatch = Probe & { arrived: Map<string, PlayerId>; offered: Set<string> };
export const takakanWatch = (): TakakanWatch => {
  const w: TakakanWatch = {
    arrived: new Map(),
    offered: new Set(),
    afterAction: (before: GameState, after: GameState) => {
      for (const pid of ["player1", "player2"] as PlayerId[]) {
        const had = new Set(before.players[pid].command.map((c) => c.instanceId));
        for (const c of after.players[pid].command) {
          if (c.cardId === TAKAKAN && !had.has(c.instanceId)) w.arrived.set(c.instanceId, pid);
        }
      }
      const pending = after.pendingEffectChoice;
      if (pending?.effectId === "xg6060_to_hand" && pending.sourceInstanceId) {
        // 持ち主に、置かれたそのターンのうちに開くこと。
        if (w.arrived.get(pending.sourceInstanceId) === pending.playerId && after.turn === before.turn) w.offered.add(pending.sourceInstanceId);
      }
    },
  };
  return w;
};
/** タカカンが置かれたのに、確認が開かずに終わった（エラーで止まったものは effectsAllCards.test.ts の担当なので数えない）。 */
export const takakanMissed = (o: DriveResult, w: TakakanWatch) => o.kind !== "error" && [...w.arrived.keys()].some((id) => !w.offered.has(id));
