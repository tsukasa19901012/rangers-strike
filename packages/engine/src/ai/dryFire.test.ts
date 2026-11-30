// CPU の空撃ち（山札から探すものが無いのに、代償を払って山札を見るだけで終わる手。ai/dryFire.ts）。
// ユーザー報告（2026-11-30）: XG3-068 仮面ライダーディケイド【この世界でやるべきこと】を、山札に FFR が無いのに手札を捨てて使っていた。
import { describe, expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { getLegalActions } from "../core/legalActions";
import { isDryFire } from "./dryFire";
import { pickCpuAction } from "./level1";
import { getCpuLevelConfig } from "./types";
import { deckCards, inst, powerCards, released, releasedCat, rushed, st, sUnit } from "../cardSpec/RK16-316-335.helpers";

const FFR = sUnit("SPEC-FFR", { category: "OT", bp: 1000, features: ["FFR"] });
const C1 = sUnit("SPEC-C1", { bp: 1000, powerCost: 1 });
const C4 = sUnit("SPEC-C4", { bp: 1000, powerCost: 4 });
const RYUKI = sUnit("SPEC-RYUKI", { name: "仮面ライダー龍騎", bp: 1000 });
const EXTRA = [FFR, C1, C4, RYUKI];

type P1 = Partial<GameState["players"]["player1"]>;
const rushPhase = (p1: P1 = {}) => st({ phase: "rush", player1: { deck: deckCards(5), ...p1 }, player2: { deck: deckCards(5, "e") } }, EXTRA);

const follow = (s: GameState) => pickCpuAction(s, "player1", { enableSearch: false, skipDryFire: false });
const activateDecade: GameAction = { type: "activate_field_unit_ability", playerId: "player1", unitInstanceId: "XG3-068:d" };
/** ラッシュエリアに XG3-068、手札に 1 枚（捨てる代償）、山札は deck。 */
const decade = (deck: GameState["players"]["player1"]["deck"], p1: P1 = {}) =>
  rushPhase({ rush: [inst("XG3-068", "d")], hand: [inst("TST-UNIT-0", "h")], deck, ...p1 });

describe("空撃ち（isDryFire）", () => {
  it("XG3-068: 山札に「FFR」が無いと、手札を捨てて山札を見るだけなので空撃ち", () => {
    const s = decade(deckCards(5));
    expect(getLegalActions(s)).toContainEqual(activateDecade);
    expect(isDryFire(s, "player1", activateDecade, follow)).toBe(true);
  });

  it("XG3-068: 山札に「FFR」があれば空撃ちではない", () => {
    const s = decade([inst("SPEC-FFR", "f"), ...deckCards(4)]);
    expect(isDryFire(s, "player1", activateDecade, follow)).toBe(false);
  });

  it("XG3-068: CPU は山札に「FFR」が無いと起動しない（あれば起動できる）", () => {
    for (const level of [1, 2, 3, 4] as const) {
      const options = getCpuLevelConfig(level);
      expect(pickCpuAction(decade(deckCards(5)), "player1", options)).not.toEqual(activateDecade);
    }
    // 空撃ちを外さない CPU（読みあり）は起動していた。「FFR」があれば今も起動する。
    expect(pickCpuAction(decade(deckCards(5)), "player1", { ...getCpuLevelConfig(3), skipDryFire: false })).toEqual(activateDecade);
    expect(pickCpuAction(decade([inst("SPEC-FFR", "f"), ...deckCards(4)]), "player1", getCpuLevelConfig(3))).toEqual(activateDecade);
  });

  it("捨札の枚数が効くカード（RS-447「自軍捨札の枚数が…」）がデッキにあれば、捨札を増やすこと自体が得なので空撃ちとしない", () => {
    const s = decade([inst("RS-447", "n"), ...deckCards(4)]);
    expect(isDryFire(s, "player1", activateDecade, follow)).toBe(false);
  });

  it("捨てるカードが、捨札にある間に働く効果を持つ（RM-019「これが自軍捨札にある間」）なら空撃ちとしない", () => {
    const s = decade(deckCards(5), { hand: [inst("RM-019", "h")] });
    expect(isDryFire(s, "player1", activateDecade, follow)).toBe(false);
  });

  it("捨てるカードを、デッキのカードが自軍捨札から使う（PK-012「自軍捨札から「仮面ライダー龍騎」を1体選び」）なら空撃ちとしない（他のカードを捨てるなら空撃ち）", () => {
    const withRyuki = decade(deckCards(5), { hand: [inst("SPEC-RYUKI", "h")], command: [inst("PK-012", "sv")] });
    expect(isDryFire(withRyuki, "player1", activateDecade, follow)).toBe(false);
    const other = decade(deckCards(5), { command: [inst("PK-012", "sv")] });
    expect(isDryFire(other, "player1", activateDecade, follow)).toBe(true);
  });

  it("RK-319: ラッシュしたときの「コマンドを捨札にしてもよい」は、山札に必要パワー 1・9・3 のカードが無いと見送る（あれば払う手を残す）", () => {
    const board = (deck: GameState["players"]["player1"]["deck"]) =>
      rushed(rushPhase({ hand: [inst("RK-319", "bm")], command: [...releasedCat("ET", 1), released("SPEC-C4", "cmd")], power: powerCards(4), deck }), "RK-319:bm");
    // TST-OP（テスト用の山札のカード）は必要パワー 1 なので、山札は必要パワー 4 のカードだけにする。
    const fours = [0, 1, 2, 3, 4].map((i) => inst("SPEC-C4", `d${i}`));
    const empty = board(fours);
    expect(empty.pendingEffectChoice?.sourceCardId).toBe("RK-319");
    const pay: GameAction = { type: "resolve_effect_choice", playerId: "player1", instanceId: "SPEC-C4:cmd" };
    expect(isDryFire(empty, "player1", pay, follow)).toBe(true);
    for (const level of [1, 2, 3] as const) {
      expect(pickCpuAction(empty, "player1", getCpuLevelConfig(level))).toEqual({ type: "skip_effect_choice", playerId: "player1" });
    }
    const found = board([inst("SPEC-C1", "d1"), ...fours.slice(1)]);
    expect(isDryFire(found, "player1", pay, follow)).toBe(false);
  });
});
