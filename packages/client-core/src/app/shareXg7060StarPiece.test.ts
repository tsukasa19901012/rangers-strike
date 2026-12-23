import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";

// 2026-12-23 報告「ドデカブタックラッシュ時の効果でパワーゾーンの裏返ししたダメージカードが何だったのかが確認できない」（XG7-060
// 【射手座のスターピース】）。共有盤面はドデカブタックをラッシュしてウラ向きのパワーを選ぶところ: デンジマシーン（オペレーション）・
// スーパーダイボウケン（ユニット）・ライダーパス（オペレーション）が裏向きで並ぶ。
describe("共有盤面: ドデカブタック【射手座のスターピース】で捨札にしたカード", () => {
  const start = () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-xg7060-star-piece.json", import.meta.url), "utf8")))!);
    for (let i = 0; i < 5; i++) app.tick();
    return app;
  };
  const dialog = (app: AppController) => app.view().gui!.dialog!;
  const texts = (app: AppController) => dialog(app).buttons.map((b) => b.text);

  it("選ぶ窓ではウラ向きのまま（だれも見られない）", () => {
    expect(dialog(start()).cards.map((c) => [c.kind, c.name])).toEqual([["hidden", ""], ["hidden", ""], ["hidden", ""]]);
  });

  it("ユニットカードを捨札にしたら、公開の窓にそのカードが出て、閉じるまで進まない", () => {
    const app = start();
    app.dispatch({ type: "pageNext" });
    app.dispatch(input.confirm);
    for (let i = 0; i < 60; i++) app.tick();
    expect(dialog(app).titleLines.map((l) => l.text).join("")).toBe("あなたがパワーゾーンのウラ向きのカードを1枚捨札にした（射手座のスターピース）");
    expect(dialog(app).cards.map((c) => [c.cardId, c.kind, c.note])).toEqual([["RS-236", "unit", "捨札へ"]]);
    expect(texts(app)).toEqual(["閉じる"]);
    expect(app.session!.state.phase).toBe("rush");
  });

  it("オペレーションカードなら、公開の窓のあと、置き直すかを選ぶ窓にもそのカードが出る", () => {
    const app = start();
    app.dispatch(input.confirm);
    for (let i = 0; i < 60; i++) app.tick();
    expect(dialog(app).cards.map((c) => c.cardId)).toEqual(["RS-004"]);
    app.dispatch(input.confirm);
    expect(dialog(app).cards.map((c) => [c.cardId, c.kind])).toEqual([["RS-004", "operation"]]);
    expect(texts(app)).toEqual(["パワーゾーンにオモテ向きで置き直す", "置き直さない"]);
  });
});
