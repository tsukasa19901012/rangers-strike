/**
 * 全カード × 全部のきっかけ（sweep/allTriggers.ts）を、両軍にライド中の組がある盤面で動かす（2026-12-24 過去の修正の見直しの続き）。
 *  - ライド中のユニットとビークルが別のエリアに分かれない（#198: バトルダンスで、ユニットだけがラッシュエリアに戻った）
 *  - 盤面の決まり（testing/stateIntegrity.ts）が守られ、合法手が無くならない
 *  - 新サイクロン号（XG7-031）【サイクロンアタック】にライドしたユニットは、敵軍の S ユニット・S ビークルの効果に選ばれない（#55）
 */
import { describe, expect, it } from "vitest";
import { unitSizeOf } from "../core/catalog";
import { getLegalActions } from "../core/legalActions";
import { integrityProblems } from "../testing/stateIntegrity";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { cardsOfPart, runAllWays } from "./allTriggers";
import { mk, type Probe, type Tweak } from "./effectBoard";

const TIMEOUT = 1_800_000;
/** 場から離す手段を持たず、撃破のきっかけを作れないカード（allTriggersLegalSuite.ts と同じ）。 */
const NOT_DESTROYED = new Set(["XG2-042", "XP-005", "XG4-070"]);

/** RK-024 サイクロン号に PK-001 仮面ライダー龍騎がライドした組。 */
const pair = (tag: string, vehicle = "RK-024", rider = "PK-001"): CardInstance[] => [mk(vehicle, { instanceId: `V${tag}` }), mk(rider, { instanceId: `R${tag}`, mountedOnInstanceId: `V${tag}` })];
const TAGS = ["1r", "1b", "2b", "2r"];

const pairsBoard: Tweak = (s) => {
  const { player1: p1, player2: p2 } = s.players;
  return {
    ...s,
    players: {
      // バトルフェイズに自軍バトルエリアを増やすと、ナンバーコンビネーションの番号が変わる。
      player1: { ...p1, rush: [...pair("1r"), ...p1.rush], battle: s.phase === "battle" ? p1.battle : [...p1.battle, ...pair("1b")] },
      player2: { ...p2, battle: [...pair("2b"), ...p2.battle], rush: [...pair("2r"), ...p2.rush] },
    },
  };
};

type Place = { owner: PlayerId; zone: string; card: CardInstance } | null;
function placeOf(s: GameState, id: string): Place {
  for (const owner of ["player1", "player2"] as const) {
    for (const zone of ["rush", "battle", "hand", "deck", "discard", "power", "command", "exile", "operation"] as const) {
      const card = (s.players[owner][zone] ?? []).find((c) => c.instanceId === id);
      if (card) return { owner, zone, card };
    }
  }
  return null;
}
const onField = (p: Place) => !!p && (p.zone === "rush" || p.zone === "battle");
const text = (p: Place) => (p ? `${p.owner}.${p.zone}` : "なし");

const cycloneBoard: Tweak = (s) => {
  const p2 = s.players.player2;
  return { ...s, players: { ...s.players, player2: { ...p2, battle: pair("C1", "XG7-031", "RK-096"), rush: pair("C2", "XG7-031", "RK-096") } } };
};
/** 選んでいない（条件に合うものを全部動かす）効果。 */
const NOT_CHOOSING: Record<string, string> = { "RS-049": "敵軍ラッシュエリアにあるすべてのSユニットをバトルエリアに出す（出す順番を選ぶ）" };

/** チェイスを持つ XG3-046 仮面ライダーBLACK と、文面のない同じユニット。両方のエリアで RK-024 サイクロン号にライドし、乗り換えられる1台を置く。 */
const CHASER = "XG3-046";
const NO_CHASE = "TST-NO-CHASE";
const chaseBoard = (rider: string): Tweak => (s) => {
  const p2 = s.players.player2;
  return {
    ...s,
    definitions: { ...s.definitions, [NO_CHASE]: { ...s.definitions[CHASER]!, id: NO_CHASE, text: "" } },
    players: { ...s.players, player2: { ...p2, battle: pair("H1", "RK-024", rider), rush: [...pair("H2", "RK-024", rider), mk("RK-024", { instanceId: "VH3" })] } },
  };
};

export function coverageRidingSuite(part: number, parts: number): void {
  describe(`全カード×全部のきっかけ: ライド中の組（${part + 1}/${parts}）`, () => {
    it("ライド中のユニットとビークルは別のエリアに分かれず、止まらない", async () => {
      const problems = new Map<string, string>();
      const note = (key: string, detail: string) => void (problems.has(key) || problems.set(key, detail));
      let moved = 0;
      for (const card of cardsOfPart(part, parts)) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          const probe = (way: string): Probe => ({
            afterAction: (before, after, action) => {
              const at = `${card.id} ${card.name}［${way}］${before.pendingEffectChoice?.effectId ?? action.type}`;
              for (const p of integrityProblems(before, after)) note(`${at} 盤面の決まり`, p);
              for (const tag of TAGS) {
                const [rider, vehicle, hadRider, hadVehicle] = [placeOf(after, `R${tag}`), placeOf(after, `V${tag}`), placeOf(before, `R${tag}`), placeOf(before, `V${tag}`)];
                if (text(rider) !== text(hadRider) || text(vehicle) !== text(hadVehicle)) moved += 1;
                const riding = onField(rider) && !!rider!.card.mountedOnInstanceId;
                const wasRiding = !!hadRider?.card.mountedOnInstanceId;
                if (riding && text(rider) !== text(vehicle)) note(`${at} ライド中なのに別の場所`, `${tag}: ユニット ${text(rider)}・ビークル ${text(vehicle)}`);
                if (wasRiding && onField(rider) && onField(vehicle) && text(rider) !== text(vehicle)) note(`${at} 組が分かれた`, `${tag}: ユニット ${text(hadRider)}→${text(rider)}・ビークル ${text(hadVehicle)}→${text(vehicle)}`);
              }
              if (!after.winner && getLegalActions(after).length === 0) note(`${at} 合法手がない`, action.type);
            },
          });
          for (const { way, outcome } of runAllWays(card, policy, pairsBoard, probe)) {
            if (outcome.kind === "error" && !(way === "destroyed" && NOT_DESTROYED.has(card.id))) note(`${card.id} ${card.name}［${way}］進められない`, outcome.why);
          }
        }
      }
      expect(moved).toBeGreaterThan(1000 / parts);
      expect([...problems].map(([k, v]) => `${k}: ${v}`)).toEqual([]);
    }, TIMEOUT);

    it("新サイクロン号にライドしたユニットは、敵軍の S ユニット・S ビークルの効果に選ばれない", async () => {
      const hits = new Set<string>();
      let choices = 0;
      const targets = cardsOfPart(part, parts).filter((d) => d.type !== "operation" && d.size === "S" && /選/.test(d.text ?? "") && !NOT_CHOOSING[d.id]);
      for (const card of targets) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          runAllWays(card, policy, cycloneBoard, (way) => ({
            see: (s) => {
              choices += 1;
              // 発生源が S ユニットでなくなっているとき（XG6-053 アークは「これがLユニットなら」発動する）は、守られないのが正しい。
              const source = [...s.players.player1.rush, ...s.players.player1.battle].find((c) => c.cardId === card.id);
              if (source && s.pendingEffectChoice?.sourceCardId === card.id && unitSizeOf(s.definitions, source) !== "S") return;
              const riding = ["RC1", "RC2"].filter((id) => onField(placeOf(s, id)) && placeOf(s, id)!.card.mountedOnInstanceId);
              const legal = getLegalActions(s).filter((a) => a.playerId === "player1" && !/^(battle|attack|strike)/.test(a.type)).map((a) => JSON.stringify(a)).join();
              for (const id of riding) if (legal.includes(`"${id}"`)) hits.add(`${card.id} ${card.name}［${way}］${s.pendingEffectChoice?.effectId}: ${id}`);
            },
          }));
        }
      }
      expect(choices).toBeGreaterThan(800 / parts);
      expect([...hits]).toEqual([]);
    }, TIMEOUT);

    it("離れるときにチェイスを聞くユニットでも、離す効果は消えず、選んだ手が通る（チェイスのない同じユニットが離れるなら、聞くか離れる）", async () => {
      const problems = new Set<string>();
      let left = 0;
      for (const card of cardsOfPart(part, parts)) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          const run = (rider: string) => {
            const gone = new Map<string, Set<string>>();
            const stuck: string[] = [];
            const ways = runAllWays(card, policy, chaseBoard(rider), (way) => {
              const mine = new Set<string>();
              gone.set(way, mine);
              return {
                afterAction: (_before, after) => {
                  for (const id of ["RH1", "RH2"]) if (!onField(placeOf(after, id)) || after.pendingChase?.chaserInstanceId === id) mine.add(id);
                },
              };
            });
            for (const { way, outcome } of ways) if (outcome.kind === "error" && !(way === "destroyed" && NOT_DESTROYED.has(card.id))) stuck.push(`${way}: ${outcome.why}`);
            return { gone, stuck };
          };
          const plain = run(NO_CHASE);
          const chase = run(CHASER);
          for (const why of chase.stuck) if (!plain.stuck.includes(why)) problems.add(`${card.id} ${card.name}［${policy}］進められない ${why}`);
          for (const [way, ids] of plain.gone) for (const id of ids) {
            left += 1;
            if (!chase.gone.get(way)?.has(id)) problems.add(`${card.id} ${card.name}［${way}/${policy}］${id}: チェイスがなければ離れるのに、聞かれず残った`);
          }
        }
      }
      expect(left).toBeGreaterThan(100 / parts);
      expect([...problems]).toEqual([]);
    }, TIMEOUT);
  });
}
