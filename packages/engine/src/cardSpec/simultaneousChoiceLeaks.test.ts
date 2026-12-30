/**
 * 別のカードの選択が同じときに開くと、選ぶ窓が消えていた・処理が飛んでいたカード（2026-12-30 の全カードの横展開で見つけたもの）。
 *
 * きっかけは 2026-12-29 の報告（デモスト × RS-124 超電子レーダー）。全カードの見張りは sweep/simultaneousChoicesRest.*.test.ts。
 * ここは見つけたカードごとに、選択がすべて開くこと、答え終わったら対戦が次へ進むこと（止まらないこと）を固定する。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { allCards, runAllWays, type Way } from "../sweep/allTriggers";
import { mk, type Tweak } from "../sweep/effectBoard";
import { plainUnits } from "../sweep/rushBoard";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";

const DECLINE = /^skip_|^pass_|decline/;
const card = (id: string) => allCards.find((d) => d.id === id)!;
type Zone = "rush" | "battle" | "operation" | "hand" | "discard";
type Put = [id: string, owner: PlayerId, zone: Zone];

const put = (...cards: Put[]): Tweak => (s) =>
  cards.reduce<GameState>((st, [id, owner, zone]) => {
    const p = st.players[owner];
    return { ...st, players: { ...st.players, [owner]: { ...p, [zone]: [...p[zone], mk(id)] } } };
  }, s);

/** id のカードを way で使い、開いた選択を順に返す。answer が "use" なら発動し、"decline" なら（できるものは）見送る。最後は操作待ちが残らない。 */
function play(id: string, way: Way, tweak: Tweak, answer: "use" | "decline"): { choices: string[]; end: GameState; start: GameState } {
  const choices: string[] = [];
  let end: GameState | undefined;
  let start: GameState | undefined;
  const runs = runAllWays(
    card(id),
    "first",
    tweak,
    () => ({
      pick: (s: GameState, actions: GameAction[]) => {
        const c = s.pendingEffectChoice;
        if (!c) return undefined;
        const key = `${c.sourceCardId}::${c.effectId}`;
        if (choices.at(-1) !== key) choices.push(key);
        return answer === "decline" ? actions.find((a) => DECLINE.test(a.type)) : actions.find((a) => !DECLINE.test(a.type));
      },
      afterAction: (before, after) => {
        start ??= before;
        end = after;
      },
    }),
    new Set([way]),
  );
  for (const r of runs) expect(r.outcome.kind, `${id} ${way}`).not.toBe("error");
  return { choices, end: end!, start: start! };
}

/** 選択の後、番の人に合法手が残り、手番が次へ進むこと（固まらない）。 */
function goesOn(s: GameState): void {
  let cur = s;
  const turn = cur.turn;
  for (let i = 0; i < 60 && !cur.winner && cur.turn === turn; i += 1) {
    const actor = getActionPlayerId(cur);
    const acts = getLegalActions(cur).filter((a) => a.playerId === actor);
    expect(acts.length, `${cur.phase} で手が無い`).toBeGreaterThan(0);
    const next = acts.find((a) => a.type === "end_phase") ?? acts.find((a) => DECLINE.test(a.type)) ?? acts[0]!;
    const r = applyAction(cur, next);
    expect(r.ok, `${next.type}: ${r.error}`).toBe(true);
    cur = r.state!;
  }
  expect(cur.winner !== undefined || cur.turn !== turn, "ターンが進まない").toBe(true);
}

const before = (choices: string[], first: string, second: string) => {
  const [a, b] = [choices.findIndex((k) => k.startsWith(first)), choices.findIndex((k) => k.startsWith(second))];
  expect(a, `${first} が開かない: ${choices.join(" → ")}`).toBeGreaterThanOrEqual(0);
  expect(b, `${second} が開かない: ${choices.join(" → ")}`).toBeGreaterThanOrEqual(0);
  expect(a, choices.join(" → ")).toBeLessThan(b);
};

describe("「撃破したとき」の選択は、撃破されたことで発動するほかのカードの選択と重なっても開く（R-TIME-01: 撃破した側が先）", () => {
  const destroyers: Array<[string, string]> = [
    ["RS-126", "【レッドビュート】"],
    ["PR-007", "アカレンジャー【レッドビュート】"],
    ["RS-178", "【サガスナイパー】"],
    ["RS-211", "【稲妻超力トンファ】"],
    ["RS-422", "【大頑頑拳】"],
    ["PR-018", "ゲキトージャ【大頑頑拳】"],
  ];
  const others: Array<[Put, string]> = [
    [["XG2-029", "player1", "rush"], "【災魔ツリー】"],
    [["RK-081", "player1", "operation"], "ゲゲル"],
    [["XG6-001", "player2", "operation"], "火の山、吠える"],
    [["RK-303", "player2", "hand"], "【擬態の解除】"],
  ];
  for (const [id, name] of destroyers)
    for (const [other, otherName] of others)
      for (const answer of ["use", "decline"] as const)
        it(`${id} ${name} × ${other[0]} ${otherName}（${answer === "use" ? "発動する" : "見送る"}）`, () => {
          const { choices, end } = play(id, "attack", put(other), answer);
          before(choices, `${id}::`, `${other[0]}::`);
          goesOn(end);
        });

  it("RK-081 ゲゲルは、相手の RK-003 カイゾーグの選択が先に開いていても重ねるかを聞く", () => {
    const { choices, end } = play("RS-211", "attack", put(["RK-003", "player2", "operation"], ["RK-081", "player1", "operation"]), "decline");
    before(choices, "RK-003::", "RK-081::");
    goesOn(end);
  });
});

describe("相打ちで「その場に留める」効果を見送ったら、2体とも場を離れる（R-BTL-02）", () => {
  const PLAIN = plainUnits.find((d) => d.bp === 1000)!.id;
  const stays: Put[] = [
    ["XG7-012", "player2", "battle"], // 【荒ぶるダイノガッツ】
    ["XG2-079", "player2", "battle"], // 【タイムベント】
    // RS-317【超シールド進化】は DA のユニットが対象で、sweep/destroyInTieAllCards.test.ts で見ている。
  ];
  for (const stay of stays)
    it(`${stay[0]} を見送る`, () => {
      const { choices, end, start } = play(PLAIN, "attack", put(stay), "decline");
      expect(choices.some((k) => k.startsWith(`${stay[0]}::`)), choices.join(" → ")).toBe(true);
      expect(end.log.some((l) => /\|battle\|.*:1000vs1000/.test(String(l)))).toBe(true);
      const attacker = start.players.player1.battle.at(-1)!;
      expect(end.players.player1.battle.map((c) => c.instanceId)).not.toContain(attacker.instanceId);
      expect(end.players.player1.discard.map((c) => c.instanceId)).toContain(attacker.instanceId);
      goesOn(end);
    });

  it("XG7-012 を見送ると、撃破された RS-678 シンケンイエローの【ランドスライサー】も聞く", () => {
    const { choices, end } = play("RS-678", "attack", put(["XG7-012", "player2", "battle"]), "decline");
    before(choices, "XG7-012::", "RS-678::");
    goesOn(end);
  });
});

describe("「ラッシュされたとき」の選択が相手側で先に開いていても、次の「ラッシュされたとき」を聞く", () => {
  const ONE = plainUnits.find((d) => String((d as { powerCost?: unknown }).powerCost) === "1")!.id;
  const DA3000 = plainUnits.find((d) => d.category === "DA" && (d.bp ?? 9999) <= 3000)!.id;
  for (const answer of ["use", "decline"] as const) {
    it(`RK-053【ガタックバルカン】→ RK-220【アンデッドを従える者】（${answer}）`, () => {
      const { choices, end } = play("RK-219", "rush", put(["RK-220", "player1", "rush"], [ONE, "player2", "battle"], ["RK-053", "player2", "battle"]), answer);
      before(choices, "RK-053::", "RK-220::");
      goesOn(end);
    });
    it(`RK-053【ガタックバルカン】→ RK-236【ネガタロス軍団（仮）結成の野望】（${answer}）`, () => {
      const { choices, end } = play("RK-110", "rush", put(["RK-236", "player2", "rush"], [DA3000, "player2", "hand"], ["RK-053", "player2", "battle"]), answer);
      before(choices, "RK-053::", "RK-236::");
      goesOn(end);
    });
  }
});

describe("SR-006 シュリケンジャーFM【分身魔球】", () => {
  it("山札全体から探す XG4-004【ワンパーの壺】には割り込まない（山札の上をオモテにする効果ではない）", () => {
    const { choices, end } = play("XG4-004", "rush", put(["SR-006", "player1", "rush"]), "use");
    expect(choices.some((k) => k.endsWith("::wanpa_pot"))).toBe(true);
    expect(choices.some((k) => k.startsWith("SR-006::"))).toBe(false);
    goesOn(end);
  });
});

describe("ターンの終わりとスタートフェイズ", () => {
  for (const answer of ["use", "decline"] as const) {
    it(`RS-371【マスキーリボン】の後半は、RS-288【ドラゴンハーレー】の選択のあとでも相手に聞く（${answer}）`, () => {
      const { choices, end } = play("RS-371", "end", put(["RS-288", "player1", "rush"]), answer);
      before(choices, "RS-288::", "RS-371::");
      goesOn(end);
    });
    it(`SR-007【プラズマ衝撃波】は、XG3-009【戦いの記録】と同じスタートフェイズでも選べる（${answer}）`, () => {
      const { choices, end } = play("SR-007", "end", put(["XG3-009", "player2", "rush"]), answer);
      expect(choices.some((k) => k.startsWith("SR-007::")), choices.join(" → ")).toBe(true);
      expect(choices.some((k) => k.startsWith("XG3-009::")), choices.join(" → ")).toBe(true);
      goesOn(end);
    });
  }
});
