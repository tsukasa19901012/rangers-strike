// モーフ・カメンライドの入れ替えのログ。2026-11-29「ログやポップアップはモーフの入れ替わる前後のユニット名とそのエリアやゾーンを記載してほしい」。
//
// 行: `player|morph_swap|<出ていたユニット>|<名前>|<入ってきたカード>|mz=<場のエリア>,<入ってきたカードのいたゾーン>`
// 入れ替えは位置を交換する（R-KW-MORPH-02）ので、出ていたユニットは入ってきたカードのいたゾーンへ行く。
// XG2-070 ライドブッカーに重ねたカードとのモーフは、ゾーンを `stack:<重ねていたカードのカード番号>` と書く。
// 入ってきたカードは場で公開され、出ていたユニットはもともと場で公開されていたので、どちらの名前もゾーンも公開の情報。
import type { CardDefinition } from "@rangers-strike/cards";
import type { PlayerId } from "../types/game";

export const MORPH_ZONES_PREFIX = "mz=";

export const MORPH_SWAP_ACTIONS: ReadonlySet<string> = new Set(["morph_swap", "kamen_ride_morph", "active_morph_swap"]);

const ZONE_NAME: Record<string, string> = {
  deck: "山札",
  hand: "手札",
  discard: "捨札",
  power: "パワーゾーン",
  command: "コマンドゾーン",
  rush: "ラッシュエリア",
  battle: "バトルエリア",
};

export function buildMorphSwapLog(
  playerId: PlayerId,
  action: string,
  outCardId: string,
  inCardId: string,
  fieldZone: string,
  fromZone: string,
  definitions: Record<string, CardDefinition>,
): string {
  // log/formatLog.ts の buildLogEntry と同じ形（formatLog がこのファイルを読むので、ここでは読まない）。
  const name = definitions[outCardId]?.name ?? outCardId;
  return `${playerId}|${action}|${outCardId}|${name}|${inCardId}|${MORPH_ZONES_PREFIX}${fieldZone},${fromZone}`;
}

/** 行から、場のエリアと入ってきたカードのいたゾーン。`mz=` がない（古い）行は null。 */
export function morphSwapZones(parts: readonly string[]): { fieldZone: string; fromZone: string } | null {
  const mark = parts.slice(4).find((p) => p.startsWith(MORPH_ZONES_PREFIX));
  if (!mark) return null;
  const [fieldZone = "", fromZone = ""] = mark.slice(MORPH_ZONES_PREFIX.length).split(",");
  return fieldZone && fromZone ? { fieldZone, fromZone } : null;
}

const VERB: Record<string, string> = {
  morph_swap: "モーフで",
  kamen_ride_morph: "カメンライドで",
  active_morph_swap: "効果で",
};

/**
 * 「CPUのバトルエリアの「A」がモーフで手札の「B」と入れ替わった（バトルエリアに「B」、「A」は手札へ）」。
 * `mz=` のない行は「CPUの「A」がモーフで「B」と入れ替わった」。
 */
export function formatMorphSwapLine(
  parts: readonly string[],
  player: string,
  name: (part: string) => string,
): string {
  const action = parts[1] ?? "";
  const outName = name(parts[3] ?? parts[2] ?? "");
  const inName = parts[4] && !parts[4].includes("=") ? name(parts[4]) : null;
  const verb = VERB[action] ?? "で";
  const zones = morphSwapZones(parts);
  if (!inName) return `${player}の「${outName}」が${verb}入れ替わった`;
  if (!zones) return `${player}の「${outName}」が${verb}「${inName}」と入れ替わった`;
  const field = ZONE_NAME[zones.fieldZone] ?? zones.fieldZone;
  const stack = /^stack:(.+)$/.exec(zones.fromZone)?.[1];
  const from = stack ? `「${name(stack)}」に重ねた` : `${ZONE_NAME[zones.fromZone] ?? zones.fromZone}の`;
  const dest = stack ? `「${name(stack)}」に重ねた` : `${ZONE_NAME[zones.fromZone] ?? zones.fromZone}へ`;
  return `${player}の${field}の「${outName}」が${verb}${from}「${inName}」と入れ替わった（${field}に「${inName}」、「${outName}」は${dest}）`;
}
