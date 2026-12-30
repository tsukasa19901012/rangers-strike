/**
 * 「自軍常駐置き場からカードを1枚選び…」の5枚（RS-417・RS-414・RS-418・RK-157・RK-184）を、それぞれのきっかけで選択が開いたところまで進める盤面。
 * sweep/residentPickAllCards・sweep/residentZoneAudit・client-core の画面とオンライン対戦のテストで使う。
 */
import { act, attack, attackUntilRegister, cardIn, deckCards, enter, inst, legal, returnAll, spOf, st, zoneOf } from "../cardSpec/XG1-041-060.helpers";
import type { CardInstance, GameState } from "../types/game";

export const LAW = "RS-256"; // 闇の戒律（離れるとき、重ねたカードはすべて捨札）
export const MIRROR_WORLD = "RK-016"; // ミラーワールド（離れるとき、重ねたカードはすべて手札）
export const UP = "RS-161:up";
export const DOWN = "RS-163:down";
export const SECOND = "RS-160:down2";

const card = (id: string): CardInstance => ({ instanceId: id, cardId: id.split(":")[0]! });
/** 常駐オペレーション cardId に、オモテ向き1枚とウラ向き2枚を重ねたもの。 */
export const stackedOn = (cardId: string, tag = ""): CardInstance => ({
  ...inst(cardId, `op${tag}`),
  stackedCards: [card(`${UP}${tag}`), { ...card(`${DOWN}${tag}`), faceDown: true }, { ...card(`${SECOND}${tag}`), faceDown: true }],
});

export type ResidentPickBoard = {
  /** player1 の常駐置き場に operation を置いて、そのカードの選択が開いたところまで進める。 */
  open: (operation: CardInstance[]) => GameState;
  to: "discard" | "hand";
  /** 選んだときの効果が行われたか。 */
  done?: (s: GameState) => boolean;
};

/** 敵軍（player2）のスタートフェイズに、敵軍 S ユニットを units 体戻す（player1 のラッシュエリアにサイクロプス cyclops 体）。 */
export const enemyReturns = (operation: CardInstance[], units: number, cyclops = 1): GameState =>
  returnAll(
    st({
      activePlayer: "player2",
      phase: "start",
      player1: { deck: deckCards(3), rush: Array.from({ length: cyclops }, (_, i) => inst("RS-417", `cy${i}`)), operation },
      player2: { battle: Array.from({ length: units }, (_, i) => inst("TST-UNIT-0", `e${i}`)), deck: deckCards(5, "e") },
    }),
    "player2",
  );

export const RESIDENT_PICK_BOARDS: Record<string, ResidentPickBoard> = {
  "RS-417": { open: (operation) => enemyReturns(operation, 1), to: "discard", done: (s) => zoneOf(s, "player2", "TST-UNIT-0:e0") === "discard" },
  "RS-414": {
    open: (operation) =>
      attack(
        st({
          activePlayer: "player2",
          player1: { deck: deckCards(3), battle: [inst("RS-414", "me")], operation },
          player2: { battle: [inst("TST-UNIT-7", "atk")], deck: deckCards(3, "e") },
        }),
        "TST-UNIT-7:atk",
        "RS-414:me",
        "player2",
      ),
    to: "discard",
    done: (s) => zoneOf(s, "player1", "RS-414:me") === "battle",
  },
  "RS-418": {
    open: (operation) =>
      enter(
        st({
          activePlayer: "player2",
          player1: { deck: deckCards(3), battle: [inst("RS-418", "me")], operation },
          player2: { battle: [inst("TST-UNIT-0", "e1")], rush: [inst("RS-341", "gb")], deck: deckCards(3, "e") },
        }),
        "RS-341:gb",
        "player2",
      ),
    to: "discard",
    done: (s) => spOf(s, "player2", "RS-341:gb") === 0,
  },
  "RK-157": {
    open: (operation) => returnAll(st({ phase: "start", player1: { deck: deckCards(3), battle: [inst("RK-157", "me")], operation }, player2: { deck: deckCards(3, "e") } })),
    to: "hand",
  },
  "RK-184": {
    open: (operation) => {
      const s = attackUntilRegister({ battle: [inst("RK-184", "me")], operation }, "RK-184:me");
      return act(s, legal(s).find((a) => a.type === "use_register" && a.playerId === "player1")!);
    },
    to: "discard",
    done: (s) => !cardIn(s, "player1", "RK-184:me")?.commandHeld,
  },
};
