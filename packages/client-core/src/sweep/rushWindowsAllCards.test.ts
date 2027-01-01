// 2026-12-31 利用者「冥府神ゴーゴンをラッシュする時、タップでラッシュする時とドラッグでラッシュする時の窓が違うので統一したい」
// 「追加条件の捨て札にするコマンドを選ぶ窓が、追加条件を選ぶ窓と認識しにくい。カード名と追加条件文言は最低でも出して欲しい」。
// 全カードを手札に置き（文面に出てくるカードを場・手札・コマンドに並べる）、ラッシュエリアに出す手が2つ以上あるカードを、タップと
// ドラッグの両方で始める。開く窓が同じで、追加条件のカードを選ぶ窓にはカード名と追加条件の文面が全部出ることを確かめる。
import { describe, expect, it } from "vitest";
import { createFullPromotedGame, getLegalActions, type GameState } from "@rangers-strike/engine";
import { AppController } from "../app/controller";
import { dropOnZone } from "../app/guiMatch";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { CATALOG_IDS, PLACEMENTS, rowsBoard } from "../testing/rowsBoards";
import { actionSubjectId } from "../view/gui";
import { computeWebGuiGeometry } from "../view/webGui";

const DEFINITIONS = createFullPromotedGame({ rng: () => 0.5 }).definitions;
const RUSH = "player1:rush";
const PC = { width: 1280, height: 800 };

function open(state: GameState, viewport = PC): AppController {
  const app = new AppController({ platform: testPlatform(), viewport, layouts: { match: computeWebGuiGeometry }, cardArt: true, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch({ v: 1, cpuLevel: 3, state: structuredClone(state) });
  for (let i = 0; i < 3; i++) app.tick();
  return app;
}

/** Everything the screen asks now: which window, its words, its cards and its buttons. */
function shown(app: AppController) {
  const gui = app.view().gui!;
  const box = gui.list ?? gui.popup;
  return {
    kind: gui.list ? "list" : gui.popup ? "popup" : gui.dialog ? "dialog" : "board",
    title: box?.title ?? gui.dialog?.titleLines.map((l) => l.text).join("") ?? "",
    cards: gui.dialog?.cards.map((c) => c.instanceId) ?? [],
    rows: (box?.rows ?? gui.dialog?.buttons ?? []).map((r) => r.text),
    footer: gui.footer,
  };
}

/** Taps the card and, when its menu has one move, taps that too. */
function tap(app: AppController, subject: string): void {
  app.view().gui!.rows.forEach((row, r) => row.tiles.forEach((tile, slot) => tile.instanceId === subject && app.dispatch(input.focusTile(r, slot))));
  app.dispatch(input.confirm);
  if (app.view().gui!.popup?.rows.length === 1) app.dispatch(input.confirm);
}

describe("ラッシュの窓: 全カード", () => {
  it("タップでもドラッグでも同じ窓が開き、追加条件の窓にはカード名と追加条件の文面が出る", async () => {
    const different: string[] = [];
    const unnamed: string[] = [];
    const conditionCards = new Set<string>();
    let boards = 0;
    for (const id of CATALOG_IDS) {
      await new Promise((r) => setTimeout(r, 0));
      for (const placement of PLACEMENTS) {
        const { state: base, subject } = rowsBoard(id, placement);
        const state = { ...base, definitions: DEFINITIONS } as GameState;
        const own = getLegalActions(state).filter((a) => actionSubjectId(a) === subject);
        const rushes = own.filter((a) => dropOnZone(a, RUSH));
        // The card's menu also has moves that are not a rush (手札から捨札にして使う効果): the tap asks which, the drop does not.
        if (rushes.length === 0 || rushes.length < own.length) continue;
        // One move opens what the engine asks next (ゾードラッシュ準備), the same either way: once per card is enough.
        if (rushes.length === 1 && (rushes[0]!.type !== "begin_zord_setup" || placement !== PLACEMENTS[0])) continue;
        boards += 1;
        const byTap = open(state);
        tap(byTap, subject);
        const byDrag = open(state);
        byDrag.dropCard(subject, { zone: RUSH });
        const a = shown(byTap);
        const b = shown(byDrag);
        if (JSON.stringify(a) !== JSON.stringify(b)) different.push(`${id}（${placement}）: ${a.kind} ${a.title} / ${b.kind} ${b.title}`);
        const def = DEFINITIONS[id] as { name: string; rushAdditionalCondition?: { text?: string } };
        const condition = def.rushAdditionalCondition?.text;
        const asksCondition = b.kind === "dialog" && !!condition && !b.title.includes("合体の素材") && !b.title.includes("コマンド支払い") && !b.title.includes("ドライバー");
        if (!asksCondition) continue;
        conditionCards.add(id);
        if (!b.title.includes(`「${def.name}」`) || !b.title.includes(`追加条件：${condition.replace(/^追加条件：/, "")}`)) unnamed.push(`${id}（${placement}）: ${b.title}`);
      }
    }
    expect(different).toEqual([]);
    expect(unnamed).toEqual([]);
    expect(boards).toBeGreaterThan(400);
    expect(conditionCards.size).toBeGreaterThan(300);
    for (const id of ["RS-409", "RS-410", "RS-411", "RS-412", "RS-413", "RS-414", "RS-415", "RS-416", "RS-417", "RS-418"]) expect(conditionCards, id).toContain(id);
  }, 600_000);
});
