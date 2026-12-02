import { describe, expect, it } from "vitest";
import { pickCpuAction } from "./index";
import { deckProfile } from "./deckProfile";
import { guardKeyCharges } from "./level1";
import { getLegalActions } from "../core/legalActions";
import { deckCards, inst, powerCards, st } from "../cardSpec/RK1-001-021.helpers";

describe("デッキの方針（deckProfile）", () => {
  it("デッキで一番重いカードの必要パワーを数える", () => {
    const s = st({ phase: "charge", player1: { hand: [inst("RS-508", "h")], deck: [inst("RS-506", "d"), ...deckCards(3)] } });
    // RS-508 ゴーオンレッド・RS-506 バスオン と TST-OP（必要パワー 0）のうち一番重いもの。
    const expected = Math.max(...["RS-508", "RS-506", "TST-OP"].map((id) => Number(s.definitions[id]?.powerCost ?? 0)));
    expect(deckProfile(s, "player1").maxPowerCost).toBe(expected);
  });

  it("Lv3〜5: パワーがデッキの一番重いカードに届いていれば、手札のユニットをパワーに置かない", () => {
    const s = st({
      phase: "charge",
      player1: { hand: [inst("RS-508", "h")], power: powerCards(12), command: [inst("TST-OP", "c")], deck: deckCards(10) },
      player2: { deck: deckCards(10, "e") },
    });
    for (const level of [3, 4, 5] as const) {
      expect(pickCpuAction(s, "player1", level)?.type).not.toBe("charge_power");
    }
  });

  it("切り札（一番重い合体ユニット）と、合体の文に名前が出る自分のカードをキーカードにする。コマンドを手札に戻すカードがあれば commandRecovery", () => {
    const s = st({
      phase: "charge",
      player1: { hand: [inst("XG6-020", "u")], deck: [inst("XG6-019", "db"), inst("XG6-006", "dt"), inst("XG1-088", "bk"), ...deckCards(3)] },
    });
    const prof = deckProfile(s, "player1");
    expect([...prof.keyCards].sort()).toEqual(["XG6-006", "XG6-019", "XG6-020"]);
    expect(prof.commandRecovery).toBe(true);
  });

  it("keyCardGuard: 最後の 1 枚の切り札はパワーに置かない。コマンドには、コマンドを手札に戻すカードがデッキにあるときだけ置く。残りがあれば置ける", () => {
    const board = (deck: ReturnType<typeof inst>[]) =>
      st({ phase: "charge", player1: { hand: [inst("XG6-020", "u"), inst("RS-150", "pr")], deck: [...deck, ...deckCards(5)] }, player2: { deck: deckCards(5, "e") } });
    const kinds = (s: ReturnType<typeof board>) =>
      guardKeyCharges(s, "player1", getLegalActions(s).filter((a) => a.playerId === "player1"))
        .filter((a) => a.type === "charge_power" || a.type === "charge_command")
        .map((a) => `${a.type}:${"instanceId" in a ? a.instanceId : ""}`)
        .sort();
    // 回収手段なし: 切り札はどちらにも置かない（ほかのカードは置ける）。
    expect(kinds(board([]))).toEqual(["charge_command:RS-150:pr", "charge_power:RS-150:pr"]);
    // XG1-088 バイクル（自軍コマンドを手札に戻す）がある: コマンドには置ける。
    expect(kinds(board([inst("XG1-088", "bk")]))).toEqual(["charge_command:RS-150:pr", "charge_command:XG6-020:u", "charge_power:RS-150:pr"]);
    // 山札にもう 1 枚あっても、手札の 1 枚は切り札の道筋の部品なので（回収手段がなければ）チャージしない。
    expect(kinds(board([inst("XG6-020", "u2")]))).toEqual(["charge_command:RS-150:pr", "charge_power:RS-150:pr"]);
  });

  it("keyCardGuard: 3 枚まで入れられるので、要る枚数より多く手札にあれば 1 枚はチャージしてよい", () => {
    const s = st({
      phase: "charge",
      player1: { hand: [inst("XG6-020", "u"), inst("XG6-020", "u2"), inst("RS-150", "pr")], deck: deckCards(5) },
      player2: { deck: deckCards(5, "e") },
    });
    const kinds = guardKeyCharges(s, "player1", getLegalActions(s).filter((a) => a.playerId === "player1"))
      .filter((a) => a.type === "charge_power" || a.type === "charge_command")
      .map((a) => `${a.type}:${"instanceId" in a ? a.instanceId : ""}`);
    expect(kinds).toContain("charge_power:XG6-020:u");
    expect(kinds).toContain("charge_command:XG6-020:u2");
  });

  it("keyCardGuard: 切り札が複数あれば、一番近い道筋の部品だけ守る（遠い方のマックスオージャはチャージしてよい）", () => {
    // 手札にアバレマックスとアバレッド（アバレマックスの道筋がそろっている）、マックスオージャだけ（スティラコサウルスが無い）。
    const s = st({
      phase: "charge",
      player1: { hand: [inst("XG3-023", "am"), inst("RS-054", "ar"), inst("XG3-026", "mo")], deck: [inst("XG3-027", "st"), inst("XG3-026", "mo2"), ...deckCards(5)] },
      player2: { deck: deckCards(5, "e") },
    });
    const kinds = guardKeyCharges(s, "player1", getLegalActions(s).filter((a) => a.playerId === "player1"))
      .filter((a) => a.type === "charge_power" || a.type === "charge_command")
      .map((a) => `${a.type}:${"instanceId" in a ? a.instanceId : ""}`)
      .sort();
    expect(kinds).toEqual(["charge_command:XG3-026:mo", "charge_power:XG3-026:mo"]);
  });

  it("追加条件でつながるゾードアップも切り札にする（Wb爆龍: マックスオージャ ← スティラコサウルス ← アバレマックスのコマンド、アバレマックス ← アバレッド）", () => {
    const s = st({
      phase: "charge",
      player1: { hand: [inst("XG3-026", "mo"), inst("XG3-027", "st")], deck: [inst("XG3-023", "am"), inst("RS-054", "ar"), inst("RS-041", "tr"), ...deckCards(3)] },
    });
    const prof = deckProfile(s, "player1");
    expect([...prof.keyCards].sort()).toEqual(["RS-054", "XG3-023", "XG3-026", "XG3-027"]);
    expect(prof.commandEnablers.map((e) => ({ features: e.features, enablers: [...e.enablers], gated: [...e.gated] }))).toEqual([
      { features: ["スティライザー"], enablers: ["XG3-023"], gated: ["XG3-027"] },
    ]);
  });

  it("「－」のゾードダウンより軽くても、一番重い「+」のゾードアップを切り札にする（マジレンジャー: 魔法鉄神トラベリオン ← トラベリオンエクスプレス）", () => {
    const s = st({ phase: "charge", player1: { hand: [inst("RS-328", "tv")], deck: [inst("RS-329", "te"), inst("RS-335", "lb"), ...deckCards(3)] } });
    expect([...deckProfile(s, "player1").keyCards].sort()).toEqual(["RS-328", "RS-329"]);
  });

  it("keyCardGuard: 条件のカード（スティラコサウルス）を手札に持ち、条件をまだ満たしていなければ、満たすカード（アバレマックス）をコマンドに置く", () => {
    const board = (command: ReturnType<typeof inst>[]) =>
      st({
        phase: "charge",
        player1: { hand: [inst("XG3-027", "st"), inst("XG3-023", "am"), inst("RS-041", "tr")], command, deck: [inst("XG3-026", "mo"), inst("XG3-023", "am2"), ...deckCards(5)] },
        player2: { deck: deckCards(5, "e") },
      });
    const kinds = (s: ReturnType<typeof board>) =>
      guardKeyCharges(s, "player1", getLegalActions(s).filter((a) => a.playerId === "player1"))
        .filter((a) => a.type === "charge_power" || a.type === "charge_command")
        .map((a) => `${a.type}:${"instanceId" in a ? a.instanceId : ""}`)
        .sort();
    expect(kinds(board([]))).toEqual(["charge_command:XG3-023:am"]);
    // もうコマンドにアバレマックスがあれば、ふつうに選ぶ（切り札・素材はパワーに置かない。最後の 1 枚のスティラコサウルスはどちらにも置かない）。
    expect(kinds(board([inst("XG3-023", "amc")]))).toEqual(["charge_command:RS-041:tr", "charge_command:XG3-023:am", "charge_power:RS-041:tr"]);
    expect(pickCpuAction(board([]), "player1", 5)).toMatchObject({ type: "charge_command", instanceId: "XG3-023:am" });
  });

  it("Lv5: 切り札とその素材しか手札になくても、チャージフェイズで止まらない（フェイズを終えられる）", () => {
    const s = st({
      phase: "charge",
      player1: { hand: [inst("XG6-020", "u")], power: powerCards(3), command: [inst("TST-OP", "c")], deck: deckCards(10) },
      player2: { deck: deckCards(10, "e") },
    });
    const a = pickCpuAction(s, "player1", 5);
    expect(a).not.toBeNull();
    expect(a?.type).not.toBe("charge_power");
  });
});
