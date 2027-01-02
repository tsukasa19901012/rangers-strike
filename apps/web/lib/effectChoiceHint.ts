import type { CardDefinition } from "@rangers-strike/cards";
import { EFFECT_LABELS } from "@rangers-strike/cards";
import type { GameState } from "@rangers-strike/engine";
import { previewAttackHoldBp } from "@rangers-strike/engine";

export function sagasSniperDeckCardMeta(
  card: CardDefinition,
  maxPowerCost: number,
  selectable: boolean,
): string {
  if (selectable) return "手札に加える";
  if (card.type !== "unit") return "ユニット以外（選択不可）";
  const costLabel = card.powerCost !== undefined ? String(card.powerCost) : "?";
  return `必要パワー${costLabel}（上限${maxPowerCost}超過）`;
}

/**
 * 第7弾 RS-495〜RS-515 のカード固有の選択（engine rules/legend1/set7NamedEffectsD.ts）の表示名と案内文。
 * 「発動する／しない」の選択は、効果のユニット自身を選ぶと発動する。
 */
const SET7D_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  set7d_multi_destroy: { label: "撃破するユニットの選択", hint: "撃破する敵軍ユニットを1体ずつ選んでください（選び終えたら「スキップ」で確定）" },
  rs499_rourou_kick: { label: "狼狼蹴", hint: "このユニットをホールドして効果を発動しますか？（発動するならこのユニットを選ぶ）" },
  rs500_cyblade_cutter: { label: "サイブレードカッター", hint: "相手に見せる「激気」のユニットカードを手札から選んでください" },
  rs502_bat_lee: { label: "忘我の中に修行あり", hint: "かわりに捨札にするユニットカードを手札から選んでください" },
  rs502_bat_lee_destroy: { label: "忘我の中に修行あり", hint: "BP の合計と同じ BP の敵軍ユニットを1体選び撃破してください" },
  rs508_road_saber: { label: "ロードサーベル", hint: "このユニットとバトルさせる敵軍ユニットを選んでください" },
  rs509_garage_launcher: { label: "ガレージランチャー", hint: "手札に加えるオペレーションカードを自軍パワーゾーンから選んでください" },
  rs510_racing_bullet: { label: "レーシングバレット", hint: "自軍パワーゾーンに置く「車両」のユニットカードを手札から選んでください" },
  rs510_racing_bullet_send: { label: "レーシングバレット", hint: "自分のパワーゾーンに送る S ユニットを選んでください" },
  rs511_rod_mode: { label: "マンタンガン・ロッドモード", hint: "山札の上から1枚ひいてパワーゾーンに置きますか？（置くならこのユニットを選ぶ）" },
  rs512_mantangan: { label: "マンタンガン", hint: "ダメージにする敵軍パワーゾーンのオモテ向きのカードを選んでください" },
  rs514_dai_rourou_kick: { label: "大狼狼蹴", hint: "撃破する自分のユニットを1体選んでください" },
  rs515_go_on_sword: { label: "ゴーオンソード", hint: "必要パワーの勝負をしますか？（するならこのユニットを選ぶ）" },
  rs515_go_on_sword_order: { label: "ゴーオンソード", hint: "先に山札の下に置くカードを選んでください（あとから置くカードほど下になります）" },
  // 第7弾 RS-489（engine rules/legend1/set7NamedEffectsC.ts）。
  rs489_box_dimension_order: { label: "宇宙忍法・箱次元", hint: "先に山札の下に戻すユニットを選んでください（見送ると戻しません）" },
  // 第8弾 RS-538〜RS-559（engine rules/legend1/set8NamedEffectsB.ts）。
  rs546_empire_attack: { label: "エンパイアアタック", hint: "WB を持たないバトルエリアのユニットをすべて撃破します" },
  rs549_tricera_lance: { label: "トリケランス", hint: "ホールドする敵軍 S ユニットを1体ずつ選んでください（必要パワーの合計が敵軍ダメージまで。やめるなら「スキップ」）" },
  rs550_god_finish: { label: "鉄拳ゴッドフィニッシュ", hint: "パワーゾーンにダメージにして置く敵軍ユニットを選んでください（見送れます）" },
  rs551_gamma_dynamite: { label: "ガンマーダイナマイト", hint: "パワーゾーンにダメージにして置く、自分の「怪人」ユニットを1体選んでください" },
  rs554_flying_beam: { label: "フライングビーム", hint: "パワーゾーンにダメージにして置く敵軍ユニットを選んでください（見送れます）" },
  rs556_salda_claw: { label: "サルダークロー", hint: "敵軍山札の上からオモテにしますか？（するならこのユニットを選ぶ）" },
  rs556_salda_claw_order: { label: "サルダークロー", hint: "先に山札の下に戻すカードを選んでください（あとから戻すカードほど下になります）" },
  rs558_key_holder_wish: { label: "鍵の持ち主の願い", hint: "1枚ドローしますか？" },
  rs559_power_arrow: { label: "パワーアロー", hint: "撃破する BP8000 以下の敵軍ユニットを選んでください（見送れます）" },
};

/**
 * 第8弾 RS-582〜RS-604 のカード固有の選択（engine rules/legend1/set8NamedEffectsD.ts）の表示名と案内文。
 * 「発動する／しない」の選択は、効果のユニット自身を選ぶと発動する。
 */
const SET8D_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rs582_mee_megalo: { label: "メー・メガロ", hint: "手札に加える同じカード名のカードを山札から選んでください（加えないなら「スキップ」。その後、山札をシャッフルします）" },
  rs583_take_the_blow: { label: "災いを受け止める覚悟", hint: "アタックの対象をこのユニットに代えますか？（代えるならこのユニットを選ぶ）" },
  set8d_opponent_self_destroy: { label: "撃破するユニットの選択", hint: "撃破する自分のユニットを1体選んでください" },
  rs587_fierce_fight: { label: "激しい闘争心", hint: "撃破する自軍 S ユニットを選んでください（相手も自分のユニットを1体撃破します）" },
  set8d_borrow_hand_combo: { label: "相手の手札の効果", hint: "相手の手札を見ますか？（見るならこのユニットを選ぶ）" },
  set8d_borrow_hand_combo_pick: { label: "相手の手札の効果", hint: "効果を発動する S ユニットのカードを相手の手札から選んでください" },
  set8d_borrow_hand_combo_branch: { label: "相手の手札の効果", hint: "発動する効果（NC／RC）を選んでください" },
  rs589_gray_blaster: { label: "グレイブラスター", hint: "ホールドする自軍 S ユニットを選んでください（相手は自分のユニットを1体撃破します）" },
  rs592_g6_grand_prix: { label: "G6グランプリ", hint: "パワーゾーンが6枚になるように捨札にするオモテ向きのカードを選んでください" },
  rs592_g6_grand_prix_destroy: { label: "G6グランプリ", hint: "撃破する BP6000 以下の敵軍ユニットを1体ずつ選んでください（選び終えたら「スキップ」で確定）" },
  rs593_balcutter: { label: "バルカッター", hint: "手札に戻すオモテ向きのカードを自分のパワーゾーンから選んでください（戻すと相手のバルカはストライクできません）" },
  rs594_gunpard_gun: { label: "ガンパードガン", hint: "相手の手札を見ないで3枚まで選んでください（選び終えたら「スキップ」で確定）" },
  rs594_gunpard_gun_place: { label: "ガンパードガン", hint: "持ち主のパワーゾーンに置く S ユニットのカードを選んでください" },
  rs594_gunpard_return: { label: "ガンパードガン", hint: "手札に戻すオモテ向きのカードをパワーゾーンから選んでください" },
  rs596_flame_sword: { label: "炎神剣", hint: "山札の上を1枚オモテにしますか？（するならこのユニットを選ぶ）" },
  rs598_justice_sortie: { label: "正義の出陣", hint: "リリースするホールド状態の敵軍コマンドを選んでください" },
  rs598_justice_sortie_deploy: { label: "正義の出陣", hint: "ラッシュエリアに出す「炎神」の M ユニットのカードをパワーゾーンから選んでください" },
  rs599_reclaim_flame: { label: "取り戻す炎心", hint: "手札に加えるダメージのカードを選んでください" },
  rs601_full_power: { label: "ミッション6 フルパワー", hint: "リリースする敵軍コマンドを1つずつ選んでください（3つまで。選び終えたら「スキップ」で確定）" },
  rs601_full_power_destroy: { label: "ミッション6 フルパワー", hint: "撃破する敵軍ユニットを選んでください" },
};

/** 第9弾 RS-605〜RS-626 の選択（engine rules/legend1/set9NamedEffectsA.ts）の表示名と案内文。 */
const SET9A_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rs9a_command_overflow: { label: "コマンドゾーンに置けないユニット", hint: "コマンドゾーンに置ききれないので、かわりに捨札にするユニットを選んでください" },
  rs605_wing_from_deck: { label: "異次元からの翼", hint: "ラッシュエリアに出すウイングを持つユニットのカードを山札から選んでください（その後、山札をシャッフルします）" },
  rs606_hikarimaru_release: { label: "雷鳴剣ヒカリマル", hint: "リリースするホールド状態のウイングを持つ自軍ユニットを選んでください（しないなら「スキップ」）" },
  rs606_hikarimaru_target: { label: "雷鳴剣ヒカリマル", hint: "ダメージにして置く敵軍バトルエリアのユニットを選んでください" },
  rs607_falcon_continue: { label: "ファルコンサモナー", hint: "もう1回、山札の上をオモテにしますか？（やめるなら「スキップ」）" },
  rs607_falcon_discard: { label: "ファルコンサモナー", hint: "捨札にするカードを手札から1枚選んでください" },
  rs608_goshoku_hold: { label: "五色の戦士", hint: "ホールドする WB の自軍コマンドを選んでください" },
  rs608_goshoku_unit: { label: "五色の戦士", hint: "特徴を追加する自軍 S ユニットを選んでください" },
  rs608_goshoku_feature: { label: "五色の戦士", hint: "追加する特徴を宣言してください" },
  rs609_soul_cost: { label: "戦士の魂", hint: "コマンドゾーンに送るか捨札にする自軍ラッシュエリアの S ユニットを選んでください" },
  rs609_soul_cost_destination: { label: "戦士の魂", hint: "送り先を選んでください" },
  rs609_soul_battle: { label: "戦士の魂", hint: "NC の効果を貸すバトルエリアの S ユニットを選んでください" },
  rs609_soul_rush: { label: "戦士の魂", hint: "NC の効果を置き換えるラッシュエリアの S ユニットを選んでください" },
  rs609_soul_nc: { label: "戦士の魂", hint: "発動する NC の効果のユニットを選んでください（本来の効果ならこのユニット）" },
  rs612_sky_container_command: { label: "スカイコンテナ", hint: "捨札にする自軍コマンドを1つずつ選んでください（選び終えたら「選び終える」）" },
  rs612_sky_container_deck: { label: "スカイコンテナ", hint: "コマンドゾーンにホールド状態で置く「メカ」の S ユニットのカードを山札から選んでください" },
  rs613_diamond_sword: { label: "ダイヤソード", hint: "撃破する敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rs614_club_megaton: { label: "クラブメガトン", hint: "BP4000 の敵軍 S ユニットをすべてコマンドゾーンに置きますか？（置くならいずれかを選ぶ）" },
  rs615_jakka_koback: { label: "ジャッカーコバック", hint: "ホールドするブルー・レッド・グリーンの S ユニットを1体ずつ選んでください" },
  rs620_garuda_claw: { label: "ガルーダクロー", hint: "山札の上に戻す敵軍パワーゾーンのカードを選んでください" },
  rs621_diamond_blizzard: { label: "ダイヤブリザード", hint: "パワーゾーンに送る敵軍ユニットを1体ずつ選んでください（本来の BP の合計8000まで。選び終えたら「スキップ」で送る）" },
  rs624_winger_cannon: { label: "ウインガーキャノン", hint: "効果を発動しますか？（するならこのユニットを選ぶ）" },
  rs626_mega_shield: { label: "メガシールド", hint: "撃破する敵軍ユニット、またはラッシュエリアに出す捨札のウイングを持つ S ユニットのカードを選んでください" },
  rs626_mega_shield_deploy: { label: "メガシールド", hint: "ラッシュエリアに出すカードを選んでください（5枚まで。選び終えたら「スキップ」で出す）" },
  rk322_blizzard_claw_execution: { label: "ブリザードクロー・エクスキュージョン", hint: "このユニットをホールドして BP+4000 しますか？（するならこのユニットを選ぶ）" },
};

/** ライダーEXP vol.1 RK-001〜RK-021 のカード固有の選択（engine rules/rk/rk1NamedEffects.ts）の表示名と案内文。 */
const RK1_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk002_v3_pick: { label: "V3ホッパー", hint: "山札の上か下に戻すカードを1枚選んでください（上に戻したカードは後から戻したものほど上、下に戻したカードは後から戻したものほど下になります）" },
  rk002_v3_place: { label: "V3ホッパー", hint: "選んだカードを山札の上と下のどちらに戻すか選んでください" },
  rk003_kaizorg: { label: "カイゾーグ", hint: "自軍コマンドを1つホールドして、このユニットカードを自軍山札の下に戻しますか？（戻すならカードを選ぶ）" },
  rk005_dynamo: { label: "超電子ダイナモ", hint: "能力を与える特徴「改造人間」の自軍 S ユニットを選んでください" },
  rk007_maintenance_return: { label: "メンテナンス", hint: "手札に戻すリリース状態の S ユニットのカードを自軍コマンドゾーンから選んでください" },
  rk007_maintenance_place: { label: "メンテナンス", hint: "自軍コマンドゾーンにホールド状態で置く「改造人間」の S ユニットのカードを捨札から選んでください" },
  rk011_third_eye: { label: "第三の眼", hint: "相手のカウンターを無効にするために捨札にするカードを手札から選んでください（無効にしないなら「スキップ」）" },
  rk013_j_power: { label: "Jパワー", hint: "Jパワーを重ねて L ユニットにする自軍 S ユニットを選んでください" },
  rk015_human_evolution: { label: "人類の進化", hint: "ひいたカードを自軍ラッシュエリアに出しますか？（出すならカードを選ぶ。出さなければ手札に加えます）" },
  rk016_mirror_world_stack: { label: "ミラーワールド", hint: "ミラーワールドに重ねる自軍 S ユニットを選んでください" },
  rk017_mission_memory: { label: "ミッションメモリー", hint: "RC を持つ自軍 S ユニットを選んでください" },
  rk018_rouse_rush: { label: "ラウズカード", hint: "BP を上げる自軍ラッシュエリアの S ユニットを選んでください" },
  rk018_rouse_discard: { label: "ラウズカード", hint: "BP を加える S ユニットのカードを自軍捨札から選んでください" },
  rk019_ongeki: { label: "音撃", hint: "特徴「メカ」を持たない敵軍ユニットを選んでください" },
  rk020_double_kick_pick: { label: "ダブルライダーキック", hint: "自軍ラッシュエリアの「仮面ライダー」のユニットを2体選んでください" },
  rk020_double_kick_destroy: { label: "ダブルライダーキック", hint: "撃破する敵軍バトルエリアの BP8000 以下のユニットを選んでください" },
};

/** ライダーEXP vol.1 RK-022〜RK-042 のカード固有の選択（engine rules/rk/rk2UnitEffects.ts）の表示名と案内文。 */
const RK2_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk022_pass_search: { label: "ライダーパス", hint: "ライダーパスに重ねる特徴「DEN-O」のユニットカードを自軍山札から選んでください（4枚まで。やめるなら「スキップ」）" },
  rk024_cyclone_crusher: { label: "サイクロンクラッシャー", hint: "持ち主のコマンドゾーンにホールド状態で置く、追加条件を持たない BP4000 以上の敵軍 S ユニットを選んでください" },
  rk025_denpa_order: { label: "電波投げ", hint: "山札の上に戻すカードを、上に置くものから1枚ずつ選んでください" },
  rk026_seigi_no_mikata: { label: "日本一の正義の味方", hint: "ラッシュエリアに戻す特徴「仮面ライダー」の自軍ユニットを選んでください（戻さないなら「スキップ」）" },
  rk027_rider_kick: { label: "ライダーキック", hint: "持ち主のパワーゾーンにダメージにして置く敵軍 S ユニットを選んでください" },
  rk028_dynamic_smash: { label: "ダイナミックスマッシュ", hint: "持ち主の手札に戻す敵軍バトルエリアの S ユニットを選んでください" },
  rk030_radio_look: { label: "無線通信", hint: "自軍山札の上から1枚を見ますか？（見るならカードを選ぶ）" },
  rk030_radio_place: { label: "無線通信", hint: "見たカードを山札の上と下のどちらに戻すか選んでください" },
  rk031_battery: { label: "バッテリー交換", hint: "自軍山札の上から1枚を自軍コマンドゾーンにホールド状態で置きますか？" },
  rk032_another_punch: { label: "アナザーパンチ", hint: "持ち主のパワーゾーンにダメージにして置く敵軍バトルエリアの「仮面ライダー」の S ユニットを選んでください" },
  rk038_heavy_pressure: { label: "ヘビープレッシャー", hint: "撃破する敵軍ユニットを選んでください（必要パワーの数字が敵軍ダメージの点数以下。撃破しないなら「スキップ」）" },
  rk039_charge: { label: "突進", hint: "ライドオフさせるライド中の敵軍 S ユニットを選んでください" },
  rk042_flash_wing_hold: { label: "閃光の翼", hint: "ホールドする自分自身のコマンドを選んでください" },
};

/** ライダーEXP vol.1 RK-043〜RK-063 のカード固有の選択（engine rules/rk/rk3UnitEffects.ts）の表示名と案内文。 */
const RK3_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk047_raiden_target: { label: "音撃斬・雷電激震", hint: "敵軍バトルエリアのユニットを1体選んでください" },
  rk047_raiden_hold: { label: "音撃斬・雷電激震", hint: "ホールドする自軍コマンドを選んでください（選んだユニットの必要パワーの数字＋1つ。撃破しないなら「スキップ」）" },
  rk050_enma_sabaki: { label: "音撃斬・閻魔裁き", hint: "お互いにバトルする数字（BP・必要パワーの数字・ナンバーの数字）を選んでください" },
  rk051_hissatsu_hicchu: { label: "音撃打・必殺必中", hint: "撃破する「…バトルに勝っても撃破される」と書かれた敵軍ユニットを選んでください" },
  rk053_gatack_vulcan: { label: "ガタックバルカン", hint: "捨札にする自軍パワーゾーンのダメージ以外のカードを選んでください（ラッシュされたユニットはこのターンバトルエリアに出られない。使わないなら「スキップ」）" },
  rk054_rider_cutting_first: { label: "ライダーカッティング", hint: "撃破する、BP の合計が 6000 になる隣り合う2体の敵軍 S ユニットの1体目を選んでください" },
  rk054_rider_cutting_second: { label: "ライダーカッティング", hint: "撃破するもう1体（1体目と隣り合い、BP の合計が 6000）を選んでください" },
  rk055_rider_punch: { label: "ライダーパンチ", hint: "ラッシュエリアに戻す敵軍バトルエリアの S ユニットを選び、選び終えたら「決定」（戻さないなら「スキップ」）" },
  rk057_rider_sting: { label: "ライダースティング", hint: "持ち主のパワーゾーンに置く敵軍バトルエリアの BP4000 以上の S ユニットを選んでください" },
  rk061_ippon_zuri: { label: "一本釣り", hint: "敵軍バトルエリアに出す、敵軍パワーゾーンのダメージ以外の S ユニットのカードを選んでください（出さないなら「スキップ」）" },
  rk061_ippon_zuri_discard: { label: "一本釣り", hint: "アナザーアギトを出すために捨札にする、自軍ラッシュエリアの特徴「仮面ライダー」のユニットを選んでください" },
};

/** ライダーEXP RK-064〜RK-084 のカード固有の選択（engine rules/rk/rk4UnitEffects.ts・rules/residentOps.ts）の表示名と案内文。 */
const RK4_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk064_faiz_edge: { label: "ファイズエッジ", hint: "撃破する、敵軍バトルエリアの BP の下三桁が 500 の S ユニットを選んでください" },
  rk066_ore_no_hissatsu: { label: "俺の必殺技！", hint: "撃破する、ウラ返すカードと必要パワーの数字が同じ敵軍ユニットを選んでください" },
  rk067_hishouzan: { label: "飛翔斬", hint: "このターン、敵軍ユニットの BP を本来の値としてバトルしますか？" },
  rk068_veno_crash: { label: "ベノクラッシュ", hint: "捨札にする敵軍コマンドゾーンのユニットカードを選んでください（必要パワーの数字が敵軍ダメージ以下。使わないなら「スキップ」）" },
  rk070_avalanche_break: { label: "アバランチブレイク", hint: "持ち主のパワーゾーンに送る敵軍 S ユニットを、自軍 S ユニットと同じ数になるまで選んでください" },
  rk071_rider_kick: { label: "ライダーキック", hint: "持ち主のパワーゾーンに送る敵軍 S ユニットを選んでください" },
  rk074_kagizume_arm: { label: "カギ爪アーム", hint: "敵軍バトルエリアに出す、敵軍ラッシュエリアの S ユニットを選んでください（出さないなら「スキップ」）" },
  rk079_kamen_rider_title: { label: "仮面ライダーの称号", hint: "このカードを重ねる、ナンバーに数字を持つ自軍 S ユニットを選んでください" },
  rk080_stack_from_hand: { label: "重ねて置く", hint: "これに重ねる手札のユニットカードを選び、選び終えたら「決定」（置いた枚数をドロー。置かないなら「スキップ」）" },
  rk081_gegeru_stack: { label: "ゲゲル", hint: "自軍山札の上から1枚ひいて、ウラ向きのままゲゲルに重ねますか？" },
};

/** ライダーEXP vol.2 RK-085〜RK-105 のカード固有の選択（engine rules/rk/rk5UnitEffects.ts）の表示名と案内文。 */
const RK5_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk085_guard_vent: { label: "ガードベント", hint: "撃破する、アタックされたユニットの必要パワーの数字以下の敵軍ユニットを選んでください" },
  rk087_zectmizer: { label: "ゼクトマイザー", hint: "敵軍ラッシュエリアの S ユニットをすべてバトルエリアに出しますか？（出さなくても並べ替えは行います）" },
  rk087_zectmizer_enter: { label: "ゼクトマイザー", hint: "次にバトルエリアに出す敵軍ユニットを選んでください" },
  rk087_zectmizer_order: { label: "ゼクトマイザー", hint: "敵軍バトルエリアの並び順で、次に並べるユニットを選んでください" },
  rk088_imagin_contract: { label: "イマジンとの契約", hint: "このカードを重ねる、特徴「イマジン」を持たない自軍 S ユニットを選んでください" },
  rk089_boarding_refusal_order: { label: "乗車拒否", hint: "山札の下に戻すカードを、戻す順に選んでください" },
  rk093_assassination: { label: "要人の暗殺", hint: "撃破する、「これはバトルエリアに出られない」等と書かれた敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk096_cut_melt: { label: "切断溶解", hint: "撃破する、レジストを持つ敵軍 S ユニットを選んでください" },
  rk097_ridol_stick: { label: "ライドルスティック", hint: "手札に戻す、ホールド状態の RC を持つユニットカードを選んでください（その RC の効果を発動します。しないなら「スキップ」）" },
  rk098_underwater: { label: "水中走行", hint: "自軍山札の下から1枚ひいて、自軍コマンドゾーンにホールド状態で置きますか？" },
  rk098_underwater_enemy: { label: "水中走行", hint: "自軍山札の下から1枚ひいて、自軍コマンドゾーンにホールド状態で置きますか？" },
  rk099_kaijin_watch: { label: "怪人の監視権限", hint: "捨札にする、自軍ラッシュエリアの特徴「怪人」を持つユニットを選んでください（このターン SP1 になります。しないなら「スキップ」）" },
  rk102_splash_dragon: { label: "スプラッシュドラゴン", hint: "持ち主の手札に戻す、敵軍常駐置き場のカード枚数以下の必要パワーの敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk105_halberd_spin: { label: "ハルバードスピン", hint: "持ち主の山札に戻す敵軍ユニットを、必要パワーの合計が3になるまで選び、選び終えたら「決定」" },
  rk095_hurricane_dash: { label: "ハリケーンダッシュ", hint: "ライドしているユニットをハリケーンごとラッシュエリアに戻しますか？" },
  rk103_stack_on_chouhenshin: { label: "クウガPF", hint: "このユニットを常駐の「超変身」に重ねて置きますか？" },
};

/** ライダーEXP vol.2 RK-106〜RK-126 のカード固有の選択（engine rules/rk/rk6UnitEffects.ts）の表示名と案内文。 */
const RK6_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk106_saber_slash: { label: "セイバースラッシュ", hint: "持ち主のパワーゾーンにダメージにして置く、敵軍バトルエリアのホールド状態の S ユニットを選んでください（しないなら「スキップ」）" },
  rk108_gills_heel_claw: { label: "ギルスヒールクロウ", hint: "このユニットをホールドしますか？（ホールドすると敵軍バトルエリアの S ユニットを1体ダメージにします）" },
  rk108_gills_heel_claw_target: { label: "ギルスヒールクロウ", hint: "持ち主のパワーゾーンにダメージにして置く、敵軍バトルエリアの S ユニットを選んでください" },
  rk109_self_repair: { label: "自己修復能力", hint: "ライドしたホールド状態のユニットをリリースしますか？" },
  rk110_performance_limit: { label: "性能の限界", hint: "このユニットカードを自軍コマンドゾーンにホールド状態で置きますか？" },
  rk112_slash_dagger: { label: "スラッシュダガー", hint: "撃破する、BP が本来の BP ではない敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk113_scatter_shot: { label: "散弾", hint: "ライドオフさせる、ライド中の敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk114_dead_end: { label: "デッドエンド", hint: "捨札にする、ライドされていない敵軍 S ビークルを選んでください（しないなら「スキップ」）" },
  rk115_end_of_world: { label: "エンドオブワールド", hint: "ホールド状態の S ユニットをすべて撃破し、その後 S ユニットをすべてホールドしますか？" },
  rk115_end_of_world_hold: { label: "エンドオブワールド", hint: "S ユニットをすべてホールドします" },
  rk117_crystal_break: { label: "クリスタルブレイク", hint: "撃破する、敵軍バトルエリアのホールド状態の S ユニットを選んでください（しないなら「スキップ」）" },
  rk118_claw: { label: "クロー", hint: "ホールドする、レジストを持たない敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk123_punishing_wings: { label: "制裁する光の翼", hint: "撃破する敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk126_garren_rouzer_show: { label: "ギャレンラウザー", hint: "相手に見せる自分の手札を3枚選んでください（しないなら「スキップ」）" },
  rk126_garren_rouzer_hold: { label: "ギャレンラウザー", hint: "ホールドする敵軍 S ユニットを選んでください" },
  rk126_garren_rouzer_destroy: { label: "ギャレンラウザー", hint: "撃破する敵軍 S ユニットを選んでください" },
};

/** ライダーEXP vol.2 RK-127〜RK-147 のカード固有の選択（engine rules/rk/rk7UnitEffects.ts）の表示名と案内文。 */
const RK7_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk127_chalice_arrow: { label: "カリスアロー", hint: "相手に見せる自分の手札を3枚選んでください（しないなら「スキップ」）" },
  rk127_chalice_arrow_target: { label: "カリスアロー", hint: "捨札にする、敵軍コマンドゾーンのホールド状態のカードを選んでください" },
  rk128_rengel_substitute: { label: "仮面ライダーレンゲル", hint: "かわりに捨札にする DA の自軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk128_rengel_rouzer: { label: "レンゲルラウザー", hint: "相手に見せる自分の手札を3枚選んでください（しないなら「スキップ」）" },
  rk129_thunder_spader: { label: "サンダースペイダー", hint: "撃破するホールド状態の敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk130_spade5_kick: { label: "スペード5－キック", hint: "ラッシュするかわりにこのカードを捨札にして、特徴「仮面ライダー」を持つ自軍ユニットを選んでください（ラッシュするなら「スキップ」）" },
  rk130_spade5_kick_strike: { label: "スペード5－キック", hint: "撃破する、レジストを持つ敵軍 S ユニットを選んでください" },
  rk131_gouki_target: { label: "音響打・豪腕無双", hint: "敵軍 L ユニットを選んでください（しないなら「スキップ」）" },
  rk131_gouki_reveal: { label: "音響打・豪腕無双", hint: "山札の上からもう1枚オモテにしますか？（止めるなら「スキップ」。7枚まで）" },
  rk132_family_backup: { label: "妻子のバックアップ", hint: "このユニットをリリースしますか？" },
  rk136_rider_shooting: { label: "ライダーシューティング", hint: "持ち主のパワーゾーンに送る敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk138_uka_enemy: { label: "不安定な擬態", hint: "自分のラッシュエリアに出す、自分の捨札の特徴「女」を持つユニットカードを選んでください（しないなら「スキップ」）" },
  rk138_uka_own: { label: "不安定な擬態", hint: "手札に戻す、自軍捨札の特徴「女」を持つユニットカードを選んでください（しないなら「スキップ」）" },
  rk139_zeronos_af: { label: "俺はかーなーり強い", hint: "バトルエリアに出す、自分のラッシュエリアのユニットを選んでください" },
  rk141_denebic_step: { label: "デネビックバスター", hint: "山札の上から1枚オモテにする処理を行いますか？（やめるなら「スキップ」。3回まで）" },
  rk141_denebic_destroy: { label: "デネビックバスター", hint: "撃破する、オモテにしたカードと同じ必要パワーの自分のユニットを選んでください" },
  rk141_denebic_resume: { label: "デネビックバスター", hint: "デネビックバスターの続きを行います" },
};

/** ライダーEXP vol.2 RK-148〜RK-168 のカード固有の選択（engine rules/rk/rk8UnitEffects.ts）の表示名と案内文。 */
const RK8_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk148_front_axe: { label: "フロントアックス", hint: "敵軍ラッシュエリアに戻す、敵軍バトルエリアの M ユニットを選んでください（しないなら「スキップ」）" },
  rk149_giant_dragon: { label: "巨龍形態", hint: "本来の BP が3000以下の敵軍ユニットをすべて撃破します" },
  rk150_drill: { label: "掘削", hint: "敵軍パワーゾーンのダメージ以外のカードをすべて捨札にしますか？" },
  rk150_drill_pick: { label: "掘削", hint: "敵軍パワーゾーンにオモテ向きで置く、敵軍捨札のカードを選んでください" },
  rk153_vehicle_seize: { label: "車両強奪", hint: "次の相手のスタートフェイズにラッシュエリアに戻させない、特徴「車両」を持つ敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk155_king_liner_store: { label: "車両の収納と発車", hint: "自軍パワーゾーンに送る、特徴「車両」を持つ自軍 M ユニットを選んでください（しないなら「スキップ」）" },
  rk155_king_liner_return: { label: "車両の収納と発車", hint: "自軍ラッシュエリアに出す、パワーゾーンの特徴「車両」を持つ M ユニットのカードを選んでください（しないなら「スキップ」）" },
  rk156_denbird: { label: "デンライナー搭乗", hint: "手札に加える、山札の特徴「車両」を持つ M ユニットのカードを選んでください（しないなら「スキップ」）" },
  rk157_bat_imagin: { label: "契約者の望むもの", hint: "手札に加える、自軍常駐置き場のカードを選んでください（しないなら「スキップ」）" },
  rk159_v3_kick: { label: "V3キック", hint: "撃破する、必要パワーに「－」のある敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk160_nano_robot: { label: "ナノロボット散布実験", hint: "ラッシュエリアに出す、同じ必要パワーの DA のユニットカードを手札から選んでください（DA のコマンドを1つホールドします。しないなら「スキップ」）" },
  rk162_rider_kick: { label: "ライダーキック", hint: "撃破する、敵軍バトルエリアの DA の S ユニットを選んでください" },
  rk163_unconscious_memory: { label: "無意識の記憶力", hint: "敵軍捨札のユニットカードを選んでください（しないなら「スキップ」）" },
  rk163_unconscious_memory_destroy: { label: "無意識の記憶力", hint: "撃破する、選んだカードと同じカード名の敵軍ユニットを選んでください" },
  rk165_ongaeshi: { label: "恩返し", hint: "オモテにする、自軍パワーゾーンのダメージのカードを選んでください（しないなら「スキップ」）" },
  rk166_gm01: { label: "GM-01", hint: "持ち主のコマンドゾーンに置く、ホールド状態の敵軍 S ユニットを選んでください" },
  rk167_kaiser_hold: { label: "仮面ライダーカイザ", hint: "ホールドする、これ以外の自軍 S ユニットを選んでください" },
  rk167_kaiser_blaygun: { label: "カイザブレイガン", hint: "撃破する、BP の下三桁が500の敵軍 S ユニットを選んでください" },
};

/** ザ・マスクドライダーEXP vol.2〜3 RK-169〜RK-189 のカード固有の選択（engine rules/rk/rk9UnitEffects.ts）の表示名と案内文。 */
const RK9_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk169_grand_strike: { label: "グランドストライク", hint: "相手に1点ダメージを与えますか？" },
  rk171_contract: { label: "コントラクト", hint: "このターン、ミラーモンスターからのコンビネーションで効果を発動できるようにする、本来の特徴に「ミラーライダー」を持つ自軍ユニットを選んでください" },
  rk173_oni_armor: { label: "鬼の鎧", hint: "鬼の鎧を重ねる自軍 S ユニットを選んでください" },
  rk174_put_on_rf: { label: "プットオン", hint: "手札に戻す、カード名に「RF」を含む自軍ユニットを選んでください（しないなら「スキップ」）" },
  rk174_put_on_mf: { label: "プットオン", hint: "自軍ラッシュエリアに出す、パワーゾーンのオモテ向きの「MF」を含むユニットカードを選んでください" },
  rk176_rider_kick: { label: "ライダーキック", hint: "持ち主のコマンドゾーンにホールド状態で置く、BP4000以上の敵軍 S ユニットを選んでください" },
  rk177_hypnotic_wave: { label: "催眠音波", hint: "ホールドする、このターンにラッシュした自軍 S ユニットを選んでください（残りをホールドしないなら「スキップ」。そのユニットはこのターンバトルエリアに出られません）" },
  rk178_daisetsudan: { label: "大切断", hint: "撃破する、このユニットの BP 以下の敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk179_body_blow: { label: "体当たり攻撃", hint: "ライド中の敵軍 S ユニットを選んでください（カテゴリがビークルと違えば、ビークルを捨札にしてから撃破します。しないなら「スキップ」）" },
  rk180_mole_vehicle: { label: "神出鬼没", hint: "敵軍ラッシュエリアの、ライドされていない S ビークルを選んでください（しないなら「スキップ」）" },
  rk180_mole_rider: { label: "神出鬼没", hint: "選んだビークルにライドさせる、ライドしていない敵軍 S ユニットを選んでください" },
  rk181_high_vibe_nail: { label: "ハイバイブネイル", hint: "ホールドする WB の自軍コマンドを選んでください（しないなら「スキップ」）" },
  rk184_life_pool: { label: "生命維持プール", hint: "捨札にする自軍常駐置き場のカードを選んでください（このユニットをリリースします。しないなら「スキップ」）" },
  rk185_deck_bottom: { label: "レッドドラス", hint: "持ち主の山札の下に戻す、特徴「仮面ライダー」を持つ敵軍 S ユニットを選んでください" },
  rk185_absorb: { label: "合体吸収", hint: "敵軍山札の下から1枚ひいてオモテにしますか？" },
  rk187_jumbo_rider_kick: { label: "ジャンボライダーキック", hint: "持ち主のパワーゾーンにダメージにして置く、DA の敵軍 L ユニットを選んでください（しないなら「スキップ」）" },
  rk188_agent: { label: "地空人のエージェント", hint: "かわりにバトルエリアに出す、手札のカードを選んでください（しないなら「スキップ」）" },
  rk189_spirit_power: { label: "地空人の精霊パワー", hint: "リリースする自軍コマンドを選んでください（2つまで。やめるなら「スキップ」）" },
};

/** ザ・マスクドライダーEXP vol.3 RK-190〜RK-210 のカード固有の選択（engine rules/rk/rk10UnitEffects.ts）の表示名と案内文。 */
const RK10_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk190_fog_mother: { label: "孵化を迎える厄災", hint: "山札をシャッフルして上から2枚をオモテにしますか？" },
  rk190_fog_mother_pick: { label: "孵化を迎える厄災", hint: "ラッシュエリアに出す、山札のユニットカードを選んでください（カテゴリは1枚目、必要パワーの数字は2枚目と同じ。しないなら「スキップ」）" },
  rk191_garai_sword: { label: "ガライソード", hint: "これをホールドして、このターン SP1 にしますか？" },
  rk192_agito_fang: { label: "アギトファング", hint: "バトルする、レジストを持つ敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk193_balm_needle: { label: "バームニードル", hint: "撃破する、相手の手札1枚につき BP1000 以下の敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk194_gx05: { label: "GX-05", hint: "持ち主のコマンドゾーンにホールド状態で置く、敵軍バトルエリアの S ユニットを選んでください" },
  rk195_g4_hold: { label: "再起動と暴走", hint: "ホールドする、これ以外の自軍 S ユニットを選んでください（敵軍 S ユニットを1体撃破します。しないなら「スキップ」）" },
  rk195_g4_destroy: { label: "再起動と暴走", hint: "撃破する敵軍 S ユニットを選んでください" },
  rk196_yomi_pick: { label: "黄泉の鐙", hint: "レジストを持つユニットを選んでください（相手が撃破か1点ダメージかを選びます。しないなら「スキップ」）" },
  rk196_yomi_answer: { label: "黄泉の鐙", hint: "選ばれたユニットを撃破するか、1点ダメージ（damage）を受けるかを選んでください" },
  rk198_opponent_draw: { label: "仮面ライダーインペラー", hint: "1枚ドローしますか？" },
  rk198_drive_divider: { label: "ドライブディバイダー", hint: "発動しますか？（レジストを持たない敵軍 S ユニットを、「レイヨウ型」のユニットの数までホールドします）" },
  rk198_drive_divider_pick: { label: "ドライブディバイダー", hint: "ホールドする敵軍 S ユニットを選んでください（選び終えたら「確定」）" },
  rk199_opponent_draw: { label: "ゼール種の統率", hint: "1枚ドローしますか？" },
  rk200_herd_raid: { label: "群れの襲撃", hint: "ライドオフさせる、ライド中の敵軍 S ユニットを選んでください（選び終えたら「確定」。しないなら「スキップ」）" },
  rk201_drag_breath_pick: { label: "ドラグブレス", hint: "自分のユニットを1体選んでください（そのユニットの持たないカテゴリを持つ自分の S ユニットを撃破します）" },
  rk201_drag_breath_destroy: { label: "ドラグブレス", hint: "撃破する自分の S ユニットを選んでください" },
  rk203_accel_mode: { label: "アクセルモード", hint: "山札の下に戻す、常駐オペレーションに重ねたカードを選んでください（このユニットをラッシュエリアに戻します。しないなら「スキップ」）" },
  rk204_ogre_strash: { label: "オーガ・ストラッシュ", hint: "ホールドする DA の自軍コマンドを選んでください（相手に1点ダメージを与えます。しないなら「スキップ」）" },
  rk205_flying_attacker: { label: "フライングアタッカー", hint: "バトルエリアに出しますか？（このターン、アタックもストライクもできません）" },
  rk205_flying_attacker_pick: { label: "フライングアタッカー", hint: "持ち主のコマンドゾーンにホールド状態で置く、敵軍 S ユニットを選んでください" },
  rk205_return_hand: { label: "仮面ライダーサイガ", hint: "ラッシュエリアのこれを手札に戻しますか？" },
  rk207_sorrow_damage: { label: "悲哀と絶望", hint: "相手にダメージを与えます" },
  rk208_crane_window: { label: "迎撃の毒矢", hint: "これをバトルエリアに出して、相手の「ラッシュしたとき」の効果を無効にしますか？（その後、そのユニットとバトルします）" },
  rk209_unleashed: { label: "檻から放たれた脅威", hint: "自軍バトルエリアの S ユニットをすべてホールドしますか？（ホールドした数以下の必要パワーの敵軍ユニットをすべて撃破します）" },
  rk210_burning_shot: { label: "バーニングショット", hint: "相手に見せる手札を3枚選んでください（必要パワーが番号順なら敵軍 S ユニットを1体撃破します。しないなら「スキップ」）" },
  rk210_burning_shot_destroy: { label: "バーニングショット", hint: "撃破する敵軍 S ユニットを選んでください" },
};

/** ザ・マスクドライダーEXP vol.3 RK-211〜RK-231 のカード固有の選択（engine rules/rk/rk11UnitEffects.ts）の表示名と案内文。 */
const RK11_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk211_lightning_slash: { label: "ライトニングスラッシュ", hint: "相手に見せる手札を2枚選んでください（カテゴリがすべて同じなら、必要パワーを満たしていない敵軍ユニットを1体撃破します。しないなら「スキップ」）" },
  rk211_lightning_slash_destroy: { label: "ライトニングスラッシュ", hint: "撃破する、必要パワーを満たしていない敵軍ユニットを選んでください（本来の SP と同じ数だけ相手にダメージを与えます）" },
  rk212_ray_bullet: { label: "レイバレット", hint: "ホールド状態の敵軍 S ユニットを2体選んでください（カテゴリが違えば相手がどちらかを撃破します。しないなら「スキップ」）" },
  rk212_ray_bullet_answer: { label: "レイバレット", hint: "撃破する自分のユニットを、選ばれた2体から1体選んでください" },
  rk213_gravity_slash: { label: "グラビティスラッシュ", hint: "撃破する、敵軍コマンドのカテゴリの数以下の必要パワーの敵軍バトルエリアのユニットを選んでください（しないなら「スキップ」）" },
  rk214_impact_stab: { label: "インパクトスタッブ", hint: "敵軍バトルエリアの S ユニットを2体選んでください（相手が1体を撃破し、もう1体をホールドします。しないなら「スキップ」）" },
  rk214_impact_stab_answer: { label: "インパクトスタッブ", hint: "撃破する自分のユニットを、選ばれた2体から1体選んでください（もう1体はホールドします）" },
  rk215_spade2_slash: { label: "スペード2―スラッシュ", hint: "ラッシュするかわりに捨札にして能力を与える、特徴「仮面ライダー」を持つ自軍ユニットを選んでください（ふつうにラッシュするなら「スキップ」）" },
  rk216_heart4_float: { label: "ハート4―フロート", hint: "ラッシュするかわりに捨札にして能力を与える、特徴「仮面ライダー」を持つ自軍ユニットを選んでください（ふつうにラッシュするなら「スキップ」）" },
  rk218_lower_undead: { label: "下級アンデッドを操る者", hint: "このターン SP1 にする、自軍ラッシュエリアの特徴「アンデッド」を持つユニットを選んでください（ターンを終えるとき撃破されます。しないなら「スキップ」）" },
  rk220_undead_master: { label: "アンデッドを従える者", hint: "撃破する、自軍「アルビローチ」の数と同じ必要パワーの敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk221_kaen_renda: { label: "音撃打・火炎連打", hint: "捨札にする手札のオペレーションカードを選んでください（このターン SP1 になります。しないなら「スキップ」）" },
  rk222_shakunetsu: { label: "音撃打・灼熱真紅の型", hint: "ホールドする MA の自軍コマンドを2つ選んでください（このターン SP1 になります。しないなら「スキップ」）" },
  rk223_shippu_issen: { label: "音撃射・疾風一閃", hint: "自軍と敵軍の山札の上から3枚ずつオモテにしますか？（「SP1」の S ユニットのカードを捨札にします）" },
  rk226_goka_kenran: { label: "音撃打・業火絢爛", hint: "捨札にする、自軍ラッシュエリアの DA のユニットを選んでください（1枚ドローします。しないなら「スキップ」）" },
  rk227_ichigeki_doto: { label: "音撃殴・一撃怒涛", hint: "持ち主のパワーゾーンにダメージにして置く、常駐置き場のカード枚数以下の必要パワーの敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk228_senpu_issen: { label: "音撃奏・旋風一閃", hint: "持ち主の山札の上に戻す、相手の手札のカードを見ないで1枚選んでください（しないなら「スキップ」）" },
  rk229_keicho_fubaku: { label: "音撃拍・軽佻訃爆", hint: "敵軍バトルエリアのユニットを選んでください（その特徴をすべて持つ敵軍パワーのユニットカードを1枚ダメージにします。しないなら「スキップ」）" },
  rk229_keicho_fubaku_flip: { label: "音撃拍・軽佻訃爆", hint: "ウラ向きにしてダメージにする、敵軍パワーゾーンのユニットカードを選んでください" },
  rk230_irasshai: { label: "音撃響・偉羅射威", hint: "持ち主の山札に戻す、敵軍ユニットに重ねたオペレーションカードを選んでください（しないなら「スキップ」）" },
  rk11_release_at_end: { label: "リリース", hint: "ホールド状態のこのユニットをリリースしますか？" },
};

/** ザ・マスクドライダーEXP vol.3〜4 RK-232〜RK-252 のカード固有の選択（engine rules/rk/rk12UnitEffects.ts）の表示名と案内文。 */
const RK12_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk232_kaen_taisho: { label: "火焔大将", hint: "自軍ラッシュエリアに出す、捨札の「火焔大将」を選んでください（出さないなら「スキップ」）" },
  rk233_hyper_rider_kick: { label: "ハイパーライダーキック", hint: "発動しますか？（相手は1枚ドローして手札を1枚パワーゾーンに置き、その必要パワー以下の敵軍ユニットをパワーゾーンに送ります）" },
  rk233_hyper_rider_kick_place: { label: "ハイパーライダーキック", hint: "自分のパワーゾーンに置く、自分の手札のカードを1枚選んでください" },
  rk233_hyper_rider_kick_send: { label: "ハイパーライダーキック", hint: "持ち主のパワーゾーンに送る敵軍ユニットを選んでください（相手の置いたカードの必要パワー以下）" },
  rk234_shoulder_tackle: { label: "ショルダータックル", hint: "敵軍ラッシュエリアに戻す、敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk234_shoulder_tackle_battle: { label: "ショルダータックル", hint: "戻したユニットとバトルさせる、そのカテゴリを持たない敵軍ラッシュエリアのユニットを選んでください" },
  rk235_avalanche_crash: { label: "アバランチクラッシュ", hint: "持ち主のパワーゾーンに送る敵軍 S ユニットを選んでください" },
  rk236_negataros_army: { label: "ネガタロス軍団（仮）結成の野望", hint: "自軍ラッシュエリアに出す、手札の DA・BP3000 以下の S ユニットのカードを選んでください（出さないなら「スキップ」）" },
  rk237_aqua_tornado: { label: "バッシャー・アクアトルネード", hint: "このユニットをホールドしますか？（常駐しているオペレーションを1つ持ち主の山札に戻します）" },
  rk237_aqua_tornado_pick: { label: "バッシャー・アクアトルネード", hint: "持ち主の山札に戻す、常駐しているオペレーションを選んでください" },
  rk238_soul_capture: { label: "魂の捕獲", hint: "1枚ドローしますか？" },
  rk239_wake_up_hold: { label: "ウエイクアップ！", hint: "ホールドする自軍 S ユニットを選んでください（バトルエリアに出たユニットをリリースします。しないなら「スキップ」）" },
  rk240_oretachi: { label: "俺達の必殺技", hint: "自軍バトルエリアの「イマジン」の数を数えますか？（その数以下の必要パワーの S ユニットを、その数までパワーゾーンに送ります）" },
  rk240_oretachi_pick: { label: "俺達の必殺技", hint: "持ち主のパワーゾーンに送る S ユニットを選んでください（数えた数まで。途中で確定してもよい）" },
  rk241_muriyari: { label: "ムリヤリな変身", hint: "自軍ラッシュエリアに出す、捨札の「モモタロス」を選んでください（出さないなら「スキップ」）" },
  rk242_climax_bold: { label: "クライマックス刑事", hint: "自軍山札の上に戻す、オモテ向きの自軍パワーを選んでください" },
  rk243_dragon_rider_kick: { label: "ドラゴンライダーキック", hint: "撃破する、ナンバーを持たない敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk244_missing_ace_bold: { label: "ミッシングエース", hint: "捨札にする手札のカードを選んでください" },
  rk244_missing_ace_destroy: { label: "ミッシングエース", hint: "撃破する自分のユニットを選んでください（自分の捨札のユニットカードと同じカード名）" },
  rk245_darkness_moon_break: { label: "ダークネスムーンブレイク", hint: "このユニットをホールドしますか？（敵軍 S ユニットを1体ダメージにします）" },
  rk245_darkness_moon_break_target: { label: "ダークネスムーンブレイク", hint: "持ち主のパワーゾーンにダメージにして置く敵軍 S ユニットを選んでください" },
  rk246_garulu_howling_slash: { label: "ガルル・ハウリングスラッシュ", hint: "このユニットをホールドしますか？（相手の手札の枚数以下の必要パワーの敵軍 S ユニットを1体ダメージにします）" },
  rk246_garulu_howling_slash_target: { label: "ガルル・ハウリングスラッシュ", hint: "持ち主のパワーゾーンにダメージにして置く敵軍 S ユニットを選んでください" },
  rk248_paradise_lost_bold: { label: "パラダイス・ロスト", hint: "持ち主の手札に加える、敵軍捨札のカードを選んでください（このターン、相手の常駐は無効になります）" },
  rk250_survive: { label: "サバイブ", hint: "サバイブを重ねる、WB の自軍 S ユニットを選んでください" },
  rk250_survive_order: { label: "サバイブ", hint: "先に解決する「ユニットでなくなるとき」のカードを選んでください（サバイブを先にすると、ユニットは留まります）" },
  rk251_gorgom: { label: "ゴルゴムの仕業", hint: "ゴルゴムの仕業を使って、相手のオペレーションの効果を無効にしますか？" },
  rk252_onkaku: { label: "変身音叉 音角", hint: "発動する効果を選んでください（hibiki_rush: 手札の「仮面ライダー響鬼」を出す／reveal_draw: 敵軍山札の上をオモテにする）" },
  rk252_onkaku_hibiki: { label: "変身音叉 音角", hint: "自軍ラッシュエリアに出す、手札の「仮面ライダー響鬼」を選んでください（出さないなら「スキップ」）" },
};

/** ザ・マスクドライダーEXP vol.4 RK-253〜RK-273 のカード固有の選択（engine rules/rk/rk13UnitEffects.ts）の表示名と案内文。 */
const RK13_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk253_oyako_opponent: { label: "親子の絆", hint: "自分の山札の下に戻す、自分の手札のカードを選んでください" },
  rk253_oyako_self: { label: "親子の絆", hint: "自分の山札の下に戻す、自分の手札のカードを選んでください" },
  rk255_ultra_cyclone: { label: "ウルトラサイクロン", hint: "持ち主のコマンドゾーンにホールド状態で置く、必要パワー3以下の敵軍バトルエリアのユニットを選んでください（このユニットは捨札になります。しないなら「スキップ」）" },
  rk255_ultra_cyclone_command: { label: "ウルトラサイクロン", hint: "捨札にする敵軍コマンドを選んでください（コマンドが5つあるため）" },
  rk256_kabutoro_thunder: { label: "カブトローサンダー", hint: "このターン BP－1000 する、SP が空欄でない敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk258_poison: { label: "猛毒腐食液", hint: "相手に1点ダメージを与えますか？" },
  rk259_tarot_draw: { label: "トランプ占い", hint: "1枚ドローしますか？" },
  rk260_magma_stack: { label: "体内マグマ", hint: "このユニットの下にウラ向きで重ねる、自軍捨札のカードを選んでください（しないなら「スキップ」）" },
  rk260_magma_destroy: { label: "体内マグマ", hint: "撃破する、捨札にしたカードと同じ必要パワーの敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk261_revolcane: { label: "リボルケイン", hint: "持ち主のパワーゾーンにダメージにして置く、敵軍捨札のオペレーションカードを選んでください（しないなら「スキップ」）" },
  rk264_acrobat_burn: { label: "アクロバットバーン", hint: "自分の山札の下に戻す、自分の S ユニットを選んでください（ライドしているユニットの BP 以下）" },
  rk265_riding_arrow: { label: "ライディングアロー", hint: "持ち主の山札の下に戻す、敵軍常駐に重ねたカード（一番上）を選んでください（しないなら「スキップ」）" },
  rk266_shotgun: { label: "ショットガン", hint: "撃破する敵軍ラッシュエリアのユニットを選んでください（BP の合計3000以下、「メカ」の自軍ユニットの数まで。途中で確定してもよい）" },
  rk268_deathgaron: { label: "デスガロン", hint: "バトルしたユニットを置く先を選んでください（command: コマンドゾーン／power: パワーゾーン。置かないなら「スキップ」）" },
  rk270_scout: { label: "偵察", hint: "敵軍山札の上から1枚をオモテにしますか？" },
  rk270_scout_place: { label: "偵察", hint: "オモテにしたカードを戻す先を選んでください（deck_top: 山札の上／deck_bottom: 山札の下）" },
  rk272_splash_rc: { label: "ライジングスプラッシュドラゴン", hint: "自軍山札の上に戻す手札のカードを選んでください（その RC の効果を無効にします。しないなら「スキップ」）" },
  rk272_splash_nc: { label: "ライジングスプラッシュドラゴン", hint: "自軍山札の上に戻す手札のカードを選んでください（その NC の効果を無効にします。しないなら「スキップ」）" },
  rk273_pegasus: { label: "ライジングブラストペガサス", hint: "手札に戻す自軍ラッシュエリアの S ユニットを選んでください（1体以上。途中で確定してもよい。しないなら「スキップ」）" },
  rk273_pegasus_mode: { label: "ライジングブラストペガサス", hint: "行う方を選んでください（destroy: 戻した数まで自分のユニットを撃破／damage: 自分のユニットを1体ダメージにする）" },
  rk273_pegasus_destroy: { label: "ライジングブラストペガサス", hint: "撃破する自分のユニットを選んでください（手札に戻された数まで、可能な限り）" },
  rk273_pegasus_damage: { label: "ライジングブラストペガサス", hint: "ダメージにする自分のユニットを選んでください" },
};

/** ザ・マスクドライダーEXP vol.4 RK-274〜RK-294 のカード固有の選択（engine rules/rk/rk14UnitEffects.ts ほか）の表示名と案内文。 */
const RK14_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk274_beat_pick: { label: "ニューマシンの性能", hint: "山札の上か下に戻す、見ているカードを選んでください（発動しないなら「スキップ」）" },
  rk274_beat_place: { label: "ニューマシンの性能", hint: "選んだカードを戻す先を選んでください（deck_top: 山札の上／deck_bottom: 山札の下）" },
  rk275_gadoru_pick: { label: "ザバギンバシグラ", hint: "敵軍ラッシュエリアに出す、敵軍パワーゾーンのオモテ向きの S ユニットのカードを選んでください（しないなら「スキップ」）" },
  rk275_gadoru_power: { label: "ザバギンバシグラ", hint: "自分の山札の上から1枚ひいて、自分のパワーゾーンに置きますか？" },
  rk276_bazu_jumper: { label: "キョクギンジャンママ", hint: "相手の手札から1枚選んでください（見ないで選びます。しないなら「スキップ」）" },
  rk278_hishouzan: { label: "飛翔斬", hint: "撃破する、特徴の数が一番少ない敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk279_dark_visor_cards: { label: "ダークバイザーツバイ", hint: "自軍捨札の「アドベントカード」を2枚まで選んでください（1枚以上選んだら確定できます。しないなら「スキップ」）" },
  rk279_dark_visor_units: { label: "ダークバイザーツバイ", hint: "撃破する敵軍バトルエリアの S ユニットを選んでください（特徴の数の合計が、選んだカードの必要パワーの合計以下。途中で確定してもよい）" },
  rk283_volcancer_prey: { label: "契約解除者の捕食", hint: "捨札にする、自分のコマンドゾーンの同じ必要パワーの S ユニットのカードを選んでください" },
  rk284_death_vanish: { label: "デスバニッシュ", hint: "撃破する、BP4000 以下の敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk284_death_vanish_command: { label: "デスバニッシュ", hint: "捨札にする自分のコマンドを選んでください" },
  rk286_odin_substitute: { label: "仮面ライダーオーディン", hint: "かわりに捨札にする、自軍ラッシュエリアの「男」のユニットを選んでください（しないなら「スキップ」）" },
  rk287_instant_nightmare: { label: "瞬間の悪夢", hint: "捨札にする、敵軍コマンドゾーンのモーフを持つユニットカードを選んでください（しないなら「スキップ」）" },
  rk289_jet_engine: { label: "ジェットエンジン噴射", hint: "持ち主のコマンドゾーンにホールド状態で置く、ライドされていない敵軍ビークルを選んでください" },
  rk290_last_champagne: { label: "末期の酒", hint: "撃破する、追加条件を持たない自分の S ユニットを選んでください" },
  rk291_majin_power: { label: "魔人の力", hint: "持ち主のパワーゾーンにダメージにして置く、敵軍バトルエリアの S ユニットを選んでください（しないなら「スキップ」）" },
  rk292_three_souls: { label: "三つの魂", hint: "手札に加える、自軍山札の「クロコダイルオルフェノク格闘態」を選んでください（しないなら「スキップ」）" },
  rk293_binding_whip: { label: "捕縛する鞭", hint: "ホールドする自軍コマンドを選んでください（しないなら「スキップ」）" },
  rk293_binding_whip_enemy: { label: "捕縛する鞭", hint: "ホールドする自分のコマンドを選んでください（ホールドしないとラッシュしたユニットはこのターンバトルエリアに出られません。しないなら「スキップ」）" },
};

/** ザ・マスクドライダーEXP vol.4 RK-295〜RK-315 のカード固有の選択（engine rules/rk/rk15UnitEffects.ts・rk12UnitEffects.ts）の表示名と案内文。 */
const RK15_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk296_rider_kick: { label: "ライダーキック", hint: "持ち主のパワーゾーンに送る敵軍バトルエリアのユニットを選んでください（必要パワーの合計まで。1体以上選んだら確定できます。しないなら「スキップ」）" },
  rk297_rider_punch: { label: "ライダーパンチ", hint: "捨札にする、敵軍パワーゾーンのオモテ向きのカードを選んでください（しないなら「スキップ」）" },
  rk298_naked_intent: { label: "むき出しの殺意", hint: "敵軍バトルエリアのただ1体の S ユニットを持ち主のパワーゾーンに送りますか？" },
  rk299_dark_rider_kick: { label: "ダークライダーキック", hint: "リリースする敵軍のホールド状態のコマンドを3つ、1つずつ選んでください（しないなら「スキップ」）" },
  rk301_extend_rider_drop: { label: "エクステンドライダー落とし", hint: "持ち主のパワーゾーンに送る、本来の BP が8000以下の敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk303_mimic_release: { label: "擬態の解除", hint: "自軍ラッシュエリアに出す、手札の「ワームサナギ体」を選んでください（しないなら「スキップ」）" },
  rk304_solid_attack: { label: "ソリッドアタック", hint: "持ち主のパワーゾーンに送る、ホールド状態の敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rk305_special_first: { label: "俺の必殺技特別編", hint: "1つ目にリリースする敵軍コマンドを選んでください（このカードの本来のカテゴリで撃破するユニットが決まります。しないなら「スキップ」）" },
  rk305_special_second: { label: "俺の必殺技特別編", hint: "2つ目にリリースする敵軍コマンドを選んでください（このカードの本来の必要パワーで撃破するユニットが決まります）" },
  rk306_chop_own: { label: "ダイナミックチョップ", hint: "持ち主のパワーゾーンに送る自軍ユニットを選んでください（本来の BP がこのユニットの BP 以下）" },
  rk306_chop_enemy: { label: "ダイナミックチョップ", hint: "持ち主のパワーゾーンに送る敵軍ユニットを選んでください（本来の BP がこのユニットの BP 以下）" },
  rk307_wild_shot: { label: "ワイルドショット", hint: "撃破する、敵軍ラッシュエリアの必要パワー3以下のユニットを選んでください" },
  rk308_cat_return: { label: "猫はこっち、アンタは嫌い", hint: "手札に戻す、自軍パワーゾーンの特徴「獣」を持つユニットカードを選んでください（しないなら「スキップ」）" },
  rk308_cat_destroy: { label: "猫はこっち、アンタは嫌い", hint: "撃破する、敵軍ラッシュエリアの本来の BP が3000以下のユニットを選んでください" },
  rk309_fishing: { label: "僕に釣られてみる？", hint: "自軍ラッシュエリアに出す、自軍パワーゾーンの特徴「女」を持つ S ユニットのカードを選んでください（このターンはバトルエリアに出られません。しないなら「スキップ」）" },
  rk312_dogga_thunder_slap: { label: "ドッガ・サンダースラップ", hint: "このユニットをホールドしますか？（自分の手札の枚数以下の必要パワーの敵軍 S ユニットを1体撃破します）" },
  rk312_dogga_thunder_slap_target: { label: "ドッガ・サンダースラップ", hint: "撃破する敵軍バトルエリアの S ユニットを選んでください" },
  rk313_darkness_moon_break: { label: "ダークネスムーンブレイク", hint: "このユニットをホールドしますか？（敵軍 S ユニットを1体ダメージにします）" },
  rk313_darkness_moon_break_target: { label: "ダークネスムーンブレイク", hint: "持ち主のパワーゾーンにダメージにして置く敵軍 S ユニットを選んでください" },
  rk314_monster_fever: { label: "モンスターフィーバー", hint: "相手に見せる、手札の特徴「魔皇力」を持つ S ユニットのカードを選んでください（その効果をこのユニットの効果として発動します。しないなら「スキップ」）" },
};

/** ザ・マスクドライダーEXP vol.4 RK-316〜RK-335 のカード固有の選択（engine rules/rk/rk16UnitEffects.ts）の表示名と案内文。 */
const RK16_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rk318_broken_fang: { label: "ブロウクン・ファング", hint: "持ち主のコマンドゾーンにホールド状態で置く、敵軍ダメージの点数以下の必要パワーの敵軍 S ユニットを選んでください" },
  rk319_command_swap: { label: "イクサBM", hint: "捨札にする自軍コマンドゾーンのカードを選んでください（山札から必要パワー1・9・3のカードを探します。しないなら「スキップ」）" },
  rk319_deck_search: { label: "イクサBM", hint: "自軍コマンドゾーンにホールド状態で置く、必要パワーの数字が1・9・3のカードを選んでください（しないなら「スキップ」）" },
  rk319_ixa_judgment: { label: "イクサ・ジャッジメント", hint: "持ち主のコマンドゾーンにホールド状態で置く、BP が本来の BP でない敵軍バトルエリアのユニットを選んでください" },
  rk320_final_rising_blast: { label: "ファイナルライジングブラスト", hint: "このユニットをラッシュエリアに戻しますか？（敵軍 S ユニットを1体コマンドゾーンに置きます）" },
  rk320_final_rising_blast_target: { label: "ファイナルライジングブラスト", hint: "持ち主のコマンドゾーンにホールド状態で置く敵軍 S ユニットを選んでください" },
  rk321_snaking_death_break: { label: "スネーキングデスブレイク", hint: "このユニットをホールドしますか？（敵軍 S ユニットの下のカードを1枚ダメージにします）" },
  rk321_snaking_death_break_target: { label: "スネーキングデスブレイク", hint: "持ち主のパワーゾーンにダメージにして置く、敵軍 S ユニットの下のカード（ライドされているビークルを含む）を選んでください" },
  rk323_shadow_veil: { label: "シャドウベール", hint: "ライドしているホールド状態のユニットをリリースしますか？" },
  rk324_bron_boost: { label: "凄いのが来るぜ！", hint: "撃破したカードを持ち主のパワーゾーンにダメージにして置きますか？" },
  rk325_ixa_pod_pick: { label: "イクサポッド", hint: "山札の上か下に戻す自軍コマンドゾーンのカードを選んでください（しないなら「スキップ」）" },
  rk325_ixa_pod_place: { label: "イクサポッド", hint: "選んだカードを山札の上（deck_top）と下（deck_bottom）のどちらに戻すか選んでください" },
  rk325_ixa_pod_target: { label: "イクサポッド", hint: "持ち主のコマンドゾーンにホールド状態で置く、戻したカードと同じ必要パワーの敵軍 S ユニットを選んでください" },
  rk326_fuessle: { label: "フエッスル", hint: "自軍ラッシュエリアに出す、山札のキバのカードを選んでください（しないなら「スキップ」）" },
  rk329_giant_press: { label: "巨体の威圧", hint: "撃破する BP の一番低いユニットを選んでください" },
  rk331_amazing_mighty_kick: { label: "アメイジングマイティキック", hint: "持ち主のパワーゾーンにダメージにして置く、本来の特徴に「怪人」を持つ敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rk332_wish: { label: "叶えたい願いを胸に", hint: "撃破する、コンビネーションしたユニットの必要パワー以下の敵軍バトルエリアのユニットを選んでください（しないなら「スキップ」）" },
  rk333_drag_visor_zwei: { label: "ドラグバイザーツバイ", hint: "自軍捨札の特徴「アドベントカード」を持つカードを2枚まで選んでください（1枚なら確定。しないなら「スキップ」）" },
  rk333_drag_visor_zwei_target: { label: "ドラグバイザーツバイ", hint: "撃破する、選んだカードの必要パワーの合計以下の敵軍ユニットを選んでください" },
};

/** スペシャルメタルエディション RM-001〜RM-021 のカード固有の選択（engine rules/rm/rm1Effects.ts）の表示名と案内文。 */
const RM1_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rm001_metal_belt: { label: "宇宙刑事の変身", hint: "発動する効果を選んでください（山札から宇宙刑事を出す／自軍 S ユニットを強化する）" },
  rm001_metal_belt_hero: { label: "宇宙刑事の変身", hint: "自軍ラッシュエリアに出す、山札の宇宙刑事のカードを選んでください（しないなら「スキップ」）" },
  rm001_metal_belt_unit: { label: "宇宙刑事の変身", hint: "このターン強化する自軍 S ユニットを選んでください" },
  rm004_kyoju_tokuso: { label: "巨獣特捜", hint: "自軍ラッシュエリアに出す、山札の OT の L ユニットのカードを選んでください（しないなら「スキップ」）" },
  rm005_double_sniper_male: { label: "ダブルスナイパー", hint: "特徴「男」を持つ自軍ユニットを選んでください" },
  rm005_double_sniper_female: { label: "ダブルスナイパー", hint: "特徴「女」を持つ自軍ユニットを選んでください" },
  rm005_double_sniper_target: { label: "ダブルスナイパー", hint: "持ち主のパワーゾーンに送る、2体の本来の BP の合計以下の敵軍ユニットを選んでください" },
  rm006_ikaru: { label: "怒る！", hint: "持ち主のコマンドゾーンにホールド状態で置く敵軍 S ユニットを選んでください（選び終えたら確定）" },
  rm007_sekai_ninja_sen: { label: "世界忍者戦", hint: "「忍者」を持たない敵軍 S ユニットをすべてダメージにしますか？" },
  rm008_tai_bioron: { label: "対バイオロン法", hint: "持ち主のコマンドゾーンにホールド状態で置く敵軍ユニットを選んでください" },
  rm009_stack_under_unit: { label: "ユニットに重ねる", hint: "このカードを下に重ねる自軍 S ユニットを選んでください" },
  rm009_multi_pack_recover: { label: "マルチパック", hint: "自軍コマンドゾーンにホールド状態で置く、自軍捨札の S ユニットのカードを選んでください" },
  rm010_sol_indicator: { label: "ソルインジケーター", hint: "手札に加える、山札のビークルカードを選んでください（しないなら「スキップ」）" },
  rm012_jp_discard: { label: "JPカード", hint: "捨札にする手札のカードを選んでください（しないなら「スキップ」）" },
  rm012_jp_wb: { label: "JPカード", hint: "撃破する敵軍バトルエリアの S ユニットを選んでください" },
  rm012_jp_ma: { label: "JPカード", hint: "持ち主の手札に戻す敵軍ラッシュエリアの S ユニットを2体まで選んでください" },
  rm012_jp_ot: { label: "JPカード", hint: "バトルエリアに出す敵軍ラッシュエリアの S ユニットを選んでください" },
  rm012_jp_other: { label: "JPカード", hint: "山札の上に戻す、自軍捨札の S ユニットのカードを選んでください" },
  rm015_input_card_gun: { label: "インプットカードガン", hint: "撃破する、ホールドしたコマンドと同じ必要パワーの敵軍 S ユニットを選んでください" },
  rm015_input_card_gun_return: { label: "インプットカードガン", hint: "このカードを捨札にするかわりに手札に戻しますか？" },
  rm016_star_piece: { label: "スターピース", hint: "自分のラッシュエリアに出す、山札のユニットカードを選んでください（しないなら「スキップ」）" },
  rm017_omedetrophy: { label: "オメデトロフィー", hint: "山札の上のカードを、コマンドゾーンに置く（to_command）・山札の上に戻す（deck_top）・下に戻す（deck_bottom）から選んでください" },
  rm018_gavan_dynamic: { label: "ギャバンダイナミック", hint: "持ち主のパワーゾーンに送る、本来の BP が4000以上の敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rm021_vehicle_launch: { label: "ビークル射出", hint: "自軍ラッシュエリアに出す、パワーゾーンの M ユニットか S ビークルのカードを選んでください（しないなら「スキップ」）" },
};

/** スペシャルメタルエディション RM-022〜RM-042 のカード固有の選択（engine rules/rm/rm2Effects.ts）の表示名と案内文。 */
const RM2_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rm022_cyberian: { label: "サイバリアンレーザースピード", hint: "OT の自軍コマンドを2つホールドして、ライドしているユニットがライドオフしなくても RC を発動できるようにしますか？" },
  rm022_cyberian_hold: { label: "サイバリアンレーザースピード", hint: "ホールドする OT の自軍コマンドを2つ選んでください" },
  rm023_chichu_senko_power: { label: "地中潜行", hint: "捨札にする、敵軍パワーゾーンのオモテ向きのカードを選んでください（しないなら「スキップ」）" },
  rm023_chichu_senko_discard: { label: "地中潜行", hint: "敵軍パワーゾーンにオモテ向きで置く、敵軍捨札のカードを選んでください" },
  rm024_tousai: { label: "搭載", hint: "山札の上に置く、特徴「車両」を持つ S ユニットのカードを選んでください（しないなら「スキップ」）" },
  rm025_sharivan_crash: { label: "シャリバンクラッシュ", hint: "持ち主のパワーゾーンに送る、本来の BP が3000の敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rm026_shuyou: { label: "収容", hint: "ライドしているユニットと一緒にパワーゾーンに送る、自軍バトルエリアのビークルを選んでください（しないなら「スキップ」）" },
  rm027_plasma_cannon: { label: "プラズマカノン", hint: "捨札にする、自軍パワーゾーンのオモテ向きのカードを選んでください（しないなら「スキップ」）" },
  rm028_moto_sharian: { label: "モトシャリアン", hint: "パワーゾーンのモトシャリアンを自軍ラッシュエリアに出しますか？" },
  rm031_cosmic_crash: { label: "コズミッククラッシュ", hint: "持ち主のパワーゾーンに送る、「獣」「恐竜」を持つ BP8000 以下の敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rm033_sentou_gijutsu: { label: "戦闘技術の習得", hint: "自軍コマンドゾーンにホールド状態で置く、自軍ラッシュエリアのユニットを選んでください（しないなら「スキップ」）" },
  rm034_opponent_draw: { label: "暴魂トップガンダー", hint: "1枚ドローしますか？" },
  rm034_seikaku_shageki_hold: { label: "正確な射撃", hint: "ホールドする自軍コマンドゾーンのカードを選んでください（しないなら「スキップ」）" },
  rm034_seikaku_shageki_flip: { label: "正確な射撃", hint: "ウラ返してダメージにする、敵軍パワーゾーンのオモテ向きのカードを選んでください" },
  rm037_shudan_kaijin: { label: "手段を選ばぬ策略", hint: "捨札にする、自軍ラッシュエリアの「怪人」のユニットを選んでください（しないなら「スキップ」）" },
  rm037_shudan_hand: { label: "手段を選ばぬ策略", hint: "相手の手札から1枚選んでください（中身は見えません）" },
  rm037_shudan_place: { label: "手段を選ばぬ策略", hint: "選ばれたカードを置く場所を選んでください（山札の上 deck_top・パワーゾーン to_power・コマンドゾーン to_command）" },
  rm038_bulsky_hold: { label: "部下の修理と改造", hint: "ホールドする DA の自軍コマンドを3つ選んでください" },
  rm038_bulsky_pick: { label: "部下の修理と改造", hint: "自軍ラッシュエリアに出す、自軍捨札の DA で「メカ」を持つ S ユニットのカードを選んでください" },
  rm039_jumonji_discard: { label: "十文字斬り", hint: "敵軍捨札のユニットカードを選んでください（しないなら「スキップ」）" },
  rm039_jumonji_unit: { label: "十文字斬り", hint: "ダメージにする、選んだカードと同じカード名の敵軍ユニットを選んでください" },
  rm040_hanafubuki: { label: "忍法花吹雪", hint: "持ち主の山札の下に戻す、カテゴリか特徴が追加されている敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rm041_fake_no_thank_you: { label: "アイアム偽者などノーサンキュー", hint: "敵軍ユニットを選んでください。同じカード名の敵軍ユニットがほかにあればダメージにします（しないなら「スキップ」）" },
  rm042_midare_cho_hand: { label: "妖魔忍法乱れ蝶", hint: "相手に見せる手札のカードを2枚選んでください（しないなら「スキップ」）" },
  rm042_midare_cho_unit: { label: "妖魔忍法乱れ蝶", hint: "ダメージにする、2枚の必要パワーの合計と同じ必要パワーの敵軍 S ユニットを選んでください" },
};

/** スペシャルメタルエディション RM-043〜RM-062 のカード固有の選択（engine rules/rm/rm3Effects.ts）の表示名と案内文。 */
const RM3_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rm043_sannin_ichikumi: { label: "3人1組", hint: "自軍ラッシュエリアに出す、パワーゾーンのオモテ向きかコマンドゾーンの「鳥忍　カラス天狗」を選んでください（しないなら「スキップ」）" },
  rm045_homing_bullet: { label: "ホーミングブリッド", hint: "相手に敵軍 S ユニットを1体選ばせますか？（最後に選ばれたユニットを撃破します）" },
  rm045_homing_bullet_pick: { label: "ホーミングブリッド", hint: "撃破される自分の S ユニットを1体選んでください" },
  rm045_homing_bullet_repick: { label: "ホーミングブリッド", hint: "自軍コマンドを1つホールドして、相手に選びなおさせますか？（しないなら「スキップ」で選ばれたユニットを撃破）" },
  rm045_homing_bullet_hold: { label: "ホーミングブリッド", hint: "ホールドする自軍コマンドを選んでください" },
  rm046_jick_cannon: { label: "ジックキャノン", hint: "撃破する、自軍コマンドゾーンにないカテゴリを持つ敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rm047_big_cannon: { label: "ビッグキャノン", hint: "持ち主のコマンドゾーンにホールド状態で置く、ライドされていない敵軍の S ビークルを選んでください" },
  rm048_flame_thrower: { label: "フレイムスローワー", hint: "持ち主のコマンドゾーンにホールド状態で置く、DA か OT を持つ敵軍 S ユニットを選んでください" },
  rm049_dictator: { label: "ディクテイター", hint: "持ち主のパワーゾーンに送る、DA か OT を持つ敵軍コマンドゾーンのカードを選んでください" },
  rm050_missile_launcher: { label: "ミサイルランチャー", hint: "持ち主のコマンドゾーンにホールド状態で置く、DA か OT を持つ敵軍 M ユニットを選んでください（しないなら「スキップ」）" },
  rm053_drill_attachment: { label: "ドリルアタッチメント", hint: "ホールドする、「メカ」を持つ敵軍 M ユニットを選んでください（しないなら「スキップ」）" },
  rm054_red_pulsar: { label: "レッドパルサー", hint: "ホールドする、BP3000 以下の「航空機」を持つ敵軍ユニットを選んでください" },
  rm055_stinger_blade: { label: "スティンガーブレード", hint: "撃破する、敵軍バトルエリアのホールド状態のユニットを選んでください（しないなら「スキップ」）" },
  rm056_stinger_claw: { label: "スティンガークロー", hint: "ライド中の敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rm056_stinger_claw_pick: { label: "スティンガークロー", hint: "捨札にする、自分のユニットかそのユニットがライドしているビークルを選んでください" },
  rm057_stinger_plasma: { label: "スティンガープラズマー", hint: "ホールドする、レジストを持たない敵軍 S ユニットを選んでください（しないなら「スキップ」）" },
  rm059_trunk: { label: "トランクの中身", hint: "手札に加える、常駐している自軍オペレーションに重ねたカードを選んでください（しないなら「スキップ」）" },
  rm061_missile_shot: { label: "ミサイル射出", hint: "ラッシュエリアに戻す、スクラムを持つ敵軍ユニットを選んでください（しないなら「スキップ」）" },
  rm062_lina_stick: { label: "リーナステッキ", hint: "ホールドする自軍コマンドを選ぶと、アタックされたユニットをラッシュエリアに戻します（バトルは行われません。しないなら「スキップ」）" },
};

/** ベルトコレクション BK-001〜BK-019 のカード固有の選択（engine rules/bk/bk1Effects.ts）の表示名と案内文。 */
const BK1_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  bk1_belt_mode: { label: "変身ベルト", hint: "発動する効果を1つ選んでください" },
  bk1_belt_search: { label: "変身ベルト", hint: "相手に見せてから手札に加える、山札のカードを選んでください（しないなら「スキップ」）" },
  bk1_belt_hand_rush: { label: "変身ベルト", hint: "自軍ラッシュエリアに出す、手札のカードを選んでください（しないなら「スキップ」）" },
  bk1_belt_deck_rush: { label: "変身ベルト", hint: "自軍ラッシュエリアに出す、山札のカードを選んでください（しないなら「スキップ」）" },
  bk1_belt_maou_rush: { label: "キバットベルト", hint: "自軍ラッシュエリアに出す、本来の特徴に「魔皇力」を持つ手札のカードを選んでください（しないなら「スキップ」）" },
  bk1_belt_add_feature: { label: "タイフーン（1号）", hint: "このターン特徴「仮面ライダー」を追加する自軍 S ユニットを選んでください" },
  bk1_belt_scry: { label: "ダブルタイフーン", hint: "見た山札の上のカードを、山札の上か下のどちらに戻すか選んでください" },
  bk1_belt_discard_to_deck_bottom: { label: "ライドル", hint: "自軍山札の下に戻す、捨札の S ユニットのカードを選んでください" },
  bk1_belt_sp: { label: "変身ベルト", hint: "このターン分数 SP にする自軍 S ユニットを選んでください" },
  bk1_belt_air_battle_enemy: { label: "トルネード", hint: "バトルさせる、敵軍バトルエリアの「航空機」の M ユニットを選んでください" },
  bk1_belt_air_battle_own: { label: "トルネード", hint: "バトルさせる自軍 S ユニットを選んでください" },
  bk1_belt_discard_to_command: { label: "サイクロード", hint: "自軍コマンドゾーンにホールド状態で置く、捨札の「改造人間」の S ユニットのカードを選んでください" },
  bk1_belt_command_rush: { label: "ゼクロスベルト", hint: "自軍ラッシュエリアに出す、コマンドゾーンの「改造人間」の S ユニットのカードを選んでください" },
  bk1_belt_vehicle_without_ride: { label: "キングストーン（太陽の石）", hint: "このターン、ライドされずにバトルエリアに出せるようにする自軍 S ビークルを選んでください" },
  bk1_belt_draw_return: { label: "サンライザー", hint: "自軍山札の上に戻す手札のカードを選んでください" },
  bk1_belt_release: { label: "キバットベルト", hint: "リリースする、ホールド状態の自軍 S ユニットを選んでください" },
  bk004_condorer: { label: "コンドラー", hint: "このターン BP を上げる自軍 S ユニットを選んでください" },
  bk1_recruit: { label: "変身ベルト", hint: "ラッシュエリアに出すユニットカードを選んでください" },
};

/** 好きな数を選ぶ選択の「選び終える」（engine SET9A_DONE と同じ値）。 */
export const SET9A_DONE_CHOICE = "__set9a_done__";

/** 相手の手札を見ないで選ぶ選択か（カードの中身を見せない）。 */
export function isBlindHandChoice(pending: NonNullable<GameState["pendingEffectChoice"]>): boolean {
  return pending.effectId === "rs594_gunpard_gun" || pending.effectId === "rk228_senpu_issen";
}

/** 第8弾 RS-560〜RS-581 のカード固有の選択（engine rules/legend1/set8NamedEffectsC.ts）の表示名と案内文。 */
const SET8C_CHOICE_UI: Record<string, { label: string; hint: string }> = {
  rs563_raising_horn: { label: "突き上げる角", hint: "ホールドする敵軍ユニットを1体選んでください（必要パワーの数字が敵軍ダメージ以下。見送ってもよい）" },
  rs565_rolling_thunder: { label: "ローリングサンダーハリケーン", hint: "敵軍ラッシュエリアの S ユニットをすべて手札に戻しますか？（戻すならこのユニットを選ぶ）" },
  rs565_rolling_thunder_return: { label: "ローリングサンダーハリケーン", hint: "自分の山札に戻す手札のカードを1枚選んでください" },
  rs567_vanish_rush: { label: "カラクリ忍法・消身の術", hint: "パワーゾーンのこのユニットカードを自軍ラッシュエリアに出しますか？（出すならカードを選ぶ）" },
  rs568_fusion_call_reveal: { label: "各々方、合体で御座る！", hint: "相手に見せる特徴「メカ」の L ユニットのカードを手札から選んでください" },
  rs568_fusion_call_put: { label: "各々方、合体で御座る！", hint: "ラッシュエリアに出す合体ユニットの M ユニットを1枚ずつ選び、組み合わせがそろったら確定してください" },
  rs569_gatling_punch: { label: "ガトリングパンチ", hint: "捨札にするオモテ向きの自軍パワーを1枚ずつ選び、確定してください（3枚につき SP+1）" },
  rs572_d_sword_vega: { label: "ディーソードベガ", hint: "撃破する自分のユニットを1体選ぶか、1点ダメージを受けるならデカマスターを選んでください" },
  rs573_bari_lancer_confirm: { label: "バリランサー", hint: "このユニットをホールドしますか？（ホールドするならこのユニットを選ぶ）" },
  rs574_saint_horn_finish: { label: "セイントホーンフィニッシュ", hint: "撃破する DA の敵軍ユニットを1体選んでください" },
  rs576_release_held_s: { label: "マジフェニックス", hint: "ホールド状態の自軍 S ユニットをすべてリリースしますか？（リリースするならこのユニットを選ぶ）" },
};

export function effectChoiceHint(
  pending: NonNullable<GameState["pendingEffectChoice"]>,
): string {
  const set8c = SET8C_CHOICE_UI[pending.effectId];
  if (set8c) return set8c.hint;
  const set7d =
    SET7D_CHOICE_UI[pending.effectId] ??
    SET8D_CHOICE_UI[pending.effectId] ??
    SET9A_CHOICE_UI[pending.effectId] ??
    RK1_CHOICE_UI[pending.effectId] ??
    RK2_CHOICE_UI[pending.effectId] ??
    RK3_CHOICE_UI[pending.effectId] ??
    RK4_CHOICE_UI[pending.effectId] ??
    RK5_CHOICE_UI[pending.effectId] ??
    RK6_CHOICE_UI[pending.effectId] ??
    RK7_CHOICE_UI[pending.effectId] ??
    RK8_CHOICE_UI[pending.effectId] ??
    RK9_CHOICE_UI[pending.effectId] ??
    RK10_CHOICE_UI[pending.effectId] ??
    RK11_CHOICE_UI[pending.effectId] ??
    RK12_CHOICE_UI[pending.effectId] ??
    RK13_CHOICE_UI[pending.effectId] ??
    RK14_CHOICE_UI[pending.effectId] ??
    RK15_CHOICE_UI[pending.effectId] ??
    RK16_CHOICE_UI[pending.effectId] ??
    RM1_CHOICE_UI[pending.effectId] ??
    RM2_CHOICE_UI[pending.effectId] ??
    RM3_CHOICE_UI[pending.effectId] ??
    BK1_CHOICE_UI[pending.effectId];
  if (set7d) return set7d.hint;
  const label = EFFECT_LABELS[pending.effectId] ?? pending.effectId;
  switch (pending.kind) {
    case "end_turn_menu":
      return "ターン終了時に発動できるカードを選んでください";
    case "deck_top_or_bottom":
      return `見えたカードを山札の上か下に戻してください`;
    case "seabed_draw":
      return `山札の上から引くか、下から引くか選んでください`;
    case "optional_deck_draw":
      if (pending.effectId === "kuroko_memory") {
        return `1枚ドローしますか？（3枚まで・${pending.kurokoMeta?.drawn ?? 0}枚ドロー済み）`;
      }
      return `1枚ドローしますか？`;
    case "denji_machine": {
      if (pending.denjiMachineMeta?.step === "order_bottom") {
        const picked = pending.denjiMachineMeta.orderedBottomIds?.length ?? 0;
        const total = pending.denjiMachineMeta.toBottomInstanceIds.length;
        return `山札の下に戻す順に選んでください（${picked + 1}/${total}枚目・先に選んだほど下）`;
      }
      return `山札の上3枚を相手に見せています`;
    }
    case "scry_keep_one":
      if (pending.effectId === "sagas_sniper") {
        const cap = pending.maxPowerCost ?? 0;
        const eligible = pending.validInstanceIds.length;
        const total = pending.viewedInstanceIds?.length ?? 0;
        return `山札${total}枚を確認してください。必要パワー${cap}以下のユニットのみ手札に加えられます（${eligible}枚選択可）`;
      }
      return `残す1枚を選んでください`;
    case "select_commands": {
      const picked = pending.selectedInstanceIds?.length ?? 0;
      const total = pending.selectCount ?? 1;
      return `コマンドを${total}枚選んでください（${picked}/${total}）`;
    }
    case "select_power": {
      if (pending.effectId === "earth_force") {
        const picked = pending.selectedInstanceIds?.length ?? 0;
        return `維持コスト：パワーから3枚捨札（${picked}/3）`;
      }
      const picked = pending.selectedInstanceIds?.length ?? 0;
      const total = pending.selectCount ?? 1;
      return `パワーから${total}枚選んで捨札にしてください（${picked}/${total}）`;
    }
    case "shiron_light": {
      if (pending.shironLightMeta?.step === "pick") {
        return "相手の手札（裏向き）から1枚選んでください";
      }
      return "選ばれたカードを相手に公開してください";
    }
    case "select_hand": {
      if (pending.effectId === "super_brain_keep") {
        return "超電子頭脳：手札に加える1枚を選んでください（もう1枚は捨札）";
      }
      if (pending.effectId === "battle_entry_hand_discard") {
        const picked = pending.selectedInstanceIds?.length ?? 0;
        const total = pending.selectCount ?? 2;
        return `バトルエリアに出すには手札から${total}枚捨札してください（${picked}/${total}）`;
      }
      return `手札から選んでください`;
    }
    case "select_command":
      if (pending.effectId === "dolphin_arrow") {
        return "相手のホールド中コマンドを1枚選んで、相手のパワーゾーンに送ります";
      }
      if (pending.effectId === "green_ground") {
        return "敵軍コマンドゾーンから1枚選び、持ち主の手札に戻します";
      }
      if (pending.effectId === "dark_dual_blade") {
        return "相手のパワーまたはコマンドを1枚選んで捨札にします";
      }
      if (pending.effectId === "dark_dual_blade_command") {
        return "相手のコマンドを1枚選んで捨札にします";
      }
      if (pending.effectId === "chikara_tonfua_command_to_damage") {
        return "稲妻超力トンファ：自分のコマンドを1枚選んで、パワーゾーンにダメージとして置きます";
      }
      if (pending.effectId === "ptera_arrow") {
        return "相手のホールド中コマンドを1枚選んで捨札にします";
      }
      if (pending.effectId === "tricera_lance") {
        return "相手の未ホールドコマンドを1枚選んでホールドします";
      }
      if (pending.effectId === "kuroko_memory") {
        const left = pending.kurokoMeta?.returnsLeft ?? 0;
        return `コマンドを1つホールドすれば手札を山札に戻さずに済みます（スキップで相手が選んだ1枚を戻す・残り${left}回）`;
      }
      return `コマンドを選んでください`;
    case "pit_in_dive_order": {
      const picked = pending.selectedInstanceIds?.length ?? 0;
      const total = pending.selectCount ?? 1;
      return `バトルに出すSユニットを順番に選んでください（${picked + 1}/${total}）`;
    }
    case "select_unit_step":
      return pending.step === "enemy"
        ? `相手のユニットを選んでください`
        : `自分のユニットを選んでください`;
    case "confirm":
      if (pending.effectId === "rs385_special_extinguisher") {
        return "特殊消化弾：自軍コマンドゾーンにホールド状態で置くカードを、かわりにリリース状態で置きますか？";
      }
      if (pending.effectId === "reorder_enemy_battle") {
        return "敵軍バトルエリアのユニットを並び替えますか？（逆順にするか、新しい並びの1番目にするユニットを選ぶ）";
      }
      if (pending.effectId === "swan_wing_deploy_enemy_command_s") {
        return "スワンウィング：敵軍コマンドゾーンのSユニットをすべてラッシュエリアに出しますか？";
      }
      return "宣言するカード名を選んでください";
    case "select_units_bp_budget": {
      const budget = pending.bpBudget ?? 3000;
      const picked = pending.selectedInstanceIds?.length ?? 0;
      return `撃破するユニットを選んでください（表記BP合計 ${budget} 以下・${picked}枚選択中）`;
    }
    case "select_unit":
      if (pending.effectId === "pink_storm") {
        return "BP3000以下のユニットを1体選んでください（自分・相手のユニットが対象）";
      }
      if (pending.effectId === "karakuri_great_tsunami") {
        return "BP3000以下の相手ユニットを1体選んでください";
      }
      if (pending.effectId === "rescue_activity") {
        return "捨札のメカを1体選んで手札に戻してください";
      }
      if (pending.effectId === "jet_skateboard") {
        return "このユニットをラッシュエリアに戻しますか？対象を選んでください";
      }
      if (pending.effectId === "super_geki_yellow_reanimate") {
        return "捨札の「ゲキイエロー」を1体選んでラッシュエリアに出してください";
      }
      if (pending.effectId === "morph_replacement") {
        return "特徴が一致するユニットカードを選び、モーフで置き換えてください";
      }
      if (pending.effectId === "swan_wing_order") {
        // ルール: R-RUSH-23・R-SIM-01 — 1体ずつ出す。出す順はターンプレイヤーが決める。
        return "スワンウィングでラッシュエリアに出すカードを、出す順に選んでください（1体ずつ出ます）";
      }
      return "対象を選んでください";
    case "declare_number":
      if (pending.effectId === "attack_hold_bonus") {
        return "アタックするとき、ホールドする自軍コマンドの数を選んでください（1つにつきBP+1000・0でホールドしない）";
      }
      return "数字を宣言してください";
    case "simultaneous_order":
      // ルール: R-SIM-01, R-BTL-02 — 同時に起きた処理の順番はターンプレイヤーが決める。
      if (pending.mutualDestructionMeta) {
        return "相打ちで同時に撃破されました。先に処理するユニットを選んでください";
      }
      if (pending.battleDestroyOrderMeta) {
        return "撃破に関わる効果が同じタイミングで発動しました。先に処理する効果のユニットを選んでください";
      }
      return "同時に起きた処理です。先に解決するものを選んでください";
    default:
      return `対象を選んでください`;
  }
}

/** simultaneous_order の反応窓フレーム ID の表示名（ユニットでない選択肢）。 */
export const SIMULTANEOUS_FRAME_LABELS: Record<string, string> = {
  pendingLeave: "離場への対応",
  pendingStrike: "ストライクへの対応",
  pendingBattle: "アタックへの対応",
  pendingRush: "ラッシュへの対応",
};

/**
 * riderKickEffects ランタイム由来の effectId → 日本語効果名（UI 表示専用）。
 * EFFECT_LABELS には入れない（cards の effectIdFromName 逆引きを汚染し、
 * 同名の実カード効果名の解決を壊すため）。
 */
const RIDER_EFFECT_UI_LABELS: Record<string, string> = {
  simultaneous_order: "処理順の選択",
  attack_hold_bonus: "アタック時のホールド",
  swan_wing_order: "スワンウィング（出す順）",
  kuroko_memory: "黒子ロボの記憶操作",
  rider_slash_destroy: "ライダースラッシュ",
  rider_kick_send_power: "ライダーキック",
  rider_kick_discard_power_sp1: "ライダーキック",
  hold_ot_commands_then_sp: "ライダーキック",
  senko_sosa_declare: "潜行捜索",
  extend_rider_drop: "エクステンドライダー落とし",
  kamen_ride_deploy: "カメンライド",
  power_faceup_sp1_grant: "最初からクライマックスだぜ",
};

export function effectChoiceTitle(
  pending: NonNullable<GameState["pendingEffectChoice"]>,
): string {
  const label =
    SET8C_CHOICE_UI[pending.effectId]?.label ??
    SET7D_CHOICE_UI[pending.effectId]?.label ??
    SET8D_CHOICE_UI[pending.effectId]?.label ??
    SET9A_CHOICE_UI[pending.effectId]?.label ??
    RK1_CHOICE_UI[pending.effectId]?.label ??
    RK2_CHOICE_UI[pending.effectId]?.label ??
    RK3_CHOICE_UI[pending.effectId]?.label ??
    RK4_CHOICE_UI[pending.effectId]?.label ??
    RK5_CHOICE_UI[pending.effectId]?.label ??
    RK6_CHOICE_UI[pending.effectId]?.label ??
    RK7_CHOICE_UI[pending.effectId]?.label ??
    RK8_CHOICE_UI[pending.effectId]?.label ??
    RK9_CHOICE_UI[pending.effectId]?.label ??
    RK10_CHOICE_UI[pending.effectId]?.label ??
    RK11_CHOICE_UI[pending.effectId]?.label ??
    RK12_CHOICE_UI[pending.effectId]?.label ??
    RK13_CHOICE_UI[pending.effectId]?.label ??
    RK14_CHOICE_UI[pending.effectId]?.label ??
    RK15_CHOICE_UI[pending.effectId]?.label ??
    RK16_CHOICE_UI[pending.effectId]?.label ??
    RM1_CHOICE_UI[pending.effectId]?.label ??
    RIDER_EFFECT_UI_LABELS[pending.effectId] ??
    EFFECT_LABELS[pending.effectId] ??
    pending.effectId;
  return `【${label}】`;
}

/**
 * RS-019 超力／RK-186【Jパンチ】のホールド数ボタンの表示（「2（BP3000 vs 2500）」）。
 * アタック側 BP はその数をホールドしたときのこのバトルでの値。
 */
/** RS-397【予期せぬ出現】の選択肢（「逆順に並び替える」か、新しい並びの1番目にするユニット）の表示名。 */
export function reorderOptionLabel(state: GameState, value: string): string {
  for (const pid of ["player1", "player2"] as const) {
    const card = state.players[pid].battle.find((c) => c.instanceId === value);
    if (card) return `${state.definitions[card.cardId]?.name ?? card.cardId}を1番目に`;
  }
  return value;
}

/**
 * 確認（kind "confirm"）の選択肢の表示名。発動元（効果 id・発動元のユニット）は「効果を使う」、場のカードはカード名。
 * RS-528【バイオ粒子反応アリ！】の相手の選択（engine rules/legend1/set8NamedEffectsA.ts）は「撃破する／1点ダメージを受ける」。
 */
export function confirmOptionLabel(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  value: string,
): string {
  if (pending.effectId === "reorder_enemy_battle") return reorderOptionLabel(state, value);
  if (pending.effectId === "tag_bold_pick") {
    // ※タッグ: どの常駐の太字部分を実行するか（value は自軍常駐置き場のカード）。
    const op = state.players[pending.playerId].operation.find((c) => c.instanceId === value);
    if (op) return `「${state.definitions[op.cardId]?.name ?? op.cardId}」の太字部分を実行する`;
  }
  if (value === pending.effectId || value === pending.sourceInstanceId) return "効果を使う";
  if (value === "rs528_take_damage") return "1点ダメージを受ける";
  if (value === "command") return "コマンドゾーンに送る";
  // RK-002 V3ホッパー（engine rules/rk/rk1NamedEffects.ts）。
  if (value === "deck_top") return "山札の上に戻す";
  if (value === "deck_bottom") return "山札の下に戻す";
  // RK-031 バッテリー交換（engine rules/rk/rk2UnitEffects.ts）。
  if (value === "use" && pending.effectId === "rk031_battery") return "コマンドゾーンに置く";
  if (value === "discard") return "捨札にする";
  for (const pid of ["player1", "player2"] as const) {
    const card = [...state.players[pid].battle, ...state.players[pid].rush].find((c) => c.instanceId === value);
    if (!card) continue;
    const name = state.definitions[card.cardId]?.name ?? card.cardId;
    return pending.effectId === "rs528_bio_particle_answer" ? `「${name}」を撃破する` : name;
  }
  return value;
}

export function attackHoldOptionLabel(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  value: string,
): string {
  const preview = previewAttackHoldBp(state, pending.playerId, value);
  if (!preview) return value;
  return `${value}（BP${preview.attackerBp} vs ${preview.defenderBp}）`;
}
