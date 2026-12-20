import { describe, it, expect } from "vitest";
import { makeLeague } from "../helpers/league.js";
import type { LeagueStore } from "../../src/core/leagueState.js";
import type { MatchScore } from "../../src/core/standings.js";
import { emptySeasonStats, type Player, type SeasonStats } from "../../src/core/players/types.js";
import { archivePlayer } from "../../src/core/players/archive.js";
import type { ManagerStint } from "../../src/core/manager/types.js";
import type { CompletedTransfer } from "../../src/core/transfers/negotiation.js";
import {
  summarizeResults, careerRecords, type SeasonResults,
} from "../../src/core/manager/careerResults.js";
import {
  managedClubSeasons, playersUnderYou, retireesUnderYou, signingsUnderYou,
} from "../../src/core/manager/careerPlayers.js";

const USER = 0;
const base = makeLeague(USER, 11);
const OTHER = base.teams.find((t) => t.tid !== USER)!.tid;

// ---------------------------------------------------------------------------
// Record results

/** A run of results for `tid` against a dummy opponent, as "W", "D" or "L" with scores. */
function games(tid: number, scores: [number, number][]): MatchScore[] {
  return scores.map(([gf, ga], i) => (i % 2 === 0
    ? { home: tid, away: 99, homeGoals: gf, awayGoals: ga }
    : { home: 99, away: tid, homeGoals: ga, awayGoals: gf }));
}

describe("record results", () => {
  it("summarises a season's wins, defeats and runs in the order played", () => {
    const r = summarizeResults(games(USER, [
      [1, 0], [1, 1], [0, 3], [0, 1], [5, 0], [2, 0], [2, 2], [6, 1],
    ]), USER);
    expect(r.played).toBe(8);
    // Margins: 5-0 and 6-1 are both +5; more goals breaks the tie.
    expect(r.wins.map((w) => [w.gf, w.ga])).toEqual([[6, 1], [5, 0], [2, 0]]);
    expect(r.defeats.map((d) => [d.gf, d.ga])).toEqual([[0, 3], [0, 1]]);
    expect(r).toMatchObject({
      longestUnbeaten: 4, openingUnbeaten: 2, closingUnbeaten: 4,
      longestLosing: 2, openingLosing: 0, closingLosing: 0,
    });
    expect(r.wins[1]).toMatchObject({ opponent: 99, home: true });
  });

  it("ignores other clubs' matches", () => {
    expect(summarizeResults([{ home: 5, away: 6, homeGoals: 9, awayGoals: 0 }], USER).played).toBe(0);
  });

  const tag = (season: number, tid: number, results: SeasonResults) => ({ season, tid, results });

  it("stitches a run across a rollover at the same club, and only there", () => {
    const s1 = summarizeResults(games(USER, [[0, 1], [1, 0], [2, 2]]), USER); // closes on 2 unbeaten
    const s2 = summarizeResults(games(USER, [[1, 1], [3, 0], [0, 2]]), USER); // opens on 2 unbeaten
    const rec = careerRecords([tag(1, USER, s1), tag(2, USER, s2)]);
    expect(rec.longestUnbeaten).toMatchObject({ length: 4, tid: USER, fromSeason: 1, toSeason: 2 });

    // A different club, or a gap in the seasons, breaks it.
    expect(careerRecords([tag(1, USER, s1), tag(2, OTHER, s2)]).longestUnbeaten?.length).toBe(2);
    expect(careerRecords([tag(1, USER, s1), tag(3, USER, s2)]).longestUnbeaten?.length).toBe(2);
  });

  it("carries a whole unbeaten season through into the next", () => {
    const s1 = summarizeResults(games(USER, [[1, 0]]), USER);
    const s2 = summarizeResults(games(USER, [[2, 2], [3, 0]]), USER);
    const s3 = summarizeResults(games(USER, [[1, 0], [0, 4]]), USER);
    const rec = careerRecords([tag(1, USER, s1), tag(2, USER, s2), tag(3, USER, s3)]);
    expect(rec.longestUnbeaten).toMatchObject({ length: 4, fromSeason: 1, toSeason: 3 });
    expect(rec.defeats[0]).toMatchObject({ season: 3, gf: 0, ga: 4 });
    expect(rec.firstSeason).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Players and signings

function stint(tid: number, startSeason: number, endSeason: number | null): ManagerStint {
  return {
    tid, startSeason, endSeason, seasons: 0, titles: 0, trophies: 0, overperformance: 0,
    ending: endSeason === null ? null : "left",
  };
}

function row(season: number, tid: number, apps: number, goals: number, extra: Partial<SeasonStats> = {}): SeasonStats {
  return { ...emptySeasonStats(season, tid), appearances: apps, goals, ratingSum: apps * 7, avgRating: 7, ...extra };
}

/** A copy of a real player with a hand-written career at `ovr`. */
function player(pid: number, ovr: number, stats: SeasonStats[]): Player {
  const p = base.players[pid];
  return { ...p, pid: p.pid, ovr, hist: [], stats, career: undefined } as Player;
}

describe("players under you", () => {
  // You run USER from season 2. Season 3 was jumped; season 4 is being played.
  const star = player(0, 95, [
    row(1, OTHER, 30, 20), // before you: never counts
    row(2, USER, 30, 12),
    row(3, USER, 30, 15), // jumped: doesn't count
    row(4, USER, 10, 4, {
      // Moved to you mid-season: only the USER stint counts.
      tid: USER,
      stints: [
        { ...emptySeasonStats(4, OTHER), appearances: 5, goals: 9 },
        { ...emptySeasonStats(4, USER), appearances: 5, goals: 1, ratingSum: 40 },
      ],
    }),
  ]);
  const league: LeagueStore = {
    ...base,
    season: 4,
    players: [star, ...base.players.filter((p) => p.pid !== star.pid)],
    aiManagedSeasons: [3],
    manager: { ...base.manager, stints: [stint(USER, 2, null)] },
  };

  it("knows which club-seasons were yours", () => {
    const managed = managedClubSeasons(league);
    expect([...managed].filter((k) => k.startsWith(`${USER}:`)).sort()).toEqual([`${USER}:2`, `${USER}:4`]);
  });

  it("counts only what he did for your club in your seasons", () => {
    const mine = playersUnderYou(league).find((p) => p.pid === star.pid)!;
    // Season 2 (12 goals, 30 apps) plus his USER stint in season 4 (1 goal, 5 apps).
    expect(mine).toMatchObject({ goals: 13, apps: 35, tid: USER, active: true });
    expect(mine.avgRating).toBeCloseTo((30 * 7 + 40) / 35);
    expect(mine.goat).toBeGreaterThan(0);
  });

  it("scores GOAT points on your seasons only", () => {
    const narrow = playersUnderYou(league).find((p) => p.pid === star.pid)!.goat;
    // Hand him the jumped season too and he must score more.
    const wider = playersUnderYou({ ...league, aiManagedSeasons: [] }).find((p) => p.pid === star.pid)!.goat;
    expect(wider).toBeGreaterThan(narrow);
  });

  it("counts trophies from your cabinet in seasons he was in the squad, any division", () => {
    const d2 = base.competitions.find((c) => c.tier === 2)!;
    const order = [USER, ...base.teams.filter((t) => t.compId === d2.id && t.tid !== USER).map((t) => t.tid)];
    const entry = {
      season: 2,
      table: order.map((tid, i) => ({
        tid, played: 10, won: 10 - i, drawn: 0, lost: i, gf: 20, ga: 5, gd: 15, points: 30 - 3 * i,
      })),
      teamStats: [], awards: {}, world: { ballonDOr: [], worldTeamOfYear: [] },
      compsByTid: Object.fromEntries(order.map((tid) => [tid, d2.id])),
      championTidByCompId: {},
    } as unknown as LeagueStore["seasonHistory"][number];
    const won = { ...league, seasonHistory: [entry] };
    // A Division 2 title in season 2, which he played: one trophy together.
    expect(playersUnderYou(won).find((p) => p.pid === star.pid)!.trophies).toBe(1);
  });

  it("includes retirees, with goals only when their stat lines are loaded", () => {
    const retired = player(1, 90, [row(2, USER, 20, 6), row(3, OTHER, 20, 9)]);
    const archived = { ...archivePlayer(retired, 3), seasons: [
      { season: 2, tid: USER, ovr: 90, apps: 20 },
      { season: 3, tid: OTHER, ovr: 90, apps: 20 },
    ] };
    const withRetiree: LeagueStore = {
      ...league,
      players: league.players.filter((p) => p.pid !== retired.pid),
      retiredPlayers: [archived],
    };
    expect(retireesUnderYou(withRetiree)).toEqual([retired.pid]);
    const unloaded = playersUnderYou(withRetiree).find((p) => p.pid === retired.pid)!;
    expect(unloaded).toMatchObject({ apps: 20, goals: null, active: false });
    const loaded = playersUnderYou(withRetiree, new Map([[retired.pid, retired.stats]]))
      .find((p) => p.pid === retired.pid)!;
    expect(loaded).toMatchObject({ apps: 20, goals: 6 });
  });
});

describe("signings under you", () => {
  const M = 1_000_000;
  const hit = player(2, 95, [row(2, USER, 34, 20), row(3, USER, 34, 22)]);
  const flop = player(3, 70, [row(2, USER, 3, 0), row(3, USER, 2, 0)]);
  const free = player(4, 92, [row(3, USER, 30, 8)]);
  const loanee = player(5, 95, [row(2, USER, 30, 30)]);
  const before = player(6, 95, [row(1, USER, 30, 30)]);
  const mid = player(7, 75, [row(2, USER, 20, 2), row(3, USER, 20, 1)]);
  const transfers: CompletedTransfer[] = [
    { pid: hit.pid, fromTid: OTHER, toTid: USER, fee: 20 * M, season: 2, window: "summer" },
    { pid: flop.pid, fromTid: OTHER, toTid: USER, fee: 40 * M, season: 2, window: "summer" },
    { pid: mid.pid, fromTid: OTHER, toTid: USER, fee: 5 * M, season: 2, window: "summer" },
    { pid: free.pid, fromTid: -1, toTid: USER, fee: 0, season: 3, window: "summer" },
    { pid: loanee.pid, fromTid: OTHER, toTid: USER, fee: 2 * M, season: 2, window: "summer", loanSeasons: 1 },
    // Bought before you arrived: not your signing.
    { pid: before.pid, fromTid: OTHER, toTid: USER, fee: 1 * M, season: 1, window: "summer" },
  ];
  const signed = [hit, flop, free, loanee, before, mid];
  const league: LeagueStore = {
    ...base,
    season: 4,
    players: [...signed, ...base.players.filter((p) => !signed.some((s) => s.pid === p.pid))],
    transfers,
    manager: { ...base.manager, stints: [stint(USER, 2, null)] },
  };
  const { best, flops } = signingsUnderYou(league);

  it("leaves out loans and players bought before you arrived", () => {
    const pids = [...best, ...flops].map((s) => s.pid);
    expect(pids).not.toContain(loanee.pid);
    expect(pids).not.toContain(before.pid);
  });

  it("ranks the best value first, free signings marked", () => {
    expect(best[0].goat).toBeGreaterThan(0);
    const ranks = best.map((s) => s.perMillion);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    const freeRow = best.find((s) => s.pid === free.pid);
    expect(freeRow?.free).toBe(true);
    expect(best.find((s) => s.pid === hit.pid)).toMatchObject({ fee: 20 * M, goals: 42, apps: 68 });
  });

  it("keeps the two lists apart: the top half by value can't be a flop", () => {
    expect(best.map((s) => s.pid)).toEqual([free.pid, hit.pid]);
  });

  it("puts the expensive misses on the flop list, never a free signing", () => {
    expect(flops.map((s) => s.pid)).toEqual([flop.pid]);
    expect(flops.every((s) => !s.free)).toBe(true);
    // Below the median fee you paid: not a big enough outlay to be a flop.
    expect(flops.map((s) => s.pid)).not.toContain(mid.pid);
  });
});

describe("mid-season movers", () => {
  const line = (season: number, tid: number, apps: number, goals = 0) =>
    ({ ...emptySeasonStats(season, tid), appearances: apps, goals, ratingSum: apps * 7 });
  /** A season split between two clubs, finishing at `last`. */
  const split = (season: number, first: [number, number, number], last: [number, number, number]) => row(
    season, last[0], first[1] + last[1], first[2] + last[2],
    { stints: [line(season, ...first), line(season, ...last)] },
  );
  const full = player(10, 95, [row(2, USER, 30, 5)]);
  const soldInJanuary = player(11, 95, [split(2, [USER, 15, 8], [OTHER, 15, 1])]);
  const boughtInJanuary = player(12, 95, [split(2, [OTHER, 20, 9], [USER, 10, 2])]);
  const mostlyYours = player(13, 95, [split(2, [OTHER, 10, 0], [USER, 20, 3])]);
  const movers = [full, soldInJanuary, boughtInJanuary, mostlyYours];
  const league: LeagueStore = {
    ...base,
    season: 3,
    players: [...movers, ...base.players.filter((p) => !movers.some((m) => m.pid === p.pid))],
    manager: { ...base.manager, stints: [stint(USER, 2, null)] },
  };
  const rows = playersUnderYou(league);
  const of = (p: Player) => rows.find((r) => r.pid === p.pid);

  it("keeps a player you sold in January, counting only his games for you", () => {
    expect(of(soldInJanuary)).toMatchObject({ apps: 15, goals: 8, seasons: 1, tid: USER });
  });

  it("counts only a January signing's games for you, and no GOAT season for half of one", () => {
    expect(of(boughtInJanuary)).toMatchObject({ apps: 10, goals: 2, seasons: 1 });
    expect(of(boughtInJanuary)!.goat).toBe(0);
    expect(of(full)!.goat).toBeGreaterThan(0);
  });

  it("gives a shared season to the club he played most of it for", () => {
    expect(of(mostlyYours)!.goat).toBeGreaterThan(0);
    expect(of(mostlyYours)).toMatchObject({ apps: 20, goals: 3 });
  });
});

describe("signing spells", () => {
  const M = 1_000_000;
  it("ends a signing's spell when you sell him, so a re-signing doesn't double-count", () => {
    const p = player(20, 95, [row(2, USER, 30, 10), row(3, OTHER, 30, 30), row(4, USER, 30, 4)]);
    const league: LeagueStore = {
      ...base,
      season: 5,
      players: [p, ...base.players.filter((x) => x.pid !== p.pid)],
      transfers: [
        { pid: p.pid, fromTid: OTHER, toTid: USER, fee: 10 * M, season: 2, window: "summer" },
        { pid: p.pid, fromTid: USER, toTid: OTHER, fee: 12 * M, season: 3, window: "summer" },
        { pid: p.pid, fromTid: OTHER, toTid: USER, fee: 8 * M, season: 4, window: "summer" },
      ],
      manager: { ...base.manager, stints: [stint(USER, 2, null)] },
    };
    const { best, flops } = signingsUnderYou(league, new Map(), undefined, 10);
    const spells = [...best, ...flops].sort((a, b) => a.season - b.season);
    expect(spells.map((s) => [s.season, s.apps, s.goals])).toEqual([[2, 30, 10], [4, 30, 4]]);
  });

  it("doesn't credit you a summer buy from before God Mode handed you the club", () => {
    const summer = player(21, 95, [row(3, OTHER, 30, 10)]);
    const winter = player(22, 95, [row(3, OTHER, 15, 5)]);
    const league: LeagueStore = {
      ...base,
      season: 4,
      players: [summer, winter, ...base.players.filter((x) => x.pid !== summer.pid && x.pid !== winter.pid)],
      transfers: [
        { pid: summer.pid, fromTid: USER, toTid: OTHER, fee: 10 * M, season: 3, window: "summer" },
        { pid: winter.pid, fromTid: USER, toTid: OTHER, fee: 10 * M, season: 3, window: "winter" },
      ],
      // You left USER and took OTHER mid-way through season 3.
      manager: { ...base.manager, stints: [stint(USER, 1, 3), stint(OTHER, 3, null)] },
    };
    const { best, flops } = signingsUnderYou(league, new Map(), undefined, 10);
    const pids = [...best, ...flops].map((s) => s.pid);
    expect(pids).not.toContain(summer.pid);
    expect(pids).toContain(winter.pid);
  });
});
