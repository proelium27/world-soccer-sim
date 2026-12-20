import { describe, it, expect } from "vitest";
import { windowOpenTeams } from "../../../src/core/ai/transferMarket.js";
import type { StoredTeam } from "../../../src/core/teams/clubs.js";
import type { CompletedTransfer } from "../../../src/core/transfers/negotiation.js";

const team = (tid: number, roster: number[]) => ({ tid, roster }) as unknown as StoredTeam;
const move = (pid: number, fromTid: number, toTid: number, extra: Partial<CompletedTransfer> = {}): CompletedTransfer =>
  ({ pid, fromTid, toTid, fee: 1e6, season: 5, window: "winter", ...extra });

describe("windowOpenTeams", () => {
  it("undoes this window's permanent moves, newest first, so a chain rewinds to the start", () => {
    // pid 10 went A -> B on MD19, then B -> C on MD21.
    const teams = [team(1, [1]), team(2, [2]), team(3, [3, 10])];
    const out = windowOpenTeams(teams, [move(10, 1, 2, { matchday: 19 }), move(10, 2, 3, { matchday: 21 })], 5, "winter");
    expect(out.find((t) => t.tid === 1)!.roster).toEqual([1, 10]);
    expect(out.find((t) => t.tid === 2)!.roster).toEqual([2]);
    expect(out.find((t) => t.tid === 3)!.roster).toEqual([3]);
  });

  it("leaves other windows, other seasons, loans and free-agent signings alone", () => {
    const teams = [team(1, [1, 20, 21, 22, 23])];
    const log = [
      move(20, 2, 1, { window: "summer" }),
      move(21, 2, 1, { season: 4 }),
      move(22, 2, 1, { loanSeasons: 1 }),
      move(23, -1, 1),
    ];
    const out = windowOpenTeams([...teams, team(2, [2])], log, 5, "winter");
    expect(out[0]).toBe(teams[0]);
  });

  it("returns the same array and never mutates the input when nothing moved", () => {
    const teams = [team(1, [1]), team(2, [2])];
    expect(windowOpenTeams(teams, [], 5, "winter")).toBe(teams);
    const withMove = [team(1, [1]), team(2, [2, 9])];
    windowOpenTeams(withMove, [move(9, 1, 2)], 5, "winter");
    expect(withMove[1].roster).toEqual([2, 9]);
  });
});
