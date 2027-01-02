/**
 * 敵軍ユニットが続けてラッシュされる間に、自軍ユニットがそのたびにモーフする場合の全カード確認（R-REPL-04・R-TIME-04・R-TIME-08）。
 *
 * 2027-01-02 報告（?s=9LdbWAQ4）: RS-284 ホワイトスワン【スワンウィング】で出した敵軍ユニット1体ごとにキバをモーフしても、キバに対する
 * 「出たとき」の効果の選択が開かなかった。モーフで出るユニット全部（※モーフを持つことにする）で、次を見る。
 *
 * 1. 途中で止まらない・断られない。1体のモーフの効果がすべて終わるまで、次のモーフの選択は開かない。
 * 2. 「自軍ユニットがバトルエリアに出たとき」の効果（RS-504 獣人メレ【臨獣カメレオン拳】）が、モーフのたびに1回だけ発動する（0回でも2回でもない）。
 * 3. 置き換えたときの効果（RS-385【特殊消化弾】）の選択が、モーフのたびに1回だけ、ほかの効果より先に開く。
 * 4. 敵軍ユニットが1体だけのときは、ホワイトスワンの効果の途中でも、途中でないときと同じ選択が同じ順に開く。
 */
import { describe, expect, it } from "vitest";
import { inst } from "../cardSpec/RS1-001-023.helpers";
import { POLICIES, allUnits, asked, openings, prompting, runPlain, runSwan, swanBoard, type Run } from "./morphDuringEntryBoard";

const TIMEOUT = 120_000;
const breathe = () => new Promise((done) => setTimeout(done, 0));
const MELE = "RS-504";
const HOVER = "RS-385";

const mele = () => ({ rush: [inst("RS-504", "mele")] });
const hover = () => ({ rush: [inst("RS-385", "hover")] });

/** 敵軍ユニットをラッシュさせ・出し、その中でもう1度モーフするカード（入れ子になるのが正しい）。RS-194 は、まだ出ていない敵軍コマンドのカードを出す。 */
const NESTED = new Set(["RK-276", "RS-194"]);
/** 「自軍ユニットがバトルエリアに出たとき」の対象にならないユニット（獣人メレ自身）。 */
const NOT_FOR_MELE = new Set(["RS-504"]);
/**
 * まだ敵軍コマンドゾーンに残っているカードを、モーフで出たときの自分の効果で先に出すカード（RS-284【スワンウィング】・RS-121【遺跡発掘】）。
 * そのラッシュへのモーフは、前のモーフの効果の途中に入るのが正しい。
 */
const RUSHES_THE_REST = new Set(["RS-284", "RS-121"]);
/** ホワイトスワンがバトルエリアに出られなくなるカード。 */
const SWAN_CANNOT_ENTER = ["RK-140", "RK-334"];

/**
 * 次のモーフの選択が開いたときに、前のモーフの効果がまだ残っている回。【スワンウィング】でこれから出すカードが敵軍コマンドゾーンに残っているのは、
 * 1体ずつ出すため（R-RUSH-23）なので数えない（reacting は、出したユニットへの反応を処理している間）。
 */
const overlaps = (r: Run) =>
  r.swaps.slice(1).filter(([step]) => {
    const s = step!.before;
    return (s.effectEnteredBattleQueue?.length ?? 0) > 0 || s.deferredMorphContinuation != null || prompting({ ...s, pendingEffectChoice: undefined, pendingMorph: undefined, ...(s.pendingEffectRush?.reacting ? { pendingEffectRush: undefined } : {}) });
  }).length;

/** 獣人メレが、その回のモーフの効果で場を離れたときは数えない。 */
const meleStays = (r: Run, i: number) => r.swaps[i]!.at(-1)!.after.players.player1.rush.some((c) => c.instanceId === "RS-504:mele");

export function describeMorphDuringEntry(part: number, parts: number): void {
  const mine = allUnits.filter((_, i) => i % parts === part);

  describe(`敵軍ユニットが続けてラッシュされる間のモーフ（${part + 1}/${parts}）`, () => {
    it("モーフのたびに、出たときの効果が1回ずつ、前のモーフから順に解決される", async () => {
      const problems: string[] = [];
      let swaps = 0;
      for (const u of mine) {
        await breathe();
        for (const policy of POLICIES) {
          const at = `${u.id} ${u.name}［${policy}］`;
          const r = runSwan(swanBoard(u, 3, mele()), policy);
          if (r.error && !SWAN_CANNOT_ENTER.includes(u.id)) problems.push(`${at}: ${r.error}`);
          if (NESTED.has(u.id) || NOT_FOR_MELE.has(u.id)) continue;
          if (overlaps(r) && !RUSHES_THE_REST.has(u.id)) problems.push(`${at}: 前のモーフの効果が残っている`);
          r.swaps.forEach((steps, i) => {
            swaps += 1;
            const times = openings(steps, MELE);
            if (times > 1 || (times === 0 && meleStays(r, i))) problems.push(`${at}: ${i + 1}回目のモーフで【臨獣カメレオン拳】が${times}回`);
          });
        }
      }
      expect(problems).toEqual([]);
      expect(swaps).toBeGreaterThan(mine.length * 4);
    }, TIMEOUT);

    it("置き換えたときの【特殊消化弾】は、モーフのたびに1回だけ、最初に開く", async () => {
      const problems: string[] = [];
      let opened = 0;
      for (const u of mine) {
        await breathe();
        if (NESTED.has(u.id) || u.id === HOVER) continue;
        runSwan(swanBoard(u, 3, hover()), "decline").swaps.forEach((steps, i) => {
          const order = asked(steps);
          const mine = order.filter((x) => x.startsWith(`${HOVER}:`));
          const { rush, command } = steps[0]!.before.players.player1;
          const into = steps[0]!.action;
          // 前のモーフの効果で、グリーンホバーが場を離れた・置き換え先のコマンドがリリースされた（RS-145 など）ときは開かない。
          const opens =
            rush.some((c) => c.instanceId === `${HOVER}:hover`) && command.some((c) => c.commandHeld && "instanceId" in into && c.instanceId === into.instanceId);
          if (opens) opened += 1;
          if (opens ? mine.length !== 1 || mine[0] !== order[0] : mine.length > 0) problems.push(`${u.id} ${u.name} ${i + 1}回目: ${order.join(",")}`);
        });
      }
      expect(problems).toEqual([]);
      expect(opened).toBeGreaterThan(mine.length * 2);
    }, TIMEOUT);

    it("敵軍ユニットが1体のときは、効果の途中でなくラッシュされたときと同じ選択が同じ順に開く", async () => {
      const problems: string[] = [];
      for (const u of mine) {
        await breathe();
        for (const policy of POLICIES) {
          const during = runSwan(swanBoard(u, 1, mele()), policy);
          const first = during.swaps[0]?.[0]?.before.players.player1;
          if (!first) continue;
          // ホワイトスワンが出たときに獣人メレの効果で使ったコマンドも、そろえて比べる。
          // モーフの前にパワーゾーンから捨札にしたカード（RK-053 など）は、比べる側ではまだパワーゾーンにあるので除く。
          const board = swanBoard(u, 1, mele());
          const inPower = new Set(board.players.player1.power.map((c) => c.instanceId));
          const plain = runPlain(board, policy, { command: first.command, discard: first.discard.filter((c) => !inPower.has(c.instanceId)) });
          const [a, b] = [during, plain].map((r) => r.swaps.map(asked).flat().join(","));
          if (a !== b) problems.push(`${u.id} ${u.name}［${policy}］: ${a} / ${b}`);
        }
      }
      expect(problems).toEqual([]);
    }, TIMEOUT);
  });
}
