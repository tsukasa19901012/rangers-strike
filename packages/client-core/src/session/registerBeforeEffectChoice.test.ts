/**
 * 2026-12-14 報告「仮面ライダーBLACK（XG3）に同値の BP でアタックした時、BLACK だけ一方的に除去される。
 * レジスト持ちで同値の BP でアタックした時はレジスト発揮の画面が出ず、BLACK だけ除去される」の回帰。
 * BLACK の※（敵軍ターン中に撃破されて捨札になったとき）の選択と、アタックしたユニットのレジストが同時に開く。
 * エンジンはレジストを先に聞くが、手番の判定（isCpuTurn）が効果の選択を先に見ていたため CPU の番になり、
 * CPU が人のレジストを選んで（使って）いた。人の画面にはレジストが出ず、アタックしたユニットは残って BLACK だけ除去されて見えた。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "@rangers-strike/engine";
import { GameSession } from "./session";
import { testEngine } from "../testing/engine";
import { attack, deckCards, inst, st, sUnit, zoneOf } from "../../../engine/src/cardSpec/XG3-043-062.helpers";

const BP3000 = sUnit("SPEC-BP3000", { bp: 3000 });
const RES3000 = sUnit("SPEC-RES3000", { bp: 3000, text: "※レジスト" });

function newSession(board: GameState) {
  let now = 0;
  const session = new GameSession({
    engine: testEngine,
    humanDeck: "abarenoh",
    cpuDeck: "dekaranger",
    seed: 7,
    cpuLevel: 5,
    clock: () => (now += 2),
    memory: { sample: () => ({ bytes: 1, kind: "estimate", label: "x" }) },
  });
  session.loadState(board);
  return session;
}

/** 人（player1）のターン。人の attacker で CPU の BLACK をアタックしたところ。 */
function humanAttacksBlack(attacker: string) {
  const [aid, asuf] = attacker.split(":") as [string, string];
  const s = st({ activePlayer: "player1", player1: { battle: [inst(aid, asuf)], deck: deckCards(5) }, player2: { battle: [inst("XG3-046", "b")], deck: deckCards(5, "e") } }, [BP3000, RES3000]);
  return newSession(attack(s, attacker, "XG3-046:b", "player1"));
}

/** CPU（player2）のターン。CPU の attacker で人の BLACK をアタックしたところ。 */
function cpuAttacksBlack(attacker: string) {
  const [aid, asuf] = attacker.split(":") as [string, string];
  const s = st({ activePlayer: "player2", player1: { battle: [inst("XG3-046", "b")], deck: deckCards(5) }, player2: { battle: [inst(aid, asuf)], deck: deckCards(5, "e") } }, [BP3000, RES3000]);
  return newSession(attack(s, attacker, "XG3-046:b", "player2"));
}

const humanTypes = (session: GameSession) => session.humanOptions().map((o) => o.action.type).sort();
const pick = (session: GameSession, type: string) => {
  const i = session.humanOptions().findIndex((o) => o.action.type === type);
  expect(i, type).toBeGreaterThanOrEqual(0);
  expect(session.chooseHuman(i).ok).toBe(true);
};

describe("レジストと同時に開いた効果の選択（XG3-046 仮面ライダーBLACK・同値の BP）", () => {
  it("レジストのないユニットでアタック: 両方撃破され、CPU が BLACK の※を選ぶ", () => {
    const session = humanAttacksBlack("SPEC-BP3000:a");
    expect(zoneOf(session.state, "player1", "SPEC-BP3000:a")).toBe("discard");
    expect(zoneOf(session.state, "player2", "XG3-046:b")).toBe("discard");
    expect(session.turnOwner()).toBe("cpu");
    expect(session.cpuStep().ok).toBe(true);
    expect(session.state.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(session.state, "player1", "SPEC-BP3000:a")).toBe("discard");
  });

  it("人のレジスト持ちでアタック: 人にレジストの選択が出る（CPU が代わりに選ばない）。レジストしなければ両方捨札", () => {
    const session = humanAttacksBlack("SPEC-RES3000:a");
    expect(session.turnOwner()).toBe("human");
    expect(humanTypes(session)).toEqual(["pass_register", "use_register"]);
    pick(session, "pass_register");
    expect(zoneOf(session.state, "player1", "SPEC-RES3000:a")).toBe("discard");
    // 次に CPU が BLACK の※を選ぶ。
    expect(session.turnOwner()).toBe("cpu");
    expect(session.cpuStep().ok).toBe(true);
    expect(zoneOf(session.state, "player1", "SPEC-RES3000:a")).toBe("discard");
  });

  it("人のレジスト持ちでアタック: レジストすればアタックしたユニットはホールド状態で残る", () => {
    const session = humanAttacksBlack("SPEC-RES3000:a");
    pick(session, "use_register");
    expect(session.state.players.player1.battle.find((c) => c.instanceId === "SPEC-RES3000:a")?.registerHeld).toBe(true);
    expect(session.turnOwner()).toBe("cpu");
  });

  it("CPU のレジスト持ちが人の BLACK をアタック: CPU がレジストを選んでから、人に BLACK の※の選択が出る", () => {
    const session = cpuAttacksBlack("SPEC-RES3000:a");
    expect(session.state.pendingRegister?.ownerPlayerId).toBe("player2");
    expect(session.turnOwner()).toBe("cpu");
    expect(humanTypes(session)).toEqual([]);
    const r = session.cpuStep();
    expect(r.ok).toBe(true);
    expect(session.state.pendingRegister).toBeUndefined();
    expect(session.state.pendingEffectChoice?.playerId).toBe("player1");
    expect(session.turnOwner()).toBe("human");
  });
});
