import effectNameRegistry from "./pipeline/effect-name-registry.json";

/** 効果名 id の日本語ラベル（UI・ログ用）。 */
export const EFFECT_LABELS: Record<string, string> = {
  // RS-385 グリーンホバー（リリース状態で置くかの確認）
  rs385_special_extinguisher: "特殊消化弾",
  // 第7弾: ホールドする自軍コマンドの選択（コマンドの支払い）
  rs440_weapon_change_hold: "武器換装",
  rs441_cossack_hold: "コサックダンス",
  // ナンバーコンボ（NC）
  grant_sp1: "SP1",
  eagle_diving: "イーグルダイビング",
  moss_breaker: "モスブレイカー",
  ruin_survey: "遺跡調査",
  pit_in_dive: "ピットインダイブ",
  red_fire: "レッドファイア",
  yellow_thunder: "イエローサンダー",
  future_sight: "未来予知",
  pink_storm: "ピンクストーム",
  green_ground: "グリーングラウンド",
  bouken_javelin: "冒険ジャベリン",
  radial_hammer: "ラジアルハンマー",
  blow_knuckle: "ブロウナックル",
  magical_dragon_shoot: "マジカルドラゴンシュート",
  // ラッシュ時
  armor_attack: "アーマーアタック",
  tyranno_sonic: "ティラノソニック",
  moss_blizzard: "モスブリザード",
  ptera_beam: "プテラビーム",
  // 条件付き（バトル投入）
  judgment_sword: "ジャッジメントソード",
  justice_flasher: "ジャスティスフラッシャー",
  super_drill: "超ドリル進化",
  // バトル投入 / 常駐
  destroy_enemy_bp4000: "撃破",
  sky_magic_slash: "天空魔法斬り",
  super_shield: "超シールド進化",
  super_cutter: "超カッター進化",
  focused_breakthrough: "一点突破",
  // アタック時 / 場オーラ
  shark_jaws: "シャークジョーズ",
  panther_claw: "パンサークロー",
  signal_cannon: "シグナルキャノン",
  tricera_cannon: "トリケラキャノン",
  guardian_god: "守護神",
  pat_signer: "パットサイン",
  // オペレーション
  goren_storm: "ゴーレンストーム",
  jacker_hurricane: "ジャッカーハリケーン",
  battle_dance: "バトルダンス",
  denji_machine: "デンジマシン",
  land_balkan: "ランドバルカン",
  new_gymnastics: "新体操",
  place_in_power: "パワー加速",
  judgment: "ジャッジメント",
  dynamite_power: "ダイナマイトパワー",
  super_brain: "超頭脳",
  power_bazooka: "パワーバズーカ",
  prism_power: "プリズムパワー",
  aura_power: "オーラパワー",
  science_academy: "科学アカデミー",
  shiron_light: "シーロンの光",
  five_tech: "ファイブテクター",
  bird_nick_wave: "バードニックウェーブ",
  dino_chronicle: "恐竜クロニクル",
  ki_power: "気パワー",
  hidden_ninja: "隠れ忍",
  super_power: "超パワー",
  cyber_s_rider: "サイバースライダー",
  earth_force: "アースの力",
  discard_s_unit_to_hand: "S回収",
  compression_freeze: "圧縮フリーズ",
  bp_boost_4000: "BP+4000",
  shippu_ninja: "疾風忍",
  dino_guts: "恐竜根性",
  courage_magic: "勇気の魔法",
  adventure: "冒険",
  plasma_energy: "プラズマエネルギー",
  discard_to_hand: "捨札回収",
  lightning_gravity: "稲妻重力",
  // レジェンド2 オペレーション
  hidora_egg: "ヒドラー兵の卵",
  infinite_chain: "無限連鎖",
  // レジェンド2 NC
  competition: "競争",
  ryuu_geki_ken: "龍撃剣",
  tricera_lance: "トリケランス",
  ptera_arrow: "プテラアロー",
  life_rescue: "人命救助",
  super_ninpo_lion_dance: "超忍法・舞獅子",
  super_ninpo_water_transform: "超忍法・水変化",
  dark_dual_blade: "暗黒二刀流・巌流剣",
  space_ninpo_rope_skull: "宇宙忍法・縄頭蓋",
  juu_kun_do: "ジュウクンドー",
  deace_sniper: "ディースナイパー",
  green_crush: "グリーンクラッシュ",
  backup_request: "応援要請",
  zenibomb: "ゼニボム",
  disco_dance: "ディスコダンス",
  flower_bomb: "忍法花爆弾",
  scorching_lion: "灼熱の獅子",
  // レジェンド2 ラッシュ時
  rescue_activity: "救助活動",
  sure_win_combination: "必勝合体",
  firefighting: "消火作業",
  dismantling: "解体作業",
  heavenly_disaster: "天の災",
  karakuri_great_tsunami: "カラクリ忍法・大津波",
  air_transport: "空輸搬送",
  // レジェンド2 条件付き
  val_shield: "バルシールド",
  dance_of_darkness: "闇の舞",
  ghost_absorption: "幽魔吸収",
  precious_guardian: "プレシャスの護り手",
  shift_up: "シフトアップ",
  karakuri_fire_hawk: "カラクリ忍法・火炎鷹",
  tantrum: "かんしゃく",
  cry: "鳴き声",
  // レジェンド2 バトル投入
  mane_hurricane: "タテガミハリケーン",
  phantom_illusion: "ファントムイリュージョン",
  ruin_excavation: "遺跡発掘",
  // レジェンド2 アタック時 / 場
  val_cannon: "バルカン砲",
  dump_punch: "ダンプパンチ",
  ptera_dagger: "プテラダガー",
  adventure_drive_sword: "轟轟剣アドベンチャードライブ",
  jaguar_mothership: "母艦",
  bio_buster: "バイバスター",
  medical_rescue: "救護活動",
  traffic_control: "交通整理",
  karakuri_lion_chain: "カラクリ忍法・連獅子",
  dekabase_mothership: "母艦",
  fire_spin_blade: "ファイヤースピンブレード",
  seabed_survey: "海底探査",
  opponent_may_draw_on_enter: "進入時ドロー",
  // レジェンド3 オペレーション
  super_dynamite: "スーパーダイナマイト",
  super_electron_radar: "超電子レーダー",
  animal_heart: "百獣アニマルハート",
  // レジェンド3 バトル投入
  fire_dance: "ファイヤーダンス",
  // レジェンド3
  end_turn_effects: "ターン終了時の効果",
  jet_skateboard: "ジェットスケボー",
  falcon_claw: "ファルコンクロー",
  sagas_sniper: "サガススナイパー",
  dark_deal: "闇の取引",
  red_boot: "レッドブーツ",
  base_attack: "拠点攻撃",
  mirage_beam: "ミラージュビーム",
  super_moa_cannon: "超力モアキャノン",
  battle_entry_hand_discard: "手札捨札",
  dolphin_arrow: "ドルフィンアロー",
  // XG2-055 変身一発（atwiki/page-1764 Q3）
  xg2_055_turn_end_order: "ターン終了時の処理順（選ぶとそのユニット自身の効果を先に、選ばないと変身一発・ファイナルアタックライドの移動を先に処理）",
  // 「好きな順で山札の下（上）に戻す」の順（engine rules/deckOrder.ts）
  deck_bottom_order: "山札の下に戻す順（選んだ順に番号が付き、1番が上、最後の番号が一番下）",
  deck_top_order: "山札の上に戻す順（選んだ順に番号が付き、1番が一番上）",
  // XG7-042 仮面ライダークウガ×仮面ライダーディケイド
  xg7042_rider_war: "ライダー大戦の世界",
  // XG1-077 仮面ライダーディケイド
  xg1_077_ride_booker: "ライドブッカー",
  // XG2-042 仮面ライダーディケイドCF
  xg2_042_final_attack_ride: "ファイナルアタックライド",
  // XG3-046 仮面ライダーBLACK
  xg3046_kingstone: "キングストーンフラッシュ",
  xg3046_kingstone_pick: "キングストーンフラッシュ",
};

/** カード文の【効果名】から作った effect ID（pipeline/effect-name-registry.json）→ 効果名。上の表に無い ID のログ表示用。 */
const REGISTRY_LABELS: Record<string, string> = {};
for (const [name, id] of Object.entries(effectNameRegistry as Record<string, string>)) REGISTRY_LABELS[id] ??= name;

export function getEffectLabel(effectId: string): string {
  return EFFECT_LABELS[effectId] ?? REGISTRY_LABELS[effectId] ?? effectId;
}
