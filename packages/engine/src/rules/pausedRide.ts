/**
 * ※「ビークルとして扱う」（RK-280・RK-281・RM-020・RM-023・XG2-082）が無効になっている間の、そのカードにライドしているユニット。
 *
 * 効果名を持たないテキストが無効の間（SX-003 W・FJ、XG6-052 コーカサス【ハイパークロックアップ】。敵軍バトルエリアだけ）、ダークレイダー等は
 * ユニットに戻る。ライドされていたものは「オモテ向きで重ねられているカード」として扱う（利用者の判断 2026-12-23）:
 * アタックも選択もされず、乗っているユニットもライド中ではない。乗っているユニットが場を離れてもダークレイダー等は場に残る。
 * 無効が終わればビークルとライド中に戻る。
 *
 * ライドは CardInstance の mountedOnInstanceId で表し、「ライド中」を見る処理はどれもこれを読むので、無効の間は同じ値を
 * ridePausedOnInstanceId に移しておき、終わったら戻す。
 */
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { getDefinition } from "../core/catalog";
import { promoNegatesUnnamedText } from "./promo/promoHooks";

/** 重ねられているカード扱いになっているか（無効の間、ユニットが上に乗ったままのダークレイダー等）。 */
export function isUnderPausedRider(player: Pick<PlayerState, "battle" | "rush">, card: CardInstance): boolean {
  const on = (c: CardInstance) => c.ridePausedOnInstanceId === card.instanceId;
  return player.battle.some(on) || player.rush.some(on);
}

function without(card: CardInstance, field: "mountedOnInstanceId" | "ridePausedOnInstanceId"): CardInstance {
  const next = { ...card };
  delete next[field];
  return next;
}

/** 無効の始まりと終わりに合わせて、ライド中 ⇔ 重ねられているカード扱い を切り替える。 */
export function syncPausedRides(state: GameState): GameState {
  let next = state;
  for (const pid of ["player1", "player2"] as const) {
    const p = next.players[pid];
    if (!p.battle.some((c) => c.mountedOnInstanceId || c.ridePausedOnInstanceId) && !p.rush.some((c) => c.ridePausedOnInstanceId)) continue;
    const synced = syncPlayer(next, pid);
    if (synced !== p) next = { ...next, players: { ...next.players, [pid]: synced } };
  }
  return next;
}

function syncPlayer(state: GameState, pid: PlayerId): PlayerState {
  let p = state.players[pid];
  for (const zone of ["battle", "rush"] as const) {
    for (const rider of state.players[pid][zone]) {
      const id = rider.ridePausedOnInstanceId ?? rider.mountedOnInstanceId;
      if (!id) continue;
      const from = p.battle.some((c) => c.instanceId === id) ? "battle" : "rush";
      const under = p[from].find((c) => c.instanceId === id);
      // 重ねられているカードは、上のユニットと一緒に動く。
      if (rider.ridePausedOnInstanceId && under && from !== zone) {
        const at = p[zone].findIndex((c) => c.instanceId === rider.instanceId);
        p = { ...p, [from]: p[from].filter((c) => c !== under), [zone]: [...p[zone].slice(0, at), under, ...p[zone].slice(at)] };
      }
      const negated =
        zone === "battle" && !!under && getDefinition(state.definitions, under.cardId)?.type === "unit" &&
        promoNegatesUnnamedText({ ...state, players: { ...state.players, [pid]: p } }, pid, id);
      let now = rider;
      if (rider.ridePausedOnInstanceId) {
        if (!under || rider.mountedOnInstanceId) now = without(rider, "ridePausedOnInstanceId");
        else if (!negated) now = { ...without(rider, "ridePausedOnInstanceId"), mountedOnInstanceId: id };
      } else if (negated) now = { ...without(rider, "mountedOnInstanceId"), ridePausedOnInstanceId: id };
      if (now !== rider) p = { ...p, [zone]: p[zone].map((c) => (c.instanceId === rider.instanceId ? now : c)) };
    }
  }
  return p;
}
