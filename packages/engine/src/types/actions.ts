import type { PlayerId } from "./game";

export type ChargePowerAction = {
  type: "charge_power";
  playerId: PlayerId;
  instanceId: string;
};

export type ChargeCommandAction = {
  type: "charge_command";
  playerId: PlayerId;
  instanceId: string;
};

/** "hold": XG1-013【巨大要塞】で「捨札にする」かわりに素材の S ユニットをホールドする（rules/xg1/xg1Fields.ts）。 */
export type ZordMaterialDestination = "command" | "discard" | "hold";

export type SelfRushFromZoneAction = {
  type: "self_rush_from_zone";
  playerId: PlayerId;
  /** hand: 「※これが自分の手札にある間、自軍ラッシュフェイズ中、…あれば、これを自軍ラッシュエリアに出してもよい」（RS-455 等）。 */
  zone: "command" | "power" | "hand" | "discard";
  instanceId: string;
};

export type RushAction = {
  type: "rush";
  playerId: PlayerId;
  instanceId: string;
  /** ゾードアップの素材カード（合体破棄またはSユニットコスト）。 */
  zordMaterialInstanceId?: string;
  /** ゾードダウン等: 複数枚の素材（パワー捨て・複数体捨札等）。 */
  zordMaterialInstanceIds?: string[];
  /** RS-074/075/118-122: 破棄の代わりにSユニットをコマンドゾーンへ送る。 */
  zordMaterialDestination?: ZordMaterialDestination;
  /** 「Sユニット2体をそれぞれコマンドゾーンに送るか捨札にする」: 素材ごとの行き先（zordMaterialInstanceIds と同じ順）。 */
  zordMaterialDestinations?: ZordMaterialDestination[];
  /** RS-076 / RS-105 母艦: Sユニット追加コストの代わりにコマンドをホールド。 */
  zordMothershipHoldInstanceIds?: string[];
  /** hold_extra_command: 追加でホールドするコマンド。 */
  zordExtraCommandHoldInstanceIds?: string[];
  /**
   * RS-586 巨神ゴードム【魔神に不足する物】: 必要パワーに足りない数だけ捨札にする「戦闘員」のユニット（プレイヤーが選ぶ）。
   * [] なら使わない。省略時は候補がちょうど足りない数のときだけ使う（rules/godomRushPay.ts）。
   */
  godomDiscardInstanceIds?: string[];
};

export type MoveToBattleAction = {
  type: "move_to_battle";
  playerId: PlayerId;
  instanceId: string;
  /** ライドしてバトル進入: このビークルに乗る（省略時は進入時に自動ライド）。 */
  vehicleInstanceId?: string;
  /** RC: 戦闘進入時に乗り物から降りる（レガシー/CPU）。UI は resolve_ride_off_choice を優先。 */
  rideOff?: boolean;
};

/** バトルフェイズ: 指定ビークルにライドしてバトルエリアへ出る（move_to_battle の糖衣）。 */
export type MountRideAction = {
  type: "mount_ride";
  playerId: PlayerId;
  riderInstanceId: string;
  vehicleInstanceId: string;
};

/** バトル進入後: ライドオフして RC を発動するか選択。 */
export type ResolveRideOffChoiceAction = {
  type: "resolve_ride_off_choice";
  playerId: PlayerId;
  rideOff: boolean;
};

export type StrikeAction = {
  type: "strike";
  playerId: PlayerId;
  instanceId: string;
};

export type BattleAction = {
  type: "battle";
  playerId: PlayerId;
  attackerInstanceId: string;
  defenderInstanceId: string;
};

export type HoldForWingAction = {
  type: "hold_for_wing";
  playerId: PlayerId;
  instanceId: string;
};

export type CancelWingHoldAction = {
  type: "cancel_wing_hold";
  playerId: PlayerId;
  instanceId: string;
};

export type DrawAction = {
  type: "draw";
  playerId: PlayerId;
};

export type EndPhaseAction = {
  type: "end_phase";
  playerId: PlayerId;
};

export type PlayOperationAction = {
  type: "play_operation";
  playerId: PlayerId;
  instanceId: string;
  /** 対象が1枚必要な効果用のカードインスタンス。 */
  targetInstanceId?: string;
  /** cyber_s_rider 等の2枚目の手札カード。 */
  extraInstanceId?: string;
};

/** RS-325 天空勇者マジシャイン【マジチケット】: 自軍コマンドゾーンのオペレーションを、そのコマンドをホールドして発動する。 */
export type UseMagiTicketAction = {
  type: "use_magi_ticket";
  playerId: PlayerId;
  /** コマンドゾーンのオペレーションカード。 */
  instanceId: string;
  targetInstanceId?: string;
  extraInstanceId?: string;
  /** カウンターとして、手札にあるものと同じタイミング（敵軍ターンの反応の窓等）で発動する（play_counter と同じ解決）。 */
  counter?: boolean;
};

export type ShironLightAction = {
  type: "shiron_light";
  playerId: PlayerId;
  operationInstanceId: string;
};

export type HidoraEggAction = {
  type: "hidora_egg";
  playerId: PlayerId;
};

export type ActivateResidentOperationAction = {
  type: "activate_resident_operation";
  playerId: PlayerId;
  operationInstanceId: string;
  /**
   * 置き換えの常駐（RK-022 ライダーパス・RK-080 超変身・RK-082 オルタフォース）で置き換える自軍ユニット。合法手は
   * ユニットごとに1つずつ並ぶ（場のユニットを先に選ぶ。GUI では場のユニットを押して始めることもできる）。省略すると
   * 置き換えるユニットを選ぶ選択から始まる。
   */
  targetInstanceId?: string;
};

export type ActivateFieldUnitAbilityAction = {
  type: "activate_field_unit_ability";
  playerId: PlayerId;
  unitInstanceId: string;
};

export type BattleDanceRetreatAction = {
  type: "battle_dance_retreat";
  playerId: PlayerId;
  battleInstanceId: string;
  /**
   * 発動コストとしてホールドするリリース状態コマンド2枚。省略すると、ホールドするコマンドを2つ選ぶ選択（チェック式の窓）を開く
   * （rules/battleDance.ts）。
   */
  commandInstanceIds?: [string, string];
};

export type BonusDrawAction = {
  type: "bonus_draw";
  playerId: PlayerId;
};

export type SkipBonusDrawAction = {
  type: "skip_bonus_draw";
  playerId: PlayerId;
};

export type ReleaseStartCommandsAction = {
  type: "release_start_commands";
  playerId: PlayerId;
};

/**
 * スタートフェイズ: バトルエリアのユニットをラッシュエリアに戻す（R-START-01）。
 * `instanceId` を指定するとそのユニット（ライドの組は一緒に）だけを戻す。
 * 省略するとバトルエリアの並び順で1体ずつ戻し、誘発した効果の選択が開いたらそこで止まり、
 * 解決後に残りを戻す。
 */
export type ReturnAllBattleToRushAction = {
  type: "return_all_battle_to_rush";
  playerId: PlayerId;
  instanceId?: string;
};

export type PassStrikeReactionAction = {
  type: "pass_strike_reaction";
  playerId: PlayerId;
};

export type FiveTechInterceptAction = {
  type: "five_tech_intercept";
  playerId: PlayerId;
  interceptInstanceId: string;
};

export type PlayCounterAction = {
  type: "play_counter";
  playerId: PlayerId;
  instanceId: string;
  /** RS-018: 代替ユニットのインスタンスID */
  substituteInstanceId?: string;
};

export type PassBattleReactionAction = {
  type: "pass_battle_reaction";
  playerId: PlayerId;
};

export type PassRushReactionAction = {
  type: "pass_rush_reaction";
  playerId: PlayerId;
};

export type PassLeaveReactionAction = {
  type: "pass_leave_reaction";
  playerId: PlayerId;
};

export type UseRegisterAction = {
  type: "use_register";
  playerId: PlayerId;
};

export type PassRegisterAction = {
  type: "pass_register";
  playerId: PlayerId;
};

export type ResolveChaseAction = {
  type: "resolve_chase";
  playerId: PlayerId;
  newVehicleInstanceId: string;
};

export type PassChaseAction = {
  type: "pass_chase";
  playerId: PlayerId;
};

export type UseSuperShieldAction = {
  type: "use_super_shield";
  playerId: PlayerId;
  /** RS-324 マジマザー【ジルマ・マジュナ】: かわりに捨札にするマジマザー（省略時は RS-052 の超シールド進化）。 */
  substituteInstanceId?: string;
};

/** RS-106 ジュウクンドー — アタックの代わりに発動。 */
export type UseJuuKunDoAction = {
  type: "use_juu_kun_do";
  playerId: PlayerId;
  attackerInstanceId: string;
};

export type UsePlasmaEnergyAction = {
  type: "use_plasma_energy";
  playerId: PlayerId;
};

export type ResolveRuinSurveyAction = {
  type: "resolve_ruin_survey";
  playerId: PlayerId;
  placement: "top" | "bottom";
};

export type ResolveSeabedDrawAction = {
  type: "resolve_seabed_draw";
  playerId: PlayerId;
  placement: "top" | "bottom";
};

export type ConfirmDenjiRevealAction = {
  type: "confirm_denji_reveal";
  playerId: PlayerId;
};

export type ConfirmShironRevealAction = {
  type: "confirm_shiron_reveal";
  playerId: PlayerId;
};

export type ConfirmEffectChoiceAction = {
  type: "confirm_effect_choice";
  playerId: PlayerId;
};

export type ResolveEffectChoiceAction = {
  type: "resolve_effect_choice";
  playerId: PlayerId;
  instanceId: string;
};

export type SkipEffectChoiceAction = {
  type: "skip_effect_choice";
  playerId: PlayerId;
};

export type PassMorphReactionAction = {
  type: "pass_morph_reaction";
  playerId: PlayerId;
};

export type SelectMorphUnitAction = {
  type: "select_morph_unit";
  playerId: PlayerId;
  morphUnitInstanceId: string;
};

export type PassBattleEntryAction = {
  type: "pass_battle_entry";
  playerId: PlayerId;
};

export type InitiateCommandPaymentAction = {
  type: "initiate_command_payment";
  playerId: PlayerId;
  kind: "battle_entry" | "category_use" | "effect_hold";
  sourceInstanceId: string;
  /**
   * battle_entry: このビークルにライドしてバトルエリアに出る（「ホールドしなければ出られない」ユニットのライド。
   * 2026-12-20 ヘルサターン総統×バルジオンの不具合報告）。
   */
  vehicleInstanceId?: string;
  prismSubstitute?: boolean;
  /** RK-036 仮面ライダーライア【運命への反抗】: コマンドをホールドせず、同じカテゴリのカードを自軍コマンドゾーンから捨札にしてカウンターを使う。 */
  raiaDiscard?: boolean;
  rideOff?: boolean;
  zordMaterialInstanceId?: string;
  zordMaterialInstanceIds?: string[];
  zordMaterialDestination?: ZordMaterialDestination;
  zordMothershipHoldInstanceIds?: string[];
  zordExtraCommandHoldInstanceIds?: string[];
  /** RS-586【魔神に不足する物】で捨札にする「戦闘員」のユニット（RushAction と同じ）。 */
  godomDiscardInstanceIds?: string[];
  targetInstanceId?: string;
  extraInstanceId?: string;
  /** RS-018 等: カウンター支払い後に適用する代替ユニット。 */
  substituteInstanceId?: string;
  /** XG7-045・XP-015 ※: このドライバー（自軍コマンド）だけをホールドしてラッシュする（rules/driverCommandRush.ts）。 */
  driverCommandInstanceId?: string;
};

export type ResolveCommandPaymentAction = {
  type: "resolve_command_payment";
  playerId: PlayerId;
  commandInstanceIds: string[];
};

export type CancelCommandPaymentAction = {
  type: "cancel_command_payment";
  playerId: PlayerId;
};

/**
 * 合体ユニット（合体―）のラッシュで、素材にするカードを選ぶ窓を開く（rules/fusionMaterialPick.ts）。
 * 素材の組み合わせが2通り以上あるときだけ、そのカードのラッシュのかわりに出る。
 */
export type PickFusionMaterialsAction = {
  type: "pick_fusion_materials";
  playerId: PlayerId;
  instanceId: string;
  /** 素材を選んだあとのカテゴリのホールドを、プリズムパワー（RS-010・RS-248）の2つのホールドで済ませる。 */
  prismSubstitute?: boolean;
};

export type BeginZordSetupAction = {
  type: "begin_zord_setup";
  playerId: PlayerId;
  zordInstanceId: string;
  /** RS-586【魔神に不足する物】で捨札にする「戦闘員」のユニット（RushAction と同じ。最後のラッシュに引き継ぐ）。 */
  godomDiscardInstanceIds?: string[];
  /** カテゴリのホールドを、プリズムパワー（RS-010・RS-248）の2つのホールドで済ませる。 */
  prismSubstitute?: boolean;
};

export type ResolveZordSetupAction = {
  type: "resolve_zord_setup";
  playerId: PlayerId;
  materialInstanceId?: string;
  destination?: ZordMaterialDestination;
  paymentPath?: "material" | "mothership";
};

export type CancelZordSetupAction = {
  type: "cancel_zord_setup";
  playerId: PlayerId;
};

export type ResolveDamagePaymentAction = {
  type: "resolve_damage_payment";
  playerId: PlayerId;
  instanceId: string;
};

export type GameAction =
  | SelfRushFromZoneAction
  | ChargePowerAction
  | ChargeCommandAction
  | RushAction
  | MoveToBattleAction
  | MountRideAction
  | ResolveRideOffChoiceAction
  | StrikeAction
  | BattleAction
  | HoldForWingAction
  | CancelWingHoldAction
  | DrawAction
  | EndPhaseAction
  | PlayOperationAction
  | UseMagiTicketAction
  | BonusDrawAction
  | SkipBonusDrawAction
  | ReleaseStartCommandsAction
  | ReturnAllBattleToRushAction
  | PassStrikeReactionAction
  | FiveTechInterceptAction
  | PlayCounterAction
  | UsePlasmaEnergyAction
  | PassBattleReactionAction
  | PassRushReactionAction
  | PassLeaveReactionAction
  | UseRegisterAction
  | PassRegisterAction
  | ResolveChaseAction
  | PassChaseAction
  | UseSuperShieldAction
  | UseJuuKunDoAction
  | ShironLightAction
  | HidoraEggAction
  | ActivateResidentOperationAction
  | ActivateFieldUnitAbilityAction
  | BattleDanceRetreatAction
  | ResolveRuinSurveyAction
  | ResolveSeabedDrawAction
  | ConfirmDenjiRevealAction
  | ConfirmShironRevealAction
  | ConfirmEffectChoiceAction
  | ResolveEffectChoiceAction
  | SkipEffectChoiceAction
  | PassMorphReactionAction
  | SelectMorphUnitAction
  | PassBattleEntryAction
  | InitiateCommandPaymentAction
  | ResolveCommandPaymentAction
  | CancelCommandPaymentAction
  | BeginZordSetupAction
  | PickFusionMaterialsAction
  | ResolveZordSetupAction
  | CancelZordSetupAction
  | ResolveDamagePaymentAction;
