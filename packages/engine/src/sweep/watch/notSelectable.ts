/** 「選ばれない」敵軍のカードが効果の選択に入らないかの見張り（notSelectableAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import { getLegalActions } from "../../core/legalActions";
import type { CardInstance, GameState } from "../../types/game";
import { mk, type Probe, type Tweak } from "../effectBoard";

const P = (id: string, tag: string, extra: Partial<CardInstance> = {}) => mk(id, { instanceId: `${id}~P${tag}`, ...extra });

export const NOT_SELECTABLE_BOARDS: Record<string, Tweak> = {
  field: (s) => {
    const p2 = s.players.player2;
    return {
      ...s,
      players: {
        ...s.players,
        player2: {
          ...p2,
          battle: [P("RK-057", "b"), P("XG3-066", "b"), P("XG5-051", "b"), ...p2.battle],
          rush: [P("RK-057", "r"), ...p2.rush],
          command: p2.command.length < 5 ? [...p2.command, P("XG3-066", "c", { commandHeld: true })] : p2.command,
        },
      },
    };
  },
  breaker: (s) => {
    const p2 = s.players.player2;
    return { ...s, players: { ...s.players, player2: { ...p2, battle: [P("XG6-035", "b"), ...p2.battle], rush: [P("XG6-035", "r"), ...p2.rush] } } };
  },
  shown: (s) => {
    const p2 = s.players.player2;
    return {
      ...s,
      players: {
        ...s.players,
        player2: {
          ...p2,
          power: [P("XG3-066", "p", { faceDown: false }), P("RK-057", "p", { faceDown: false }), ...p2.power],
          discard: [P("XG3-066", "d"), P("XG5-051", "d"), ...p2.discard],
        },
      },
    };
  },
};

/**
 * 敵軍のユニットを「選んで」いない効果（「すべて」「好きな順に並べ替える」。候補は出す順・並べる順）。
 * rules/pendingChoices.ts の NOT_CHOOSING_EFFECT_IDS と同じ。
 */
const NOT_CHOOSING: Record<string, string> = {
  "RK-087": "敵軍ラッシュエリアにあるすべてのSユニットをバトルエリアに出す・好きな順に並べ替える",
  "RS-049": "敵軍ラッシュエリアにあるすべてのSユニットをバトルエリアに出す（出す順番を選ぶ）",
  // 「アタックするとき、バトルの前にバトル相手のユニットを…」。相手はアタックで決まっている（sweep/battleOpponentAllCards）
  "XG2-032": "【ジャイロワッパー】バトル相手をパワーゾーンに送る",
  "XG2-056": "【強化クリムゾンスマッシュ】バトル相手をコマンドゾーンに置く",
  "XG3-091": "【パルセイバー】バトル相手のBPを-2000する",
  "XG3-093": "【ソニックプレッシャー】バトル相手をホールドする",
  "XG4-033": "【フリージングダガー】バトル相手をパワーゾーンに送る",
  "XG4-074": "【ライドルスティック】バトル相手をコマンドゾーンに送る",
  "RS-284": "敵軍コマンドゾーンにあるSユニットのカードをすべてラッシュエリアに出す",
  "RS-397": "敵軍バトルエリアのユニットを好きな順に並び変える",
};
/** ブレイカー持ちの効果（ブレイカーは「ブレイカーを持たない」敵軍ユニットの効果だけを防ぐ。R-KW-BREAKER-01）。 */
const onField = (s: GameState, id: string) =>
  (["player1", "player2"] as const).some((p) => [...s.players[p].rush, ...s.players[p].battle].some((c) => c.instanceId === id));
const BREAKER_SOURCES = new Set(["XG7-023", "SX-007"]);

/** そのカードの効果の選択に、選ばれないカードが入っていたら hits に書く。 */
export function notSelectableProbe(board: string, hits: Set<string>, d: { id: string; name: string; type: string }, where: string): Probe {
  return {
    see: (s: GameState) => {
      if (NOT_CHOOSING[d.id]) return;
      if (board === "breaker" && (d.type === "operation" || BREAKER_SOURCES.has(d.id))) return;
      const c = s.pendingEffectChoice;
      for (const a of getLegalActions(s)) {
        if (/^(battle|attack|strike)/.test(a.type)) continue;
        // 持ち主が選ぶ（「相手は自分自身の…を選び」）のを防ぐのはブレイカーだけ
        if (a.playerId !== "player1" && board !== "breaker") continue;
        for (const id of JSON.stringify(a).match(/"[A-Z0-9]+-\d+~P[a-z]"/g) ?? []) {
          // 効果で手札に戻ったあと（RS-565 の「手札から1枚選び」等）は場のカードではない
          if (board === "breaker" && !onField(s, id.slice(1, -1))) continue;
          hits.add(`${d.id} ${d.name} (${where}, ${c?.effectId}) ${a.playerId} ${id}`);
        }
      }
    },
  };
}
