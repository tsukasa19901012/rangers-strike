/**
 * 効果でウラ向きのカード（ダメージになっているパワー）が捨札やオモテになったら、何のカードだったかを両プレイヤーに見せる
 * （rules/faceDownReveal.ts。2026-12-23 報告: XG7-060 ドデカブタックで捨札にしたダメージのカードが何だったのか分からない）。
 *
 * パワーゾーンのカードを動かす効果を持つ全カードを、両軍のパワーゾーンにウラ向きのオペレーション・ユニットを足した盤面で使い、手を1つ進めるたびに
 * 前後を比べる: ウラ向きだったパワーが見えるところに移ったら、その手の公開の記録（lastReveal）に、効果名とそのカードがあること。
 * 手札・山札に入ったカードは公開しないこと。捨札に置かれたカードにウラ向きの印が残らないこと。
 */
import { describe, expect, it } from "vitest";
import { revealNotices } from "../rules/revealNotice";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type ChoicePolicy, type Probe, type Tweak } from "./effectBoard";
import { checkAttack, checkDestroyed, checkNumberCombo, checkTurnEnd } from "./triggerBoard";

const PLAYERS: readonly PlayerId[] = ["player1", "player2"];
const PUBLIC = ["power", "discard", "command", "rush", "battle", "exile"] as const;
/** パワーゾーンのカードを動かす・オモテにする効果の本文（「パワーゾーンに置く」だけのものは除く）。 */
const MOVES_POWER = /(パワーゾーン|自軍パワー|敵軍パワー|自分自身のパワー|ウラ向きのパワー)(?!に)[^。]{0,60}(選|すべて|オモテ|捨札|手札|山札|戻|出)/;
const targets = [...allFieldCards, ...allOperations].filter((d) => MOVES_POWER.test((d.text ?? "").normalize("NFKC").replace(/必要パワー/g, "")));

/** この盤面でウラ向きのパワーが見えるようになるはずのカード（盤面の条件が合わないカードは、カード別スペックで確かめる）。 */
const REACHED = [
  "RK-165", "RM-016", "RS-085", "RS-200", "RS-412", "RS-416", "RS-493", "RS-496", "SR-005", "SX-001", "XG4-096", "XG7-060", "XP-003", "XP-010",
];
/** ウラ向きのまま手札・山札に入れるカード（相手に見せない）。 */
const PRIVATE = ["RS-088", "RS-599", "XG5-047"];

/** 両軍のパワーゾーンに、ウラ向きのカード（オペレーション・ユニット）を足す。front: オモテ向きのカードより前に置く。 */
const withDamage = (front: boolean): Tweak => (s) => {
  const add = (p: PlayerState): PlayerState => {
    const down = ["RK-022", "PR-006", "RS-004", "PR-005"].map((id) => mk(id, { faceDown: true }));
    const power = front ? [...down, ...p.power] : [...p.power, ...down];
    return { ...p, power, damage: power.filter((c) => c.faceDown).length };
  };
  return { ...s, players: { player1: add(s.players.player1), player2: add(s.players.player2) } };
};

type Seen = { shown: Set<string>; hidden: Set<string>; problems: string[] };

function probeFor(cardId: string, seen: Seen): Probe {
  return {
    afterAction: (before: GameState, after: GameState, action) => {
      const seq = before.lastReveal?.seq ?? 0;
      const notices = revealNotices(after).filter((n) => n.seq > seq);
      const revealed = new Map(notices.flatMap((n) => n.cards.map((c) => [c.instanceId, n] as const)));
      for (const side of PLAYERS) {
        for (const card of before.players[side].power) {
          if (!card.faceDown) continue;
          const now = PLAYERS.flatMap((o) => PUBLIC.flatMap((z) => ((after.players[o][z] ?? []) as CardInstance[]).map((c) => ({ c, z })))).find(({ c }) => c.instanceId === card.instanceId);
          if (now?.c.faceDown && now.z === "power") continue;
          if (now?.c.faceDown) seen.problems.push(`${cardId} ${action.type}: ${card.cardId} is face down in ${now.z}`);
          const notice = revealed.get(card.instanceId);
          if (now) {
            seen.shown.add(cardId);
            if (!notice) seen.problems.push(`${cardId} ${action.type}: ${card.cardId} went to ${now.z} unseen`);
            else if (!notice.effectLabel) seen.problems.push(`${cardId} ${action.type}: the notice names no effect`);
          } else {
            seen.hidden.add(cardId);
            if (notice) seen.problems.push(`${cardId} ${action.type}: ${card.cardId} went to a hidden zone but was shown`);
          }
        }
      }
    },
  };
}

const seen: Seen = { shown: new Set(), hidden: new Set(), problems: [] };

describe("ウラ向きのパワーが見えるようになったら公開する（全カード）", () => {
  // 1枚ずつ別のテストにする（まとめて1つにすると1分以上止まったままになり、vitest のワーカーが時間切れになる）。
  it.each(targets.map((d) => [d.id, d.name, d] as const))("%s %s", (_id, _name, d) => {
    const before = seen.problems.length;
    const probe = () => probeFor(d.id, seen);
    for (const policy of ["first", "last"] as ChoicePolicy[]) {
      for (const front of [true, false]) {
        const tweak = withDamage(front);
        if (d.type === "operation") {
          checkOperation(d, policy, undefined, tweak, probe());
          continue;
        }
        checkOnRush(d, policy, undefined, tweak, probe());
        checkEnterBattle(d, policy, undefined, tweak, probe());
        checkActivations(d, policy, tweak, probe);
        if (d.type !== "unit") continue;
        checkDestroyed(d, policy, undefined, tweak, probe());
        checkNumberCombo(d, policy, tweak, probe());
        checkAttack(d, policy, tweak, probe());
        for (const where of ["rush", "battle"] as const) checkTurnEnd(d, policy, where, tweak, probe());
      }
    }
    expect([...new Set(seen.problems.slice(before))]).toEqual([]);
  });

  it("確かめたいカードの効果が、この盤面で実際に動いている", () => {
    expect(REACHED.filter((id) => !seen.shown.has(id))).toEqual([]);
    expect(PRIVATE.filter((id) => !seen.hidden.has(id))).toEqual([]);
    expect(PRIVATE.filter((id) => seen.shown.has(id))).toEqual([]);
  });
});
