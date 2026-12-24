/**
 * 敵軍のカードを「選んで」いない効果の選択（「すべて」「好きな順に並べ替える」「バトル相手」。候補は出す順・並べる順・バトル相手）。
 * 「相手に選ばれない」（rules/pendingChoices.ts withoutOpponentProtectedTargets）も RK-016 ミラーワールドの「選べない」
 * （rules/mirrorWorldSelection.ts）も効かない。
 */
export const NOT_CHOOSING_EFFECT_IDS: ReadonlySet<string> = new Set([
  "rk087_zectmizer_enter",
  "rk087_zectmizer_order",
  "pit_in_dive",
  "swan_wing_order",
  "rk286_battle_reset",
  "rk305_special_destroy",
  // 「アタックするとき、バトルの前にバトル相手のユニットを…」（rules/beforeBattle.ts）。相手はアタックで決まっていて、効果では選ばない
  // （atwiki/page-1814・2055 カード評価「ブレイカー持ちにも有効」「…無視して除去できる」）。
  "xg2_032_gyro_wapper",
  "xg2_056_crimson_smash",
  "xg3091_pulse_saber",
  "xg3093_sonic_pressure",
  "xg4033_freezing_dagger",
  "xg4074_ridol_stick",
]);
