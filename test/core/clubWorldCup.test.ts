import { describe, it, expect } from "vitest";
import { makeLeague } from "../helpers/league.js";
import { playSeason } from "../helpers/offseasonLeague.js";
import { mulberry32 } from "../../src/engine/rng.js";
import { simOffseason } from "../../src/core/offseason.js";
import { competitionRegion } from "../../src/core/competitions.js";
import type { LeagueStore } from "../../src/core/leagueState.js";
import type { CupState } from "../../src/core/cup/types.js";
import { qualifyClubWorldCup, type QualificationInput } from "../../src/core/clubWorldCup/qualification.js";
import {
  drawClubWorldCup, playClubWorldCupStage, playClubWorldCupThrough, archiveClubWorldCup,
  cwcGroupTable, cwcRoundTies, clubWorldCupPending, ensureClubWorldCupDrawn,
  CWC_STAGES, CWC_GROUPS,
} from "../../src/core/clubWorldCup/clubWorldCup.js";
import {
  CLUB_WORLD_CUP_COUNTRY_CAP, isClubWorldCupSeason, isTournamentSeason, isConfederationCupSeason,
} from "../../src/core/constants.js";
import { trophyNewsBySeason } from "../../src/core/trophyNews.js";
import { migrateLeague } from "../../src/db/migrate.js";

// One read-only world for every fast test in this file.
const world = makeLeague(0, 1);
const regionOf = new Map(world.competitions.map((c) => [c.id, competitionRegion(c)]));
const countryOfComp = new Map(world.competitions.map((c) => [c.id, c.country]));
const compOfTid = new Map(world.teams.map((t) => [t.tid, t.compId]));
const tier1 = world.competitions.filter((c) => c.tier === 1);

function input(over: Partial<QualificationInput> = {}): QualificationInput {
  return {
    season: 3,
    competitions: world.competitions,
    teams: world.teams,
    players: world.players,
    cup: null,
    cupHistory: [],
    americasCup: null,
    americasCupHistory: [],
    ...over,
  };
}

/** A finished cup: a champion and a league phase where `points` clubs won games. */
function cup(
  competition: CupState["competition"],
  season: number,
  championTid: number,
  winners: number[] = [],
): CupState {
  const opp = winners.length > 0 ? winners[winners.length - 1] : championTid;
  return {
    competition, season, name: competition, teams: [], seeds: {},
    leaguePhase: {
      teams: [championTid, ...winners],
      matches: winners.map((tid, i) => ({
        round: i, matchday: i, home: tid, away: opp === tid ? championTid : opp,
        played: true, homeGoals: 2, awayGoals: 0, boxScore: null,
      })),
    },
    playoff: null, playIn: null, ties: [], championTid,
    twoLegged: true, koLegs: null, statLines: null,
  };
}

function clubsOf(country: string): number[] {
  const comp = tier1.find((c) => c.country === country)!;
  return world.teams.filter((t) => t.compId === comp.id).map((t) => t.tid);
}

describe("Club World Cup calendar", () => {
  it("falls in the summer between the confederation cups and the World Cup", () => {
    expect(isClubWorldCupSeason(3)).toBe(true);
    expect(isClubWorldCupSeason(7)).toBe(true);
    for (const s of [1, 2, 4, 5, 6, 8]) expect(isClubWorldCupSeason(s)).toBe(false);
    expect(isConfederationCupSeason(2)).toBe(true);
    expect(isTournamentSeason(4)).toBe(true);
  });
});

describe("Club World Cup qualification", () => {
  it("fields 32 distinct clubs, 20 European and 12 American, at most three a country", () => {
    const entrants = qualifyClubWorldCup(input())!;
    expect(entrants).toHaveLength(32);
    expect(new Set(entrants.map((e) => e.tid)).size).toBe(32);
    expect(entrants.filter((e) => e.region === "europe")).toHaveLength(20);
    expect(entrants.filter((e) => e.region === "americas")).toHaveLength(12);
    const perCountry = new Map<string, number>();
    for (const e of entrants) {
      perCountry.set(e.country, (perCountry.get(e.country) ?? 0) + 1);
      expect(regionOf.get(compOfTid.get(e.tid)!)).toBe(e.region);
    }
    for (const n of perCountry.values()) expect(n).toBeLessThanOrEqual(CLUB_WORLD_CUP_COUNTRY_CAP);
    expect(entrants.map((e) => e.seed)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
    // Seeded strongest first.
    for (let i = 1; i < entrants.length; i++) {
      expect(entrants[i - 1].strength).toBeGreaterThanOrEqual(entrants[i].strength);
    }
  });

  it("takes every winner of the cycle, even past the country cap, and only from the window", () => {
    const english = tier1[0].country;
    const [a, b, c, d] = clubsOf(english).slice(-4); // deliberately not the strongest
    const entrants = qualifyClubWorldCup(input({
      season: 7,
      cupHistory: [
        cup("continental", 3, clubsOf(english)[0]), // season 3 is outside 4..7
        cup("continental", 4, a), cup("continental", 5, b), cup("continental", 6, c),
      ],
      cup: cup("continental", 7, d),
    }))!;
    const winners = entrants.filter((e) => e.route === "continental-winner").map((e) => e.tid).sort();
    expect(winners).toEqual([a, b, c, d].sort());
    // Four winners from one country and nobody else from it, since the cap is three.
    expect(entrants.filter((e) => e.country === english).map((e) => e.tid).sort()).toEqual([a, b, c, d].sort());
    expect(entrants.find((e) => e.tid === a)!.wonSeasons).toEqual([4]);
  });

  it("ranks the rest on points from the region's top competition", () => {
    const brazil = tier1.find((c) => competitionRegion(c) === "americas")!;
    const brazilians = world.teams.filter((t) => t.compId === brazil.id).map((t) => t.tid);
    const champ = brazilians[5];
    const ranked = brazilians[10];
    const entrants = qualifyClubWorldCup(input({
      americasCupHistory: [cup("americas", 2, champ, [ranked, ranked])],
    }))!;
    expect(entrants.find((e) => e.tid === champ)?.route).toBe("continental-winner");
    const r = entrants.find((e) => e.tid === ranked);
    expect(r?.route).toBe("ranking");
    expect(r!.points).toBeGreaterThan(0);
  });

  it("gives a one-continent world all 32 places", () => {
    const europe = new Set(world.competitions.filter((c) => competitionRegion(c) === "europe").map((c) => c.id));
    const entrants = qualifyClubWorldCup(input({
      competitions: world.competitions.filter((c) => europe.has(c.id)),
      teams: world.teams.filter((t) => europe.has(t.compId)),
    }))!;
    expect(entrants).toHaveLength(32);
    expect(entrants.every((e) => e.region === "europe")).toBe(true);
  });

  it("holds no edition in a world with fewer than 32 top-flight clubs", () => {
    const one = tier1[0];
    expect(qualifyClubWorldCup(input({
      competitions: [one],
      teams: world.teams.filter((t) => t.compId === one.id),
    }))).toBeNull();
  });
});

describe("Club World Cup draw and play", () => {
  const drawn = drawClubWorldCup({
    lid: world.lid, season: 3, competitions: world.competitions, teams: world.teams,
    players: world.players, cup: null, cupHistory: [],
  })!;

  it("draws eight groups of four, one club a pot, countries apart, three Europeans at most", () => {
    expect(drawn.groups).toHaveLength(CWC_GROUPS);
    const byTid = new Map(drawn.entrants.map((e) => [e.tid, e]));
    for (const g of drawn.groups) {
      expect(g).toHaveLength(4);
      expect(g.map((tid) => Math.ceil(byTid.get(tid)!.seed / 8))).toEqual([1, 2, 3, 4]);
      expect(new Set(g.map((tid) => countryOfComp.get(compOfTid.get(tid)!))).size).toBe(4);
      expect(g.filter((tid) => byTid.get(tid)!.region === "europe").length).toBeLessThanOrEqual(3);
    }
    expect(drawn.matches).toHaveLength(48);
    // Deterministic.
    expect(drawClubWorldCup({
      lid: world.lid, season: 3, competitions: world.competitions, teams: world.teams,
      players: world.players, cup: null, cupHistory: [],
    })!.groups).toEqual(drawn.groups);
  });

  const played = playClubWorldCupThrough(drawn, world.teams, world.players, world.lid);

  it("plays to a champion through a fixed bracket", () => {
    expect(played.stagesPlayed).toBe(CWC_STAGES);
    expect(played.matches.every((m) => m.played)).toBe(true);
    expect(played.ties).toHaveLength(8 + 4 + 2 + 1);
    expect(played.championTid).toBe(cwcRoundTies(played, 3)[0].winner);
    expect(clubWorldCupPending(played, 3)).toBe(false);
    // R16 tie 0 is Group A's winner against Group B's runner-up, and the two
    // clubs from one group sit in opposite halves.
    const a = cwcGroupTable(played, 0);
    const b = cwcGroupTable(played, 1);
    const r16 = cwcRoundTies(played, 0);
    expect([r16[0].home, r16[0].away]).toEqual([a[0].tid, b[1].tid]);
    expect([r16[4].home, r16[4].away]).toEqual([b[0].tid, a[1].tid]);
  });

  it("plays the same games a stage at a time as all at once", () => {
    let staged = drawn;
    for (let i = 0; i < CWC_STAGES; i++) staged = playClubWorldCupStage(staged, world.teams, world.players, world.lid);
    expect(staged).toEqual(played);
  });

  it("touches no player and no team", () => {
    const playersBefore = world.players;
    const teamsBefore = world.teams;
    playClubWorldCupThrough(drawn, world.teams, world.players, world.lid);
    expect(world.players).toBe(playersBefore);
    expect(world.teams).toBe(teamsBefore);
  });

  it("archives to scorelines plus player lines", () => {
    const archived = archiveClubWorldCup(played, world.players);
    expect(archived.matches.every((m) => m.boxScore === null)).toBe(true);
    expect(archived.ties.every((t) => t.boxScore === null)).toBe(true);
    expect(archived.matches.map((m) => [m.homeGoals, m.awayGoals])).toEqual(played.matches.map((m) => [m.homeGoals, m.awayGoals]));
    const totalGoals = played.matches.reduce((s, m) => s + m.homeGoals + m.awayGoals, 0)
      + played.ties.reduce((s, t) => s + t.homeGoals + t.awayGoals, 0);
    expect(archived.statLines!.reduce((s, l) => s + l.goals, 0)).toBe(totalGoals);
    expect(archived.statLines!.every((l) => l.name.length > 0)).toBe(true);
  });

  it("reports its champion in the trophy news, under the season it followed", () => {
    const news = trophyNewsBySeason({
      cup: null, cupHistory: [], shield: null, shieldHistory: [], international: null,
      clubWorldCups: [played],
    });
    expect(news.get(3)?.[0]).toMatchObject({ kind: "clubWorldCup", tid: played.championTid });
  });

  it("is only drawn in its summer, and not when switched off", () => {
    const off: LeagueStore = { ...world, phase: "offseason", season: 2 };
    expect(ensureClubWorldCupDrawn(off)).toBe(off);
    const disabled: LeagueStore = { ...world, phase: "offseason", season: 3, clubWorldCupEnabled: false };
    expect(ensureClubWorldCupDrawn(disabled)).toBe(disabled);
    const on: LeagueStore = { ...world, phase: "offseason", season: 3 };
    expect(ensureClubWorldCupDrawn(on).clubWorldCup?.season).toBe(3);
  });
});

describe("Club World Cup persistence", () => {
  it("migrates a save from before it existed to none, and keeps an archived edition as it was", () => {
    const { clubWorldCup: _a, clubWorldCupHistory: _b, ...old } = world;
    const migrated = migrateLeague(old as LeagueStore);
    expect(migrated.clubWorldCup).toBeNull();
    expect(migrated.clubWorldCupHistory).toEqual([]);

    const drawn = drawClubWorldCup({
      lid: world.lid, season: 3, competitions: world.competitions, teams: world.teams,
      players: world.players, cup: null, cupHistory: [],
    })!;
    const archived = archiveClubWorldCup(playClubWorldCupThrough(drawn, world.teams, world.players, world.lid), world.players);
    const kept = migrateLeague({ ...world, clubWorldCupHistory: [archived] });
    expect(kept.clubWorldCupHistory).toEqual([archived]);
  });
});

describe("Club World Cup neutrality", () => {
  /**
   * The gate for this whole competition. A summer with a Club World Cup in it
   * must leave the world exactly as a summer without one would: same players,
   * same money, same transfers, same everything, and the shared rng in the same
   * state for the season after. It also checks the tournament really was
   * played, so it can't pass by doing nothing. Anything that ever lets this
   * competition reach the league (a prize, a carried injury, a reputation term)
   * fails here first.
   */
  it("does not move a single league result", () => {
    const start: LeagueStore = { ...makeLeague(0, 1), season: 3 };
    // The game draws it on the main thread as the season ends (useSimWorker);
    // simThrough itself never does, so the test does what the game does.
    const ended = ensureClubWorldCupDrawn(playSeason(start, mulberry32(11)));
    expect(ended.clubWorldCup?.season).toBe(3);
    expect(ended.clubWorldCup?.stagesPlayed).toBe(0);

    // Play two stages by hand first, the way a user would, then let the advance
    // finish the rest.
    let partly = ended.clubWorldCup!;
    partly = playClubWorldCupStage(partly, ended.teams, ended.players, ended.lid);
    partly = playClubWorldCupStage(partly, ended.teams, ended.players, ended.lid);

    const rngWith = mulberry32(21);
    const rngWithout = mulberry32(21);
    const withCwc = simOffseason({ ...ended, clubWorldCup: partly }, rngWith);
    const withoutCwc = simOffseason({ ...ended, clubWorldCup: null, clubWorldCupEnabled: false }, rngWithout);

    const history = withCwc.clubWorldCupHistory ?? [];
    expect(history).toHaveLength(1);
    expect(history[0].championTid).not.toBeNull();
    expect(withoutCwc.clubWorldCupHistory ?? []).toHaveLength(0);

    const strip = (l: LeagueStore) => {
      const { clubWorldCup: _a, clubWorldCupHistory: _b, clubWorldCupEnabled: _c, ...rest } = l;
      return rest;
    };
    expect(strip(withCwc)).toEqual(strip(withoutCwc));
    expect(rngWith()).toBe(rngWithout());
  }, 300_000);
});
