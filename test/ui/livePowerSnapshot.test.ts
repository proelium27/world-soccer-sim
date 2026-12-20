import { describe, it, expect } from "vitest";
import { mulberry32 } from "../../src/engine/rng.js";
import { generateLeague } from "../../src/core/league/generate.js";
import { computePowerRankingSnapshot } from "../../src/core/teams/powerRanking.js";
import { livePowerSnapshot, NO_MATCHES } from "../../src/ui/livePowerSnapshot.js";
import type { StoredTeam } from "../../src/core/teams/clubs.js";

function fixture() {
  const league = generateLeague(mulberry32(11));
  const teams = league.teams.map((t) => ({
    tid: t.tid, name: t.name, roster: t.roster, compId: t.compId, starters: null, formation: "4-3-3",
  })) as unknown as StoredTeam[];
  return { teams, players: league.players };
}

describe("livePowerSnapshot", () => {
  it("returns the same snapshot computePowerRankingSnapshot would", () => {
    const { teams, players } = fixture();
    expect(livePowerSnapshot(teams, players, NO_MATCHES, 2)).toEqual(
      computePowerRankingSnapshot(teams, players, NO_MATCHES, 2, 0),
    );
  });

  it("reuses the snapshot while teams, players and results are the same arrays", () => {
    const { teams, players } = fixture();
    const a = livePowerSnapshot(teams, players, NO_MATCHES, 2);
    expect(livePowerSnapshot(teams, players, NO_MATCHES, 2)).toBe(a);
    // A different matchday stamp is the same ranking, restamped.
    expect(livePowerSnapshot(teams, players, NO_MATCHES, 2, 7).rows).toBe(a.rows);
  });

  it("recomputes when any of the arrays changes, or the season does", () => {
    const { teams, players } = fixture();
    const a = livePowerSnapshot(teams, players, NO_MATCHES, 2);
    expect(livePowerSnapshot([...teams], players, NO_MATCHES, 2)).not.toBe(a);
    expect(livePowerSnapshot(teams, [...players], NO_MATCHES, 2)).not.toBe(a);
    expect(livePowerSnapshot(teams, players, [], 2)).not.toBe(a);
    expect(livePowerSnapshot(teams, players, NO_MATCHES, 3).season).toBe(3);
  });
});
