/**
 * 相手のターンに自分のユニットの効果が働く場面で、どのユニットでもターンが相手に移らない（全ユニット）。
 *  - 相手のユニットをバトルエリアに出す効果 ×「出たとき」の文面を持つユニット
 *  - ストライクしたユニットを、ストライクされた側の RS-067 プラズマエネルギーで撃破する ×「撃破」「場を離れる」の文面を持つユニット
 *
 * 2026-12-24: RK-087 ゼクトマイザーで RS-115 ウルザード・RK-142 モモタロス等（「バトルエリアに出たとき」を持つ19枚）を出すと、ターンが
 * 相手に移り、自分のラッシュが終わって相手がバトルフェイズを始めていた（修正: core/helpers.ts keepTurnPlayer）。
 * 同じ日: RS-067 で RS-303 タイムファイヤー等を撃破し「かわりに捨札にしてもよい」を選ぶと、ターンがストライクされた側に移っていた
 * （修正: rules/operationCounters.ts tryDestroyStrikerForStrike）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { turnKeeperProblems } from "../testing/turnKeeper";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allCards, runAllWays, type Way } from "./allTriggers";
import { drive, mk, type Probe, type Tweak } from "./effectBoard";
import { placed } from "./triggerBoard";

const UNIT = "DROPPED";
/** 出す効果と、そのきっかけ。minEntered は「バトルエリアに出たとき」等の文面を持つユニットが、少なくとも何枚は出たか。 */
const DROPPERS: Array<{ id: string; ways: Way[]; minEntered: number }> = [
  { id: "RK-087", ways: ["op"], minEntered: 60 },
  { id: "RS-049", ways: ["nc"], minEntered: 60 },
  { id: "RS-358", ways: ["nc"], minEntered: 60 },
];

/** 敵軍の場を、ラッシュエリアのこのユニット1体だけにする。 */
const onlyThisUnit = (unit: CardDefinition): Tweak => (s) => ({
  ...s,
  players: { ...s.players, player2: { ...s.players.player2, battle: [], rush: [mk(unit.id, { instanceId: UNIT })] } },
});

describe("相手のユニットをバトルエリアに出しても、ターンは相手に移らない", () => {
  const targets = allCards.filter((d) => d.type === "unit" && d.size === "S" && /出たとき|出る|出た時|バトルエリアに/.test((d.text ?? "").normalize("NFKC")));
  for (const { id, ways, minEntered } of DROPPERS) {
    it(`${id} × 出たときの文面を持つ全部の S ユニット`, async () => {
      const dropper = allCards.find((d) => d.id === id)!;
      const problems = new Set<string>();
      let entered = 0;
      for (const unit of targets) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          let seen = false;
          const probe = (): Probe => ({
            // 相手の「出たとき」の選択は、見送らずに行う。
            react: (s, actions) => (s.pendingEffectChoice?.sourceInstanceId === UNIT ? actions.find((a) => !/^skip_|^pass_|decline/.test(a.type)) : undefined),
            afterAction: (before, after, action) => {
              if (after.players.player2.battle.some((c) => c.instanceId === UNIT)) seen = true;
              for (const p of turnKeeperProblems(before, after)) problems.add(`${unit.id} ${unit.name} ${action.type}: ${p}`);
            },
          });
          for (const { outcome } of runAllWays(dropper, policy, onlyThisUnit(unit), probe, new Set(ways))) {
            if (outcome.kind === "error") problems.add(`${unit.id} ${unit.name}: ${outcome.why}`);
            else if (outcome.state && !outcome.state.winner && getActionPlayerId(outcome.state) !== "player1") problems.add(`${unit.id} ${unit.name}: 使った側の番に戻らない`);
          }
          if (seen && policy === "first") entered += 1;
        }
      }
      expect(entered).toBeGreaterThan(minEntered);
      expect([...problems]).toEqual([]);
    }, 600_000);
  }
});

describe("ストライクしたユニットを相手のプラズマエネルギーで撃破しても、ターンは相手に移らない", () => {
  const targets = allCards.filter((d) => d.type === "unit" && /撃破|離れ|なくなる|捨札になった/.test((d.text ?? "").normalize("NFKC")));
  it("撃破・場を離れるの文面を持つ全部のユニット", async () => {
    const problems = new Set<string>();
    let destroyed = 0;
    let chosen = 0;
    for (const unit of targets) {
      await yieldToEventLoop();
      for (const policy of ["first", "last"] as const) {
        // SP を持たないユニットもストライクできるようにする。
        const striker = { ...unit, sp: 1 } as CardDefinition;
        const { s, card } = placed(striker, "battle", "player1", "battle", (x) => ({
          ...x,
          definitions: { ...x.definitions, [unit.id]: striker },
          players: { ...x.players, player2: { ...x.players.player2, operation: [mk("RS-067", { instanceId: "PLASMA" })] } },
        }));
        const first = getLegalActions(s).find((a) => a.type === "strike" && a.instanceId === card.instanceId);
        if (!first) continue;
        let used = false;
        const outcome = drive(s, first, card, policy, undefined, {
          react: (_, actions) => actions.find((a) => a.type === "use_plasma_energy"),
          afterAction: (before, after, action) => {
            if (action.type === "use_plasma_energy") {
              used = true;
              if (after.pendingEffectChoice?.playerId === "player1") chosen += 1;
            }
            for (const p of turnKeeperProblems(before, after)) problems.add(`${unit.id} ${unit.name} ${action.type}: ${p}`);
          },
        });
        if (used) destroyed += 1;
        if (outcome.kind === "error") problems.add(`${unit.id} ${unit.name}: ${outcome.why}`);
        else if (outcome.state && !outcome.state.winner && getActionPlayerId(outcome.state) !== "player1") problems.add(`${unit.id} ${unit.name}: ストライクした側の番に戻らない`);
      }
    }
    expect(destroyed).toBeGreaterThan(400);
    expect(chosen, "撃破されたときの選択が一度も開いていない").toBeGreaterThan(5);
    expect([...problems]).toEqual([]);
  }, 600_000);
});
