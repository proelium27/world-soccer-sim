import { describe, it, expect } from "vitest";
import {
  indicatedSizes, seedClubSizes, driftClubSizes, sizeOf, type ClubSize,
} from "../../src/core/teams/clubSize.js";
import { worldCompetitions, type Competition } from "../../src/core/competitions.js";
import { seasonRevenue, settleSeasonEnd } from "../../src/core/finance/budget.js";
import {
  CLUB_SIZE_COUNTS, CLUB_SIZE_DRIFT_SEASONS, CLUB_SIZE_INCOME,
} from "../../src/core/constants.js";
import type { StoredTeam } from "../../src/core/teams/clubs.js";
import { makeLeague } from "../helpers/league.js";

const comps = worldCompetitions();
const division = (country: string, tier: number): Competition =>
  comps.find((c) => c.country === country && c.tier === tier)!;

/** n clubs of one country, reputation falling with tid, split across D1/D2. */
function clubs(n: number, country = "England"): StoredTeam[] {
  return Array.from({ length: n }, (_, i) => ({
    tid: i, compId: division(country, i < n / 2 ? 1 : 2).id, reputation: 100 - i, hype: 50,
  }) as unknown as StoredTeam);
}

describe("club size", () => {
  it("ranks a country's clubs by reputation across all its divisions", () => {
    const sizes = indicatedSizes(clubs(30), comps);
    const count = (s: ClubSize) => [...sizes.values()].filter((x) => x === s).length;
    expect(count("giant")).toBe(CLUB_SIZE_COUNTS.giant);
    expect(count("big")).toBe(CLUB_SIZE_COUNTS.big);
    expect(count("mid")).toBe(CLUB_SIZE_COUNTS.mid);
    expect(count("small")).toBe(30 - CLUB_SIZE_COUNTS.giant - CLUB_SIZE_COUNTS.big - CLUB_SIZE_COUNTS.mid);
    expect(sizes.get(0)).toBe("giant");
    expect(sizes.get(29)).toBe("small");
  });

  it("gives every country its own giants", () => {
    const sizes = indicatedSizes([...clubs(20, "England"), ...clubs(20, "Serbia").map((t) => ({ ...t, tid: t.tid + 100 }))], comps);
    expect(sizes.get(0)).toBe("giant");
    expect(sizes.get(100)).toBe("giant");
  });

  it("seeds only clubs without a size unless forced, and is order-free", () => {
    const seeded = seedClubSizes(clubs(30), comps);
    expect(seeded.every((t) => t.size !== undefined && t.sizeDrift === 0)).toBe(true);
    const reversed = seedClubSizes([...clubs(30)].reverse(), comps);
    for (const t of reversed) expect(t.size).toBe(seeded.find((s) => s.tid === t.tid)!.size);
    const kept = seedClubSizes(seeded.map((t) => (t.tid === 0 ? { ...t, size: "small" as const } : t)), comps);
    expect(kept.find((t) => t.tid === 0)!.size).toBe("small");
    // An unchanged world passes through by reference.
    expect(seedClubSizes(seeded, comps)).toBe(seeded);
  });

  it("moves one class only after the reputation rank disagrees for enough seasons in a row", () => {
    // Club 29 is small; make it the most famous club in the country.
    let teams = seedClubSizes(clubs(30), comps).map((t) => (t.tid === 29 ? { ...t, reputation: 200 } : t));
    for (let s = 1; s < CLUB_SIZE_DRIFT_SEASONS; s++) {
      teams = driftClubSizes(teams, comps);
      expect(sizeOf(teams.find((t) => t.tid === 29)!)).toBe("small");
      expect(teams.find((t) => t.tid === 29)!.sizeDrift).toBe(s);
    }
    teams = driftClubSizes(teams, comps);
    const riser = teams.find((t) => t.tid === 29)!;
    expect(riser.size).toBe("mid");
    expect(riser.sizeDrift).toBe(0);
  });

  it("resets the count when reputation stops disagreeing, and passes unchanged clubs by reference", () => {
    const seeded = seedClubSizes(clubs(30), comps);
    const pushed = seeded.map((t) => (t.tid === 29 ? { ...t, reputation: 200 } : t));
    const once = driftClubSizes(pushed, comps);
    expect(once.find((t) => t.tid === 29)!.sizeDrift).toBe(1);
    const calm = driftClubSizes(once.map((t) => (t.tid === 29 ? { ...t, reputation: 0 } : t)), comps);
    expect(calm.find((t) => t.tid === 29)!.sizeDrift).toBe(0);
    const still = driftClubSizes(seeded, comps);
    still.forEach((t, i) => expect(t).toBe(seeded[i]));
  });

  it("pays giants and big clubs a size income, scaled by the league", () => {
    const scale = 0.5;
    expect(seasonRevenue(10, 50, scale, 20, "giant").sizeIncome).toBe(CLUB_SIZE_INCOME.giant * scale);
    expect(seasonRevenue(10, 50, scale, 20, "small").sizeIncome).toBe(0);
    const mid = seasonRevenue(10, 50, scale, 20);
    expect(mid.total).toBe(mid.base + mid.successPayout + mid.hypeRevenue);
    const giantBudget = settleSeasonEnd(0, 10, 50, 0, scale, 20, undefined, "giant");
    const midBudget = settleSeasonEnd(0, 10, 50, 0, scale, 20);
    expect(giantBudget - midBudget).toBeCloseTo(CLUB_SIZE_INCOME.giant * scale);
  });

  it("is seeded on a new world with every country holding its giants", () => {
    const league = makeLeague(0, 1);
    expect(league.teams.every((t) => t.size !== undefined)).toBe(true);
    const byCountry = new Map<string, number>();
    const countryOf = new Map(league.competitions.map((c) => [c.id, c.country]));
    for (const t of league.teams) if (t.size === "giant") byCountry.set(countryOf.get(t.compId)!, (byCountry.get(countryOf.get(t.compId)!) ?? 0) + 1);
    for (const n of byCountry.values()) expect(n).toBe(CLUB_SIZE_COUNTS.giant);
    // Giants start in the top flight: reputation is seeded off division and rank.
    const tierOf = new Map(league.competitions.map((c) => [c.id, c.tier]));
    expect(league.teams.filter((t) => t.size === "giant").every((t) => tierOf.get(t.compId) === 1)).toBe(true);
  });
});

describe("club size development edge", () => {
  it("scales gains up and losses down, deterministically, and keeps the mean", async () => {
    const { withEdge } = await import("../../src/core/players/progression.js");
    const before = { speed: 60, strength: 60, stamina: 60, jumping: 60, shortPass: 60, longPass: 60, crosses: 60,
      dribbling: 60, longShot: 60, finishing: 60, tackling: 60, interceptions: 60, positioning: 60, goalkeeping: 60 };
    const up = Object.fromEntries(Object.keys(before).map((k) => [k, 61])) as typeof before;
    const down = Object.fromEntries(Object.keys(before).map((k) => [k, 58])) as typeof before;
    const edge = { growth: 1.3, decline: 0.7 };
    let gain = 0, loss = 0, n = 0;
    for (let pid = 0; pid < 400; pid++) {
      const g = withEdge(before, up, edge, pid, 3);
      const l = withEdge(before, down, edge, pid, 3);
      for (const k of Object.keys(before) as (keyof typeof before)[]) { gain += g[k] - 60; loss += l[k] - 60; n++; }
      expect(withEdge(before, up, edge, pid, 3)).toEqual(g);
    }
    expect(gain / n).toBeCloseTo(1.3, 1);
    expect(loss / n).toBeCloseTo(-1.4, 1);
  });
});

describe("club size migration", () => {
  it("backfills a size for every club in a save written before club size existed", async () => {
    const { migrateLeague } = await import("../../src/db/migrate.js");
    const league = makeLeague(0, 1);
    const old = { ...league, teams: league.teams.map(({ size: _s, sizeDrift: _d, ...t }) => t) };
    const migrated = migrateLeague(old as typeof league);
    expect(migrated.teams.every((t) => t.size !== undefined)).toBe(true);
    const fresh = new Map(league.teams.map((t) => [t.tid, t.size]));
    // Reputations are unchanged, so the backfill lands on the same sizes a new world gives.
    expect(migrated.teams.every((t) => t.size === fresh.get(t.tid))).toBe(true);
  });
});
