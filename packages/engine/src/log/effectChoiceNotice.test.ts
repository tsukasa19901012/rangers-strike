import { describe, expect, it } from "vitest";
import { formatGameLog, isNoteworthyResolveEffectChoice } from "./formatLog";
import { shouldSuppressChoiceNoticeEffect } from "./effectChoiceNotice";

describe("effect choice notices", () => {
  it("formats armor attack resolve with target", () => {
    const entry =
      "player2|resolve_effect_choice|RS-046|パトアーマー|armor_attack:テストユニット";
    expect(isNoteworthyResolveEffectChoice("armor_attack:テストユニット")).toBe(true);
    expect(formatGameLog(entry, {})).toBe(
      "CPUの「パトアーマー」がアーマーアタックを発動 → 「テストユニット」をパワーへ",
    );
  });

  it("formats multi-target moss blizzard resolve", () => {
    const entry =
      "player2|resolve_effect_choice|RS-040|モスラ|moss_blizzard:コマンドA、コマンドB";
    expect(isNoteworthyResolveEffectChoice("moss_blizzard:コマンドA、コマンドB")).toBe(true);
    expect(formatGameLog(entry, {})).toContain("「コマンドA」「コマンドB」");
    expect(formatGameLog(entry, {})).toContain("モスブリザード");
  });

  it("formats grant_sp1 NC as SP1 not SP+1", () => {
    const entry = "player1|number_combo|RS-054|アバレッド|sp1";
    expect(formatGameLog(entry, {})).toBe("あなたの「アバレッド」がNCを発動（SP1）");
  });

  it("formats pink storm NC resolve", () => {
    const entry =
      "player1|resolve_effect_choice|RS-060|ピンクストーム|pink_storm:敵ユニット";
    expect(formatGameLog(entry, {})).toBe(
      "あなたの「ピンクストーム」がピンクストームを発動 → 「敵ユニット」を山札の上へ",
    );
  });

  it("formats rescue activity and ruin excavation resolve", () => {
    expect(
      formatGameLog(
        "player1|resolve_effect_choice|RS-072|レスキュー活動|rescue_activity:メカA",
        {},
      ),
    ).toContain("メカA");
    expect(
      formatGameLog(
        "player2|resolve_effect_choice|RS-121|遺跡発掘|ruin_excavation:ユニットB",
        {},
      ),
    ).toContain("ユニットB");
    expect(isNoteworthyResolveEffectChoice("rescue_activity:メカA")).toBe(true);
    expect(isNoteworthyResolveEffectChoice("ruin_excavation:ユニットB")).toBe(true);
  });

  it("suppresses interim choice notices for configured effects", () => {
    expect(shouldSuppressChoiceNoticeEffect("armor_attack")).toBe(true);
    expect(shouldSuppressChoiceNoticeEffect("rescue_activity")).toBe(true);
    expect(shouldSuppressChoiceNoticeEffect("moss_breaker")).toBe(false);
  });

  it("ignores non-target resolve details", () => {
    expect(isNoteworthyResolveEffectChoice("tyranno_sonic:own_only")).toBe(false);
    expect(isNoteworthyResolveEffectChoice("judgment_sword:2")).toBe(false);
  });

  // A 352-game log scan (2026-11-16) showed internal names: 「self_damageを発動」, 「dark_dual_blade_commandを発動」,
  // 「V-1システム (destroy_effect)」, a battle against 「cancelled」, 「pink_storm:move」 as a card name.
  it("never shows an internal effect id, action or marker", () => {
    const defs = { "RS-102": { name: "五の槍サーガイン" }, "RS-454": { name: "テストユニット" }, "RS-054": { name: "アバレッド" } } as never;
    expect(formatGameLog("player2|resolve_effect_choice|RS-102|五の槍サーガイン|dark_dual_blade_command:仮面ライダーW・CT", defs)).not.toMatch(/[a-z]_[a-z]/);
    expect(formatGameLog("player1|named_effect|RS-054|アバレッド|self_damage", defs)).toBe("あなたの「アバレッド」の効果が発動");
    expect(formatGameLog("player2|destroy_effect|RS-054|アバレッド|choice:some_effect", defs)).toBe("CPUの「アバレッド」の撃破されたときの効果");
    expect(formatGameLog("player2|battle|RS-454-60|RS-454-60|cancelled", defs)).toBe("CPUの「テストユニット」のバトルは行われなかった");
    expect(formatGameLog("player1|resolve_effect_choice|RS-102|五の槍サーガイン|pink_storm:move", defs)).toBe("あなたの「五の槍サーガイン」のピンクストームを解決");
    expect(formatGameLog("player2|joint_combo_l|RS-054|アバレッド|rk_passive:ride_grant_ability", defs)).toContain("「Lユニット」");
    expect(isNoteworthyResolveEffectChoice("armor_attack:place_in_power")).toBe(false);
    // A one-word id with a label keeps it (XG3-046 キングストーンフラッシュ).
    expect(formatGameLog("player1|number_combo|RS-054|アバレッド|choice:kingusutonfurashu", defs)).toBe("あなたの「アバレッド」がNCでキングストーンフラッシュの対象選択");
  });
});

describe("プレイヤーの呼び名", () => {
  it("呼び名を渡すと、その名前で書く（対人戦の「相手」）", () => {
    const labels = { player1: "あなた", player2: "相手" } as const;
    expect(formatGameLog("player2|draw", {}, labels)).toBe("相手が1枚ドローした");
    expect(formatGameLog("player1|draw", {}, labels)).toBe("あなたが1枚ドローした");
    expect(formatGameLog("player2|draw", {})).toBe("CPUが1枚ドローした");
  });
});

// 2026-12-02 タカカンの報告から: カテゴリを宣言する効果は、宣言したカテゴリをログに書く（相手にも分かること）。
describe("カテゴリの宣言のログ", () => {
  const defs = { "XG7-055": { name: "サイクロン・ドーパント" } } as never;

  it("XG6-060 タカカン: 1行で、選んだコマンド（持ち主）と追加したカテゴリ", () => {
    // コマンドを選んだ行は出さない（次のカテゴリの行が選んだコマンドも書く）。
    expect(formatGameLog("player2|resolve_effect_choice|XG6-060|タカカン|xg6060_pick_command:XG7-055-4:player1", defs)).toBe("");
    expect(formatGameLog("player2|resolve_effect_choice|XG6-060|タカカン|xg6060_category:XG7-055-4:WB:player1", defs)).toBe(
      "CPUの「タカカン」の効果 → あなたのコマンド「サイクロン・ドーパント」にカテゴリ「WB」を追加（このターン）",
    );
  });

  it("持ち主のない前の版のログ（共有された盤面）も読める", () => {
    expect(formatGameLog("player2|resolve_effect_choice|XG6-060|タカカン|xg6060_category:XG7-055-4:WB", defs)).toBe(
      "CPUの「タカカン」の効果 → コマンド「サイクロン・ドーパント」にカテゴリ「WB」を追加（このターン）",
    );
  });

  it("RS-524 呉越同舟・XG3-020・XG1-006: 宣言したカテゴリ", () => {
    expect(formatGameLog("player2|resolve_effect_choice|RS-524|呉越同舟|rs524_goetsu_category:DA", {})).toBe("CPUの「呉越同舟」の効果 → カテゴリ「DA」を宣言");
    expect(formatGameLog("player1|resolve_effect_choice|XG3-020|クワガライジャー|xg3020_raiga_issen_declare:OT", {})).toBe(
      "あなたの「クワガライジャー」の効果 → カテゴリ「OT」を宣言",
    );
    expect(formatGameLog("player2|resolve_effect_choice|XG1-006|レッドワン|xg1_006_declare_category:MA", {})).toBe("CPUの「レッドワン」の効果 → カテゴリ「MA」を宣言");
  });
});

// 横展開（2026-12-02）: 選ばなかった選択（skip_effect_choice → `effectId:skipped`）は「効果を解決」ではなく「選ばなかった」。
describe("選ばなかった選択のログ", () => {
  it("「…の効果 → 選ばなかった」", () => {
    expect(formatGameLog("player2|resolve_effect_choice|RK-022|ライダーパス|rider_pass_card:skipped", {})).toBe("CPUの「ライダーパス」の効果 → 選ばなかった");
    expect(formatGameLog("player1|resolve_effect_choice|RK-140|仮面ライダー電王LF|densha_giri:skipped", {})).toBe("あなたの「仮面ライダー電王LF」の効果 → 選ばなかった");
  });
});

// 横展開（2026-12-02）: 「効果を解決」だけだった行の書き方。
describe("中身のなかった選択の行", () => {
  const defs = { "RS-062": { name: "レッドファルコン" }, "SPEC-C1": { name: "カードA" } } as never;
  it("途中の選択（|step）は出さない", () => {
    expect(formatGameLog("player1|resolve_effect_choice|RK-087|ゼクトマイザー|rk087_zectmizer_order:SPEC-E4:b|step", defs)).toBe("");
  });
  it("結果が盤面に出ない最後の選択は、選んだ公開カード（|tg=）", () => {
    expect(formatGameLog("player2|resolve_effect_choice|RK-005|超電子ダイナモ|rk005_dynamo:RS-062-7|tg=RS-062-7,player1", defs)).toBe(
      "CPUの「超電子ダイナモ」の効果 → 対象：あなたの「レッドファルコン」",
    );
  });
  it("印のトークン・見せたカード・宣言", () => {
    expect(formatGameLog("player1|resolve_effect_choice|RS-593|バルカ|to_power_on_destroy:power", defs)).toBe("あなたの「バルカ」の効果 → 選択：パワーゾーンに置く");
    expect(formatGameLog("player1|resolve_effect_choice|XG4-026|天空勇者マジシャイン|xg4026_lamp_hold:skip", defs)).toBe("あなたの「天空勇者マジシャイン」の効果 → 選ばなかった");
    expect(formatGameLog("player2|resolve_effect_choice|RK-127|仮面ライダーカリス|rk127_chalice_arrow:SPEC-C1,SPEC-C1", defs)).toBe("CPUの「仮面ライダーカリス」の効果 → 見せた：「カードA」「カードA」");
    expect(formatGameLog("player2|resolve_effect_choice|XG4-031|ロケットブースター|rocket_booster:アナザーアギト", defs)).toBe("CPUの「ロケットブースター」の効果 → 宣言：「アナザーアギト」");
    expect(formatGameLog("player1|resolve_effect_choice|RS-594|ガンパード|rs594_gunpard_gun:reveal:仮面ライダーガタックRF、カードB", defs)).toBe("あなたの「ガンパード」の効果 → 見せた：「仮面ライダーガタックRF」「カードB」");
    expect(formatGameLog("player1|resolve_effect_choice|RS-186|プロバイダーベース|purobaidabesu_deck_top:none", defs)).toBe("あなたの「プロバイダーベース」の効果 → 選ばなかった");
  });
});
