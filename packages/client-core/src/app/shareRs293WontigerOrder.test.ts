import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";

// 2026-12-20 報告（共有盤面 ?s=GFw9Gn7e、16ターン目の自軍バトルフェイズ）: 気伝獣ウォンタイガー（RS-293）【吼新星・大咆哮】で敵軍山札の上
// 3枚をオモテにし、「DA」以外の3枚を山札の上に好きな順で戻す窓で、カードが裏向きで描かれていた（番号を付けたカードも裏のまま）。
// 直したあとは、番号を付ける前も後も3枚ともオモテ（名前が出る）。
describe("共有盤面: ウォンタイガーで敵軍山札の上を好きな順で戻す窓", () => {
  it("オモテにした敵軍山札の3枚をオモテで描く（番号を付けた後も）", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rs293-wontiger-order.json", import.meta.url), "utf8")))!);
    for (let i = 0; i < 5; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("deck_top_order");
    let dialog = app.view().gui!.dialog!;
    expect(dialog.titleLines.map((l) => l.text).join("")).toContain("（敵軍山札のカード）");
    expect(dialog.cards.map((c) => c.instanceId)).toEqual(["XG7-037-126", "XG4-087-163", "XG2-055-147"]);
    expect(dialog.cards.map((c) => c.kind === "hidden")).toEqual([false, false, false]);
    expect(dialog.cards.every((c) => c.name !== "")).toBe(true);
    app.dispatch(input.confirm);
    dialog = app.view().gui!.dialog!;
    expect(dialog.cards.find((c) => c.instanceId === "XG7-037-126")?.order).toBe(1);
    expect(dialog.cards.map((c) => c.kind === "hidden")).toEqual([false, false, false]);
  });
});
