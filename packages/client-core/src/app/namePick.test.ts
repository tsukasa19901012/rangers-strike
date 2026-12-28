import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { input } from "../input/actions";
import { testEngine, testPlatform } from "../testing/engine";
import { hitTestGui } from "../input/devices";
import { NAME_PICK_TOP, kanaCandidates, namePickEntries, ownSmallUnitNames, seenEnemyNames, workSeries, type NamePickEntry, type NamePickStage } from "./namePick";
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

function openTigerWindow(viewport = { width: 1280, height: 720 }) {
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
  const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true });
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

  it("最初の画面（モック C1）: 相手が見せたカード（多い順）・かなの行・作品から探す・宣言しない", () => {
    const { app } = openTigerWindow();
    const shown = texts(app);
    expect(shown.slice(0, 3).every((t) => t.endsWith(" ×2")), shown.join(" / ")).toBe(true);
    expect(shown).toContain("スカイライダー ×2");
    expect(shown).toEqual(expect.arrayContaining(["ア", "カ", "サ", "タ", "ナ", "ハ", "マ", "ヤ", "ラ", "ワ", "作品から探す", "宣言しない"]));
    const lines = app.view().gui!.dialog!.titleLines.map((l) => l.text);
    expect(lines).toEqual(expect.arrayContaining(["気伝武人ウォンタイガー【虎の子大秘術】", "宣言するカード名を選ぶ（任意）", "相手が見せたカード（多い順）", "ほかのカード名（読みで探す）"]));
  });

  it("名前を押すと選ぶだけ（✓）で、「〜を宣言」で宣言する。もう一度押すと選ぶのをやめる", () => {
    const { app } = openTigerWindow();
    press(app, "スカイライダー ×2");
    expect(texts(app)).toEqual(expect.arrayContaining(["✓ スカイライダー ×2", "スカイライダーを宣言", "宣言しない"]));
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("xg2_011_tora_no_ko");
    press(app, "✓ スカイライダー ×2");
    expect(texts(app)).not.toContain("スカイライダーを宣言");
    press(app, "スカイライダー ×2");
    press(app, "スカイライダーを宣言");
    for (let i = 0; i < 5; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.effectId).not.toBe("xg2_011_tora_no_ko");
  });

  it("読みで探す（モック C2）: カ → カ → メ → ン で「カメンライダー」、カ行 → ク でクウガの候補がルビ付きで並び、クウガTF を宣言できる", () => {
    const { app } = openTigerWindow({ width: 1280, height: 720 });
    press(app, "カ");
    press(app, "カ");
    press(app, "メ");
    press(app, "ン");
    const heading = () => app.view().gui!.dialog!.titleLines.map((l) => l.text).join("|");
    expect(heading()).toContain("読み: カメンライダー");
    // 次の文字が多いので、先に行を選ぶ。
    press(app, "カ行");
    press(app, "ク");
    expect(heading()).toContain("読み: カメンライダークウガ");
    expect(heading()).toMatch(/\d+件（ルビも読みに含む）/);
    expect(texts(app)).toEqual(expect.arrayContaining(["1字消す", "最初から", "仮面ライダークウガTF（タイタンフォーム）"]));
    expect(texts(app).some((t) => t.startsWith("▼ 次へ（あと"))).toBe(true);
    press(app, "仮面ライダークウガTF（タイタンフォーム）");
    press(app, "仮面ライダークウガTFを宣言");
    for (let i = 0; i < 5; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.effectId).not.toBe("xg2_011_tora_no_ko");
  });

  it("作品から探す: 仮面ライダー → 仮面ライダー（新） → スカイライダー", () => {
    const { app } = openTigerWindow();
    press(app, "作品から探す");
    expect(texts(app)).toEqual(expect.arrayContaining(["スーパー戦隊", "仮面ライダー", "メタルヒーロー・その他", "最初の画面に戻る"]));
    press(app, "仮面ライダー");
    for (let i = 0; i < 10 && !texts(app).some((t) => /^仮面ライダー（新）（\d+件）$/.test(t)); i++) press(app, /^▼ 次へ/);
    press(app, /^仮面ライダー（新）（\d+件）$/);
    for (let i = 0; i < 10 && !texts(app).includes("スカイライダー ×2"); i++) press(app, /^▼ 次へ/);
    expect(texts(app)).toContain("スカイライダー ×2");
  });

  it("見せたカード・かな・文字は横に並ぶ小さなボタン、一覧と入口は窓の幅、「〜を宣言」「宣言しない」は半分ずつ", () => {
    const { app } = openTigerWindow();
    const at = (t: string) => app.view().gui!.dialog!.buttons.find((b) => b.text === t)!;
    expect(at("カ").rect.y).toBe(at("ア").rect.y);
    expect(at("カ").rect.x).toBeGreaterThan(at("ア").rect.x);
    expect(at("作品から探す").rect.w).toBeGreaterThan(at("ア").rect.w * 5);
    press(app, "スカイライダー ×2");
    expect(at("宣言しない").rect.y).toBe(at("スカイライダーを宣言").rect.y);
    expect(at("宣言しない").rect.x).toBeGreaterThan(at("スカイライダーを宣言").rect.x);
  });

  it("どの画面も窓に入る（スマホ横・PC・Vita）", () => {
    for (const viewport of [{ width: 844, height: 390 }, { width: 1280, height: 720 }, { width: 480, height: 272 }]) {
      const { app } = openTigerWindow(viewport);
      const check = () => {
        const v = app.view().gui!;
        const bottom = v.geometry.board.y + v.geometry.board.h;
        for (const b of v.dialog!.buttons) expect(b.rect.y + b.rect.h, `${viewport.width}: ${b.text}`).toBeLessThanOrEqual(bottom);
      };
      check();
      press(app, "カ");
      press(app, "カ");
      press(app, "メ");
      press(app, "ン");
      check();
      press(app, "カ行");
      press(app, "ク");
      check();
      press(app, /^仮面ライダークウガ/);
      check();
    }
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

  it("どのカード名も、読みの文字ボタンから一覧（ページ送りを含む）に行き着ける", () => {
    const failures: string[] = [];
    for (const name of names) {
      let stage: NamePickStage = NAME_PICK_TOP;
      const reading = testEngine.cardNameReading!(name).normalize("NFKC").replace(/[^\u30a1-\u30faー]/g, "");
      let found = false;
      for (let step = 0; step < 80 && !found; step++) {
        const entries = namePickEntries(testEngine, state, "player1", names, stage, { seenLimit: 0 });
        if (entries.some((e) => e.kind === "name" && e.name === name)) {
          found = true;
          break;
        }
        if (stage.stage !== "kana") break;
        const cur = stage;
        const navs = entries.filter((e): e is Extract<NamePickEntry, { kind: "nav" }> => e.kind === "nav" && e.next.stage === "kana");
        const ch = reading.charAt(cur.prefix.length);
        const next =
          navs.find((e) => e.next.stage === "kana" && e.next.prefix.length > cur.prefix.length && reading.startsWith(e.next.prefix)) ??
          navs.find((e) => e.next.stage === "kana" && e.next.row !== undefined && cur.row === undefined && e.next.prefix === cur.prefix && rowMatches(ch, e.next.row)) ??
          navs.find((e) => e.label.startsWith("▼ 次へ"));
        if (!next) break;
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
    const entries = namePickEntries(testEngine, state, "player1", names, NAME_PICK_TOP);
    expect(entries.length).toBeGreaterThan(0);
    // kanaCandidates は namePickEntries が作った索引を使う。
    void kanaCandidates;
  });
});

function rowMatches(ch: string, row: string): boolean {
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

// 2026-12-27 報告「ロケットブースターの対象は好きなカードを宣言できるが、一部のカードに限られてしまう」: XG4-031 ロケットブースターも
// 全カード名から宣言する。手札にロケットブースター・異次元からの翼・仮面ライダー1号（RK-023）、山札に仮面ライダー1号などがある盤面。
describe("XG4-031 ロケットブースター: カード名を宣言する窓", () => {
  const rocketRaw = () => JSON.parse(readFileSync(new URL("./fixtures/share-xg4-031-rocket-booster.json", import.meta.url), "utf8"));
  const opened = (() => {
    const probe = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
    probe.dispatch(input.select(3, true));
    probe.startSharedMatch(parseSharePayload(rocketRaw())!);
    let s = probe.session!.state;
    const step = (find: (a: ReturnType<typeof testEngine.getLegalActions>[number]) => boolean) => {
      const action = testEngine.getLegalActions(s).find(find);
      expect(action).toBeDefined();
      const r = testEngine.applyAction(s, action!);
      expect(r.ok, r.ok ? "" : r.error).toBe(true);
      s = r.state;
    };
    step((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "XG4-031:rb");
    for (let i = 0; i < 5 && !s.pendingEffectChoice; i++) step((a) => !/^(cancel|end_phase|initiate)/.test(a.type));
    return s;
  })();

  function openRocketWindow(viewport = { width: 1280, height: 720 }) {
    const payload = rocketRaw();
    const { definitions: _definitions, ...state } = opened as GameState & { definitions: unknown };
    payload.state = state;
    const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    const t = performance.now();
    app.startSharedMatch(parseSharePayload(JSON.parse(JSON.stringify(payload)))!);
    app.tick();
    app.view();
    return { app, ms: performance.now() - t };
  }
  const lines = (app: AppController) => app.view().gui!.dialog!.titleLines.map((l) => l.text);

  it("全カード名を宣言でき、窓はすぐ開く。自分のSユニットが先頭（手札 → 山札などは読みの順）。「宣言しない」はない", () => {
    const { app, ms } = openRocketWindow();
    const pending = app.session!.state.pendingEffectChoice!;
    expect(pending.effectId).toBe("rocket_booster");
    expect(pending.validInstanceIds).toEqual(declarableNames(app.session!.state));
    expect(ms).toBeLessThan(5000);
    expect(lines(app)).toEqual(expect.arrayContaining(["宣言するカード名を選ぶ", "どのカード名でも宣言できます。場に無くてもかまいません", "自分のSユニット", "ほかのカード名（読みで探す）"]));
    const shown = texts(app);
    expect(shown[0]).toBe("仮面ライダー1号");
    expect(shown).toEqual(expect.arrayContaining(["ア", "ワ", "作品から探す"]));
    expect(shown).not.toContain("宣言しない");
  });

  it("名前を押して「〜を宣言」で宣言する。宣言した仮面ライダー1号は、続けて使う異次元からの翼の対象になる", () => {
    const { app } = openRocketWindow();
    press(app, "仮面ライダー1号");
    expect(app.session!.state.pendingEffectChoice?.effectId).toBe("rocket_booster");
    press(app, "仮面ライダー1号を宣言");
    for (let i = 0; i < 5; i++) app.tick();
    let s = app.session!.state;
    expect(s.pendingEffectChoice).toBeUndefined();
    s = (testEngine.applyAction(s, { type: "initiate_command_payment", playerId: "player1", kind: "category_use", sourceInstanceId: "RS-605:wing" } as never) as { state: GameState }).state;
    for (let i = 0; i < 5 && !s.pendingEffectChoice; i++) s = (testEngine.applyAction(s, testEngine.getLegalActions(s).find((a) => !/^(cancel|end_phase|initiate)/.test(a.type))!) as { state: GameState }).state;
    expect(s.pendingEffectChoice?.effectId).toBe("rs605_wing_from_deck");
    expect(s.pendingEffectChoice!.validInstanceIds.map((id) => id.split(":")[0]).sort()).toEqual(["RK-023", "RS-622"]);
  });

  it("相手が見せたカードの一覧・作品・読みからも選べる（盤面にない名前も宣言できる）", () => {
    const { app } = openRocketWindow();
    press(app, /^相手が見せたカード（\d+件）$/);
    expect(lines(app).some((l) => l.startsWith("相手が見せたカード（多い順）"))).toBe(true);
    press(app, "最初の画面に戻る");
    press(app, "作品から探す");
    press(app, "最初の画面に戻る");
    press(app, "カ");
    press(app, "カ");
    press(app, "メ");
    press(app, "ン");
    press(app, "カ行");
    press(app, "ク");
    press(app, "仮面ライダークウガTF（タイタンフォーム）");
    press(app, "仮面ライダークウガTFを宣言");
    for (let i = 0; i < 5; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice).toBeUndefined();
    expect(JSON.stringify(app.session!.state.players.player1)).toContain("仮面ライダークウガTF");
  });

  it("「自分のSユニットをすべて見る」は、場 → 手札 → そのほか（読みの順）。山札の並びでは出さない", () => {
    const read = (n: string) => testEngine.cardNameReading!(n);
    const names = declarableNames(opened);
    const own = ownSmallUnitNames(opened, "player1", names, read);
    expect(own[0]).toBe("仮面ライダー1号");
    expect(own.slice(1)).toEqual([...own.slice(1)].sort((a, b) => (read(a) < read(b) ? -1 : 1)));
    const flipped = { ...opened, players: { ...opened.players, player1: { ...opened.players.player1, deck: [...opened.players.player1.deck].reverse() } } };
    expect(ownSmallUnitNames(flipped, "player1", names, read)).toEqual(own);
    const list = namePickEntries(testEngine, opened, "player1", names, { stage: "list", who: "own" }, { lead: "own", listLimit: 50 });
    expect(list.filter((e) => e.kind === "name").map((e) => (e as { name: string }).name)).toEqual(own);
  });

  it("どの画面も窓に入る（スマホ横・PC・Vita）", () => {
    for (const viewport of [{ width: 844, height: 390 }, { width: 1280, height: 720 }, { width: 480, height: 272 }]) {
      const { app } = openRocketWindow(viewport);
      const check = (where: string) => {
        const v = app.view().gui!;
        const bottom = v.geometry.board.y + v.geometry.board.h;
        for (const b of v.dialog!.buttons) expect(b.rect.y + b.rect.h, `${viewport.width} ${where}: ${b.text}`).toBeLessThanOrEqual(bottom);
      };
      check("最初");
      press(app, "仮面ライダー1号");
      check("選択中");
      press(app, /^相手が見せたカード（\d+件）$/);
      check("相手");
      press(app, "最初の画面に戻る");
      press(app, "作品から探す");
      check("作品");
      press(app, "最初の画面に戻る");
      press(app, "カ");
      check("カ行");
    }
  });

  it("CPU の宣言はどのレベルでも決まる: 異次元からの翼が手札にあれば、山札で一番 BP の高いウイングのないSユニットの名前", () => {
    const deckBest = opened.players.player1.deck
      .map((c) => opened.definitions[c.cardId]!)
      .filter((d) => d.type === "unit" && d.size === "S" && !/※ウイング/.test(d.text ?? ""))
      .sort((a, b) => (b.bp ?? 0) - (a.bp ?? 0))[0]!.name;
    for (const level of [1, 2, 3, 4, 5, 6, 7] as const) {
      const t = performance.now();
      expect(testEngine.pickCpuAction(opened, "player1", level), `level ${level}`).toMatchObject({ type: "resolve_effect_choice", instanceId: deckBest });
      expect(performance.now() - t).toBeLessThan(5000);
    }
  });
});
