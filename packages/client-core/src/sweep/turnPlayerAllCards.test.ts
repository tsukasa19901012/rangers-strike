// ターンの帯（「CPUのターン」「あなたのターン」）と上の表示が、同じターンの途中で相手に変わらない。
// 2026-12-25 報告: XG6-010 グレートタイタン【タイタンノバ】で、相手がウラ返すパワーを選ぶ間だけ「あなたのターンは終わりました」→
// 「CPUのターンは終わりました」と出ていた。ダメージの文面を持つ全部のカードを全部のきっかけで進め、受ける側のオモテ向きのパワーが
// 点数より多い盤面（ウラ返すカードを選ぶ窓が開く）で見る。
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions, type GameAction, type GameState, type PlayerId } from "@rangers-strike/engine";
import { allCards, runAllWays } from "../../../engine/src/sweep/allTriggers";
import { mk, type Tweak } from "../../../engine/src/sweep/effectBoard";
import { MULTI_PICK_BOARDS } from "../../../engine/src/testing/multiPickBoards";
import { damageWindowProblems } from "../../../engine/src/testing/damageWindow";
import { knownTurnOwner, turnKeeperProblems } from "../../../engine/src/testing/turnKeeper";
import { TURN_CUT_IN_FRAMES, TurnCutIn } from "../app/turnCutIn";
import { HUMAN } from "../engineApi";
import { topBarText, turnPlayer } from "../view/gui";

const LABELS = { player1: "あなた", player2: "CPU" };
const POWER = ["RS-048", "RS-059", "RS-164", "RS-099", "RS-073", "RS-112"];
const foeFacedUp: Tweak = (s) => ({
  ...s,
  players: { ...s.players, player2: { ...s.players.player2, power: POWER.map((id) => mk(id, { faceDown: false })) } },
});

describe("相手がウラ返すパワーを選ぶ間も、ターンの表示は変わらない", () => {
  it.each([1, 2])("XG6-010 グレートタイタン【タイタンノバ】で%i枚捨札にしても、ターンの帯は出ない", (picks) => {
    let s: GameState = MULTI_PICK_BOARDS.find((b) => b.id === "XG6-010")!.state();
    const cut = new TurnCutIn();
    const bands: string[] = [];
    const show = () => {
      for (let i = 0; i < TURN_CUT_IN_FRAMES * 2; i++) if (cut.frame(s, LABELS, false) && cut.view()!.frame === 0) bands.push(cut.view()!.title);
    };
    let picked = 0;
    let windows = 0;
    const next = (legal: GameAction[]) =>
      legal.find((a) => a.type === "move_to_battle") ??
      (picked < picks ? legal.find((a) => a.type === "resolve_effect_choice") : undefined) ??
      legal.find((a) => a.type === "confirm_effect_choice" || a.type === "resolve_damage_payment");
    show();
    for (let step = 0; step < 12; step++) {
      const a = next(getLegalActions(s));
      if (!a) break;
      if (a.type === "resolve_effect_choice") picked += 1;
      const r = applyAction(s, a);
      if (!r.ok) throw new Error(r.error);
      s = r.state!;
      if (s.pendingDamagePayment) {
        windows += 1;
        expect(s.activePlayer, "選ぶのは相手").toBe("player2");
      }
      expect(topBarText(s, LABELS)).toBe("ターン5 あなたのターン");
      show();
    }
    expect(windows, "相手がウラ返すパワーを選ぶ窓").toBe(picks);
    expect(s.players.player2.damage).toBe(picks);
    expect(s.activePlayer).toBe(HUMAN);
    expect(bands).toEqual(["あなたのターン"]);
  });

  it("ダメージを与える・受ける文面を持つ全部のカードで、窓が開いている間もターンのプレイヤーを答える", () => {
    const cards = allCards.filter((d) => /ダメージ(を|が)?(与え|受け)/.test((d.text ?? "").normalize("NFKC")));
    const problems = new Set<string>();
    const opened = new Set<string>();
    const owners = new WeakMap<GameState, PlayerId>();
    for (const card of cards) {
      for (const policy of ["first", "last"] as const) {
        for (const tweak of [undefined, foeFacedUp]) {
          runAllWays(card, policy, tweak, (way) => ({
            afterAction: (before, after, action) => {
              if (after.winner || after.turn !== before.turn || before.phase === "end" || after.phase === "end") return;
              const at = `${card.id} ${card.name}［${way}］${action.type}`;
              for (const p of turnKeeperProblems(before, after)) problems.add(`${at}: ${p}`);
              // バトルエリアに出たあとの窓から始まる盤面では、出した側がターンの持ち主。
              const owner = owners.get(before) ?? knownTurnOwner(before) ?? before.pendingBattle?.phasePlayerId ?? before.pendingBattleEntry?.phasePlayerId;
              if (!owner) return;
              owners.set(after, owner);
              const shown = (s: GameState) => {
                if (s.pendingDamagePayment) opened.add(card.id);
                if (turnPlayer(s) !== owner) problems.add(`${at}: ${owner} のターンなのに、画面は ${turnPlayer(s)} のターン`);
              };
              shown(after);
              // 盤面のパワーが足りずに窓が開かなかったダメージも、受ける側にパワーを足してもう一度見る。
              for (const p of damageWindowProblems(before, action, after, shown)) problems.add(`${at}: ${p}`);
            },
          }));
        }
      }
    }
    expect(opened.size, "ウラ返すパワーを選ぶ窓が開いたカード").toBeGreaterThanOrEqual(15);
    expect([...problems]).toEqual([]);
  }, 300_000);
});
