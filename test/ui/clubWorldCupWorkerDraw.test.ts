import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { makeLeague } from "../helpers/league.js";
import { detachNews } from "../../src/core/simArchive.js";
import { ensureClubWorldCupDrawn } from "../../src/core/clubWorldCup/clubWorldCup.js";
import type { LeagueStore } from "../../src/core/leagueState.js";
import type { CupState } from "../../src/core/cup/types.js";

/**
 * The Club World Cup has to be drawn on the MAIN thread, in useSimWorker, and
 * never inside the worker. Its qualification reads four seasons of archived
 * cups, and `detachNews` keeps those out of every non-jump worker command, so
 * a draw in the worker quietly qualifies on one season instead of four. This
 * was a real bug caught in review.
 *
 * Two halves: the hazard itself (a draw on the detached payload loses the
 * earlier winners), and a source check that useSimWorker still draws on both
 * sides of the worker boundary, because a React hook driving a real Worker
 * can't be run in this repo's test environment.
 */
const world = makeLeague(0, 1);

function wonBy(season: number, tid: number): CupState {
  return {
    competition: "continental", season, name: "Continental Cup", teams: [], seeds: {},
    leaguePhase: { teams: [tid], matches: [] }, playoff: null, playIn: null, ties: [],
    championTid: tid, twoLegged: true, koLegs: null, statLines: null,
  };
}

describe("Club World Cup draw and the worker boundary", () => {
  it("loses the cycle's earlier winners when drawn on the worker's detached payload", () => {
    const tier1 = world.competitions.find((c) => c.tier === 1)!;
    const clubs = world.teams.filter((t) => t.compId === tier1.id).map((t) => t.tid);
    const earlier = clubs[clubs.length - 1]; // a weak club, so only the win gets it in
    const league: LeagueStore = {
      ...world, season: 3, phase: "offseason",
      cupHistory: [wonBy(1, earlier)],
      cup: wonBy(3, clubs[clubs.length - 2]),
    };

    const full = ensureClubWorldCupDrawn(league).clubWorldCup!;
    expect(full.entrants.find((e) => e.tid === earlier)?.route).toBe("continental-winner");

    const inWorker = ensureClubWorldCupDrawn(detachNews(league).payload).clubWorldCup!;
    expect(inWorker.entrants.some((e) => e.tid === earlier)).toBe(false);
  });

  it("is drawn by useSimWorker before posting and on every result, not by simThrough", () => {
    const hook = readFileSync("src/ui/useSimWorker.ts", "utf8");
    const calls = hook.match(/ensureClubWorldCupDrawn\(/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    // The post-side call must run before the detach, or it sees no archives.
    expect(hook.indexOf("ensureClubWorldCupDrawn(command.league)"))
      .toBeLessThan(hook.indexOf("detachNews(withoutCareers)"));
    // And the result-side call after the archives are back.
    const reattach = hook.indexOf("league = reattachNews(league, pending.news, culled)");
    const draw = hook.indexOf("league = ensureClubWorldCupDrawn(league)");
    expect(reattach).toBeGreaterThan(-1);
    expect(draw).toBeGreaterThan(reattach);

    expect(readFileSync("src/core/simThrough.ts", "utf8")).not.toMatch(/ensureClubWorldCupDrawn\(/);
  });
});
