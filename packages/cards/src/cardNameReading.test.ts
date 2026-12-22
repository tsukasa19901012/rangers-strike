import { describe, expect, it } from "vitest";
import { cardNameContains, cardNameReading, cardNameRuby, normalizeKanaReading } from "./cardNameReading";
import readings from "./cardNameReadings.json";
import { fullPlayableCatalog } from "./index";

// カード名の読みとルビ（2026-12-22 XG2-011【虎の子大秘術】の宣言の窓・「カード名に「X」を含む」の判定）。
const names = [...new Set(fullPlayableCatalog.cards.filter((c) => c.type === "unit" || c.type === "operation" || c.type === "vehicle").map((c) => c.name))];

describe("cardNameReading", () => {
  it("どのカード名にもカタカナの読みがある", () => {
    expect(names.filter((n) => !/^[\u30a1-\u30faー]+$/.test(cardNameReading(n)))).toEqual([]);
  });

  it("読みの表は今あるカード名だけ", () => {
    const all = new Set(names);
    expect(Object.keys(readings).filter((n) => !all.has(n))).toEqual([]);
  });

  it("漢字・英字は表の読み、英字の略号はルビの正式名で読む（英字の読みは持たない）", () => {
    expect(cardNameReading("仮面ライダー電王SF")).toBe("カメンライダーデンオウソードフォーム");
    expect(cardNameReading("仮面ライダー剛鬼")).toBe("カメンライダーゴウキ");
    expect(cardNameReading("気伝武人龍星王")).toBe("キデンブジンリュウセイオウ");
    expect(cardNameReading("がんがんじい")).toBe("ガンガンジイ");
    expect(cardNameReading("ヒート・ドーパント")).toBe("ヒートドーパント");
  });

  it("ルビ: 略号を正式名に置き換えたカード名", () => {
    expect(cardNameRuby("仮面ライダークウガTF")).toBe("仮面ライダークウガタイタンフォーム");
    expect(cardNameRuby("仮面ライダーアギトSF")).toBe("仮面ライダーアギトストームフォーム");
    expect(cardNameRuby("仮面ライダー幽汽SF")).toBe("仮面ライダー幽汽スカルフォーム");
    expect(cardNameRuby("スカイライダー")).toBeUndefined();
  });

  it("確かめた略号のルビ（2026-12-22 ユーザーから）: 読みにもルビを含める", () => {
    const given: Record<string, string> = {
      タイムシャドウSM: "タイムシャドウステルスモード",
      ギガバイタスCM: "ギガバイタスクルーザーモード",
      ギガバイタスSM: "ギガバイタススクランブルモード",
      キングピラミッダーPF: "キングピラミッダーピラミッドフォーメーション",
      ゴセイアルティメットMM: "ゴセイアルティメットマシンモード",
      サイレンダーPM: "サイレンダーパトカーモード",
      サイレンダーRM: "サイレンダーロボモード",
      バビロスBF: "バビロスバトルフォーメーション",
      バビロスSF: "バビロスシューティングフォーメーション",
      ボウケンレッドHM: "ボウケンレッドハッピーモード",
      レジェンドマジグリーンRA: "レジェンドマジグリーンロックアーマー",
      "仮面ライダーW・CC": "仮面ライダーW・サイクロンサイクロン",
    };
    for (const [name, ruby] of Object.entries(given)) {
      expect(cardNameRuby(name), name).toBe(ruby);
      expect(cardNameReading(name), name).toBe(name === "仮面ライダーW・CC" ? "カメンライダーダブルサイクロンサイクロン" : ruby);
    }
  });

  it("ユーザーが確かめた読み（2026-12-22 26件）。略号のものはルビも同じ正式名にする", () => {
    // 略号（BS・SS・SM・SWAT）: 読みとルビの両方。
    const abbreviations: Record<string, string> = {
      BSフォーメーション: "ブルースワットフォーメーション",
      SSスタタンゾ: "スタスタスタタンゾ",
      カバドスSM: "カバドススペシャルモード",
      カメロックSM: "カメロックスペシャルモード",
      ロボタックSM: "ロボタックスペシャルモード",
      デカイエローSWAT: "デカイエロースワット",
      デカグリーンSWAT: "デカグリーンスワット",
      デカピンクSWAT: "デカピンクスワット",
      デカブルーSWAT: "デカブルースワット",
      デカレッドSWAT: "デカレッドスワット",
    };
    // 漢字など: 読みだけ（名前を含むかの判定には使わない）。
    const readingsOnly: Record<string, string> = {
      クライマックス刑事: "クライマックスデカ",
      ゴールド寿司: "ゴールドズシ",
      スーパー戦隊魂: "スーパーセンタイダマシイ",
      "ターボユニット-W": "ターボユニットダブル",
      五色の戦士: "ゴショクノセンシ",
      仮面ライダー勝鬼: "カメンライダーショウキ",
      仮面ライダー装甲響鬼: "カメンライダーアームドヒビキ",
      副官ブーバ: "フクカンブーバ",
      宏のオルゴール時計: "ヒロシノオルゴールドケイ",
      "怒る！": "イカル",
      牛鬼: "ギュウキ",
      獣騎神キングブラキオン: "ジュウキシンキングブラキオン",
      異次元からの翼: "イジゲンカラノトモ",
      "隊員コード011 サラ": "タイインコードゼロイチイチサラ",
      磁雷神: "ジライシン",
      火焔大将: "カエンダイショウ",
    };
    expect(Object.keys({ ...abbreviations, ...readingsOnly })).toHaveLength(26);
    for (const [name, reading] of Object.entries({ ...abbreviations, ...readingsOnly })) {
      expect(names, name).toContain(name);
      expect(cardNameReading(name), name).toBe(reading);
      expect(cardNameRuby(name), name).toBe(abbreviations[name]);
    }
  });

  it("SM のルビは特徴の「スーパーモード」「スペシャルモード」と同じ", () => {
    const modes = fullPlayableCatalog.cards.flatMap((c) =>
      c.name.endsWith("SM") ? (c.features ?? []).filter((f) => f === "スーパーモード" || f === "スペシャルモード").map((f) => [c.name, f] as const) : [],
    );
    expect(modes.map(([name]) => name).sort()).toEqual(["カバドスSM", "カブタックSM", "カメロックSM", "シャークラーSM", "ロボタックSM"].sort());
    for (const [name, mode] of modes) expect(cardNameRuby(name), name).toBe(name.replace(/SM$/, mode));
  });

  it("カード名に「X」を含む: カード名かルビに含まれていればよい（XG6-010 Q1「カード名はルビを含む」）", () => {
    expect(cardNameContains("仮面ライダークウガTF", "タイタン")).toBe(true);
    expect(cardNameContains("仮面ライダークウガRT", "タイタン")).toBe(true);
    expect(cardNameContains("仮面ライダークウガMF", "タイタン")).toBe(false);
    expect(cardNameContains("仮面ライダーW・CJ", "CJ")).toBe(true);
    expect(cardNameContains("フラッシュタイタン", "タイタン")).toBe(true);
    // 漢字の読みはルビではない（「剛鬼」の読み「ゴウキ」は「ゴウ」を含まない扱い）。
    expect(cardNameContains("仮面ライダー剛鬼", "ゴウ")).toBe(false);
  });

  it("normalizeKanaReading: ひらがなをカタカナに、かな以外を除く", () => {
    expect(normalizeKanaReading("かめん・ライダー（新）")).toBe("カメンライダー");
  });
});
