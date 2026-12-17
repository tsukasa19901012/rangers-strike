/**
 * ライドオフの選択のログ（core/applyAction.ts resolve_ride_off_choice・log/formatLog.ts）。
 * 2026-12-17 X の報告: 仮面ライダーXがサイクロン号にライドしたまま進んだのに、ログに「ライドオフ選択」とだけ出て、
 * ライドオフしたように読めた。選んだほうと、ライダー・ビークルの名前を書く。
 */
import { describe, expect, it } from "vitest";
import { formatGameLog } from "./formatLog";
import { inst, mount, p1Battle, rideOff, rideOffOffered, settle } from "../cardSpec/RK2-022-042.helpers";
import type { GameState } from "../types/game";

const lastRideOffLine = (s: GameState) => [...s.log].reverse().find((l) => l.split("|")[1] === "resolve_ride_off_choice");

function mounted(): GameState {
  let s = mount(p1Battle({ rush: [inst("RK-024", "cy"), inst("XG4-074", "x")] }), "XG4-074:x", "RK-024:cy");
  for (let i = 0; i < 6 && !rideOffOffered(s); i += 1) s = settle(s);
  expect(rideOffOffered(s)).toBe(true);
  return s;
}

describe("ライドオフの選択のログ", () => {
  it("ライドしたまま進んだ: 「…が「サイクロン号」にライドしたまま進んだ」と書き、ライドオフとは書かない", () => {
    const s = rideOff(mounted(), false);
    const line = lastRideOffLine(s)!;
    expect(line).toBe("player1|resolve_ride_off_choice|stay_mounted|XG4-074:x|RK-024:cy");
    const text = formatGameLog(line, s.definitions);
    expect(text).toBe("あなたの「仮面ライダーX」が「サイクロン号」にライドしたまま進んだ");
    expect(text).not.toContain("ライドオフ");
    expect(s.players.player1.battle.find((c) => c.instanceId === "XG4-074:x")?.mountedOnInstanceId).toBe("RK-024:cy");
  });

  it("ライドオフした: 「…が「サイクロン号」からライドオフした」と書く", () => {
    const s = rideOff(mounted(), true);
    const text = formatGameLog(lastRideOffLine(s)!, s.definitions);
    expect(text).toBe("あなたの「仮面ライダーX」が「サイクロン号」からライドオフした");
    expect(s.players.player1.battle.find((c) => c.instanceId === "XG4-074:x")?.mountedOnInstanceId).toBeUndefined();
  });

  it("名前のない古い行（共有された盤面のログ）も、選んだほうを書く", () => {
    const s = mounted();
    expect(formatGameLog("player1|resolve_ride_off_choice|stay_mounted", s.definitions)).toBe("あなたがビークルにライドしたまま進んだ");
    expect(formatGameLog("player1|resolve_ride_off_choice|ride_off", s.definitions)).toBe("あなたがビークルからライドオフした");
  });

  it("CPU のときは「CPU」と書く", () => {
    const s = mounted();
    expect(formatGameLog("player2|resolve_ride_off_choice|stay_mounted|XG4-074:x|RK-024:cy", s.definitions)).toBe("CPUの「仮面ライダーX」が「サイクロン号」にライドしたまま進んだ");
    // ゲームのインスタンス id（「XG4-074-46」）でも名前を引く。
    expect(formatGameLog("player1|resolve_ride_off_choice|stay_mounted|XG4-074-46|RK-024-12", s.definitions)).toBe("あなたの「仮面ライダーX」が「サイクロン号」にライドしたまま進んだ");
  });
});
