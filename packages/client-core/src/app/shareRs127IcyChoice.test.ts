import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";

// 2026-12-26 報告（共有盤面 ?s=MrWobbMk、31ターン目の自軍ラッシュフェイズ）: 「山札内にバイオジェット1号と2号 ラッシュエリアにバイオジェット1号と
// アイシーが2匹いる状態で手札のバイオロボをラッシュしました アイシー2匹でまかないたかったのですがバイオジェット1号が使われてアイシーが場に残りました」
// 山札のカードは1枚につきアイシー1体で補える（grnrngr/faq-card-6 RS-359 Q1）ので、どの素材を補うかを窓で選ぶ。盤面はラッシュの直前。
const FIELD_JET1 = "RS-128-11";
const ICY = ["RS-359-28", "RS-359-27"];
const ROBO = "RS-127-7";

function board(viewport = { width: 1280, height: 800 }): AppController {
  const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rs127-icy-choice.json", import.meta.url), "utf8")))!);
  return app;
}
const me = (app: AppController) => app.session!.state.players.player1;
const ids = (cards: { instanceId: string }[]) => cards.map((c) => c.instanceId);
const dialog = (app: AppController) => app.view().gui!.dialog!;
const title = (app: AppController) => dialog(app).titleLines.map((l) => l.text).join("");

function check(app: AppController, id: string): void {
  const index = dialog(app).cards.findIndex((c) => c.instanceId === id);
  expect(index, `窓に ${id} がない`).toBeGreaterThanOrEqual(0);
  app.dispatch(input.select(index, true));
}
function press(app: AppController, label: string): void {
  const option = app.session!.humanOptions().findIndex((o) => (label === "確定" ? o.action.type === "confirm_effect_choice" : o.action.type === "skip_effect_choice"));
  expect(option, label).toBeGreaterThanOrEqual(0);
  app.session!.chooseHuman(option);
}

describe("共有盤面: バイオロボの素材を、アイシー2体で両方とも山札から補える", () => {
  for (const [name, viewport] of [["PC", { width: 1280, height: 800 }], ["スマホ（402x874）", { width: 402, height: 874 }]] as const) {
    it(`${name}: 場のバイオジェット1号と、山札の1号・2号が並び、山札のカードには「自山札」と出る`, () => {
      const app = board(viewport);
      app.dropCard(ROBO, { zone: "player1:rush" });
      expect(app.session!.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
      const cards = dialog(app).cards;
      expect(cards.map((c) => c.cardId).sort()).toEqual(["RS-128", "RS-128", "RS-129"]);
      expect(cards.filter((c) => c.caption === "自山札").map((c) => c.cardId).sort()).toEqual(["RS-128", "RS-129"]);
      // Web の画面は、label があればそれを、なければカードのある場所を出す（apps/web-pocket MatchView.tsx）。
      expect(cards.filter((c) => c.label === "自山札").map((c) => c.cardId).sort()).toEqual(["RS-128", "RS-129"]);
      expect(cards.find((c) => c.instanceId === FIELD_JET1)!.caption).toMatch(/^自ラッシ/);
      expect(app.view().gui && JSON.stringify(app.view())).toContain("1体捨札にします");
    });
  }

  it("山札の1号・2号を選んで確定すると、アイシー2体が捨札になり、場のバイオジェット1号は残る", () => {
    const app = board();
    app.dropCard(ROBO, { zone: "player1:rush" });
    const deckJets = dialog(app).cards.filter((c) => c.caption === "自山札").map((c) => c.instanceId!);
    check(app, deckJets[0]!);
    expect(title(app)).toContain("合体がそろうまで選ぶ");
    check(app, deckJets[1]!);
    expect(title(app)).toContain("2体選択中・確定できます");
    const picks = deckJets.map((instanceId) => ({ type: "resolve_effect_choice" as const, playerId: "player1" as const, instanceId }));
    if (!app.session!.state.pendingEffectChoice?.selectedInstanceIds?.length) {
      // チェック窓は確定で選んだ手をまとめて送る。
      expect(app.session!.chooseHumanActions([...picks, { type: "confirm_effect_choice", playerId: "player1" }])?.ok).toBe(true);
    } else press(app, "確定");
    for (let i = 0; i < 4 && app.session!.state.pendingCommandPayment; i++) app.dispatch(input.confirm);
    expect(ids(me(app).rush)).toContain(ROBO);
    expect(ids(me(app).rush)).toContain(FIELD_JET1);
    for (const id of [...ICY, ...deckJets]) expect(ids(me(app).discard)).toContain(id);
    expect(me(app).deck).toHaveLength(12);
  });

  it("選ぶのをやめると、山札（並びも）とアイシーは元のまま。何度やめても、また同じ窓が開く", () => {
    const app = board();
    const before = JSON.stringify([ids(me(app).deck), ids(me(app).rush), ids(me(app).hand)]);
    for (let i = 0; i < 3; i++) {
      app.dropCard(ROBO, { zone: "player1:rush" });
      expect(dialog(app).cards).toHaveLength(3);
      press(app, "選ばない");
      expect(app.session!.state.pendingEffectChoice).toBeUndefined();
      expect(JSON.stringify([ids(me(app).deck), ids(me(app).rush), ids(me(app).hand)])).toBe(before);
    }
  });
});
