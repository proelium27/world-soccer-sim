/**
 * The user's own managerial career, season by season, for the Manager History
 * page.
 *
 * Almost all of it is derived rather than stored. The stints say which club or
 * country you were in charge of and when; the club's side of each season comes
 * from `computeClubHistory` (final tables, cup runs, super cups), and each
 * national campaign from the international archives. Only two things could not
 * be derived, because nothing kept them: what the board expected each season and
 * a season's individual results. Those are logged going forward
 * (`ManagerSeasonLog`, `NationalCampaignLog`), and a season with no entry is
 * reported as not recorded rather than guessed.
 *
 * Pure and read-only. Not re-exported from `core/manager/index.ts` because it
 * pulls in club history, which the sim never needs.
 */
import type { LeagueStore } from "../leagueState.js";
import { INTL_QUAL_LEGS, INTL_TOURNAMENT_NAME } from "../constants.js";
import {
  careerRecords, summarizeResults, type CareerRecords, type TaggedSeasonResults,
} from "./careerResults.js";
import { computeClubHistory, type ClubSeasonRecord } from "../clubHistory.js";
import { computeStandings } from "../standings.js";
import { competitionSplit, tierOf } from "../competitions.js";
import { pointsDeductionMap } from "../finance/debt.js";
import { cupRunSummary } from "../cup/cup.js";
import { clubDomesticRun, clubDomesticRunLabel } from "../domesticCup/cup.js";
import { everyCompetition } from "../worldEdit.js";
import { superCupChampion } from "../superCup/types.js";
import { finishOf } from "../international/nationHistory.js";
import type {
  IntlGroupTable, IntlKnockoutResult, IntlQualifyingSummary, IntlTournamentSummary,
} from "../international/types.js";
import type { ManagerSeasonLog, ManagerStint } from "./types.js";
import type { NationalCampaignLog, NationalStint } from "../nationalManager/types.js";

export interface Record6 {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
}

const ZERO: Record6 = { played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0 };

function addRecord(a: Record6, b: Record6): Record6 {
  return {
    played: a.played + b.played,
    won: a.won + b.won,
    drawn: a.drawn + b.drawn,
    lost: a.lost + b.lost,
    gf: a.gf + b.gf,
    ga: a.ga + b.ga,
  };
}

export type TrophyKind =
  | "league"
  | "division"
  | "domestic-cup"
  | "continental-cup"
  | "shield"
  | "americas-cup"
  | "super-cup"
  | "world-cup"
  | "confederation-cup";

export interface CareerTrophy {
  season: number;
  kind: TrophyKind;
  /** What it was, e.g. "Premier League" or "English Cup". */
  name: string;
  /** The club that won it, for a club trophy. */
  tid?: number;
  /** The country that won it, for an international one. */
  nation?: string;
}

/** One completed season in charge of a club. */
export interface CareerClubSeason {
  season: number;
  /** The club's season, from its history. */
  record: ClubSeasonRecord;
  competitionName: string;
  /**
   * A multi-season jump played this one: the AI picked the team, the board
   * didn't judge it, and it is kept out of your totals.
   */
  jumped: boolean;
  /** You took this job partway through this season (God Mode's Switch Club). */
  tookOverMidSeason: boolean;
  /** The board's verdict, or null where it wasn't recorded. */
  board: ManagerSeasonLog | null;
  trophies: CareerTrophy[];
  /**
   * The season just played, shown during the offseason before the rollover
   * files it into `seasonHistory`. Built from the live table and the board's
   * verdict, so it carries no individual awards.
   */
  provisional: boolean;
  /**
   * The provisional season is waiting on the board, which only reviews it once
   * the promotion and title playoffs are settled. Until then its title,
   * promotion and verdict are unknown, not "not recorded".
   */
  pending: boolean;
}

export interface CareerClubStint {
  stint: ManagerStint;
  /** Completed seasons in charge, newest first. */
  seasons: CareerClubSeason[];
  /** League record across those seasons, jumped ones excluded. */
  totals: Record6;
  trophies: CareerTrophy[];
  promotions: number;
  relegations: number;
  /** This is your current job and the season in progress isn't in the list yet. */
  seasonInProgress: boolean;
  /** A job taken in the offseason: its first season hasn't started. */
  startsNextSeason: boolean;
}

export interface CareerCampaign {
  season: number;
  kind: "qualifying" | "tournament" | "confederation";
  competition: string;
  /** "Champions", "Quarter-finals", "Qualified", "Missed out", ... */
  result: string;
  /** Every match this nation played in it (group plus knockout), pens as draws. */
  record: Record6;
  jumped: boolean;
  federation: NationalCampaignLog | null;
}

export interface CareerNationalStint {
  stint: NationalStint;
  /** Newest first. */
  campaigns: CareerCampaign[];
  totals: Record6;
  trophies: CareerTrophy[];
}

/** Your best season by points per game, across divisions of any size. */
export interface BestPointsSeason {
  season: number;
  tid: number;
  competitionName: string;
  points: number;
  played: number;
  /** Points per game, the only fair comparison across divisions of 10 to 30 clubs. */
  perGame: number;
}

export interface ManagerCareer {
  /** Newest first. */
  clubStints: CareerClubStint[];
  /** Newest first. */
  nationalStints: CareerNationalStint[];
  /** Every trophy, newest first. */
  trophies: CareerTrophy[];
  /** Biggest wins, heaviest defeats and longest runs (league matches). */
  records: CareerRecords;
  bestPointsSeason: BestPointsSeason | null;
  /** The first season the board's verdicts were recorded, or null if none yet. */
  firstLoggedSeason: number | null;
  totals: {
    clubSeasons: number;
    clubs: number;
    nations: number;
    league: Record6;
    trophies: number;
    promotions: number;
    relegations: number;
    sackings: number;
    campaigns: number;
    international: Record6;
    internationalTrophies: number;
  };
}

/** The stint that owns a season: the latest one whose range contains it. */
export function stintIndexFor<S extends { startSeason: number; endSeason: number | null }>(
  stints: S[],
  season: number,
): number {
  for (let i = stints.length - 1; i >= 0; i--) {
    const s = stints[i];
    if (season >= s.startSeason && season <= (s.endSeason ?? Infinity)) return i;
  }
  return -1;
}

function clubTrophies(
  league: LeagueStore,
  r: ClubSeasonRecord,
  tid: number,
  competitionName: string,
): CareerTrophy[] {
  const out: CareerTrophy[] = [];
  const season = r.season;
  if (r.champion) {
    out.push({ season, kind: r.tier === 1 ? "league" : "division", name: competitionName, tid });
  }
  const named = (list: { season: number; name: string }[] | undefined, fallback: string) =>
    list?.find((c) => c.season === season)?.name ?? fallback;
  if (r.domesticCupRun?.isChampion) {
    const cup = league.domesticCupHistory?.find((c) => c.season === season && c.teams.includes(tid));
    out.push({ season, kind: "domestic-cup", name: cup?.name ?? "Domestic cup", tid });
  }
  if (r.cupRun?.isChampion) {
    out.push({ season, kind: "continental-cup", name: named(league.cupHistory, "Continental Cup"), tid });
  }
  if (r.shieldRun?.isChampion) {
    out.push({ season, kind: "shield", name: named(league.shieldHistory, "Continental Shield"), tid });
  }
  if (r.americasRun?.isChampion) {
    out.push({ season, kind: "americas-cup", name: named(league.americasCupHistory, "Americas Cup"), tid });
  }
  return out;
}

/** Super cups won by `tid`, by the season they opened. */
function superCupsWon(league: LeagueStore, tid: number): CareerTrophy[] {
  return [
    ...(league.superCups ?? []),
    ...league.seasonHistory.flatMap((h) => h.superCups ?? []),
  ]
    .filter((sc) => superCupChampion(sc) === tid)
    .map((sc) => ({ season: sc.season, kind: "super-cup" as const, name: sc.name, tid }));
}

/**
 * The season just played, from the club's side, while it still lives in the
 * live state: the offseason runs between the board's review and the rollover
 * that appends it to `seasonHistory`, and that is when players open this page.
 * The table is recomputed exactly as the Standings page does (deductions and
 * split applied); title and promotion come off the board's verdict where it
 * exists, since a title playoff or a promotion playoff decides those, not the
 * table.
 */
function provisionalRecord(league: LeagueStore, tid: number): ClubSeasonRecord | null {
  if (league.phase !== "offseason") return null;
  if (league.seasonHistory.some((h) => h.season === league.season)) return null;
  const team = league.teams.find((t) => t.tid === tid);
  if (!team) return null;
  const comp = league.competitions.find((c) => c.id === team.compId);
  if (!comp) return null;
  const tids = league.teams.filter((t) => t.compId === comp.id).map((t) => t.tid);
  const tidSet = new Set(tids);
  const table = computeStandings(
    tids,
    league.played.filter((m) => tidSet.has(m.home)),
    pointsDeductionMap(league.debtSanctions, league.season),
    competitionSplit(comp),
  );
  const idx = table.findIndex((r) => r.tid === tid);
  const row = table[idx];
  if (!row || row.played === 0) return null;
  const tier = tierOf(league.competitions, comp.id);
  const verdict = league.manager.lastVerdict?.season === league.season
    && league.manager.seasonLog?.some((e) => e.season === league.season && e.tid === tid)
    ? league.manager.lastVerdict
    : null;
  const run = (cup: typeof league.cup | undefined) => (cup ? cupRunSummary(cup, tid) : null);
  const domestic = (league.domesticCups ?? []).find((c) => c.teams.includes(tid));
  const domesticRound = domestic ? clubDomesticRun(domestic, tid) : null;
  const domesticCupRun = domestic && domesticRound !== null
    ? {
      note: clubDomesticRunLabel(domestic, tid)!,
      isChampion: domestic.championTid === tid,
      isRunnerUp: domesticRound === domestic.totalRounds - 1
        && domestic.championTid !== null && domestic.championTid !== tid,
    }
    : null;
  // No verdict yet means the playoffs are still to come, and a title playoff
  // (not the table) may decide the champion. Nothing is awarded until it's done.
  const champion = verdict ? verdict.titles > 0 : false;
  const cupRun = run(league.cup);
  const americasRun = run(league.americasCup);
  return {
    season: league.season,
    compId: comp.id,
    tier,
    position: idx + 1,
    teamsInComp: table.length,
    row,
    champion,
    promoted: verdict?.promoted ?? false,
    relegated: verdict?.relegated ?? false,
    playerOfSeasonPid: null,
    goldenBootPid: null,
    teamOfSeasonPids: [],
    ballonDOrPid: null,
    goalkeeperOfYearPid: null,
    defenderOfYearPid: null,
    worldTeamOfYearPids: [],
    americasPlayerOfYearPid: null,
    americasGoalkeeperOfYearPid: null,
    americasDefenderOfYearPid: null,
    americasTeamOfYearPids: [],
    goldenBoyPid: null,
    cupRun,
    shieldRun: run(league.shield),
    americasRun,
    domesticCupRun,
    treble: champion && tier === 1
      && (cupRun?.isChampion === true || americasRun?.isChampion === true)
      && domesticCupRun?.isChampion === true,
  };
}

/** Name lookups for the provisional season's trophies, which aren't archived yet. */
function liveTrophies(league: LeagueStore, r: ClubSeasonRecord, tid: number, competitionName: string): CareerTrophy[] {
  const live = {
    ...league,
    cupHistory: league.cup ? [league.cup] : [],
    shieldHistory: league.shield ? [league.shield] : [],
    americasCupHistory: league.americasCup ? [league.americasCup] : [],
    domesticCupHistory: league.domesticCups ?? [],
  } as LeagueStore;
  return clubTrophies(live, r, tid, competitionName);
}

function clubCareer(league: LeagueStore): CareerClubStint[] {
  const { stints } = league.manager;
  const log = league.manager.seasonLog ?? [];
  const jumped = new Set(league.aiManagedSeasons ?? []);
  const competitions = everyCompetition(league);
  const compName = (id: number) => competitions.find((c) => c.id === id)?.name ?? "Unknown league";
  const historyCache = new Map<number, ReturnType<typeof computeClubHistory>>();
  const historyOf = (tid: number) => {
    let h = historyCache.get(tid);
    if (!h) {
      h = computeClubHistory(league, tid);
      historyCache.set(tid, h);
    }
    return h;
  };
  const superCache = new Map<number, CareerTrophy[]>();
  const supersOf = (tid: number) => {
    let s = superCache.get(tid);
    if (!s) {
      s = superCupsWon(league, tid);
      superCache.set(tid, s);
    }
    return s;
  };
  const lastCompleted = league.seasonHistory.reduce((m, h) => Math.max(m, h.season), 0);

  const out = stints.map((stint, index): CareerClubStint => {
    const prev = index > 0 ? stints[index - 1] : undefined;
    const midSeasonStart = prev !== undefined && prev.endSeason === stint.startSeason;
    const seasons: CareerClubSeason[] = [];
    for (const record of historyOf(stint.tid).seasons) {
      if (stintIndexFor(stints, record.season) !== index) continue;
      const competitionName = compName(record.compId);
      const supers = supersOf(stint.tid).filter((t) => t.season === record.season);
      seasons.push({
        season: record.season,
        record,
        competitionName,
        jumped: jumped.has(record.season),
        tookOverMidSeason: midSeasonStart && record.season === stint.startSeason,
        board: log.find((e) => e.season === record.season && e.tid === stint.tid) ?? null,
        trophies: [...clubTrophies(league, record, stint.tid, competitionName), ...supers],
        provisional: false,
        pending: false,
      });
    }
    // The season just played, during the offseason before the rollover files it.
    const provisional = stintIndexFor(stints, league.season) === index
      ? provisionalRecord(league, stint.tid)
      : null;
    if (provisional) {
      const competitionName = compName(provisional.compId);
      seasons.unshift({
        season: provisional.season,
        record: provisional,
        competitionName,
        jumped: jumped.has(provisional.season),
        tookOverMidSeason: midSeasonStart && provisional.season === stint.startSeason,
        board: log.find((e) => e.season === provisional.season && e.tid === stint.tid) ?? null,
        trophies: [
          ...liveTrophies(league, provisional, stint.tid, competitionName),
          ...supersOf(stint.tid).filter((t) => t.season === provisional.season),
        ],
        provisional: true,
        pending: !(league.manager.seasonLog ?? []).some((e) => e.season === provisional.season && e.tid === stint.tid),
      });
    }
    // A super cup opens a season, so the current job can hold one before the
    // season it opened has a row.
    const rowSeasons = new Set(seasons.map((x) => x.season));
    const liveSupers = stint.endSeason === null
      ? supersOf(stint.tid).filter((t) =>
        t.season > lastCompleted && t.season >= stint.startSeason && !rowSeasons.has(t.season))
      : [];
    const counted = seasons.filter((s) => !s.jumped);
    return {
      stint,
      seasons,
      totals: counted.reduce((acc, s) => addRecord(acc, s.record.row), ZERO),
      trophies: [...counted.flatMap((s) => s.trophies), ...liveSupers]
        .sort((a, b) => b.season - a.season),
      promotions: counted.filter((s) => s.record.promoted).length,
      relegations: counted.filter((s) => s.record.relegated).length,
      // In the offseason the season just played isn't in the history until the
      // rollover, but it isn't "in progress" either.
      seasonInProgress: stint.endSeason === null && league.phase !== "offseason"
        && stint.startSeason <= league.season && league.season > lastCompleted,
      startsNextSeason: stint.endSeason === null && stint.startSeason > league.season,
    };
  });
  return out.reverse();
}

function groupRecord(groups: IntlGroupTable[], nation: string): Record6 {
  let r = ZERO;
  for (const g of groups) {
    const row = g.rows.find((x) => x.nation === nation);
    if (row) {
      r = addRecord(r, {
        played: row.played, won: row.won, drawn: row.drawn, lost: row.lost, gf: row.gf, ga: row.ga,
      });
    }
  }
  return r;
}

function knockoutRecord(results: IntlKnockoutResult[], nation: string): Record6 {
  let r = ZERO;
  for (const k of results) {
    if (k.home !== nation && k.away !== nation) continue;
    const mine = k.home === nation ? k.homeGoals : k.awayGoals;
    const theirs = k.home === nation ? k.awayGoals : k.homeGoals;
    r = addRecord(r, {
      played: 1,
      won: mine > theirs ? 1 : 0,
      drawn: mine === theirs ? 1 : 0,
      lost: mine < theirs ? 1 : 0,
      gf: mine,
      ga: theirs,
    });
  }
  return r;
}

interface Candidate {
  season: number;
  kind: CareerCampaign["kind"];
  competition: string;
  result: string;
  record: Record6;
}

function nationCampaigns(league: LeagueStore, nation: string): Candidate[] {
  const intl = league.international;
  const out: Candidate[] = [];
  const tournament = (t: IntlTournamentSummary, kind: Candidate["kind"]) => {
    const finish = finishOf(t, nation);
    if (finish === null) return;
    out.push({
      season: t.season,
      kind,
      competition: t.name,
      result: finish,
      record: addRecord(groupRecord(t.groups, nation), knockoutRecord(t.knockout, nation)),
    });
  };
  for (const t of intl.history ?? []) tournament(t, "tournament");
  for (const t of intl.confederationCupHistory ?? []) tournament(t, "confederation");
  for (const q of (intl.qualifyingHistory ?? []) as IntlQualifyingSummary[]) {
    const inGroup = q.groups.some((g) => g.rows.some((r) => r.nation === nation));
    if (!inGroup) continue;
    const playoffResults = (q.playoffs ?? []).flatMap((p) => p.rounds.flatMap((r) => r.results));
    out.push({
      // Dated by the offseason it concluded in, which is when the federation
      // judges it (see concludedCampaigns), not the season it was drawn.
      season: q.season + INTL_QUAL_LEGS - 1,
      kind: "qualifying",
      // The same name the federation's verdict uses (see concludedCampaigns).
      competition: `${INTL_TOURNAMENT_NAME} qualifying`,
      result: q.qualified.includes(nation) ? "Qualified" : "Missed out",
      record: addRecord(groupRecord(q.groups, nation), knockoutRecord(playoffResults, nation)),
    });
  }
  return out.sort((a, b) => a.season - b.season);
}

/**
 * Which of a nation's archived campaigns belong to a stint.
 *
 * The range alone is ambiguous at both ends: a job taken in the offseason after
 * that summer's campaign, or left before it, shares a season number with a
 * campaign you didn't manage. Where the federation's verdict was logged it
 * settles it. Older stints fall back on `campaigns`, the count the federation
 * actually judged: surplus candidates are dropped from the start season first
 * (a job taken after the summer's football), then from the end season.
 */
function stintCampaigns(
  stint: NationalStint,
  candidates: Candidate[],
  log: NationalCampaignLog[],
  jumped: Set<number>,
  currentSeason: number,
): CareerCampaign[] {
  const end = stint.endSeason ?? currentSeason;
  const inRange = candidates.filter((c) => c.season >= stint.startSeason && c.season <= end);
  const logged = (c: Candidate) =>
    log.find((e) => e.season === c.season && e.nation === stint.nation && e.competition === c.competition)
    ?? null;

  // A jump skips the federation's review for every offseason it runs, which
  // includes the one it was started from (that season is NOT in
  // `aiManagedSeasons`, the next one is). A logged verdict always wins.
  const unjudgedJump = (c: Candidate) =>
    logged(c) === null && (jumped.has(c.season) || jumped.has(c.season + 1));
  const loggedHere = log.filter((e) =>
    e.nation === stint.nation && e.season >= stint.startSeason && e.season <= end).length;
  // Every judged campaign of this stint is in the log: trust it, keeping the
  // jumped ones (never judged, so never logged) so they still show.
  if (loggedHere > 0 && loggedHere >= stint.campaigns) {
    return inRange
      .filter((c) => logged(c) !== null || unjudgedJump(c))
      .map((c) => ({ ...c, jumped: unjudgedJump(c), federation: logged(c) }))
      .reverse();
  }
  const kept = [...inRange];
  const judged = () => kept.filter((c) => !unjudgedJump(c)).length;
  // The ends of a stint are the ambiguous seasons; trim unlogged campaigns
  // there until the count matches what the federation actually judged.
  for (const edge of [stint.startSeason, end]) {
    while (judged() > stint.campaigns) {
      const i = kept.findIndex((c) => c.season === edge && logged(c) === null && !unjudgedJump(c));
      if (i < 0) break;
      kept.splice(i, 1);
    }
  }
  return kept
    .map((c) => ({
      ...c,
      jumped: unjudgedJump(c),
      federation: logged(c),
    }))
    .reverse();
}

function nationalCareer(league: LeagueStore): CareerNationalStint[] {
  const state = league.nationalManager;
  const log = state.campaignLog ?? [];
  const jumped = new Set(league.aiManagedSeasons ?? []);
  const cache = new Map<string, Candidate[]>();
  return state.stints.map((stint): CareerNationalStint => {
    let candidates = cache.get(stint.nation);
    if (!candidates) {
      candidates = nationCampaigns(league, stint.nation);
      cache.set(stint.nation, candidates);
    }
    const campaigns = stintCampaigns(stint, candidates, log, jumped, league.season);
    const counted = campaigns.filter((c) => !c.jumped);
    const trophies: CareerTrophy[] = counted
      .filter((c) => c.kind !== "qualifying" && c.result === "Champions")
      .map((c) => ({
        season: c.season,
        kind: c.kind === "tournament" ? "world-cup" as const : "confederation-cup" as const,
        name: c.competition,
        nation: stint.nation,
      }));
    return {
      stint,
      campaigns,
      totals: counted.reduce((acc, c) => addRecord(acc, c.record), ZERO),
      trophies,
    };
  }).reverse();
}

/**
 * Every summarised season of league results, oldest first: the board's log for
 * finished seasons, and the live matches for the one being played (or just
 * finished, in the offseason). Jumped seasons are left out, as everywhere.
 */
function resultSeasons(league: LeagueStore, clubStints: CareerClubStint[]): TaggedSeasonResults[] {
  const out: TaggedSeasonResults[] = [];
  for (const job of [...clubStints].reverse()) {
    for (const s of [...job.seasons].reverse()) {
      if (s.jumped) continue;
      const results = s.board?.results
        ?? (s.provisional ? summarizeResults(league.played, job.stint.tid) : undefined);
      if (results) out.push({ season: s.season, tid: job.stint.tid, results });
    }
    // The season under way, which has no row yet.
    if (job.seasonInProgress && !(league.aiManagedSeasons ?? []).includes(league.season)) {
      const results = summarizeResults(league.played, job.stint.tid);
      if (results.played > 0) out.push({ season: league.season, tid: job.stint.tid, results });
    }
  }
  return out;
}

function bestPoints(clubStints: CareerClubStint[]): BestPointsSeason | null {
  let best: BestPointsSeason | null = null;
  for (const job of clubStints) {
    for (const s of job.seasons) {
      if (s.jumped || s.record.row.played === 0) continue;
      const perGame = s.record.row.points / s.record.row.played;
      if (best === null || perGame > best.perGame || (perGame === best.perGame && s.season > best.season)) {
        best = {
          season: s.season,
          tid: job.stint.tid,
          competitionName: s.competitionName,
          points: s.record.row.points,
          played: s.record.row.played,
          perGame,
        };
      }
    }
  }
  return best;
}

export function computeManagerCareer(league: LeagueStore): ManagerCareer {
  const clubStints = clubCareer(league);
  const nationalStints = nationalCareer(league);
  const trophies = [
    ...clubStints.flatMap((s) => s.trophies),
    ...nationalStints.flatMap((s) => s.trophies),
  ].sort((a, b) => b.season - a.season);
  const clubTrophyCount = clubStints.reduce((n, s) => n + s.trophies.length, 0);
  const intlTrophyCount = nationalStints.reduce((n, s) => n + s.trophies.length, 0);
  const firsts = [
    (league.manager.seasonLog ?? [])[0]?.season,
    (league.nationalManager.campaignLog ?? [])[0]?.season,
  ].filter((x): x is number => x !== undefined);
  const firstLogged = firsts.length > 0 ? Math.min(...firsts) : null;

  return {
    clubStints,
    nationalStints,
    trophies,
    records: careerRecords(resultSeasons(league, clubStints)),
    bestPointsSeason: bestPoints(clubStints),
    firstLoggedSeason: firstLogged,
    totals: {
      clubSeasons: clubStints.reduce((n, s) => n + s.seasons.filter((x) => !x.jumped).length, 0),
      clubs: new Set(league.manager.stints.map((s) => s.tid)).size,
      nations: new Set(league.nationalManager.stints.map((s) => s.nation)).size,
      league: clubStints.reduce((acc, s) => addRecord(acc, s.totals), ZERO),
      trophies: clubTrophyCount,
      promotions: clubStints.reduce((n, s) => n + s.promotions, 0),
      relegations: clubStints.reduce((n, s) => n + s.relegations, 0),
      sackings: league.manager.stints.filter((s) => s.ending === "sacked").length
        + league.nationalManager.stints.filter((s) => s.ending === "sacked").length,
      campaigns: nationalStints.reduce((n, s) => n + s.campaigns.filter((c) => !c.jumped).length, 0),
      international: nationalStints.reduce((acc, s) => addRecord(acc, s.totals), ZERO),
      internationalTrophies: intlTrophyCount,
    },
  };
}
