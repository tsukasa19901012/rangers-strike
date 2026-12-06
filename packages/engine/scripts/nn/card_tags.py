"""カードの本文・数値から、価値ネットのカード埋め込み用の特徴（効果のジャンル・タイミング・対象・数値）を作る。

    python3 scripts/nn/card_tags.py [--catalog <cards.json>] [--out card-tags.json] [--report]

- 2026-12-06 ユーザー「カードの効果を情報として保持してない… せめて効果をジャンル分けして保持する？」。
- カードの ID だけから学ぶ埋め込み（train.py --embed）は、珍しいカードや学習で見ていないカードの意味が分からない。
  本文から機械的に付けたタグと数値からカードのベクトルを作れば、似た効果のカードどうしで学んだことを使い回せる。
- タグは本文の正規表現で付ける（ひとつのカードに複数）。ルールは下の TAGS。--report でタグごとの枚数と例を出す。
- 出力: {"names": [...列名], "cards": {cardId: [0/1 または数値, ...]}}。train.py --embed-tags が読む。
"""
import argparse
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CATALOG = os.path.join(HERE, "../../../cards/src/generated/catalog/full-playable/cards.json")

# (タグ名, 正規表現)。本文（※の規定文と【】の効果文をまとめたもの）に対して search する。
TAGS = [
    # --- 効果のジャンル ---
    ("draw", r"(引く|引いて|ドロー)"),
    ("add_to_hand", r"手札に加え"),
    ("destroy", r"撃破(する|して|し[、。])"),
    ("remove_enemy_unit", r"敵軍[^。]*?ユニット[^。]*?(捨札にする|撃破|手札に戻す|パワーゾーンに|コマンドゾーンに|除外)"),
    ("destroy_all", r"(全て|すべて)撃破"),
    ("bp_up", r"BP[+＋]"),
    ("bp_down", r"BP[-－−]"),
    ("bp_fixed", r"(本来の値|BPを[0-9０-９]+にする|BPは[0-9０-９]+になる)"),
    ("hold_enemy", r"敵軍[^。]*?ホールド(する|して|状態に)"),
    ("hold_self_cost", r"自軍コマンドを[0-9０-９一二三]?つ?ホールドして"),
    ("release", r"リリース"),
    ("power_self", r"自軍パワーゾーンに(置|送)"),
    ("power_enemy_remove", r"(敵軍パワー(ゾーン)?[^。]*?(捨札|手札|除外|山札)|相手のパワー)"),
    ("send_enemy_to_power", r"敵軍[^。]*?パワーゾーンに(送|ダメージ)"),
    ("bounce", r"手札に戻す"),
    ("damage", r"(ダメージを与える|ダメージを受ける|ダメージにして置)"),
    ("deck_search", r"(山札から[^。]*?手札に加える|山札を見て|山札の中から)"),
    ("deck_top", r"山札の(上|一番上)"),
    ("recur_discard", r"捨札から[^。]*?(ラッシュ|手札|バトルエリア|パワー|コマンド|山札)"),
    ("hand_attack", r"(相手の手札|敵軍の?手札)"),
    ("self_discard_cost", r"(自分の|自軍の)?手札を[^。]{0,8}捨札にして"),
    ("opponent_discard", r"相手は[^。]*?捨札にする"),
    ("feature_change", r"特徴[^。]*?(追加|を得る|として扱)"),
    ("extra_attack", r"追加でアタック"),
    ("cannot_be_chosen", r"選ばれない"),
    ("command_zone", r"コマンドゾーン"),
    ("cost_reduce", r"必要パワー[^。]*?([-－−][0-9０-９]|少なく|0にな)"),
    ("replace", r"置き換え"),
    ("exile", r"ゲームから除外"),
    ("restrict_enemy", r"敵軍[^。]*?(アタックできない|ストライクできない|出せない|ラッシュできない|できない)"),
    ("restrict_self", r"※これは[^。]*?(できない|出られない)"),
    ("entry_cost", r"ホールドしなければバトルエリアに出られない"),
    ("rush_from_effect", r"(ラッシュする|ラッシュしてもよい|ラッシュできる)"),
    ("battle_from_effect", r"バトルエリアに出(す|してもよい)"),
    ("counter", r"(カウンター|打ち消)"),
    ("swap_position", r"(入れ替え|並び替え|並べ替え)"),
    ("copy_effect", r"(同じ効果|コピー|能力を得る|効果を得る)"),
    # --- キーワード（※の規定文） ---
    ("kw_ride", r"ライド"),
    ("kw_combination", r"コンビネーション"),
    ("kw_number_combo", r"(ナンバーコンビネーション|NC)"),
    ("kw_breaker", r"ブレイカー"),
    ("kw_morph", r"モーフ"),
    ("kw_cross", r"クロス[0-9０-９]"),
    ("kw_wing", r"ウイング"),
    ("kw_mothership", r"母艦"),
    ("kw_fusion", r"合体"),
    ("kw_clock_up", r"クロックアップ"),
    ("kw_call", r"コール"),
    ("kw_resist", r"レジスト"),
    ("kw_tag", r"タッグ"),
    # --- タイミング ---
    ("t_rush", r"ラッシュしたとき"),
    ("t_enter_battle", r"バトルエリアに出たとき"),
    ("t_attack", r"アタック(する|した)とき"),
    ("t_strike", r"ストライク(する|した)とき"),
    ("t_destroyed", r"(撃破されたとき|撃破されるとき|撃破されて捨札にな)"),
    ("t_win_battle", r"(撃破したとき|バトルに勝)"),
    ("t_resident", r"常駐"),
    ("t_sp_cost", r"(「SP[0-9０-９]」|SP[0-9０-９])"),
    ("t_start_phase", r"スタートフェイズ"),
    ("t_charge_phase", r"チャージフェイズ"),
    ("t_own_turn", r"自軍ターン中"),
    ("t_enemy_turn", r"(敵軍ターン中|相手のターン)"),
    ("t_while_in_battle", r"(バトルエリアにある間|バトルエリアにあるとき)"),
    ("t_enemy_rush", r"ラッシュされたとき"),
    ("t_damage", r"ダメージを(受けた|受ける)とき"),
    # --- 対象 ---
    ("target_enemy", r"敵軍"),
    ("target_self", r"自軍"),
    ("target_s", r"S(ユニット|サイズ)"),
    ("target_m", r"M(ユニット|サイズ)"),
    ("target_l", r"L(ユニット|サイズ)"),
    ("target_vehicle", r"ビークル"),
    ("target_operation", r"オペレーション"),
]

CATEGORIES = ["ET", "MA", "OT", "WB", "DA"]
TYPES = ["unit", "operation", "vehicle"]
SIZES = ["S", "M", "L"]


def num(s):
    m = re.match(r"\d+", str(s))
    return int(m.group()) if m else 0


def features_of(card):
    text = card.get("text") or ""
    row = [1.0 if re.search(rx, text) else 0.0 for _, rx in TAGS]
    cats = card.get("category")
    cats = cats if isinstance(cats, list) else [cats]
    row += [1.0 if c in cats else 0.0 for c in CATEGORIES]
    row += [1.0 if card.get("type") == t else 0.0 for t in TYPES]
    row += [1.0 if card.get("size") == s else 0.0 for s in SIZES]
    cost = str(card.get("powerCost", "0"))
    row += [
        num(cost) / 8.0,
        1.0 if cost.endswith("+") else 0.0,
        1.0 if cost.endswith("-") else 0.0,
        (card.get("bp") or 0) / 8000.0,
        1.0 if card.get("sp") else 0.0,
        1.0 if card.get("comboNumber") else 0.0,
        1.0 if card.get("rushAdditionalCondition") else 0.0,
        min(len(text), 400) / 400.0,
    ]
    return row


NAMES = (
    [n for n, _ in TAGS]
    + ["cat_" + c for c in CATEGORIES]
    + ["type_" + t for t in TYPES]
    + ["size_" + s for s in SIZES]
    + ["cost", "cost_plus", "cost_minus", "bp", "has_sp", "has_combo_number", "has_additional_condition", "text_len"]
)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=DEFAULT_CATALOG)
    ap.add_argument("--out", default=None)
    ap.add_argument("--report", action="store_true")
    a = ap.parse_args()
    data = json.load(open(a.catalog, encoding="utf-8"))
    cards = data if isinstance(data, list) else data.get("cards", list(data.values()))
    out = {c["id"]: features_of(c) for c in cards}
    if a.report:
        for i, (name, _) in enumerate(TAGS):
            hit = [c for c in cards if out[c["id"]][i] > 0]
            print(f"{name:24s} {len(hit):4d}  例: " + " / ".join(c["id"] + " " + c["name"] for c in hit[:3]))
        none = [c for c in cards if not any(out[c["id"]][: len(TAGS) - 7])]  # 対象（最後の 7 列）以外
        print(f"効果ジャンル・キーワード・タイミングのどれも付かないカード: {len(none)}")
    if a.out:
        json.dump({"names": NAMES, "cards": out}, open(a.out, "w", encoding="utf-8"))
        print(f"{a.out}: {len(out)} cards x {len(NAMES)} columns")


if __name__ == "__main__":
    main()
