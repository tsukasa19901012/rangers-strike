/** 「ユニットでなくなるとき…その場に留まる」効果を、どの離れ方でも選べるかの見張り（stayOnLeaveAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import { filthyAirActive } from "../../rules/legend1/otherLinesNamedEffects";
import type { CardInstance, GameState } from "../../types/game";
import { mk, type Probe, type Tweak } from "../effectBoard";

const faceDown = (tag: string, n = 4): CardInstance[] => Array.from({ length: n }, (_, i) => ({ instanceId: `TST-OP~FD${tag}${i}`, cardId: "TST-OP", faceDown: true }));
const fieldIds = (base: string) => [`${base}~Sb`, `${base}~Sr`];

function withP2(s: GameState, f: (p: GameState["players"]["player2"]) => Partial<GameState["players"]["player2"]>): GameState {
  return { ...s, players: { ...s.players, player2: { ...s.players.player2, ...f(s.players.player2) } } };
}

/** 敵軍に置く「ユニットでなくなるとき…その場に留まる」カードの盤面。canStay はその時点で留まる効果を使える状態か。 */
export type StayBoard = { name: string; ids: string[]; tweak: Tweak; canStay: (s: GameState, card: CardInstance) => boolean };

export const STAY_BOARDS: StayBoard[] = [
  {
    // SK-004 クウガUF【凄まじき戦士】（重ねたウラ向きのカードを1枚捨札にして留める。強制）・XG2-042 ディケイドCF の※（オモテ向きの「仮面ライダー」のパワーを1枚捨札）
    name: "クウガUF・ディケイドCF",
    ids: [...fieldIds("SK-004"), ...fieldIds("XG2-042")],
    tweak: (s) =>
      withP2(s, (p2) => ({
        battle: [mk("SK-004", { instanceId: "SK-004~Sb", stackedCards: faceDown("b") }), mk("XG2-042", { instanceId: "XG2-042~Sb" }), ...p2.battle],
        rush: [mk("SK-004", { instanceId: "SK-004~Sr", stackedCards: faceDown("r") }), mk("XG2-042", { instanceId: "XG2-042~Sr" }), ...p2.rush],
        power: [...p2.power, ...["k1", "k2"].map((t) => mk("XG1-077", { instanceId: `XG1-077~S${t}`, faceDown: false }))],
      })),
    canStay: (s, card) => {
      if (card.cardId === "SK-004") return (card.stackedCards ?? []).some((c) => c.faceDown);
      if (filthyAirActive(s)) return false;
      return s.players.player2.power.some((c) => !c.faceDown && c.cardId === "XG1-077");
    },
  },
  {
    // XG6-031 ジョーカーアンデッドの※（自軍捨札を3枚除外）
    name: "ジョーカーアンデッド",
    ids: fieldIds("XG6-031"),
    tweak: (s) =>
      withP2(s, (p2) => ({
        battle: [mk("XG6-031", { instanceId: "XG6-031~Sb" }), ...p2.battle],
        rush: [mk("XG6-031", { instanceId: "XG6-031~Sr" }), ...p2.rush],
        discard: [...p2.discard, ...Array.from({ length: 6 }, (_, i) => mk("TST-OP", { instanceId: `TST-OP~JD${i}` }))],
      })),
    canStay: (s) => s.players.player2.discard.length >= 3,
  },
  {
    // RS-437 白熱する実況（常駐）: L ユニットは下に重ねたウラ向きのカードを1枚捨札にすれば留まる
    name: "白熱する実況",
    ids: fieldIds("RS-330"),
    tweak: (s) =>
      withP2(s, (p2) => ({
        battle: [mk("RS-330", { instanceId: "RS-330~Sb", stackedCards: faceDown("lb", 2) }), ...p2.battle],
        rush: [mk("RS-330", { instanceId: "RS-330~Sr", stackedCards: faceDown("lr", 2) }), ...p2.rush],
        operation: [...p2.operation, mk("RS-437", { instanceId: "RS-437~SR" })],
      })),
    canStay: (s, card) => s.players.player2.operation.some((c) => c.cardId === "RS-437") && (card.stackedCards ?? []).some((c) => c.faceDown),
  },
];

function fieldCard(s: GameState, id: string): CardInstance | undefined {
  const p = s.players.player2;
  return [...p.battle, ...p.rush].find((c) => c.instanceId === id);
}

/** 留まる効果を使えない理由がある（理由を書いて足す）。 */
const ALLOWED: Record<string, string> = {};
/** ユニット自身の※の「留まる」だけを使えなくする効果（常駐の「白熱する実況」では留まれる）。 */
const UNNAMED_TEXT_OFF: Record<string, string> = { "XG5-058": "選ばれたユニットが持つ効果名を持たないテキストは無効になり、発動もできない" };
/** 効果名を持つテキスト（SK-004【凄まじき戦士】）を使えなくする効果。 */
const NAMED_TEXT_OFF: Record<string, string> = { "RS-497": "【変身の妨害】DA を持たない「男」「女」の S ユニットの効果名を持つテキストは無効になる" };

export type StayTally = { stays: number; hits: string[] };

/** 留まる効果を選べるときは必ず選び、留まれる状態のまま場を離れたら hits に書く。 */
export function stayProbe(d: { id: string; name: string }, where: string, board: StayBoard, tally: StayTally): Probe {
  return {
    react: (s, actions) => {
      const c = s.pendingEffectChoice;
      if (!c || c.playerId !== "player2") return undefined;
      const source = c.sourceInstanceId ?? "";
      if (!board.ids.includes(source) && source !== "RS-437~SR") return undefined;
      const take = actions.find((a) => !/^skip_|^pass_|decline/.test(a.type));
      if (take) tally.stays += 1;
      return take;
    },
    afterAction: (before, after) => {
      for (const id of board.ids) {
        const was = fieldCard(before, id);
        if (!was || fieldCard(after, id)) continue;
        if (UNNAMED_TEXT_OFF[d.id] && board.name !== "白熱する実況") continue;
        if (NAMED_TEXT_OFF[d.id] && was.cardId === "SK-004") continue;
        if (board.canStay(before, was) && !ALLOWED[d.id]) tally.hits.push(`${d.id} ${d.name} (${where}) ${id} が留まる効果を選べずに場を離れた`);
      }
    },
  };
}
