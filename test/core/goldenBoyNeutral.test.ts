import { describe, it, expect, vi, beforeAll } from "vitest";
import { mulberry32 } from "../../src/engine/rng.js";
import { simThrough } from "../../src/core/simThrough.js";
import { simOffseason } from "../../src/core/offseason.js";
import { createLeagueState, type LeagueStore } from "../../src/core/leagueState.js";
import { englandCompetitions } from "../../src/core/competitions.js";

/**
 * The Golden Boy is a recorded honour and nothing else: it must not feed
 * protected stars, the market, the rng or anything that moves a result.
 *
 * Proven by running the same seeded world through an offseason and the whole
 * next season twice, once as shipped and once with `computeWorldAwards`
 * returning no Golden Boy at all (the world before this award existed), and
 * requiring every player, club, transfer and scoreline to come out identical.
 */
const flags = vi.hoisted(() => ({ strip: false }));
vi.mock("../../src/core/worldAwards.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/core/worldAwards.js")>();
  return {
    ...real,
    computeWorldAwards: (...args: Parameters<typeof real.computeWorldAwards>) => {
      const world = real.computeWorldAwards(...args);
      if (!flags.strip) return world;
      const { goldenBoy: _drop, ...rest } = world;
      return rest;
    },
  };
});

function run(strip: boolean): LeagueStore {
  flags.strip = strip;
  const rng = mulberry32(57);
  let league = createLeagueState(0, rng, 0, "normal", englandCompetitions());
  league = simThrough(league, "season", rng);
  league = simOffseason(league, rng);
  league = simThrough(league, "season", rng);
  return league;
}

/** Everything the award can legitimately touch: the record of it, the names kept for it. */
function withoutHonourRecords(league: LeagueStore): unknown {
  return {
    ...league,
    seasonHistory: league.seasonHistory.map((h) => {
      const { awardWinners: _w, world, ...rest } = h;
      if (!world) return rest;
      const { goldenBoy: _g, ...worldRest } = world;
      return { ...rest, world: worldRest };
    }),
    playerNames: undefined,
    // Wall-clock creation time, the one field two identical runs can't share.
    meta: { ...league.meta, created: 0 },
  };
}

describe("Golden Boy leaves the sim untouched", () => {
  let withAward: LeagueStore;
  let without: LeagueStore;
  beforeAll(() => {
    withAward = run(false);
    without = run(true);
  }, 600_000);

  it("was actually awarded in one run and absent in the other", () => {
    expect(withAward.seasonHistory[0].world?.goldenBoy?.length).toBeGreaterThan(0);
    expect(without.seasonHistory[0].world?.goldenBoy).toBeUndefined();
  });

  it("produces the same players, clubs, transfers and scorelines", () => {
    expect(withAward.players).toEqual(without.players);
    expect(withAward.teams).toEqual(without.teams);
    expect(withAward.transfers).toEqual(without.transfers);
    const scores = (l: LeagueStore) => l.played.map((m) => [m.home, m.away, m.homeGoals, m.awayGoals]);
    expect(scores(withAward)).toEqual(scores(without));
    expect(scores(withAward).length).toBeGreaterThan(100);
    const a = withoutHonourRecords(withAward) as Record<string, unknown>;
    const b = withoutHonourRecords(without) as Record<string, unknown>;
    const differing = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    expect(differing).toEqual([]);
  });
});
