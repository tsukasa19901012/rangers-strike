/**
 * 全カードの「これが撃破されて捨札になったとき」「自分がターンを終えるとき」「これがアタックするとき」を、実際にエンジンで動かして
 * 確かめる（2026-12-11 ユーザー要望「未実装の調査は実際に全カード動かして試して」。盤面と進め方は triggerBoard.ts）。
 *
 * - 撃破: 自軍バトルエリアのカードを相手の効果で撃破する（「自軍ターン中」とあれば自軍ターン、それ以外は敵軍ターン）。
 * - ターン終了: ナンバーコンビネーションが成立する順番でバトルエリアに出して（「ラッシュエリアにある間」等はラッシュエリアに置いて）、ターンを終える。
 * - アタック: ナンバーコンビネーションが成立する順番で出して、出たときのアタックで敵軍ユニットにアタックする。
 * 文面に「名前」で出てくるカードは、自軍捨札と手札に 1 枚ずつ置く（「自軍捨札に「X」があれば」等）。
 *
 * 見ること: 止まらない・合法手が断られない・例外が出ない（全部）。撃破とターン終了は、そのカードの選択が出るか、ログに
 * そのカードの効果の行が残るか、効果の無いユニットに置きかえた盤面と結果（カードの置き場所・ダメージ）が違うこと
 * （条件を満たさない等で何も起きないカードは下の一覧）。同じ効果が 2 回解決されない（撃破時の効果の行が 1 枚に 2 種類出ない）。
 * アタックの効果は BP の変化が多く結果を比べられないので、止まらないことと、文面に無いのに敵軍ユニットがコマンドゾーンに置かれないことを
 * 見る（BP はカード仕様テストの役目）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { allFieldCards, type ChoicePolicy, type DriveResult } from "./effectBoard";
import { all, real } from "./rushBoard";
import { checkAttack, checkDestroyed, checkTurnEnd, destroyTurn, movementSignature, relogged } from "./triggerBoard";

const DESTROY = /(?<!ユニットは、)これが撃破されて捨札にな(った|る)(とき|時)/;
const TURN_END = /自分がターンを終えるとき/;
const ATTACK = /(これ|このユニット)(が|は)([^。、]*(に|で))?アタックする(とき|時)/;
const text = (c: CardDefinition) => (c.text ?? "").normalize("NFKC");

/** この盤面では何も起きない（条件を満たさない・別の効果の後半等）「撃破されて捨札になったとき」。 */
const QUIET_DESTROY: Record<string, string> = {
  "RK-044": "自軍捨札に「ライオトルーパー」が 10 枚以上あるときだけ",
  "RK-110": "自軍コマンドゾーンに空きがあるときだけ（盤面は 5 枚）",
  "RK-138": "相手の捨札・自軍捨札に特徴「女」のユニットカードがあるときだけ",
  "RK-165": "自軍パワーゾーンにダメージのカードがあるときだけ",
  "RS-332": "合体に必要なユニットのカードが自軍捨札にあるときだけ（名前は文面に「」で書かれていない）",
  "RS-427": "自軍捨札に「ゲキイエロー」があるときだけ（盤面の「ゲキイエロー」は別名のカード）",
  "RS-428": "自軍捨札に「ゲキブルー」があるときだけ（同上）",
  "RS-426": "手札の「スーパーゲキレッド」か捨札の「ゲキレッド」があるときだけ（同上）",
  "RS-485": "特徴「忍者」を持つ自軍ユニットの数までドロー（盤面に 0 体）",
  "RS-502": "ほかのユニットに与える能力（これ自身の撃破時の効果ではない）",
  "XG4-070": "敵軍ターン中は捨札にならず山札に戻る（置きかえ）",
};

/** この盤面では何も起きない「自分がターンを終えるとき」。 */
const QUIET_TURN_END: Record<string, string> = {
  "RK-103": "自軍常駐置き場に「超変身」があるときだけ",
  "RK-258": "このターン特徴「女」の敵軍ユニットを撃破したときだけ",
  "RS-234": "これからコンビネーションした WB の M ユニットがあるときだけ",
  "RS-280": "並び順が本来のナンバーと違うときだけ（盤面は本来の順番で出す）",
  "RS-281": "特徴「女」のユニットが 1 体もないときだけ",
  "RS-282": "並び順が本来のナンバーと違うときだけ",
  "RS-283": "並び順が本来のナンバーと違うときだけ",
  "RS-284": "並び順が本来のナンバーと違うときだけ",
  "RS-326": "これの効果で出した L ユニットがあるときだけ（効果の後半）",
  "RS-372": "BP8000 以上のときだけ",
  "RS-398": "自軍バトルエリアに特徴「忍者」の S ユニットがあるときだけ",
  "RS-484": "手札にもう 1 枚「旋風神ハリアー」があるときだけ",
  "XG1-053": "BP6000 以上のときだけ",
  "XG4-075": "ホールド状態のときだけ",
  "XG4-098": "両隣に特徴「女」の自軍ユニットが並んでいるときだけ",
  "XP-026": "特徴「加速」を持つ自軍コマンドがあるときだけ",
  "XG2-042": "これの効果で出したユニットがあるときだけ（効果の後半。見送ると何も出ない）",
};

/** 盤面でバトルエリアに出せない（出す条件・ビークル等）「自分がターンを終えるとき」「アタックするとき」。 */
const CANNOT_ENTER: Record<string, string> = {
  "RK-095": "ライドされていないビークル",
  "RK-323": "ライドされていないビークル",
  "RS-289": "ダメージを受けた敵軍ターンの次の自軍ターンにしか出られない",
  "XG4-007": "ラッシュフェイズ中に自分のカードが捨札に置かれたターンにしか出られない",
  "XP-023": "ダメージを受けた敵軍ターンの次の自軍ターンにしか出られない",
  "RS-503": "盤面ではアタックの手が出ない（出たときの効果が先に開く）",
};

const vanilla = (u: CardDefinition) =>
  all.find((d) => real(d) && d.type === u.type && d.size === u.size && !(d.text ?? "").trim() && !d.rushAdditionalCondition) ??
  all.find((d) => real(d) && d.type === u.type && !(d.text ?? "").trim())!;

const fired = (o: DriveResult) => o.kind === "prompted" || o.kind === "logged" || o.kind === "no-target";

/** 効果のあるカードと、効果の無いユニットに置きかえた盤面で、結果が違うか。 */
function differs(u: CardDefinition, run: (c: CardDefinition) => DriveResult, o: DriveResult): boolean {
  const c = vanilla(u);
  const oc = relogged(run(c), c.id);
  return movementSignature(o, o.source!) !== movementSignature(oc, oc.source!);
}

/**
 * 1 枚の撃破時の効果で、結果（res=。カードが動いた等）のある行が 2 種類出た（同じ効果を 2 か所で解決した）。
 * 結果の無い行（文面のメモだけの行・選択を開いた行）は数えない。
 */
function doubled(u: CardDefinition, o: DriveResult): string[] | null {
  if (!o.state || !o.start) return null;
  const ids = o.state.log
    .slice(o.start.log.length)
    .filter((l) => l.includes(`|${u.id}|`) && /\|destroy_effect\|/.test(l) && /\|res=/.test(l))
    .map((l) => l.split("|")[4] ?? "");
  return ids.length > 1 ? ids : null;
}

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));
const POLICIES: ChoicePolicy[] = ["first", "decline"];

describe("全カードの撃破時・ターン終了時・アタック時の効果", () => {
  const destroy = allFieldCards.filter((c) => DESTROY.test(text(c)));
  const turnEnd = allFieldCards.filter((c) => TURN_END.test(text(c)));
  const attack = allFieldCards.filter((c) => ATTACK.test(text(c)));

  it("対象のカードを読めている", () => {
    expect(destroy.length).toBeGreaterThan(100);
    expect(turnEnd.length).toBeGreaterThan(40);
    expect(attack.length).toBeGreaterThan(25);
  });

  for (const policy of POLICIES) {
    it(`「これが撃破されて捨札になったとき」が止まらずに発動し、二重に解決されない（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of destroy) {
        await breathe();
        const run = (c: CardDefinition) => checkDestroyed(c, policy, destroyTurn(u));
        const o = relogged(run(u), u.id);
        if (QUIET_DESTROY[u.id] && o.kind !== "error") continue;
        if (o.kind === "error") {
          if (!QUIET_DESTROY[u.id]) bad.push(`${u.id} ${u.name}: ${o.why}`);
          continue;
        }
        const twice = doubled(u, o);
        if (twice) bad.push(`${u.id} ${u.name}: 二重に解決（${twice.join("・")}）`);
        if (!fired(o) && !differs(u, run, o)) bad.push(`${u.id} ${u.name}: 何も起きない`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`「自分がターンを終えるとき」が止まらずに発動する（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of turnEnd) {
        await breathe();
        const where = /ラッシュエリアにある間|ラッシュエリアにあれば/.test(text(u)) ? "rush" : "battle";
        const run = (c: CardDefinition) => checkTurnEnd(c, policy, where);
        const o = relogged(run(u), u.id);
        if (o.kind === "error") bad.push(`${u.id} ${u.name}: ${o.why}`);
        else if (o.kind === "not-offered") {
          if (!CANNOT_ENTER[u.id]) bad.push(`${u.id} ${u.name}: バトルエリアに出せない`);
        } else if (!fired(o) && !QUIET_TURN_END[u.id] && !differs(u, run, o)) bad.push(`${u.id} ${u.name}: 何も起きない`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`「これがアタックするとき」のユニットでアタックでき、止まらない（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of attack) {
        await breathe();
        const o = checkAttack(u, policy);
        if (o.kind === "error") bad.push(`${u.id} ${u.name}: ${o.why}`);
        else if (o.kind === "not-offered" && !CANNOT_ENTER[u.id]) bad.push(`${u.id} ${u.name}: アタックできない`);
        // 文面に「コマンドゾーン」が無いのに、敵軍ユニットがコマンドゾーンに置かれない（XG3-093 の「ホールドしてもよい」。2026-12-23 の報告）。
        else if (o.start && o.state && !/コマンドゾーン|持ち主のゾーン/.test(text(u))) {
          const field = new Set([...o.start.players.player2.battle, ...o.start.players.player2.rush].map((c) => c.instanceId));
          if (o.state.players.player2.command.some((c) => field.has(c.instanceId))) bad.push(`${u.id} ${u.name}: 敵軍ユニットがコマンドゾーンに置かれた`);
        }
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);
  }
});
