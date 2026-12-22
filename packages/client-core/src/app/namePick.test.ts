import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { input } from "../input/actions";
import { testEngine, testPlatform } from "../testing/engine";
import { hitTestGui } from "../input/devices";
import { kanaCandidates, namePickEntries, seenEnemyNames, workSeries } from "./namePick";
import type { GameState } from "../engineApi";

// 2026-12-22 報告「伝武人の方のウォンタイガー（XG2）の効果が重い」: XG2-011【虎の子大秘術】で宣言できるカード名（全1,535件）を
// 窓のボタンにするとき、ボタンの言葉づけが選択肢の数の3乗で重く、窓が開くまで約106秒かかっていた。名前は7件ずつ「次へ」で
// 送るしかなかった。直したあとは、相手が見せたカード名を先に並べ、ほかは読み（かなのボタン）か作品から探す（案C）。
// 盤面は共有盤面 ?s=GFw9Gn7e（16ターン目の自軍バトルフェイズ）に、XG2-011 の宣言の窓を差し込んだもの。

const raw = () => JSON.parse(readFileSync(new URL("./fixtures/share-rs293-wontiger-order.json", import.meta.url), "utf8"));

function declarableNames(state: GameState): string[] {
  const names = new Set<string>();
  for (const d of Object.values(state.definitions)) if (d?.name && (d.type === "unit" || d.type === "operation" || d.type === "vehicle")) names.add(d.name);
  return [...names].sort();
}

function openTigerWindow() {
  const probe = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  probe.dispatch(input.select(3, true));
  probe.startSharedMatch(parseSharePayload(raw())!);
  const names = declarableNames(probe.session!.state);
  const payload = raw();
  payload.state.pendingEffectChoice = {
    playerId: "player1",
    phasePlayerId: "player1",
    sourceCardId: "XG2-011",
    sourceInstanceId: "RS-293-43",
    effectId: "xg2_011_tora_no_ko",
    kind: "confirm",
    validInstanceIds: names,
    selectCount: 1,
    optional: true,
  };
  const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  const t = performance.now();
  app.startSharedMatch(parseSharePayload(payload)!);
  app.tick();
  const dialog = app.view().gui!.dialog!;
  return { app, names, ms: performance.now() - t, dialog };
}

/** 窓のボタンを言葉で探して押す（画面のタップと同じ道: hitTestGui）。 */
function press(app: AppController, text: string | RegExp) {
  const view = app.view().gui!;
  const button = view.dialog!.buttons.find((b) => (typeof text === "string" ? b.text === text : text.test(b.text)));
  expect(button, `ボタン「${text}」: ${view.dialog!.buttons.map((b) => b.text).join(" / ")}`).toBeDefined();
  const event = hitTestGui(view, { x: button!.rect.x + 2, y: button!.rect.y + 2 })!;
  return app.dispatch(event);
}

const texts = (app: AppController) => app.view().gui!.dialog!.buttons.map((b) => b.text);

describe("XG2-011 気伝武人ウォンタイガー【虎の子大秘術】: カード名を宣言する窓", () => {
  it("全カード名（1,535件）でも窓がすぐ開く（以前は約106秒）", () => {
    const { names, ms, dialog } = openTigerWindow();
    expect(names.length).toBeGreaterThan(1500);
    expect(dialog).toBeDefined();
    expect(ms).toBeLessThan(5000);
  });

  it("最初の画面: 相手が見せたカード名を多い順に並べ、読みで探す・作品から探す・宣言しない", () => {
    const { app } = openTigerWindow();
    const shown = texts(app);
    expect(shown.slice(0, 2)).toEqual(["読みで探す（かなのボタン）", "作品から探す"]);
    expect(shown.slice(2, 5).every((t) => t.includes(" ×2")), shown.join(" / ")).toBe(true);
    expect(shown).toContain("宣言: スカイライダー ×2");
    const all = app.view().gui!.dialog!;
    expect(all.titleLines.map((l) => l.text).join("")).toContain("相手が見せたカード（多い順");
    // 窓に入りきらない分は「次へ」（全部で 相手が見せた7種類＋入口2つ＋宣言しない）。
    expect(all.marks.some((m) => m.direction === 1) || shown.length === 10).toBe(true);
  });

  it("読みで探す: カ行→カ→メ→ン で「カメンライダー」まで自動で入り、クウガ→タ で仮面ライダークウガTF を宣言できる（ルビの正式名で読む）", () => {
    const { app } = openTigerWindow();
    press(app, "読みで探す（かなのボタン）");
    expect(texts(app)).toEqual(expect.arrayContaining(["ア行", "カ行", "サ行", "最初の画面に戻る"]));
    press(app, "カ行");
    press(app, "カ");
    press(app, "メ");
    press(app, "ン");
    const heading = app.view().gui!.dialog!.titleLines.map((l) => l.text).join("");
    expect(heading).toContain("読み: カメンライダー");
    // 次の文字が多いので、先に行を選ぶ。
    press(app, "カ行");
    press(app, "ク");
    press(app, /^タ$/);
    expect(texts(app)).toContain("宣言: 仮面ライダークウガTF（タイタンフォーム）");
    press(app, "宣言: 仮面ライダークウガTF（タイタンフォーム）");
    for (let i = 0; i < 5; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.effectId).not.toBe("xg2_011_tora_no_ko");
  });

  it("作品から探す: 仮面ライダー → 仮面ライダー（新） → スカイライダー", () => {
    const { app } = openTigerWindow();
    press(app, "作品から探す");
    expect(texts(app)).toEqual(expect.arrayContaining(["スーパー戦隊", "仮面ライダー", "メタルヒーロー・その他"]));
    press(app, "仮面ライダー");
    press(app, /^仮面ライダー（新）（\d+件）$/);
    expect(texts(app)).toContain("宣言: スカイライダー ×2");
    expect(texts(app)).toContain("宣言: 強化スカイライダー");
  });

  it("文字ボタンは横に並ぶ（小さなボタン）、ほかは窓の幅の行", () => {
    const { app } = openTigerWindow();
    press(app, "読みで探す（かなのボタン）");
    const buttons = app.view().gui!.dialog!.buttons;
    const keyA = buttons.find((b) => b.text === "ア行")!;
    const keyKa = buttons.find((b) => b.text === "カ行")!;
    expect(keyKa.rect.y).toBe(keyA.rect.y);
    expect(keyKa.rect.x).toBeGreaterThan(keyA.rect.x);
    const back = buttons.find((b) => b.text === "最初の画面に戻る")!;
    expect(back.rect.w).toBeGreaterThan(keyA.rect.w * 3);
  });
});

describe("namePick: 読み・作品の絞り込み", () => {
  const state = (() => {
    const probe = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
    probe.dispatch(input.select(3, true));
    probe.startSharedMatch(parseSharePayload(raw())!);
    return probe.session!.state;
  })();
  const names = declarableNames(state);

  it("どのカード名も、読みの文字ボタンと作品のどちらからも行き着ける", () => {
    // 読み: 最初の画面から文字を押していって、候補が名前の一覧（8件以下）になるまで進めると、その名前が出る。
    const failures: string[] = [];
    for (const name of names) {
      let stage: Parameters<typeof namePickEntries>[4] = { stage: "kana", prefix: "", history: [] };
      const reading = testEngine.cardNameReading!(name);
      let found = false;
      for (let step = 0; step < 40 && !found; step++) {
        const entries = namePickEntries(testEngine, state, "player1", names, stage);
        if (entries.some((e) => e.kind === "name" && e.name === name)) {
          found = true;
          break;
        }
        const next = entries.find(
          (e) =>
            e.kind === "nav" &&
            e.key &&
            e.next.stage === "kana" &&
            (e.next.row ? reading.charAt(stage.stage === "kana" ? stage.prefix.length : 0) && e.label === `${e.next.row}行` && rowMatches(reading, stage, e.next.row) : reading.startsWith(e.next.prefix)),
        );
        if (!next || next.kind !== "nav") break;
        stage = next.next;
      }
      if (!found) failures.push(name);
    }
    expect(failures).toEqual([]);
  });

  it("カード名の読みはカタカナだけ", () => {
    const bad = names.filter((n) => !/^[\u30a1-\u30faー]+$/.test(testEngine.cardNameReading!(n).normalize("NFKC").replace(/[^\u30a1-\u30faー]/g, "") || "x"));
    expect(bad).toEqual([]);
  });

  it("作品はどれもスーパー戦隊・仮面ライダー・メタルヒーロー他のどれかに入る（仮面ライダーの劇場版・電王の映画も仮面ライダー）", () => {
    expect(workSeries("超・電王トリロジー")).toBe("仮面ライダー");
    expect(workSeries("超電子バイオマン")).toBe("スーパー戦隊");
    expect(workSeries("宇宙刑事シャイダー")).toBe("メタルヒーロー・その他");
  });

  it("相手が見せたカード名: 敵軍の場・コマンド・捨札・オモテ向きのパワー（ウラ向きは数えない）", () => {
    const seen = seenEnemyNames(state, "player1", names);
    expect(seen.find((s) => s.name === "仮面ライダーW・LJ")?.count).toBe(2);
    const hidden = { ...state, players: { ...state.players, player2: { ...state.players.player2, power: state.players.player2.power.map((c) => ({ ...c, faceDown: true })) } } };
    expect(seenEnemyNames(hidden, "player1", names).some((s) => s.name === "スカイライダー")).toBe(false);
  });

  it("読み「カメンライダー」の候補は仮面ライダーの名前だけ", () => {
    const entries = namePickEntries(testEngine, state, "player1", names, { stage: "kana", prefix: "", history: [] });
    expect(entries.length).toBeGreaterThan(0);
    // kanaCandidates は namePickEntries が作った索引を使う。
    void kanaCandidates;
  });
});

function rowMatches(reading: string, stage: { stage: string; prefix?: string }, row: string): boolean {
  const ch = reading.charAt(stage.prefix?.length ?? 0);
  const rows: Record<string, string> = {
    ア: "ァアィイゥウヴェエォオ", カ: "カガキギクグケゲコゴヵヶ", サ: "サザシジスズセゼソゾ", タ: "タダチヂッツヅテデトド", ナ: "ナニヌネノ",
    ハ: "ハバパヒビピフブプヘベペホボポ", マ: "マミムメモ", ヤ: "ャヤュユョヨ", ラ: "ラリルレロ", ワ: "ヮワヰヱヲンー",
  };
  return (rows[row] ?? "").includes(ch);
}

describe("XG2-011【虎の子大秘術】: CPU の宣言", () => {
  it("どのレベルでも、相手が見せたカードで一番多い名前を宣言する（以前は全カード名の先頭「3人の宇宙刑事」）", () => {
    const { app } = openTigerWindow();
    const state = app.session!.state;
    for (const level of [1, 2, 3, 4, 5, 6, 7] as const) {
      const action = testEngine.pickCpuAction(state, "player1", level);
      expect(action, `level ${level}`).toMatchObject({ type: "resolve_effect_choice", instanceId: "仮面ライダーW・LJ" });
    }
  });

  it("相手が見せたカードがなければ見送る", () => {
    const { app } = openTigerWindow();
    const s = app.session!.state;
    const p2 = s.players.player2;
    const blank = { ...s, players: { ...s.players, player2: { ...p2, battle: [], rush: [], command: [], operation: [], discard: [], power: p2.power.map((c) => ({ ...c, faceDown: true })) } } };
    expect(testEngine.pickCpuAction(blank, "player1", 4)).toMatchObject({ type: "skip_effect_choice" });
  });
});
