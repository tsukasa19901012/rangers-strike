// カウンターの窓に、何に対する反応かが出ること（2027-01-01 の依頼「カウンターの窓も何に対して反応しているかが分かる窓にして欲しい」）。
// カウンターの窓が開く場面ごと・カウンター全カードで、CPU 対戦と対人戦（先手・後手）の両方の画面を見る。
import { describe, expect, it } from "vitest";
import * as engine from "@rangers-strike/engine";
import type { GameState, PlayerId } from "../engineApi";
import { input } from "../input/actions";
import { GameSession } from "../session/session";
import { REMOTE_LABELS, RemoteSession, type MatchTransport } from "../session/remoteSession";
import { swapPlayers, type RemotePlayerView } from "../session/remoteView";
import { testEngine, testPlatform } from "../testing/engine";
import { COUNTER_BOARDS, REACTION_DEFINITIONS, REACTION_SCENES } from "../testing/reactionBoards";
import { buildPendingView } from "../view/board";
import { computeWebGuiGeometry } from "../view/webGui";
import { AppController } from "./controller";
import { GuiMatch } from "./guiMatch";

const PC = { width: 1280, height: 800 };
const PHONES = [
  { width: 402, height: 874 },
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 375, height: 553 },
  { width: 360, height: 511 },
];
const neverAnswers: MatchTransport = { fetchView: () => new Promise(() => {}), act: () => new Promise(() => {}), resign: () => new Promise(() => {}) };

/** The server's view of the board for `viewer`, as it comes over the network. */
function viewOf(real: GameState, viewer: PlayerId): RemotePlayerView {
  let n = 0;
  return JSON.parse(JSON.stringify(engine.viewFor(real, viewer, { aliases: engine.createIdAliasTable(), newAliasBody: () => `a${n++}` }))) as RemotePlayerView;
}
/** The person's screen in a CPU game, or online as either player (player2: the same board with the sides swapped on the server). */
function screen(state: GameState, where: "CPU" | PlayerId): GuiMatch {
  const geometry = computeWebGuiGeometry(PC);
  if (where === "CPU") {
    const session = new GameSession({ engine: testEngine, humanDeck: "", cpuDeck: "", seed: 0, cpuLevel: 1, clock: () => 0, labels: REMOTE_LABELS, initialState: state });
    return new GuiMatch(testEngine, session, geometry, { cardArt: true });
  }
  const real = where === "player2" ? swapPlayers(state) : state;
  const first = { id: "r", you: where, status: "playing" as const, version: 1, lastSeq: 0, timeouts: { player1: 0, player2: 0 }, view: viewOf(real, where) };
  return new GuiMatch(testEngine, new RemoteSession({ engine: testEngine, transport: neverAnswers, first, now: () => 0 }), geometry, { cardArt: true });
}
const question = (gui: GuiMatch) => gui.view().dialog!.titleLines.map((l) => l.text).join("");
/** Without spaces: a line break takes the space at its place. */
const joined = (text: string) => text.replace(/\s/g, "");
const looked = (gui: GuiMatch) => gui.view().dialog!.cards.filter((c) => c.note).map((c) => [c.cardId, c.label]);

describe.each(Object.entries(REACTION_SCENES))("カウンターの窓: %s", (_, scene) => {
  it.each(["CPU", "player1", "player2"] as const)("何に対する反応かを題とカードで出す（%s）", (where) => {
    const gui = screen(scene.board(), where);
    expect(question(gui).startsWith(scene.title), question(gui)).toBe(true);
    expect(looked(gui)).toEqual(scene.cards);
  });

  it.each(["CPU", "player1", "player2"] as const)("並んだユニットの BP・SP は、盤面のそのカードと同じ（%s）", (where) => {
    const view = screen(scene.board(), where).view();
    const field = new Map(view.rows.flatMap((r) => r.tiles.map((t) => [t.instanceId, t] as const)));
    for (const card of view.dialog!.cards) {
      const tile = card.note ? field.get(card.instanceId) : undefined;
      if (tile) expect([card.sub, card.sp], String(card.cardId)).toEqual([tile.sub, tile.sp]);
    }
  });

  it("最初に選ばれているのは選べるもので、見るだけのカードを押しても何も起きない", () => {
    const gui = screen(scene.board(), "CPU");
    const dialog = gui.view().dialog!;
    // 選べるカードがない窓（ゴルゴムの仕業の「発動する／しない」）だけは、先頭が見るだけのカード。
    if (dialog.cards.some((c) => !c.note)) expect(dialog.cards[0]!.note).toBeUndefined();
    for (const [index, card] of dialog.cards.entries()) {
      if (!card.note) continue;
      gui.dispatch(input.select(index, true));
      expect(gui.view().dialog!.titleLines).toEqual(dialog.titleLines);
    }
  });

  it.each(PHONES)("スマホの画面に収まる（$width×$height）", (viewport) => {
    const app = new AppController({ platform: testPlatform(), viewport, layouts: { match: computeWebGuiGeometry }, cardArt: true, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    app.startSharedMatch({ v: 1, cpuLevel: 3, state: scene.board() });
    const dialog = app.view().gui!.dialog!;
    expect(joined(dialog.titleLines.map((l) => l.text).join("")).startsWith(joined(scene.title))).toBe(true);
    for (const rect of [dialog.rect, ...dialog.cards.flatMap((c) => [c.rect, c.captionRect]), ...dialog.buttons.map((b) => b.rect)]) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(viewport.width);
      expect(rect.y + rect.h).toBeLessThanOrEqual(viewport.height);
    }
    expect(dialog.cards.length + dialog.buttons.length).toBeGreaterThan(0);
    // 何に対する反応かのカードは、送らなくても見えている。
    expect(dialog.cards.filter((c) => c.note).map((c) => [c.cardId, c.label])).toEqual(scene.cards);
    // カードの下の言葉は、web では幅に合わせて小さく描く（9px まで。apps/web-pocket/src/MatchView.tsx）。
    for (const c of dialog.cards) if (c.note) expect(c.note.length * 9, c.note).toBeLessThanOrEqual(c.captionRect.w);
  });
});

describe("カウンター全カード", () => {
  it("盤面の表に、カウンターが全部ある", () => {
    const counters = Object.values(REACTION_DEFINITIONS).filter((d) => /※カウンター/.test(String((d as { text?: string }).text ?? ""))).map((d) => (d as { id: string }).id);
    expect(counters.length).toBeGreaterThan(20);
    expect(counters.filter((id) => !COUNTER_BOARDS[id])).toEqual([]);
  });

  it.each(Object.keys(COUNTER_BOARDS))("%s を使える窓に、何に対する反応かが出る（CPU・対人戦で同じ）", (cardId) => {
    const state = COUNTER_BOARDS[cardId]!();
    const title = buildPendingView(testEngine, state)!.title;
    expect(title).toMatch(/(ラッシュした|アタックした|ストライクした（ダメージ\d+）|撃破される|撃破された|を使った|バトルフェイズが始まった|ストライク）): |^ダメージ支払い（相手の「.+」のストライク）/);
    expect(title).not.toContain("ユニット:");
    for (const where of ["player1", "player2"] as const) expect(question(screen(state, where)).startsWith(title), `${where} ${question(screen(state, where))}`).toBe(true);
    // このカードを使う手が、その窓にある。
    if (cardId === "RK-011") return;
    const id = state.players.player1.hand.find((c) => c.cardId === cardId)!.instanceId;
    const legal = JSON.stringify(engine.getLegalActions(state));
    expect(legal.includes(id) || state.pendingEffectChoice?.sourceInstanceId === id, legal).toBe(true);
  });
});

describe("反応の途中の窓", () => {
  it("対象も決めるカウンター（隠流忍術）は、対象のユニットでなくカウンターのカードで並び、次の窓で対象を選ぶ", () => {
    const state = COUNTER_BOARDS["PR-012"]!();
    state.players.player1.rush.push({ instanceId: "RK-104-900002", cardId: "RK-104" });
    const gui = screen(state, "CPU");
    expect(gui.view().dialog!.cards.filter((c) => !c.note).map((c) => c.cardId)).toEqual(["PR-012"]);
    gui.dispatch(input.select(0, true));
    expect(question(gui)).toMatch(/^「隠流忍術」を使う: 対象を選ぶ/);
    expect(gui.view().dialog!.cards.map((c) => c.cardId)).toEqual(["RS-161", "RK-104"]);
    gui.dispatch(input.select(1, true));
    expect(question(gui)).toMatch(/^コマンド支払い: .*（対象：「.+」）（相手の「バイオハンター・シルバ」が自分の「ガオブラック」にアタックしたとき）/);
    expect(question(gui)).toContain(`（対象：「${(REACTION_DEFINITIONS["RK-104"] as { name: string }).name}」）`);
  });

  it("カウンターの支払いの窓にも、何に対する反応かが残る", () => {
    const gui = screen(REACTION_SCENES["ラッシュされたとき"]!.board(), "CPU");
    gui.dispatch(input.select(0, true));
    if (!gui.view().dialog!.titleLines[0]!.text.startsWith("コマンド支払い")) gui.dispatch(input.confirm);
    expect(question(gui)).toMatch(/^コマンド支払い: .*（相手が「仮面ライダークウガTF」をラッシュしたとき）/);
  });

  it("レジストとチェイスの窓に、どのユニットがどうなるかを書く", () => {
    const state = REACTION_SCENES["撃破されるとき（バトル）"]!.board();
    const leave = state.pendingLeave!;
    const unit = leave.instanceId;
    const register = { ...state, pendingLeave: undefined, pendingRegister: { ownerPlayerId: "player1", instanceId: unit, fromZone: "battle", leavingCardId: "RS-161", phasePlayerId: "player2", leave } } as GameState;
    expect(buildPendingView(testEngine, register)!.title).toBe("レジスト: 相手の「仮面ライダークウガTF」とのバトルで自分の「ガオイエロー」が撃破される。レジストするか選ぶ");
    const chase = (over: object) => ({ ...state, pendingLeave: undefined, pendingChase: { chaserPlayerId: "player1", chaserInstanceId: unit, targetPlayerId: "player1", targetInstanceId: unit, phasePlayerId: "player2", leaveIntent: { ...leave, battleOpponentInstanceId: undefined, toZone: "hand", registerEligible: undefined }, validVehicleInstanceIds: [], mode: "rider_leave", ...over } }) as unknown as GameState;
    expect(buildPendingView(testEngine, chase({}))!.title).toBe("チェイス: 自分の「ガオイエロー」が手札に戻る。乗り換えるビークルを選ぶか、チェイスしない");
  });

  it("相手の効果で出されたユニットと、場を離れて見えないカード", () => {
    const state = REACTION_SCENES["ラッシュされたとき"]!.board();
    const mine = state.players.player1.rush[0]!.instanceId;
    expect(buildPendingView(testEngine, { ...state, pendingRush: { ...state.pendingRush!, rushedInstanceId: mine } })!.title).toBe("自分の「ガオブラック」が相手の効果でラッシュされた: 反応するか選ぶ");
    expect(buildPendingView(testEngine, { ...state, pendingRush: { ...state.pendingRush!, rushedInstanceId: "?" } })!.title).toBe("相手がユニットをラッシュした: 反応するか選ぶ");
  });
});

describe("対人戦で見せる情報（engine viewFor）", () => {
  const shown = (view: RemotePlayerView) => view.revealedCards.map((c) => c.cardId);
  it.each([["オペレーションを使われたとき", "RS-007"], ["カウンターを使われたとき", "RK-012"]])("%s: 反応する側に見せるのは、使われた1枚だけ。使った側には手札を見せない", (name, used) => {
    const state = structuredClone(REACTION_SCENES[name]!.board());
    state.players.player2.hand.push({ instanceId: "RS-011-900001", cardId: "RS-011" });
    expect(shown(viewOf(state, "player1"))).toEqual([used]);
    const other = viewOf(state, "player2");
    expect(shown(other)).toEqual([]);
    expect(JSON.stringify(other.state.players)).not.toMatch(/RK-251|RS-413|RS-092/);
  });
});
