// ラッシュの途中でカードを選ぶ窓の言葉と、スマホの画面に収まること（2026-12-31 の依頼。全カードは sweep/rushWindowsAllCards.test.ts）。
import { describe, expect, it } from "vitest";
import { applyAction, createFullPromotedGame, getLegalActions, type GameAction, type GameState } from "@rangers-strike/engine";
import { input } from "../input/actions";
import { testEngine, testPlatform } from "../testing/engine";
import { rowsBoard, type Placement } from "../testing/rowsBoards";
import { buildPendingView } from "../view/board";
import { computeWebGuiGeometry } from "../view/webGui";
import { AppController } from "./controller";

const RUSH = { zone: "player1:rush" };
const DEFINITIONS = createFullPromotedGame({ rng: () => 0.5 }).definitions;
type Viewport = { width: number; height: number };
const PC = { width: 1280, height: 800 };

function open(id: string, placement: Placement = "rush", viewport: Viewport = PC, edit: (s: GameState) => void = () => {}) {
  const { state, subject } = rowsBoard(id, placement);
  edit(state);
  const app = new AppController({ platform: testPlatform(), viewport, layouts: { match: computeWebGuiGeometry }, cardArt: true, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch({ v: 1, cpuLevel: 3, state });
  return { app, subject };
}
const dialog = (app: AppController) => app.view().gui!.dialog!;
const words = (app: AppController) => dialog(app).titleLines.map((l) => l.text).join("");

describe("冥府神ゴーゴン RS-413 のラッシュ", () => {
  it("ドラッグすると、タップと同じカードの窓が開き、選んだコマンドを捨札にしてラッシュする", () => {
    const { app, subject } = open("RS-413", "rush", PC, (s) => {
      s.players.player1.command = ["RK-101", "RS-049", "RS-066"].map((cardId, i) => ({ instanceId: `${cardId}~c${i}`, cardId, commandHeld: false }));
    });
    app.dropCard(subject, RUSH);
    expect(app.view().gui!.list).toBeUndefined();
    expect(words(app)).toBe("「冥府神ゴーゴン」をラッシュ: 追加条件で捨札にするコマンドを選ぶ追加条件：自軍コマンドを1つ捨札にする");
    expect(dialog(app).cards.map((c) => c.instanceId)).toEqual(["RK-101~c0", "RS-049~c1", "RS-066~c2"]);
    app.dispatch(input.select(1, true));
    // 次のコマンドの支払いの窓とは、題で見分けがつく。
    expect(words(app)).toMatch(/^コマンド支払い: 1枚ホールド/);
    app.dispatch(input.select(0, true));
    const me = app.session!.state.players.player1;
    expect(me.discard.map((c) => c.instanceId)).toContain("RS-049~c1");
    expect(me.rush.map((c) => c.instanceId)).toContain(subject);
  });

  it("「やめる」で盤面に戻り、何も捨札にならない", () => {
    const { app, subject } = open("RS-413");
    const before = app.session!.version;
    app.dropCard(subject, RUSH);
    const d = dialog(app);
    app.dispatch(input.select(d.cards.length + d.buttons.findIndex((b) => b.text.startsWith("やめる")), true));
    expect(app.view().gui!.dialog).toBeFalsy();
    expect(app.session!.version).toBe(before);
  });
});

describe("ラッシュの窓の言葉", () => {
  it.each([
    ["RK-139", "rush", "「仮面ライダーゼロノスAF」をラッシュ: 追加条件で捨札にする手札を選ぶ", "追加条件：自分の手札を1枚選び捨札にする"],
    ["PK-012", "rush", "「仮面ライダー龍騎サバイブ」をラッシュ: 追加条件で捨札にするユニットを選ぶ", "追加条件：自軍「仮面ライダー龍騎」を1体捨札にすれば必要パワー0になる"],
    ["XG7-037", "rush", "「仮面ライダーカイザ×仮面ライダーファイズ」をラッシュ: 追加条件でホールドするコマンドを選ぶ", "追加条件：追加で自軍コマンドを1つホールドする"],
    ["RM-027", "rush", "「バトルバースフォーメーション」をラッシュ: 追加条件で手札に戻すユニットを選ぶ", "追加条件：自軍「超次元戦闘母艦グランドバース」１体を手札に戻す"],
    ["PK-005", "rush", "「デンライナーゴウカ」をラッシュ: 追加条件でパワーゾーンに送るユニットを選ぶ", "追加条件：自軍Sユニットを1体パワーゾーンに送る"],
    ["RS-092", "rush", "「冥王ジルフィーザ」をラッシュ: 追加条件で捨札にするユニットを選ぶ（1/3体目）", "追加条件：自軍Sユニットを3体捨札にする"],
    ["RS-074", "rush", "「コスモバルカン」をラッシュ: 追加条件のユニットを選ぶ（次に送り先を選ぶ）", "追加条件：自軍Sユニットを1体コマンドゾーンに送るか捨札にする"],
    ["XG6-040", "rush", "「仮面ライダージョーカー」をラッシュ: ホールドするドライバーを選ぶ", "ロストドライバー：※これが自軍コマンドゾーンにある間"],
    ["RS-011", "rush", "「オーラパワー」を使う: 対象を選ぶ", "自軍Sユニットを1体選ぶ。"],
    ["RS-021", "rush", "「サイバースライダー」を使う: カードを2枚まで選んで確定（0枚選択中）", "自分の手札からカードを2枚まで選んで"],
  ] as const)("%s", (id, placement, title, detail) => {
    const { app, subject } = open(id, placement);
    app.dropCard(subject, RUSH);
    const text = words(app);
    expect(text.startsWith(title), text).toBe(true);
    expect(text).toContain(detail);
  });

  it("操作が2種類あるカードは、ドラッグでもタップと同じメニューが開く（XG6-032 巨大邪神14）", () => {
    const { app, subject } = open("XG6-032");
    app.dropCard(subject, RUSH);
    expect(app.view().gui!.popup!.rows.map((r) => r.text)).toEqual(["ゾードラッシュ準備", "ラッシュ（追加条件のカードを選ぶ）"]);
  });

  it.each([
    ["XG7-025", "「ゴーオンシルバー×ゴーオンゴールド」をラッシュ: 追加条件でホールドするコマンドを選ぶ", "追加条件：追加で自軍コマンドを1つホールドする"],
    ["RS-621", "「バードガルーダ」をラッシュ: 追加条件で捨札にするユニットを選ぶ（1/3枚目）", "追加条件：自軍Sユニットを3体捨札にする"],
  ])("効果で出すとき（異次元からの翼 RS-605）も、追加条件のカードを選ぶ窓にカード名と文面が出る: %s", (wing, title, detail) => {
    const { state } = rowsBoard("RS-605", "rush");
    const s = { ...state, definitions: DEFINITIONS } as GameState;
    const me = s.players.player1;
    s.players.player1 = { ...me, rush: ["PR-008", "PK-001", "RS-163", "RS-161"].map((cardId, i) => ({ instanceId: `${cardId}~r${i}`, cardId })), deck: [{ instanceId: `${wing}~deck`, cardId: wing }, ...me.deck], command: ["RS-020", "RS-020", "RS-163", "PR-004"].map((cardId, i) => ({ instanceId: `${cardId}~e${i}`, cardId, commandHeld: false })) };
    let now = s;
    for (let i = 0; i < 12 && !buildPendingView(testEngine, now)?.title.includes("をラッシュ: "); i++) {
      const legal = getLegalActions(now);
      const pick = (f: (a: GameAction) => boolean) => legal.find(f);
      const action =
        pick((a) => a.type === "resolve_effect_choice" && a.instanceId === `${wing}~deck`) ??
        pick((a) => a.type === "resolve_command_payment") ??
        pick((a) => JSON.stringify(a).includes("RS-605~u") && (a.type === "play_operation" || a.type === "initiate_command_payment")) ??
        pick((a) => a.type === "confirm_effect_choice");
      expect(action, legal.map((a) => a.type).join(",")).toBeTruthy();
      const r = applyAction(now, action!);
      expect(r.ok).toBe(true);
      if (r.ok) now = r.state;
    }
    const view = buildPendingView(testEngine, now)!;
    expect(view).toMatchObject({ title, detail, source: "異次元からの翼" });
  });
});

// host.js が作る画面の大きさ（viewportFor）: iPhone 16 Pro、390幅、SE（全画面と Safari のバーの内側）、初代SE。
const PHONES: Viewport[] = [{ width: 402, height: 874 }, { width: 390, height: 844 }, { width: 375, height: 667 }, { width: 375, height: 553 }, { width: 360, height: 511 }];

describe("追加条件の窓はスマホの画面に収まる", () => {
  // 題と文面が長いカード（クウガUF、龍騎サバイブ、W・FJ のドライバー、XG7-037 の長い名前）。
  it.each(PHONES.flatMap((v) => ["RS-413", "PK-012", "XG7-037", "RS-092", "XG6-040"].map((id) => [`${v.width}x${v.height}`, id, v] as const)))("%s %s", (_size, id, viewport) => {
    const { app, subject } = open(id, "rush", viewport);
    app.dropCard(subject, RUSH);
    const d = dialog(app);
    const g = app.view().gui!.geometry;
    expect(d.rect.y + d.rect.h).toBeLessThanOrEqual(g.height);
    for (const b of d.buttons) expect(b.rect.y + b.rect.h).toBeLessThanOrEqual(g.height);
    expect(d.buttons.map((b) => b.text)).toContain(d.buttons.some((b) => b.text.startsWith("やめる")) ? "やめる（盤面に戻る）" : "ゾードラッシュをやめる");
    const condition = (DEFINITIONS[id] as { rushAdditionalCondition?: { text?: string } }).rushAdditionalCondition?.text;
    if (condition) expect(words(app)).toContain(`追加条件：${condition}`);
  });
});
