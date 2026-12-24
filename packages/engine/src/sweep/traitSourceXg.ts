/**
 * 全カードを、条件に合う特徴・カテゴリ・サイズ・BP を「印刷で持つ」カードと「効果で得た」カードで動かして比べる
 * （2026-12-23 全カード確認。盤面と進め方は traitSource.ts）。XG は1つの性質につき1ファイル（traitSourceXg.*.test.ts）、
 * XG 以外は枚数が多いので分けて（traitSourceRest.*.test.ts）npm run test:sim:cards で回す。
 *
 * カードごとのテストは条件に合うカードを印刷の値で用意していたので、処理が印刷の値だけを見ていても通っていた。
 * 違ってよいのは、文面が「本来の」値（印刷の値）を見ると書いているカードだけ。
 */
import { describe, expect, it } from "vitest";
import { all } from "./rushBoard";
import { compareTraitSource, mentions, type Trait } from "./traitSource";

/** 印刷の値を見るのが正しいカード。文面に「本来の」とある。 */
const PRINTED: Record<Trait, Record<string, string>> = {
  features: {
    "XG2-088": "本来の特徴に「メカ」または「警察」",
    "XG3-011": "本来の特徴に「獣」",
    "XG3-056": "本来の特徴に「猛士」",
    "XG4-011": "本来の特徴に「ギンガの光」",
    "RK-171": "本来の特徴に「ミラーライダー」",
    "RK-240": "本来の特徴に「イマジン」",
    "RK-331": "本来の特徴に「怪人」",
    "RS-603": "本来の特徴に「車両」",
    "SR-003": "自軍捨札の「恐竜」1枚につき。場で得た特徴は捨札に移るとなくなる",
  },
  category: {
    "XG3-011": "本来のカテゴリにDA",
    "RS-527": "本来のカテゴリにDA",
    "RM-040": "カテゴリか特徴が追加された敵軍ユニット",
  },
  size: {},
  bp: {
    "XG1-029": "本来のBPが8000以下",
    "XG2-053": "本来のBPを足した値になる",
    "XG2-056": "BPが本来のBPでない",
    "XG2-071": "本来のBPが8000以下",
    "XG3-084": "本来のBPが5000以下",
    "XG3-095": "本来のBPが8000以下",
    "XG4-054": "本来のBPが6000以下",
    "XG5-021": "本来のBPが8000以下",
    "XG5-026": "本来のBPが6000以下",
    "XG5-088": "そのバトルは本来のBPで行う",
    "PR-006": "カードに表記された本来のBPの合計が3000以下",
    "RS-106": "カードに表記された本来のBPの合計が3000以下",
    "RS-345": "本来のBPが3000以下",
    "XP-011": "本来のBPが3000以下",
    "RS-032": "敵軍ユニットのBPをカードに表記された本来の値としてバトルする",
    "RS-053": "敵軍ユニットのBPをカードに表記された本来の値としてバトルする",
    "RS-104": "敵軍ユニットのBPをカードに表記された本来の値としてバトルする",
    "RS-189": "敵軍ユニットのBPをカードに表記された本来の値としてバトルする",
    "RS-232": "敵軍ユニットのBPをカードに表記された本来の値としてバトルする",
    "RS-663": "本来のBPの合計が12000以下",
    "RK-091": "本来のBPをすべて「＋」した値になる",
    "RK-268": "すべてのバトルは本来のBPで行う",
    "RK-306": "本来のBPがこのユニットのBP以下",
    "RK-308": "本来のBPが3000以下",
    "RM-036": "BPが本来のBPでなかったなら",
  },
  spLeave: {
    "XG3-021": "選んだユニットの本来のSPが1以上だったなら",
    "RS-523": "本来のSPが1以上",
  },
  spMod: {
    "XG3-021": "選んだユニットの本来のSPが1以上だったなら",
    "RS-523": "本来のSPが1以上",
    "BK-015": "「SP1/2」になる。もとからの「SP+N」は、なったあとの値に足される",
  },
  twin: {},
};
const NAME: Record<Trait, string> = { features: "特徴", category: "カテゴリ", size: "サイズ", bp: "BP", spLeave: "SP（「SPNになる」）", spMod: "SP（「SP+N」）", twin: "同じカード2枚と中身の同じ別のカード2枚" };
const TIMEOUT = 60_000;
/** 1枚が数百ミリ秒かかるので、カードごとにイベントループへ返す（effectsAllCards.test.ts と同じ）。 */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

/** which: 見るカード。part: [何番目, 何個に分けたか]。 */
export function traitSourceSuite(trait: Trait, which: RegExp = /^XG/, part: [number, number] = [0, 1]): void {
  describe(trait === "twin" ? "同じカードが2枚あっても、別のカードが2枚あるときと同じように動く" : `${NAME[trait]}を印刷で持つカードと効果で得たカードで、同じように動く`, () => {
    for (const card of all.filter((d) => which.test(d.id) && mentions(d, trait)).filter((_, i) => i % part[1] === part[0])) {
      const why = PRINTED[trait][card.id];
      it(`${card.id} ${card.name}${why ? `（「${why}」なので違う）` : ""}`, async () => {
        await breathe();
        const { diffs } = compareTraitSource(card, trait);
        if (why) expect(diffs.length).toBeGreaterThan(0);
        else expect(diffs).toEqual([]);
      }, TIMEOUT);
    }
  });
}
