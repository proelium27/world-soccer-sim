import { describe, it, expect } from "vitest";
import { makeLeague } from "../helpers/league.js";
import type { LeagueStore } from "../../src/core/leagueState.js";
import type { PlayedMatch, SeasonHistoryEntry } from "../../src/core/standings.js";
import type { IntlTournamentSummary } from "../../src/core/international/types.js";
import { computeManagerCareer } from "../../src/core/manager/careerHistory.js";
import { reviewSeason } from "../../src/core/manager/index.js";
import type { ManagerSeasonLog, ManagerStint } from "../../src/core/manager/types.js";
import {
  emptyNationalManagerState, reviewNationalCampaign, type NationalStint,
} from "../../src/core/nationalManager/index.js";
import { initInternationalCampaign } from "../../src/core/international/index.js";

const USER = 0;
const base = makeLeague(USER, 11);
const comp = base.competitions.find(
  (c) => c.id === base.teams.find((t) => t.tid === USER)!.compId,
)!;
const members = base.teams.filter((t) => t.compId === comp.id).map((t) => t.tid);
const OTHER = members.find((tid) => tid !== USER)!;

/** A finished season of the user's competition, in the given finishing order. */
function historyEntry(season: number, order: number[]): SeasonHistoryEntry {
  return {
    season,
    table: order.map((tid, i) => ({
      tid, played: 10, won: 10 - i, drawn: 0, lost: i,
      gf: 20 - i, ga: 5 + i, gd: 15 - 2 * i, points: 30 - 3 * i,
    })),
    teamStats: [],
    awards: {},
    world: { ballonDOr: [], worldTeamOfYear: [] },
    compsByTid: Object.fromEntries(order.map((tid) => [tid, comp.id])),
    championTidByCompId: { [comp.id]: order[0] },
  } as unknown as SeasonHistoryEntry;
}

/** `first` finishes top, `second` second, everyone else after. */
function order(first: number, second: number): number[] {
  return [first, second, ...members.filter((t) => t !== first && t !== second)];
}

function stint(tid: number, startSeason: number, endSeason: number | null, ending: ManagerStint["ending"]): ManagerStint {
  return {
    tid, startSeason, endSeason, seasons: 0, titles: 0, trophies: 0, overperformance: 0, ending,
  };
}

function log(season: number, tid: number, sacked = false): ManagerSeasonLog {
  return {
    season, tid, expectedRank: 4, clubs: members.length,
    previousConfidence: 60, confidence: 70, sacked,
  };
}

/** League and division titles in the cabinet, the Manager page's "Titles". */
const leagueTitles = (c: ReturnType<typeof computeManagerCareer>) =>
  c.trophies.filter((t) => t.kind === "league" || t.kind === "division").length;

function career(over: Partial<LeagueStore>): ReturnType<typeof computeManagerCareer> {
  return computeManagerCareer({
    ...base,
    cupHistory: [], shieldHistory: [], americasCupHistory: [], domesticCupHistory: [],
    superCups: [],
    ...over,
  });
}

describe("manager career: club jobs", () => {
  // Five seasons: you win season 1 at USER, season 2 is jumped, you finish
  // second in season 3, take OTHER's job for season 4 and win it there.
  const seasonHistory = [
    historyEntry(1, order(USER, OTHER)),
    historyEntry(2, order(USER, OTHER)),
    historyEntry(3, order(OTHER, USER)),
    historyEntry(4, order(OTHER, USER)),
    historyEntry(5, order(USER, OTHER)),
  ];
  const league: Partial<LeagueStore> = {
    season: 6,
    seasonHistory,
    aiManagedSeasons: [2],
    manager: {
      ...base.manager,
      stints: [stint(USER, 1, 3, "left"), stint(OTHER, 4, null, null)],
      seasonLog: [log(1, USER), log(3, USER), log(4, OTHER)],
    },
  };
  const c = career(league);

  it("puts each season under the job that owned it, newest first", () => {
    expect(c.clubStints.map((s) => s.stint.tid)).toEqual([OTHER, USER]);
    expect(c.clubStints[0].seasons.map((s) => s.season)).toEqual([5, 4]);
    expect(c.clubStints[1].seasons.map((s) => s.season)).toEqual([3, 2, 1]);
    expect(c.clubStints[0].seasonInProgress).toBe(true);
    expect(c.clubStints[1].seasonInProgress).toBe(false);
  });

  it("reads the club's own finish, not the user's current club", () => {
    const s4 = c.clubStints[0].seasons.find((s) => s.season === 4)!;
    expect(s4.record.position).toBe(1);
    const s3 = c.clubStints[1].seasons.find((s) => s.season === 3)!;
    expect(s3.record.position).toBe(2);
  });

  it("keeps a jumped season visible but out of the totals and the cabinet", () => {
    const s2 = c.clubStints[1].seasons.find((s) => s.season === 2)!;
    expect(s2.jumped).toBe(true);
    // Seasons 1 and 3 only: 10 wins then 9.
    expect(c.clubStints[1].totals.won).toBe(19);
    expect(c.clubStints[1].trophies.map((t) => t.season)).toEqual([1]);
    expect(c.totals.clubSeasons).toBe(4);
    expect(leagueTitles(c)).toBe(2); // season 1 at USER, season 4 at OTHER
  });

  it("shows the board's verdict where it was logged and nothing where it wasn't", () => {
    const byseason = new Map(c.clubStints.flatMap((s) => s.seasons).map((s) => [s.season, s]));
    expect(byseason.get(1)!.board?.expectedRank).toBe(4);
    expect(byseason.get(4)!.board?.tid).toBe(OTHER);
    expect(byseason.get(5)!.board).toBeNull();
    expect(c.firstLoggedSeason).toBe(1);
  });

  it("finds your best points-per-game season across seasons", () => {
    // Seasons 1 (USER) and 4 (OTHER) were both won with 30 points from 10 and
    // season 2 is jumped; the newest of the tie wins.
    expect(c.bestPointsSeason).toMatchObject({ season: 4, tid: OTHER, points: 30, played: 10, perGame: 3 });
  });

  it("gives a mid-season takeover's season to the new job and says so", () => {
    const mid = career({
      ...league,
      aiManagedSeasons: [],
      manager: {
        ...base.manager,
        stints: [stint(USER, 1, 3, "left"), stint(OTHER, 3, null, null)],
      },
    });
    expect(mid.clubStints[0].seasons.map((s) => s.season)).toEqual([5, 4, 3]);
    expect(mid.clubStints[0].seasons.find((s) => s.season === 3)!.tookOverMidSeason).toBe(true);
    expect(mid.clubStints[1].seasons.map((s) => s.season)).toEqual([2, 1]);
  });

  it("counts sackings across both careers", () => {
    const sacked = career({
      ...league,
      manager: { ...base.manager, stints: [stint(USER, 1, 3, "sacked"), stint(OTHER, 4, null, null)] },
    });
    expect(sacked.totals.sackings).toBe(1);
  });

  it("is empty for a spectator, who has no stints", () => {
    const none = career({ manager: { ...base.manager, stints: [] }, seasonHistory });
    expect(none.clubStints).toEqual([]);
    expect(none.trophies).toEqual([]);
  });
});

function worldCup(season: number, field: string[], champion: string): IntlTournamentSummary {
  return {
    season,
    name: "World Cup",
    champion,
    runnerUp: field.find((n) => n !== champion)!,
    finalScore: { champion: 1, runnerUp: 0, pens: null },
    topScorer: null,
    field,
    groups: [{
      confederation: null,
      rows: field.map((nation, i) => ({
        nation, played: 3, won: 3 - i, drawn: 0, lost: i, gf: 6 - i, ga: i, gd: 6 - 2 * i, points: 9 - 3 * i,
      })),
    }],
    knockout: [{
      round: 0, home: champion, away: field.find((n) => n !== champion)!,
      homeGoals: 1, awayGoals: 0, winner: champion, pens: null,
    }],
  };
}

describe("manager career: national jobs", () => {
  const field = ["Xland", "Yland", "Zland"];
  const nationalStint = (campaigns: number): NationalStint => ({
    nation: "Xland", startSeason: 2, endSeason: 5, campaigns, titles: 0,
    continentalTitles: 0, qualifications: 0, overperformance: 0, ending: "sacked",
  });
  const intl = {
    ...base.international,
    history: [worldCup(2, field, "Xland"), worldCup(4, field, "Yland")],
    qualifyingHistory: [],
    confederationCupHistory: [],
  };

  it("drops a start-season campaign the federation never judged you on", () => {
    // Taken in the summer of season 2, after that World Cup: one judged campaign.
    const c = career({
      season: 6,
      international: intl,
      nationalManager: { ...emptyNationalManagerState(), stints: [nationalStint(1)] },
    });
    const job = c.nationalStints[0];
    expect(job.campaigns.map((x) => x.season)).toEqual([4]);
    expect(job.campaigns[0].result).toBe("Runners-up");
    // Three group games won, then the final lost.
    expect(job.totals).toMatchObject({ played: 4, won: 3, drawn: 0, lost: 1 });
    expect(c.trophies).toEqual([]);
    expect(c.totals.sackings).toBe(1);
  });

  it("trusts the federation's log over the range where it has one", () => {
    const c = career({
      season: 6,
      international: intl,
      nationalManager: {
        ...emptyNationalManagerState(),
        stints: [nationalStint(1)],
        campaignLog: [{
          season: 2, nation: "Xland", competition: "World Cup", expectedRank: 2, nations: 3,
          previousConfidence: 60, confidence: 75, sacked: false,
        }],
      },
    });
    const job = c.nationalStints[0];
    expect(job.campaigns.map((x) => x.season)).toEqual([2]);
    expect(job.campaigns[0].federation?.expectedRank).toBe(2);
    expect(c.trophies).toEqual([{ season: 2, kind: "world-cup", name: "World Cup", nation: "Xland" }]);
  });
});

describe("manager career: review fixes", () => {
  const field = ["Xland", "Yland", "Zland"];
  const xStint = (start: number, end: number | null, campaigns: number): NationalStint => ({
    nation: "Xland", startSeason: start, endSeason: end, campaigns, titles: 0,
    continentalTitles: 0, qualifications: 0, overperformance: 0, ending: end === null ? null : "left",
  });
  const qualifying = {
    season: 5, entered: 3, qualified: ["Xland"],
    groups: [{ confederation: "UEFA", rows: field.map((nation, i) => ({
      nation, played: 4, won: 2 - Math.min(i, 2), drawn: 0, lost: Math.min(i, 2), gf: 4, ga: 2, gd: 2, points: 6,
    })) }],
  };
  const intlWith = (over: object) => ({
    ...base.international, history: [], qualifyingHistory: [], confederationCupHistory: [], ...over,
  });

  it("dates qualifying by the summer it ended in, so the federation's log matches it", () => {
    const c = career({
      season: 8,
      international: intlWith({ qualifyingHistory: [qualifying] }),
      nationalManager: {
        ...emptyNationalManagerState(),
        stints: [xStint(6, null, 1)],
        campaignLog: [{
          season: 7, nation: "Xland", competition: "World Cup qualifying", expectedRank: 2, nations: 3,
          previousConfidence: 60, confidence: 70, sacked: false,
        }],
      },
    });
    const campaigns = c.nationalStints[0].campaigns;
    expect(campaigns.map((x) => [x.season, x.result])).toEqual([[7, "Qualified"]]);
    expect(campaigns[0].federation?.expectedRank).toBe(2);
  });

  it("treats a campaign in the offseason a jump started from as jumped", () => {
    const c = career({
      season: 10,
      aiManagedSeasons: [5, 6],
      international: intlWith({ history: [worldCup(4, field, "Xland")] }),
      nationalManager: { ...emptyNationalManagerState(), stints: [xStint(1, null, 0)] },
    });
    const [wc] = c.nationalStints[0].campaigns;
    expect(wc.jumped).toBe(true);
    expect(c.trophies).toEqual([]);
  });

  it("doesn't call a just-finished season in progress during the offseason", () => {
    const c = career({
      season: 6,
      phase: "offseason",
      seasonHistory: [historyEntry(5, order(USER, OTHER))],
      manager: { ...base.manager, stints: [stint(USER, 1, null, null)] },
    });
    expect(c.clubStints[0].seasonInProgress).toBe(false);
  });
});

describe("manager career: the offseason and titles", () => {
  /** One round of results where `winner` beats everyone in the user's competition. */
  const playedWonBy = (winner: number) => members.flatMap((home, i) => members.slice(i + 1).map((away) => ({
    home, away,
    homeGoals: home === winner ? 2 : 1,
    awayGoals: away === winner ? 2 : 0,
    possessionHome: 50, matchday: 1, boxScore: null,
  }))) as unknown as PlayedMatch[];
  const S = base.season;
  const verdict = {
    season: S, previousConfidence: 60, finish: 1, expectedRank: 6, clubs: members.length,
    overperformance: 0.25, titles: 1, trophies: 0, promoted: false, relegated: false,
    demand: 0.5, delta: 20, confidence: 80, sacked: false,
  };

  it("shows the season just played as a provisional row before the rollover", () => {
    const c = career({
      season: S,
      phase: "offseason",
      played: playedWonBy(USER),
      seasonHistory: [],
      manager: {
        ...base.manager,
        stints: [stint(USER, S, null, null)],
        lastVerdict: verdict,
        seasonLog: [log(S, USER)],
      },
    });
    const [row] = c.clubStints[0].seasons;
    expect(row).toMatchObject({ season: S, provisional: true });
    expect(row.record.position).toBe(1);
    expect(row.record.row.won).toBe(members.length - 1);
    expect(row.board?.expectedRank).toBe(4);
    expect(row.trophies.map((t) => t.kind)).toContain("league");
    expect(leagueTitles(c)).toBe(1);
    expect(c.clubStints[0].seasonInProgress).toBe(false);
  });

  it("gives a sacked manager's last season to the old job and says the new one starts next", () => {
    const c = career({
      season: S,
      phase: "offseason",
      played: playedWonBy(OTHER),
      seasonHistory: [],
      manager: {
        ...base.manager,
        stints: [stint(USER, S, S, "sacked"), stint(OTHER, S + 1, null, null)],
        lastVerdict: { ...verdict, titles: 0, finish: members.length, sacked: true },
        seasonLog: [log(S, USER, true)],
      },
    });
    const [next, old] = c.clubStints;
    expect(next.stint.tid).toBe(OTHER);
    expect(next.seasons).toEqual([]);
    expect(next.startsNextSeason).toBe(true);
    expect(old.seasons.map((x) => [x.season, x.provisional])).toEqual([[S, true]]);
    expect(old.seasons[0].trophies).toEqual([]);
  });

  it("waits on the playoffs: pending, and no title from the table", () => {
    const c = career({
      season: S,
      phase: "offseason",
      played: playedWonBy(USER),
      seasonHistory: [],
      // Top of the table, but the board hasn't reviewed the season yet.
      manager: { ...base.manager, stints: [stint(USER, S, null, null)], lastVerdict: null, seasonLog: [] },
    });
    const [row] = c.clubStints[0].seasons;
    expect(row).toMatchObject({ provisional: true, pending: true, board: null });
    expect(row.record.position).toBe(1);
    expect(row.record.champion).toBe(false);
    expect(row.trophies).toEqual([]);
  });

  it("adds no provisional row in the regular season", () => {
    const c = career({
      season: S, phase: "regular", played: playedWonBy(USER), seasonHistory: [],
      manager: { ...base.manager, stints: [stint(USER, S, null, null)] },
    });
    expect(c.clubStints[0].seasons).toEqual([]);
    expect(c.clubStints[0].seasonInProgress).toBe(true);
  });

  it("counts a second-division title as a league title, like the Manager page", () => {
    const d2 = base.competitions.find((x) => x.tier === 2)!;
    const d2Members = base.teams.filter((t) => t.compId === d2.id).map((t) => t.tid);
    const entry = {
      ...historyEntry(1, d2Members),
      compsByTid: Object.fromEntries(d2Members.map((tid) => [tid, d2.id])),
      championTidByCompId: {},
    } as SeasonHistoryEntry;
    const c = career({
      season: 2,
      seasonHistory: [entry],
      manager: { ...base.manager, stints: [stint(d2Members[0], 1, null, null)] },
    });
    expect(c.trophies.map((t) => t.kind)).toEqual(["division"]);
    expect(leagueTitles(c)).toBe(1);
  });
});

describe("manager career: logging", () => {
  it("logs the club board's verdict and the season's results", () => {
    // A single round of results where the user's club beats everyone.
    const played = members.flatMap((home, i) => members.slice(i + 1).map((away) => ({
      home, away,
      homeGoals: home === USER ? 2 : 1,
      awayGoals: away === USER ? 2 : 0,
      possessionHome: 50, matchday: 1, boxScore: null,
    }))) as unknown as PlayedMatch[];
    const league: LeagueStore = { ...base, played };
    const review = reviewSeason({
      league, teams: league.teams, players: league.players, played,
      cup: null, shield: null, domesticCups: [],
    });
    expect(review.verdict).not.toBeNull();
    const entries = review.manager.seasonLog ?? [];
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      season: league.season,
      tid: USER,
      confidence: review.manager.confidence,
    });
    // Won every game, so the summary is one long unbeaten run and no defeats.
    expect(entries[0].results).toMatchObject({
      played: members.length - 1,
      defeats: [],
      longestUnbeaten: members.length - 1,
      longestLosing: 0,
    });
    expect(entries[0].results!.wins[0]).toMatchObject({ gf: 2 });
    // A second review of the same season is refused, so nothing is logged twice.
    const again = reviewSeason({
      league: { ...league, manager: review.manager }, teams: league.teams, players: league.players,
      played, cup: null, shield: null, domesticCups: [],
    });
    expect(again.manager.seasonLog).toHaveLength(1);
  });

  it("logs each judged national campaign once", () => {
    const start = base;
    const drawn = initInternationalCampaign(start.international, start.players, start.season, start.lid);
    const nation = drawn.qualifying!.squads[0].nation;
    const concluded: LeagueStore = {
      ...start,
      season: drawn.qualifying!.season + 2,
      phase: "offseason",
      nationalManager: emptyNationalManagerState(nation, 1),
      international: { ...drawn, stage: "done", qualifying: { ...drawn.qualifying!, qualified: [nation] } },
    };
    const once = reviewNationalCampaign(concluded);
    const twice = reviewNationalCampaign(once);
    expect(twice.nationalManager.campaignLog).toHaveLength(1);
    expect(twice.nationalManager.campaignLog![0]).toMatchObject({
      season: concluded.season, nation, sacked: false,
    });
  });
});
