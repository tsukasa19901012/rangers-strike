import type { EffectPrimitive, TargetSelector } from "@rangers-strike/cards/dsl/types";

function chooseDeck(count: number, then: EffectPrimitive[]): EffectPrimitive {
  return {
    type: "choose",
    kind: "optional_deck_draw",
    valid: { type: "zone", zone: "deck", owner: "self" },
    count,
    then,
  };
}

function scryTop(count: number, then: EffectPrimitive[]): EffectPrimitive {
  return {
    type: "choose",
    kind: "scry_keep_one",
    valid: { type: "zone", zone: "deck", owner: "self" },
    count,
    then,
  };
}

function selectEnemyUnit(then: EffectPrimitive[], count = 1): EffectPrimitive {
  return {
    type: "choose",
    kind: "select_unit",
    valid: { type: "zone", zone: "battle", owner: "opponent" },
    count,
    then,
  };
}

function selectOwnUnit(zone: "battle" | "rush", then: EffectPrimitive[], count = 1): EffectPrimitive {
  return {
    type: "choose",
    kind: "select_unit",
    valid: { type: "zone", zone, owner: "self" },
    count,
    then,
  };
}

type ZoneFilter = NonNullable<Extract<TargetSelector, { type: "zone" }>["filter"]>;

/**
 * 「敵軍バトルエリアから、<条件>のユニットを1体選び、持ち主の…」の候補の側・場所・条件を文言から読む。
 * 「敵軍…から」なら敵軍のユニット（R-TGT: 候補は文言のとおり）。条件は必要パワー・特徴・サイズ・BP の下三桁。
 */
export function parseEnemyAreaUnitSelector(
  body: string,
): { zone: "battle" | "rush"; filter: ZoneFilter } | null {
  const head = body.match(/^敵軍(バトル|ラッシュ)エリアから、(.+?)を(\d+)体選び/);
  if (!head) return null;
  const zone = head[1] === "ラッシュ" ? "rush" : "battle";
  const noun = head[2]!;
  const filter: ZoneFilter = {};
  const cost = noun.match(/必要パワーの数字が(\d+)以下/);
  if (cost) filter.maxPowerCost = Number(cost[1]);
  const without = noun.match(/特徴「([^」]+)」を持たない/);
  if (without) filter.excludeFeature = without[1];
  const withFeature = noun.match(/特徴「([^」]+)」を持つ/);
  if (withFeature) filter.requireFeature = withFeature[1];
  const lastDigits = noun.match(/BPの下三桁が(\d+)/);
  if (lastDigits) filter.bpLastThreeDigits = Number(lastDigits[1]);
  const size = noun.match(/(XL|S|M|L)ユニット/);
  if (size) filter.size = size[1] as ZoneFilter["size"];
  return { zone, filter };
}

function selectEnemyAreaUnit(body: string, then: EffectPrimitive[]): EffectPrimitive | null {
  const parsed = parseEnemyAreaUnitSelector(body);
  if (!parsed) return null;
  return {
    type: "choose",
    kind: "select_unit",
    valid: { type: "zone", zone: parsed.zone, owner: "opponent", filter: parsed.filter },
    count: 1,
    then,
  };
}

/** catchall 再マッチ後、構造化 primitive に落とせる文言だけ変換する。 */
export function buildCatchallStructuredPrimitives(
  body: string,
  matchedPattern: string,
): EffectPrimitive[] | null {
  switch (matchedPattern) {
    case "reveal_faceup":
    case "scry_self_deck_top": {
      const countMatch = body.match(/上から(\d+)枚/);
      const count = countMatch ? Number(countMatch[1]) : 1;
      if (/捨札にする/.test(body) && /ラッシュエリアに出/.test(body)) {
        return [
          scryTop(count, [
            { type: "move", target: { type: "trigger_source" }, to: "rush" },
          ]),
        ];
      }
      if (/捨札にする/.test(body)) {
        return [
          scryTop(count, [
            { type: "move", target: { type: "trigger_source" }, to: "discard" },
          ]),
        ];
      }
      if (/手札に加え/.test(body)) {
        return [
          scryTop(count, [
            { type: "move", target: { type: "trigger_source" }, to: "hand" },
          ]),
        ];
      }
      return [scryTop(count, [])];
    }
    case "deck_search_generic":
    case "deck_search_feature_reorder_top":
    case "deck_search_rush_feature":
    case "deck_search_minus_power_rush":
    case "deck_search_operation_to_power":
    case "rush_discard_deck_search": {
      if (/山札から.*選び.*手札/.test(body) || /手札に加え/.test(body)) {
        return [
          chooseDeck(1, [
            { type: "move", target: { type: "trigger_source" }, to: "hand" },
          ]),
        ];
      }
      if (/山札から.*選び.*ラッシュ|ラッシュエリアに出/.test(body)) {
        return [
          chooseDeck(1, [
            { type: "move", target: { type: "trigger_source" }, to: "rush" },
          ]),
        ];
      }
      if (/パワーゾーンに置/.test(body)) {
        return [
          chooseDeck(1, [
            { type: "move", target: { type: "trigger_source" }, to: "power" },
          ]),
        ];
      }
      if (/山札を見/.test(body)) {
        return [chooseDeck(1, [])];
      }
      return null;
    }
    case "destroy_choose_enemy":
    case "destroy_enter_battle":
    case "destroy_on_rush":
    case "destroy_all_enemy":
    case "destroy_remaining": {
      if (/敵軍.*ユニット.*選び.*撃破/.test(body)) {
        const zone = /ラッシュ/.test(body) ? "rush" : "battle";
        return [
          {
            type: "choose",
            kind: "select_unit",
            valid: { type: "zone", zone, owner: "opponent" },
            count: 1,
            then: [
              {
                type: "move",
                target: { type: "trigger_source" },
                to: "discard",
              },
            ],
          },
        ];
      }
      return null;
    }
    case "enemy_to_power_damage_generic": {
      if (/パワーゾーンにダメージ/.test(body) && /敵軍/.test(body)) {
        const zone = /ラッシュ/.test(body) ? "rush" : "battle";
        return [
          {
            type: "choose",
            kind: "select_unit",
            valid: { type: "zone", zone, owner: "opponent" },
            count: 1,
            then: [
              {
                type: "move",
                target: { type: "trigger_source" },
                to: "power",
              },
            ],
          },
        ];
      }
      return null;
    }
    case "return_to_zone": {
      if (/手札に戻/.test(body)) {
        return [
          selectEnemyUnit(
            [{ type: "move", target: { type: "trigger_source" }, to: "hand" }],
            /2体/.test(body) ? 2 : 1,
          ),
        ];
      }
      if (/山札に戻|山札の下/.test(body)) {
        return [
          selectEnemyUnit(
            [{ type: "move", target: { type: "trigger_source" }, to: "deck" }],
            1,
          ),
        ];
      }
      return null;
    }
    case "power_zone_action": {
      // 「敵軍バトルエリアから、…敵軍ユニットを1体選び、持ち主のパワーゾーンに送ってもよい」（RS-354【デンジパンチ】）。
      const enemyArea = /持ち主のパワーゾーンに送/.test(body)
        ? selectEnemyAreaUnit(body, [{ type: "move", target: { type: "trigger_source" }, to: "power" }])
        : null;
      if (enemyArea) return [enemyArea];
      if (/パワーゾーンに送|パワーゾーンに置/.test(body)) {
        return [
          selectOwnUnit(
            /ラッシュ/.test(body) ? "rush" : "battle",
            [{ type: "move", target: { type: "trigger_source" }, to: "power" }],
            /2体まで/.test(body) ? 2 : 1,
          ),
        ];
      }
      return null;
    }
    case "deploy_rush_area":
    case "deploy_battle_area": {
      if (/ラッシュエリアに出/.test(body)) {
        return [
          selectEnemyUnit(
            [{ type: "move", target: { type: "trigger_source" }, to: "rush" }],
            /すべて/.test(body) ? 99 : 1,
          ),
        ];
      }
      if (/バトルエリアに出/.test(body)) {
        return [
          selectOwnUnit("rush", [
            { type: "move", target: { type: "trigger_source" }, to: "battle" },
          ]),
        ];
      }
      return null;
    }
    case "hold_enemy_unit":
    case "hold_on_enter_battle": {
      // 「敵軍バトルエリアから、<条件>のユニットを1体選び、持ち主のコマンドゾーンにホールド状態で置いてもよい」
      // （RS-362【シャークジョーズ】）— 条件（必要パワー・特徴）を候補に反映する。
      const enemyArea = /持ち主のコマンドゾーンにホールド状態で置/.test(body) && !/発動できない/.test(body)
        ? selectEnemyAreaUnit(body, [{ type: "hold_command", target: { type: "trigger_source" } }])
        : null;
      if (enemyArea) return [enemyArea];
      // 「敵軍ユニットを1体選びホールドする（してもよい）」はコマンドゾーンに移さず、その場でホールド状態にする
      // （RS-648【イカロスバインド】）。hold_command（コマンドゾーンへ置く）ではないので、パターン別ハンドラ
      // （rules/rs/rsCatchallRuntime.ts holdEnemyUnitInPlace）に任せる。
      // 「バトル相手のユニットをホールドしてもよい」（XG3-093【ソニックプレッシャー】）等、文言に「コマンドゾーン」が無いものはどれも
      // その場でホールドするだけなので、hold_command にはしない（以前はバトル相手がコマンドゾーンに送られていた）。
      if (!/コマンドゾーン/.test(body)) return null;
      if (/ホールド/.test(body)) {
        return [
          selectEnemyUnit([{ type: "hold_command", target: { type: "trigger_source" } }]),
        ];
      }
      return null;
    }
    case "hand_pick_show_opponent":
    case "pick_from_hand":
    case "pick_from_discard":
    case "pick_from_deck":
    case "pick_remaining": {
      if (/手札から.*選/.test(body) && /見せ/.test(body)) {
        return [
          {
            type: "choose",
            kind: "select_hand",
            valid: { type: "zone", zone: "hand", owner: "self" },
            count: 1,
            then: [],
          },
        ];
      }
      if (/捨札から.*選/.test(body)) {
        return [
          {
            type: "choose",
            kind: "select_unit",
            valid: { type: "zone", zone: "discard", owner: "self" },
            count: 1,
            then: [],
          },
        ];
      }
      return null;
    }
    case "discard_to_zone": {
      if (/捨札にし/.test(body) && /手札から/.test(body)) {
        return [
          {
            type: "choose",
            kind: "select_hand",
            valid: { type: "zone", zone: "hand", owner: "self" },
            count: /2枚/.test(body) ? 2 : 1,
            then: [{ type: "move", target: { type: "trigger_source" }, to: "discard" }],
          },
        ];
      }
      return null;
    }
    default:
      return null;
  }
}
