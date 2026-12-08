// 「SP1以上」の判定がいまの SP（分数 SP・※タクス・各カードの「SP1」になる効果）を見ているかの回帰テスト
// （2026-12-08 ユーザー報告「サソードで SP1/2 のカリスを選べない」の横展開）。
import { describe, expect, it } from "vitest";
import { fullPlayableCatalog } from "@rangers-strike/cards";
import { createTestState, inst } from "../testing/fixtures";
import { unitQualifiesForFocusedBreakthrough } from "./namedUnitEffects";
import { karakuriLionChainHoldCount } from "./legend2/fieldEffects";
import { fieldUnitSpBlank } from "./legend3/fieldEffects";
import type { GameState } from "../types/game";

const defs = Object.fromEntries(fullPlayableCatalog.cards.map((c) => [c.id, c]));

function withEnemyBattle(battle: ReturnType<typeof inst>[], extra: Partial<GameState> = {}): GameState {
  const state = createTestState({ phase: "battle", definitions: { ...createTestState().definitions, ...defs } });
  return { ...state, ...extra, players: { ...state.players, player2: { ...state.players.player2, battle } } };
}

/** XG5-091【ブラストエンド】で「SP1」を得た（第2弾以降の効果。legend2 の SP 計算には入らない）。 */
function blastEndFlag(state: GameState, instanceId: string): Partial<GameState> {
  return { xg5: { ...state.xg5, flags: [{ kind: "xg5-091", playerId: "player2", target: instanceId, turn: state.turn }] } } as Partial<GameState>;
}

describe("「SP1以上」の判定はいまの SP", () => {
  it("RS-065【一点突破】: 2番目に並ぶ SP1/2（RK-127）は対象、1番目は対象外", () => {
    const s = withEnemyBattle([inst("RK-104", "f"), inst("RK-127", "ch")]);
    expect(unitQualifiesForFocusedBreakthrough(s, "player2", s.players.player2.battle[1]!)).toBe(true);
    const s1 = withEnemyBattle([inst("RK-127", "ch"), inst("RK-104", "f")]);
    expect(unitQualifiesForFocusedBreakthrough(s1, "player2", s1.players.player2.battle[0]!)).toBe(false);
  });

  it("RS-065【一点突破】: XG5-091【ブラストエンド】で「SP1」になった SP 空欄のユニットも対象", () => {
    const base = withEnemyBattle([inst("RK-104", "u")]);
    const s = { ...base, ...blastEndFlag(base, "RK-104:u") } as GameState;
    const unit = s.players.player2.battle[0]!;
    expect(unit.instanceId).toBe("RK-104:u");
    expect(unitQualifiesForFocusedBreakthrough(s, "player2", unit)).toBe(true);
    expect(unitQualifiesForFocusedBreakthrough(base, "player2", unit)).toBe(false);
  });

  it("RS-097【カラクリ忍法・連獅子】: 「SP1」になった SP 空欄のユニットはコマンドを1つホールドしなければバトルエリアに出られない", () => {
    const lion = { ...inst("RS-097", "lion"), activatedNcEffects: ["karakuri_lion_chain"] };
    const base = createTestState({ phase: "battle", definitions: { ...createTestState().definitions, ...defs } });
    const unit = inst("RK-104", "u");
    const state: GameState = {
      ...base,
      ...blastEndFlag(base, unit.instanceId),
      players: {
        player1: { ...base.players.player1, battle: [lion] },
        player2: { ...base.players.player2, rush: [unit] },
      },
    } as GameState;
    expect(karakuriLionChainHoldCount(state, "player2", unit)).toBe(1);
    const plain = { ...state, xg5: base.xg5 } as GameState;
    expect(karakuriLionChainHoldCount(plain, "player2", unit)).toBe(0);
  });
});

// atwiki/page-104「空欄…テキスト上ＳＰ「０」である事を指すため、タクスやモモタロスなどでＳＰを得ている間はＳＰ空欄の対象ではなくなる」。
describe("「SPが空欄」はいま SP を得ていないユニット", () => {
  it("カードの SP が空欄で SP を得ていなければ空欄", () => {
    const s = withEnemyBattle([inst("RK-104", "u")]);
    expect(fieldUnitSpBlank(s, "player2", s.players.player2.battle[0]!)).toBe(true);
  });

  it("※タクスで「SP1」を得ている間は空欄ではない（並びが崩れれば空欄）", () => {
    const s = withEnemyBattle([inst("RK-104", "f"), inst("RS-458", "tx"), inst("PR-023", "n")]);
    expect(fieldUnitSpBlank(s, "player2", s.players.player2.battle[2]!)).toBe(false);
    const broken = withEnemyBattle([inst("RS-458", "tx"), inst("PR-023", "n"), inst("RK-104", "f")]);
    expect(fieldUnitSpBlank(broken, "player2", broken.players.player2.battle[1]!)).toBe(true);
  });

  it("効果で「SP1」になっている間は空欄ではない（XG5-091【ブラストエンド】）", () => {
    const base = withEnemyBattle([inst("RK-104", "u")]);
    const s = { ...base, ...blastEndFlag(base, "RK-104:u") } as GameState;
    expect(fieldUnitSpBlank(s, "player2", s.players.player2.battle[0]!)).toBe(false);
  });

  it("分数 SP・「！」は SP 欄に記載があるので、並びに関係なく空欄ではない", () => {
    const s = withEnemyBattle([inst("RK-127", "ch"), inst("RS-370", "bang")]);
    expect(fieldUnitSpBlank(s, "player2", s.players.player2.battle[0]!)).toBe(false);
    expect(fieldUnitSpBlank(s, "player2", s.players.player2.battle[1]!)).toBe(false);
  });
});
