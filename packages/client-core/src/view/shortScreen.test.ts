import { describe, expect, it } from "vitest";
import { START_ORDERS } from "../app/assist";
import { pickerPageSize, pickerWindowHeight, portraitMinHeight, recipeListFit, settingsRows, titleFit } from "./shortScreen";
import { computeWebDeckGeometry } from "./webGui";

/** The logical screen host.js makes for an upright phone (`viewportFor`): 360〜600 wide, no lower than the screen's least height. */
function phone(cssW: number, cssH: number, screen: "match" | "editor" | "other") {
  const min = portraitMinHeight(screen);
  const w = Math.max(360, Math.min(600, cssW));
  const h = Math.round((w * cssH) / cssW);
  return h >= min ? { width: w, height: h } : { width: Math.min(min - 1, Math.round((min * cssW) / cssH)), height: min };
}

// The page inside the browser's bars. Android Chrome 360x560〜412x732, iPhone Safari 390x664, iPhone SE 375x553 / 320x454.
const PHONES = [[360, 560], [360, 600], [360, 640], [393, 660], [412, 600], [412, 732], [390, 664], [375, 553], [320, 454]] as const;

// 2026-12-10 X の報告「Android の Chrome で画面の下が切れて、デッキ選択やカード詳細が見られない」
describe("背の低いスマホで画面の下が切れない", () => {
  it.each(PHONES)("%i×%i: デッキ構築は、カード詳細と下の帯まで画面に入る", (w, h) => {
    const screen = phone(w, h, "other");
    const g = computeWebDeckGeometry(screen);
    expect(g.width).toBe(screen.width);
    expect(g.footer.y + g.footer.h).toBeLessThanOrEqual(screen.height);
    expect(g.detail.y + g.detail.h).toBeLessThanOrEqual(g.footer.y);
    expect(g.rows).toBeGreaterThanOrEqual(2);
  });

  it.each(PHONES)("%i×%i: デッキの一覧は、「閉じる」から「次へ」まで画面に入る", (w, h) => {
    const screen = phone(w, h, "other");
    const windowW = Math.min(760, screen.width - 24);
    const per = pickerPageSize(windowW, screen.height);
    expect(per).toBeGreaterThanOrEqual(6);
    expect(pickerWindowHeight(windowW, per)).toBeLessThanOrEqual(screen.height - 16);
  });

  it.each(PHONES)("%i×%i: タイトルは、対戦の記録やお知らせがあっても「対人戦」のボタンまで画面に入る", (w, h) => {
    const screen = phone(w, h, "other");
    for (const records of [0, 1, 4, 20]) for (const notice of [false, true]) expect(titleFit(screen.height, records, notice).height).toBeLessThanOrEqual(screen.height);
  });

  it("PC の画面（640〜1050）でも、タイトルとデッキの一覧が画面に入る", () => {
    for (let h = 640; h <= 1050; h += 5) {
      for (const records of [0, 4]) for (const notice of [false, true]) expect(titleFit(h, records, notice).height).toBeLessThanOrEqual(h);
      expect(pickerPageSize(760, h)).toBe(12);
      expect(pickerWindowHeight(760, 12)).toBeLessThanOrEqual(h - 16);
    }
  });

  // 2026-12-24 横展開: 対戦中はページの高さが 480 まで下がるのに、設定の窓はいつも 508 で「閉じる」が切れていた。
  it("自動進行の設定は、対戦中（480〜）でもタイトル（640〜）でも「閉じる」まで画面に入る", () => {
    for (let h = portraitMinHeight("match"); h <= 1050; h += 1) expect(settingsRows(h, START_ORDERS.length).height).toBeLessThanOrEqual(h - 16);
    expect(settingsRows(640, START_ORDERS.length)).toMatchObject({ toggle: 48, order: 38, height: 508 });
  });

  it.each(PHONES)("%i×%i: 結果画面のデッキレシピは、何種類でもボタンまで画面に入り、全部のカードがどこかのページにある", (w, h) => {
    const screen = phone(w, h, "other");
    for (let kinds = 1; kinds <= 200; kinds++) {
      const fit = recipeListFit(screen.width - 76, screen.height, kinds);
      expect(fit.height).toBeLessThanOrEqual(screen.height);
      expect(fit.perPage * fit.pages).toBeGreaterThanOrEqual(kinds);
      expect(fit.perPage * (fit.pages - 1)).toBeLessThan(kinds);
    }
  });

  it("高さが足りる画面は今までどおり（見出し・説明・記録4件、一覧は12件）", () => {
    expect(titleFit(844, 4, false)).toMatchObject({ compact: false, heading: true, subtitle: true, records: 4 });
    expect(pickerPageSize(366, 844)).toBe(12);
  });
});
