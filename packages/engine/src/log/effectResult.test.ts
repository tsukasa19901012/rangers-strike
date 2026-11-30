// 効果の選択の「処理の結果」をログに書く（log/effectResult.ts）。2026-11-29「赤射を使った場合、対象としたユニットがログに出力されない。
// 効果を解決ではなく、処理の結果を記載してほしい」。
import { describe, expect, it } from "vitest";
import { inst, pick, played, powerCards, releasedCat, resolveAll, rushBoard, sUnit, deckCards } from "../cardSpec/RM1-001-021.helpers";
import type { GameState } from "../types/game";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import { redactNewLogLines } from "../view/viewFor";
import { act as specAct, actLegal as specActLegal, inst as sInst, powerCards as specPower, specState } from "../cardSpec/RS1-001-023.helpers";
import { createResultCutter, effectResultNotice, noteResultOnLine, takeFallbackMoves } from "./effectResult";
import { formatGameLog } from "./formatLog";

const MALE = sUnit("SPEC-MALE", { category: "OT", bp: 2000, features: ["男"] });
const board = (p1: Partial<GameState["players"]["player1"]> = {}) => rushBoard(p1, {}, [MALE]);
const PVP = { player1: "あなた", player2: "相手" } as const;
const texts = (s: GameState, from: number) => s.log.slice(from).map((e) => formatGameLog(e, s.definitions));

describe("効果の選択の処理の結果（RM-002 赤射）", () => {
  it("◎2つ目: 選んだユニットに特徴「レッド」を追加したことを書く", () => {
    const s0 = played(board({ hand: [inst("RM-002", "op")], command: releasedCat("OT", 1), power: powerCards(2), rush: [inst("SPEC-MALE", "u")] }), "RM-002:op");
    const s = resolveAll(pick(pick(s0, "add_red"), "SPEC-MALE:u"));
    expect(texts(s, s0.log.length)).toEqual([
      "あなたの「赤射」の効果 → 選択：特徴「レッド」を追加",
      "あなたの「赤射」の効果 → あなたのラッシュエリアの「SPEC-MALE」の特徴に「レッド」を追加",
    ]);
  });

  it("◎1つ目: 山札から出したカードと、山札のシャッフルを書く", () => {
    const s0 = played(
      board({ hand: [inst("RM-002", "op")], command: releasedCat("OT", 1), power: powerCards(2), deck: [inst("RM-025", "h"), ...deckCards(3)] }),
      "RM-002:op",
    );
    const s = resolveAll(pick(pick(s0, "sharivan_rush"), "RM-025:h"));
    expect(texts(s, s0.log.length).at(-1)).toBe("あなたの「赤射」の効果 → あなたの山札の「宇宙刑事シャリバン」をラッシュエリアに出した（山札をシャッフル）");
  });

  it("選択の行は増やさない（ログの行数を数える処理があるため。行の後ろに書き足すだけ）", () => {
    const s0 = played(board({ hand: [inst("RM-002", "op")], command: releasedCat("OT", 1), power: powerCards(2), rush: [inst("SPEC-MALE", "u")] }), "RM-002:op");
    const s1 = pick(s0, "add_red");
    const s2 = pick(s1, "SPEC-MALE:u");
    expect(s2.log.length - s1.log.length).toBe(1);
    expect(s2.log.at(-1)).toMatch(/\|res=ft,SPEC-MALE:u,player1\.rush,レッド$/);
  });
});

describe("RK-013 Jパワー", () => {
  it("重ねたことと、Lユニットになったこと・特徴「人型」の追加を書く", () => {
    const s0 = played(board({ hand: [inst("RK-013", "jp")], command: releasedCat("MA", 1), power: powerCards(4), rush: [inst("SPEC-MALE", "u")] }), "RK-013:jp");
    const s = resolveAll(pick(s0, "SPEC-MALE:u"));
    const line = texts(s, s0.log.length).find((l) => l.includes("Jパワー」の効果 →"));
    expect(line).toBe("あなたの「Jパワー」の効果 → 「Jパワー」をあなたのラッシュエリアの「SPEC-MALE」に重ねた、「SPEC-MALE」がLユニットになった、「SPEC-MALE」の特徴に「人型」を追加");
  });
});

describe("非公開のカードの名前", () => {
  const defs = createStarterGame({ player1Starter: "abarenoh", player2Starter: "abarenoh", seed: 7 }).definitions;
  const cardId = Object.keys(defs).find((id) => defs[id]!.type === "unit")!;
  const name = defs[cardId]!.name;
  const res = (owner: string) => `res=mv,${cardId}-5,${owner}.deck,${owner}.hand,h`;

  it("見せずに手札に入れたカードは、CPU の手札なら名前を伏せ、自分の手札なら名前を出す", () => {
    expect(effectResultNotice(res("player2"), "player2", defs, { player1: "あなた", player2: "CPU" })).toBe("CPUの山札のカード1枚を手札に加えた");
    expect(effectResultNotice(res("player1"), "player1", defs, { player1: "あなた", player2: "CPU" })).toBe(`あなたの山札の「${name}」を手札に加えた`);
  });

  it("公開したカード（p）は相手の手札に入っても名前を出す", () => {
    const shown = res("player2").replace(/,h$/, ",p");
    expect(effectResultNotice(shown, "player2", defs, { player1: "あなた", player2: "CPU" })).toBe(`CPUの山札の「${name}」を手札に加えた`);
  });

  it("対人戦: 相手が山札から見せずに手札に入れたカードは、こちらのログでは「カード」になる（redactNewLogLines）", () => {
    const before = createStarterGame({ player1Starter: "abarenoh", player2Starter: "abarenoh", seed: 7 });
    // 山札に同じカードがほかにない1枚（山札の並びが変わるので、同じカードが山札に残っていると本人のログでも伏せる）。
    const deck = before.players.player2.deck;
    const drawn = deck.find((c) => deck.filter((d) => d.cardId === c.cardId).length === 1)!;
    const line = `player2|resolve_effect_choice|RS-059|マジブルー|x_effect:${drawn.instanceId}|res=mv,${drawn.instanceId},player2.deck,player2.hand,h`;
    const after: GameState = {
      ...before,
      players: {
        ...before.players,
        player2: { ...before.players.player2, deck: deck.filter((c) => c !== drawn), hand: [...before.players.player2.hand, drawn] },
      },
      log: [...before.log, line],
    };
    const forViewer = redactNewLogLines(before, after, "player1")[0]!;
    expect(forViewer).not.toContain(drawn.instanceId);
    expect(formatGameLog(forViewer, before.definitions, PVP)).toBe("相手の「マジブルー」の効果 → 相手の山札のカード1枚を手札に加えた");
    // 選んだ本人は選択の窓でそのカードを見ている。
    const looking = { ...before, pendingEffectChoice: { playerId: "player2", validInstanceIds: [drawn.instanceId], selectedInstanceIds: [] } } as unknown as GameState;
    const forOwner = redactNewLogLines(looking, after, "player2")[0]!;
    expect(formatGameLog(forOwner, before.definitions, { player1: "相手", player2: "あなた" })).toBe(
      `あなたの「マジブルー」の効果 → あなたの山札の「${before.definitions[drawn.cardId]!.name}」を手札に加えた`,
    );
  });
});

describe("結果の文", () => {
  const defs = createStarterGame({ player1Starter: "abarenoh", player2Starter: "abarenoh", seed: 7 }).definitions;
  const [a, b] = Object.keys(defs).filter((id) => defs[id]!.type === "unit");
  const labels = { player1: "あなた", player2: "CPU" } as const;
  it("同じ行き先の移動はまとめ、相手のカードには持ち主を付ける", () => {
    const part = `res=mv,${a}-1,player1.discard,player1.deck_bottom,p;mv,${b}-2,player1.discard,player1.deck_bottom,p`;
    expect(effectResultNotice(part, "player1", defs, labels)).toBe(`あなたの捨札の「${defs[a!]!.name}」「${defs[b!]!.name}」を山札の下に置いた`);
    const enemy = `res=mv,${a}-1,player2.battle,player2.discard,p;dm,player2,1`;
    expect(effectResultNotice(enemy, "player1", defs, labels)).toBe(`CPUのバトルエリアの「${defs[a!]!.name}」を捨札に置いた、CPUに1ダメージ`);
  });
  it("撃破（d）は「撃破した」。撃破されて捨札以外に置かれたときは行き先も書く", () => {
    const na = defs[a!]!.name;
    expect(effectResultNotice(`res=mv,${a}-1,player2.battle,player2.discard,p,d`, "player1", defs, labels)).toBe(`CPUのバトルエリアの「${na}」を撃破した`);
    expect(effectResultNotice(`res=mv,${a}-1,player2.rush,player2.power,p,d`, "player1", defs, labels)).toBe(`CPUのラッシュエリアの「${na}」を撃破した（パワーゾーンに置いた）`);
  });
  it("相手のエリアに出したときは行き先にも持ち主を付ける", () => {
    const na = defs[a!]!.name;
    expect(effectResultNotice(`res=mv,${a}-1,player2.discard,player1.rush,p`, "player1", defs, labels)).toBe(`CPUの捨札の「${na}」をあなたのラッシュエリアに出した`);
  });
  it("重ねた・ホールド・SP・BP（エリアは同じカードの最初の項目にだけ付ける）", () => {
    const part = `res=st,${a}-1,player1.hand,${b}-2,player1.rush;hd,${b}-2,player1.command;sp,${a}-1,player1.rush,1/4;bp,${a}-1,player1.rush,2000,6000`;
    const [na, nb] = [defs[a!]!.name, defs[b!]!.name];
    expect(effectResultNotice(part, "player1", defs, labels)).toBe(
      `あなたの手札の「${na}」をあなたのラッシュエリアの「${nb}」に重ねた、「${nb}」をホールドした、「${na}」をSP1/4にした、「${na}」のBP 2000→6000`,
    );
  });
});

describe("自動で解決した効果（選択なし）の結果", () => {
  it("手札から使ったカードそのものが捨札に置かれたことは書かず、ほかの変化だけを書く（noteResultOnLine）", () => {
    const before = createStarterGame({ player1Starter: "abarenoh", player2Starter: "abarenoh", seed: 7 });
    const used = before.players.player1.hand[0]!;
    const drawn = before.players.player1.deck.find((c) => c.cardId !== used.cardId)!;
    const after: GameState = {
      ...before,
      players: {
        ...before.players,
        player1: {
          ...before.players.player1,
          hand: [...before.players.player1.hand.slice(1), drawn],
          deck: before.players.player1.deck.filter((c) => c !== drawn),
          discard: [...before.players.player1.discard, used],
        },
      },
    };
    const name = before.definitions[used.cardId]!.name;
    const line = noteResultOnLine(`player1|play_counter|${used.cardId}|${name}|x`, before, after);
    expect(line).toBe(`player1|play_counter|${used.cardId}|${name}|x|res=mv,${drawn.instanceId},player1.deck,player1.hand,h`);
    expect(noteResultOnLine(`player1|play_counter|${used.cardId}|${name}|x`, before, { ...after, players: { ...after.players, player1: { ...after.players.player1, hand: before.players.player1.hand.slice(1), deck: before.players.player1.deck } } })).toBe(`player1|play_counter|${used.cardId}|${name}|x`);
  });

  it("結果の印は「→」の文がまだない行にだけ足す（formatGameLog）", () => {
    const defs = createStarterGame({ player1Starter: "abarenoh", player2Starter: "abarenoh", seed: 7 }).definitions;
    const id = Object.keys(defs).find((k) => defs[k]!.type === "unit")!;
    const n = defs[id]!.name;
    expect(formatGameLog(`player1|named_effect|${id}|${n}|x|res=mv,${id}-1,player2.battle,player2.discard,p,d`, defs)).toBe(`あなたの「${n}」の効果が発動 → CPUのバトルエリアの「${n}」を撃破した`);
  });
});

describe("同じ操作で解決した効果が2つ以上あるとき（効果ごとに区切る）", () => {
  const base = createStarterGame({ player1Starter: "abarenoh", player2Starter: "abarenoh", seed: 7 });
  const [x, y] = base.players.player1.hand;
  const unitId = Object.keys(base.definitions).find((id) => base.definitions[id]!.type === "unit")!;
  const name = base.definitions[unitId]!.name;
  const toDiscard = (s: GameState, card: typeof x): GameState => ({
    ...s,
    players: {
      ...s.players,
      player1: { ...s.players.player1, hand: s.players.player1.hand.filter((c) => c !== card), discard: [...s.players.player1.discard, card!] },
    },
  });

  it("区切りごとに、その区切りの変化をその区切りの行に書く（createResultCutter）", () => {
    const logs: string[] = [];
    let s = base;
    const cut = createResultCutter(s, logs);
    // 1つ目の効果: x を捨札に置き、行は state.log に書く。
    s = { ...toDiscard(s, x), log: [...s.log, `player1|named_effect|${unitId}|${name}|a`] };
    s = cut(s);
    // 2つ目の効果: y を捨札に置き、行はあとで返す logs に書く。
    s = toDiscard(s, y);
    logs.push(`player1|named_effect|${unitId}|${name}|b`);
    s = cut(s);
    expect(s.log.at(-1)).toBe(`player1|named_effect|${unitId}|${name}|a|res=mv,${x!.instanceId},player1.hand,player1.discard,p`);
    expect(logs).toEqual([`player1|named_effect|${unitId}|${name}|b|res=mv,${y!.instanceId},player1.hand,player1.discard,p`]);
    // 手で作った盤面（updatePlayer を通さない）なので、移動は差分で書く。予備の差分の目印（effectResultGuard.setup.ts）は外す。
    expect(takeFallbackMoves()).toHaveLength(2);
  });

  it("1つの区切りに効果の行が2つあるときは、どちらの結果か分けられないので書かない", () => {
    const logs: string[] = [];
    const cut = createResultCutter(base, logs);
    const s = { ...toDiscard(toDiscard(base, x), y), log: [...base.log, `player1|named_effect|${unitId}|${name}|a`, `player1|named_effect|${unitId}|${name}|b`] };
    expect(cut(s).log.slice(base.log.length)).toEqual([`player1|named_effect|${unitId}|${name}|a`, `player1|named_effect|${unitId}|${name}|b`]);
  });

  it("区切りにバトルなどルールの処理の行があれば、その変化を効果の結果に混ぜない", () => {
    const logs: string[] = [];
    const cut = createResultCutter(base, logs);
    const s = { ...toDiscard(base, x), log: [...base.log, `player1|named_effect|${unitId}|${name}|a`, `player1|battle|${unitId}|${name}|${name}:3000vs2000`] };
    expect(cut(s).log.at(-2)).toBe(`player1|named_effect|${unitId}|${name}|a`);
  });

  it("RS-014 ファイブテクター: 迎撃のバトルで撃破したユニットを書く（無効になったストライクの行があっても書く）", () => {
    const striker = sInst("CS-S1", "striker");
    const guard = { ...sInst("CS-S1", "gs"), bpModifier: 5000 };
    let s = specState(["RS-014", "RS-018", "RS-097"], {
      phase: "battle",
      activePlayer: "player1",
      player1: { battle: [striker] },
      player2: { operation: [sInst("RS-014", "ft")], rush: [guard, sInst("CS-BIG", "guard")], battle: [], hand: [], command: [], power: specPower(4, "e") },
    });
    s = specAct(s, { type: "strike", playerId: "player1", instanceId: striker.instanceId });
    const from = s.log.length;
    s = specActLegal(s, (a) => a.type === "five_tech_intercept" && a.interceptInstanceId === guard.instanceId);
    expect(texts(s, from).find((l) => l.includes("ファイブテクター"))).toMatch(/→ あなたのバトルエリアの「[^」]+」を撃破した$/);
  });
});
