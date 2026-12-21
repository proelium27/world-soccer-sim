/**
 * Who plays in the Club World Cup. Pure and rng-free.
 *
 * Places per region come from `CLUB_WORLD_CUP_REGION_PLACES` (Europe 20, the
 * Americas 12) when both continents exist, or all 32 to the one that does.
 * Within a region, in order:
 *
 *  1. **Every winner of the region's top competition in the cycle's four
 *     seasons** (the Continental Cup in Europe, the Americas Cup in the
 *     Americas). These always qualify, past the country cap if need be.
 *  2. **The club ranking**: points earned in that same competition over the
 *     same four seasons, scored exactly as the association coefficient scores a
 *     country (`scoreCupBy`). The Shield doesn't count, just as FIFA ranked on
 *     the Champions League alone.
 *  3. **Squad strength** among the region's top-flight clubs, once the ranking
 *     runs dry. That only happens early in a save, or in a world whose
 *     continental competition hasn't run.
 *
 * No country sends more than `CLUB_WORLD_CUP_COUNTRY_CAP`. If a region still
 * can't fill its share, the other region's next-best clubs take the places;
 * only after that does the cap relax.
 *
 * Nothing here is stored beyond the entrant list it returns: the ranking is
 * derived from the archived cups a save already keeps.
 */
import type { Competition } from "../competitions.js";
import type { StoredTeam } from "../teams/clubs.js";
import type { Player } from "../players/types.js";
import type { CupState } from "../cup/types.js";
import type { ClubWorldCupEntrant, ClubWorldCupRoute } from "./types.js";
import { competitionRegion } from "../competitions.js";
import { scoreCupBy } from "../cup/coefficients.js";
import { squadStrength } from "../ai/clubContext.js";
import {
  CLUB_WORLD_CUP_SIZE, CLUB_WORLD_CUP_REGION_PLACES, CLUB_WORLD_CUP_COUNTRY_CAP,
  INTL_CYCLE_YEARS, type ContinentalRegion,
} from "../constants.js";

export interface QualificationInput {
  season: number;
  competitions: Competition[];
  teams: StoredTeam[];
  players: Player[];
  /** This season's Continental Cup (finished, not yet archived) and the archive. */
  cup: CupState | null;
  cupHistory: CupState[];
  americasCup?: CupState | null;
  americasCupHistory?: CupState[];
}

/** Regions in the order they are filled and spill: Europe first, matching the shipped world. */
const REGION_ORDER: readonly ContinentalRegion[] = ["europe", "americas"];

interface Candidate {
  tid: number;
  country: string;
  region: ContinentalRegion;
  route: ClubWorldCupRoute;
  wonSeasons?: number[];
  points: number;
  strength: number;
}

/** The cycle's four seasons: this one and the three before it. */
function inWindow(cup: CupState, season: number): boolean {
  return cup.season <= season && cup.season > season - INTL_CYCLE_YEARS;
}

/** The region's top competition over the window, de-duplicated by season (a live cup also sits in no archive). */
function regionCups(region: ContinentalRegion, input: QualificationInput): CupState[] {
  const all = region === "europe"
    ? [...input.cupHistory, ...(input.cup ? [input.cup] : [])]
    : [...(input.americasCupHistory ?? []), ...(input.americasCup ? [input.americasCup] : [])];
  const bySeason = new Map<number, CupState>();
  for (const c of all) if (inWindow(c, input.season)) bySeason.set(c.season, c);
  return [...bySeason.values()].sort((a, b) => a.season - b.season);
}

/**
 * Ordered candidates for one region: winners, then the ranking, then squad
 * strength. Each club appears once, under the best route it has.
 */
function regionCandidates(
  region: ContinentalRegion,
  input: QualificationInput,
  countryOfTid: Map<number, string>,
  regionOfTid: Map<number, ContinentalRegion>,
  strengthOf: (tid: number) => number,
): Candidate[] {
  const cups = regionCups(region, input);
  const inRegion = (tid: number): boolean => regionOfTid.get(tid) === region;

  const wins = new Map<number, number[]>();
  for (const c of cups) {
    if (c.championTid !== null && c.championTid >= 0 && inRegion(c.championTid)) {
      wins.set(c.championTid, [...(wins.get(c.championTid) ?? []), c.season]);
    }
  }

  const points = new Map<number, number>();
  const entries = new Map<number, number>();
  for (const c of cups) scoreCupBy(c, (tid) => (inRegion(tid) ? tid : undefined), points, entries);

  const make = (tid: number, route: ClubWorldCupRoute): Candidate => ({
    tid,
    country: countryOfTid.get(tid)!,
    region,
    route,
    wonSeasons: wins.get(tid),
    points: points.get(tid) ?? 0,
    strength: strengthOf(tid),
  });

  const winners = [...wins.keys()]
    .map((tid) => make(tid, "continental-winner"))
    .sort((a, b) => b.points - a.points || b.strength - a.strength || a.tid - b.tid);
  const ranked = [...points.entries()]
    .filter(([tid, p]) => p > 0 && !wins.has(tid))
    .map(([tid]) => make(tid, "ranking"))
    .sort((a, b) => b.points - a.points || b.strength - a.strength || a.tid - b.tid);

  const taken = new Set([...winners, ...ranked].map((c) => c.tid));
  const topFlights = new Set(
    input.competitions.filter((c) => c.tier === 1 && competitionRegion(c) === region).map((c) => c.id),
  );
  const byStrength = input.teams
    .filter((t) => topFlights.has(t.compId) && !taken.has(t.tid))
    .map((t) => make(t.tid, "squad-strength"))
    .sort((a, b) => b.strength - a.strength || a.tid - b.tid);

  return [...winners, ...ranked, ...byStrength];
}

/**
 * The 32 entrants in seed order (strongest squad first), or null when the
 * world can't field 32 clubs from its regions.
 */
export function qualifyClubWorldCup(input: QualificationInput): ClubWorldCupEntrant[] | null {
  const compById = new Map(input.competitions.map((c) => [c.id, c]));
  const countryOfTid = new Map<number, string>();
  const regionOfTid = new Map<number, ContinentalRegion>();
  for (const t of input.teams) {
    const comp = compById.get(t.compId);
    if (!comp) continue;
    countryOfTid.set(t.tid, comp.country);
    regionOfTid.set(t.tid, competitionRegion(comp));
  }

  const playerByPid = new Map(input.players.map((p) => [p.pid, p]));
  const strengthCache = new Map<number, number>();
  const rosterOf = new Map(input.teams.map((t) => [t.tid, t.roster]));
  const strengthOf = (tid: number): number => {
    let s = strengthCache.get(tid);
    if (s === undefined) {
      const roster = (rosterOf.get(tid) ?? []).map((pid) => playerByPid.get(pid)).filter((p): p is Player => !!p);
      s = squadStrength(roster);
      strengthCache.set(tid, s);
    }
    return s;
  };

  const regions = REGION_ORDER.filter((r) =>
    input.competitions.some((c) => c.tier === 1 && competitionRegion(c) === r));
  if (regions.length === 0) return null;

  const quota = new Map<ContinentalRegion, number>(
    regions.length === 1
      ? [[regions[0], CLUB_WORLD_CUP_SIZE]]
      : regions.map((r) => [r, CLUB_WORLD_CUP_REGION_PLACES[r]]),
  );
  const pools = new Map(regions.map((r) => [r, regionCandidates(r, input, countryOfTid, regionOfTid, strengthOf)]));

  const chosen: Candidate[] = [];
  const chosenTids = new Set<number>();
  const perCountry = new Map<string, number>();
  const take = (c: Candidate): void => {
    chosen.push(c);
    chosenTids.add(c.tid);
    perCountry.set(c.country, (perCountry.get(c.country) ?? 0) + 1);
  };
  const underCap = (c: Candidate): boolean => (perCountry.get(c.country) ?? 0) < CLUB_WORLD_CUP_COUNTRY_CAP;

  /** Fill `region` up to `limit` clubs of its own, honouring the cap unless told not to. */
  const fill = (region: ContinentalRegion, limit: number, cap: boolean): void => {
    let mine = chosen.filter((c) => c.region === region).length;
    for (const c of pools.get(region) ?? []) {
      if (mine >= limit || chosen.length >= CLUB_WORLD_CUP_SIZE) return;
      if (chosenTids.has(c.tid)) continue;
      if (cap && c.route !== "continental-winner" && !underCap(c)) continue;
      take(c);
      mine++;
    }
  };

  // Winners first, in every region, so a spill can never squeeze one out.
  for (const r of regions) {
    for (const c of pools.get(r) ?? []) if (c.route === "continental-winner") take(c);
  }
  // Each region to its share, under the cap.
  for (const r of regions) fill(r, quota.get(r)!, true);
  // A region that couldn't fill hands its places on, still under the cap.
  for (const r of regions) fill(r, CLUB_WORLD_CUP_SIZE, true);
  // Only then does the cap relax.
  for (const r of regions) fill(r, CLUB_WORLD_CUP_SIZE, false);

  if (chosen.length < CLUB_WORLD_CUP_SIZE) return null;

  return chosen
    .slice(0, CLUB_WORLD_CUP_SIZE)
    .sort((a, b) => b.strength - a.strength || a.tid - b.tid)
    .map((c, i) => ({
      tid: c.tid,
      country: c.country,
      region: c.region,
      route: c.route,
      ...(c.wonSeasons ? { wonSeasons: c.wonSeasons } : {}),
      points: c.points,
      strength: Math.round(c.strength * 10) / 10,
      seed: i + 1,
    }));
}
