/**
 * The Club World Cup: Europe's and the Americas' best 32 clubs, every four
 * years, in the summer break between the confederation cups and the World Cup.
 *
 * **It is provably worth nothing outside itself, and that is what makes it safe
 * to ship.** Every match draws on its own seeded stream (never the shared
 * league `rng`), no prize is paid, no box score reaches `played`, no injury,
 * card or fatigue is carried out of a match, and nothing here writes a player
 * or a team. It is not read by reputation, the board, valuation, coefficients
 * or any award. So a save that plays one is bit-identical to one that doesn't,
 * which `test/core/clubWorldCup.test.ts` asserts directly ("does not move a
 * single league result"). That test is the gate for any future change here.
 *
 * Lifecycle: drawn when the club season ends (`ensureClubWorldCupDrawn`, from
 * `simThrough` and again defensively from `simOffseason`), played in seven
 * stages the user can click through, and any stage left unplayed is played by
 * `simOffseason` before anything else in the advance, then archived. Eager and
 * lazy are the same matches: each is seeded off (lid, season, stage, index).
 */
import type { Competition } from "../competitions.js";
import type { StoredTeam } from "../teams/clubs.js";
import type { Player } from "../players/types.js";
import type { CupState, CupTie } from "../cup/types.js";
import type { TeamMatchData } from "../league/composites.js";
import type { LeagueStore } from "../leagueState.js";
import type {
  ClubWorldCup, ClubWorldCupEntrant, ClubWorldCupMatch, ClubWorldCupPlayerLine,
} from "./types.js";
import { leagueMatchData } from "../league/composites.js";
import { resolveCupTie } from "../cup/simCup.js";
import { groupTable } from "../cup/leaguePhase.js";
import { teamSeasonFormDelta, applySeasonForm } from "../teamSeasonForm.js";
import { mulberry32, hashInts } from "../../engine/rng.js";
import { simMatchDetailed } from "../../engine/matchSim.js";
import { qualifyClubWorldCup } from "./qualification.js";
import {
  CLUB_WORLD_CUP_SIZE, CLUB_WORLD_CUP_STREAM, CLUB_WORLD_CUP_MAX_EUROPEANS_PER_GROUP,
  isClubWorldCupSeason,
} from "../constants.js";

/** Groups of four, eight of them. */
export const CWC_GROUPS = CLUB_WORLD_CUP_SIZE / 4;

/** Group matchdays, then Round of 16, quarter-finals, semi-finals, final. */
export const CWC_GROUP_MATCHDAYS = 3;
export const CWC_KO_ROUNDS = 4;
export const CWC_STAGES = CWC_GROUP_MATCHDAYS + CWC_KO_ROUNDS;

/** Salt for the group draw, so it never shares a stream with a match. */
const DRAW_SALT = 0xd8a7;

/** Pairings for a group of four by matchday, everyone playing once a matchday. */
const GROUP_ROUNDS: [number, number][][] = [
  [[0, 3], [1, 2]],
  [[2, 0], [3, 1]],
  [[0, 1], [2, 3]],
];

/**
 * The Round of 16 from the group tables: [winner's group, runner-up's group].
 * Groups are paired A/B, C/D, E/F, G/H; the first four ties are the top half
 * and the last four the bottom, so two clubs from the same group can only meet
 * again in the final.
 */
const R16_PAIRS: [number, number][] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [1, 0], [3, 2], [5, 4], [7, 6],
];

/** "Group A" ... */
export function cwcGroupName(group: number): string {
  return `Group ${String.fromCharCode(65 + group)}`;
}

/** What a stage is called, 0-based. */
export function cwcStageName(stage: number): string {
  if (stage < CWC_GROUP_MATCHDAYS) return `group matchday ${stage + 1}`;
  return `the ${cwcRoundName(stage - CWC_GROUP_MATCHDAYS).toLowerCase()}`;
}

/** A knockout round's name, 0 = Round of 16. */
export function cwcRoundName(round: number): string {
  return ["Round of 16", "Quarter-finals", "Semi-finals", "Final"][round] ?? "Knockout";
}

/** Whether the summer break after `league.season` should hold a Club World Cup at all. */
export function clubWorldCupDue(league: Pick<LeagueStore, "season" | "clubWorldCupEnabled">): boolean {
  return league.clubWorldCupEnabled !== false && isClubWorldCupSeason(league.season);
}

/** True while this summer's edition has stages left to play. */
export function clubWorldCupPending(
  cwc: ClubWorldCup | null | undefined,
  season: number,
): cwc is ClubWorldCup {
  return cwc != null && cwc.season === season && cwc.stagesPlayed < CWC_STAGES;
}

/* ── The draw ──────────────────────────────────────────────────────────── */

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Draw the entrants (seed order) into eight groups of four, one from each pot.
 * Two preferences, both relaxed rather than allowed to fail the draw: no two
 * clubs from one country in a group, and, when there are enough American
 * clubs to go round, no more than three European clubs in a group.
 */
export function drawClubWorldCupGroups(
  entrants: readonly ClubWorldCupEntrant[],
  seed: number,
): number[][] {
  const rng = mulberry32(seed);
  const byTid = new Map(entrants.map((e) => [e.tid, e]));
  const pots = [0, 1, 2, 3].map((p) => entrants.slice(p * CWC_GROUPS, (p + 1) * CWC_GROUPS).map((e) => e.tid));
  const europeans = entrants.filter((e) => e.region === "europe").length;
  const capEuropeans = europeans <= CLUB_WORLD_CUP_MAX_EUROPEANS_PER_GROUP * CWC_GROUPS
    && europeans < entrants.length;

  let groups: number[][] = [];
  for (let attempt = 0; attempt < 400; attempt++) {
    const relax = attempt >= 200;
    groups = Array.from({ length: CWC_GROUPS }, () => [] as number[]);
    let ok = true;
    for (const pot of pots) {
      const open = new Set(groups.map((_, i) => i));
      for (const tid of shuffle([...pot], rng)) {
        const me = byTid.get(tid)!;
        const choices = [...open].filter((g) => {
          if (relax) return true;
          const members = groups[g].map((o) => byTid.get(o)!);
          if (members.some((o) => o.country === me.country)) return false;
          if (capEuropeans && me.region === "europe"
            && members.filter((o) => o.region === "europe").length >= CLUB_WORLD_CUP_MAX_EUROPEANS_PER_GROUP) {
            return false;
          }
          return true;
        });
        if (choices.length === 0) { ok = false; break; }
        const g = choices[Math.floor(rng() * choices.length)];
        groups[g].push(tid);
        open.delete(g);
      }
      if (!ok) break;
    }
    if (ok) break;
  }
  return groups;
}

/** Everything the draw reads. All of it is decided by the season just finished. */
export interface ClubWorldCupSeed {
  lid: number;
  season: number;
  competitions: Competition[];
  teams: StoredTeam[];
  players: Player[];
  cup: CupState | null;
  cupHistory: CupState[];
  americasCup?: CupState | null;
  americasCupHistory?: CupState[];
}

/**
 * Qualify and draw this summer's edition, or null when the world can't field
 * 32 clubs. Pure and rng-free bar its own seeded draw stream.
 */
export function drawClubWorldCup(seed: ClubWorldCupSeed): ClubWorldCup | null {
  const entrants = qualifyClubWorldCup(seed);
  if (!entrants) return null;
  const groups = drawClubWorldCupGroups(
    entrants,
    hashInts(seed.lid, seed.season, CLUB_WORLD_CUP_STREAM, DRAW_SALT),
  );
  const matches: ClubWorldCupMatch[] = [];
  GROUP_ROUNDS.forEach((pairs, md) => {
    groups.forEach((group, g) => {
      for (const [a, b] of pairs) {
        matches.push({
          group: g, round: md, matchday: md, home: group[a], away: group[b],
          played: false, homeGoals: -1, awayGoals: -1, boxScore: null,
        });
      }
    });
  });
  return { season: seed.season, entrants, groups, matches, ties: [], stagesPlayed: 0, championTid: null };
}

/**
 * Draw this summer's edition onto the league if one is due and not yet drawn.
 * A no-op otherwise, returning the same object, so a save with the competition
 * switched off (or in any other summer) passes straight through.
 */
export function ensureClubWorldCupDrawn(league: LeagueStore): LeagueStore {
  if (league.phase !== "offseason" || !clubWorldCupDue(league)) return league;
  if (league.clubWorldCup?.season === league.season) return league;
  const drawn = drawClubWorldCup({
    lid: league.lid,
    season: league.season,
    competitions: league.competitions,
    teams: league.teams,
    players: league.players,
    cup: league.cup,
    cupHistory: league.cupHistory,
    americasCup: league.americasCup,
    americasCupHistory: league.americasCupHistory,
  });
  if (!drawn) return league;
  return { ...league, clubWorldCup: drawn };
}

/* ── Tables and bracket ────────────────────────────────────────────────── */

function seedsOf(cwc: ClubWorldCup): Record<number, number> {
  return Object.fromEntries(cwc.entrants.map((e) => [e.tid, e.seed]));
}

/** One group's table, best first. */
export function cwcGroupTable(cwc: ClubWorldCup, group: number) {
  return groupTable(
    { teams: cwc.groups[group], matches: cwc.matches, groups: cwc.groups },
    cwc.groups[group],
    seedsOf(cwc),
  );
}

/** Knockout ties of one round, in bracket order. */
export function cwcRoundTies(cwc: ClubWorldCup, round: number): CupTie[] {
  return cwc.ties.filter((t) => t.round === round);
}

/** Who plays whom in knockout round `round`, once the round before is complete. */
function pairingsFor(cwc: ClubWorldCup, round: number): [number, number][] {
  if (round === 0) {
    const tables = cwc.groups.map((_, g) => cwcGroupTable(cwc, g));
    return R16_PAIRS.map(([w, r]) => [tables[w][0].tid, tables[r][1].tid]);
  }
  const prev = cwcRoundTies(cwc, round - 1);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < prev.length; i += 2) out.push([prev[i].winner, prev[i + 1].winner]);
  return out;
}

/* ── Playing it ────────────────────────────────────────────────────────── */

/**
 * Match data for the 32 entrants, normalized as ONE pool. Composites are
 * z-normalized within their pool, so measuring each match's two clubs against
 * each other alone would make every game read as even; the whole field is the
 * only baseline that means anything between a Premier League side and an MLS
 * one, the same argument `cupMatchData` makes for the continental cups. The
 * season's form swing applies, as it does to every other match of that season.
 */
function entrantPool(
  cwc: ClubWorldCup,
  teams: StoredTeam[],
  players: Player[],
  lid: number,
): Map<number, TeamMatchData> {
  const field = new Set(cwc.entrants.map((e) => e.tid));
  const poolTeams = teams.filter((t) => field.has(t.tid));
  const data = leagueMatchData({
    teams: poolTeams.map((t) => ({
      tid: t.tid,
      name: t.name,
      roster: t.roster,
      avgOvr: 0,
      academyBase: t.academyBase,
      compId: t.compId,
      starters: t.starters,
      formation: t.formation,
      moreMinutes: t.moreMinutes,
      penaltyTaker: t.penaltyTaker,
      setPieceTaker: t.setPieceTaker,
    })),
    players,
  });
  const out = new Map<number, TeamMatchData>();
  poolTeams.forEach((t, i) => {
    const delta = teamSeasonFormDelta(lid, cwc.season, t.tid);
    const d = data[i];
    out.set(t.tid, delta === 0 ? d : {
      ...d,
      composites: applySeasonForm(d.composites, delta),
      recompute: (onPitch) => applySeasonForm(d.recompute(onPitch), delta),
    });
  });
  return out;
}

/** The stream one match is played on. Per match, so any one game replays on its own. */
function matchRng(lid: number, season: number, stage: number, index: number): () => number {
  return mulberry32(hashInts(lid, season, CLUB_WORLD_CUP_STREAM, stage, index));
}

/**
 * A walkover for a tie with a club that can't be fielded. Unreachable in a real
 * save (every entrant was playing a moment ago) but the bracket must still
 * produce a winner rather than stall.
 */
function walkover(round: number, home: number, away: number, winner: number): CupTie {
  return {
    round, matchday: 0, home, away,
    homeGoals: winner === home ? 3 : 0, awayGoals: winner === away ? 3 : 0,
    wentToExtraTime: false, wentToPens: false, homePens: 0, awayPens: 0, winner, boxScore: null,
  };
}

/**
 * Play the next stage: one group matchday, or one knockout round. Returns the
 * same object when there is nothing left to play.
 *
 * Reads players and teams, writes neither: injuries and cards picked up here
 * stay in the box score, and the only thing that changes is this edition.
 */
export function playClubWorldCupStage(
  cwc: ClubWorldCup,
  teams: StoredTeam[],
  players: Player[],
  lid: number,
): ClubWorldCup {
  if (cwc.stagesPlayed >= CWC_STAGES) return cwc;
  const stage = cwc.stagesPlayed;
  const pool = entrantPool(cwc, teams, players, lid);

  if (stage < CWC_GROUP_MATCHDAYS) {
    let index = 0;
    const matches = cwc.matches.map((m) => {
      if (m.played || m.matchday !== stage) return m;
      const rng = matchRng(lid, cwc.season, stage, index++);
      const hd = pool.get(m.home);
      const ad = pool.get(m.away);
      if (!hd || !ad) {
        return { ...m, played: true, homeGoals: hd ? 3 : 0, awayGoals: hd ? 0 : 3 };
      }
      const result = simMatchDetailed(rng, hd.composites, ad.composites, hd.xi, ad.xi, hd.bench, ad.bench, {
        recompute: { home: hd.recompute, away: ad.recompute },
        neutral: true,
      });
      return { ...m, played: true, homeGoals: result.home, awayGoals: result.away, boxScore: result.boxScore };
    });
    return { ...cwc, matches, stagesPlayed: stage + 1 };
  }

  const round = stage - CWC_GROUP_MATCHDAYS;
  const ties = pairingsFor(cwc, round).map(([home, away], index) => {
    const hd = pool.get(home);
    const ad = pool.get(away);
    if (!hd || !ad) return walkover(round, home, away, hd ? home : away);
    return resolveCupTie(matchRng(lid, cwc.season, stage, index), home, away, hd, ad, round, 0, true);
  });
  const isFinal = round === CWC_KO_ROUNDS - 1;
  return {
    ...cwc,
    ties: [...cwc.ties, ...ties],
    stagesPlayed: stage + 1,
    championTid: isFinal ? ties[0]?.winner ?? null : cwc.championTid,
  };
}

/** Every stage still to play. */
export function playClubWorldCupThrough(
  cwc: ClubWorldCup,
  teams: StoredTeam[],
  players: Player[],
  lid: number,
): ClubWorldCup {
  let out = cwc;
  while (out.stagesPlayed < CWC_STAGES) out = playClubWorldCupStage(out, teams, players, lid);
  return out;
}

/**
 * Play whatever of this summer's edition is left, on the league. Used by
 * `simOffseason` (the advance, jumps, audits) so nothing ever waits on a click.
 */
export function finishClubWorldCup(league: LeagueStore): LeagueStore {
  const drawn = ensureClubWorldCupDrawn(league);
  if (!clubWorldCupPending(drawn.clubWorldCup, drawn.season)) return drawn;
  return {
    ...drawn,
    clubWorldCup: playClubWorldCupThrough(drawn.clubWorldCup, drawn.teams, drawn.players, drawn.lid),
  };
}

/* ── Archive ───────────────────────────────────────────────────────────── */

/**
 * Fold a finished edition's box scores into per-player lines and drop them.
 * Scorelines survive. Names are stamped on, so the record still reads right
 * once a player has retired or been culled.
 */
export function archiveClubWorldCup(cwc: ClubWorldCup, players: Player[]): ClubWorldCup {
  const nameOf = new Map(players.map((p) => [p.pid, p.name]));
  const lines = new Map<number, ClubWorldCupPlayerLine>();
  const fold = (box: CupTie["boxScore"], home: number, away: number): void => {
    if (!box) return;
    for (const [side, tid] of [[box.home, home], [box.away, away]] as const) {
      for (const l of side) {
        const line = lines.get(l.pid) ?? {
          pid: l.pid, tid, name: nameOf.get(l.pid) ?? `Player ${l.pid}`, appearances: 0, goals: 0, assists: 0,
        };
        line.appearances++;
        line.goals += l.goals;
        line.assists += l.assists;
        lines.set(l.pid, line);
      }
    }
  };
  for (const m of cwc.matches) fold(m.boxScore, m.home, m.away);
  for (const t of cwc.ties) fold(t.boxScore, t.home, t.away);
  return {
    ...cwc,
    matches: cwc.matches.map((m) => (m.boxScore ? { ...m, boxScore: null } : m)),
    ties: cwc.ties.map((t) => (t.boxScore ? { ...t, boxScore: null } : t)),
    statLines: [...lines.values()].sort((a, b) => b.goals - a.goals || b.assists - a.assists || a.pid - b.pid),
  };
}

/** Per-player lines for an edition, live or archived. */
export function cwcStatLines(cwc: ClubWorldCup, players: Player[]): ClubWorldCupPlayerLine[] {
  return cwc.statLines ?? archiveClubWorldCup(cwc, players).statLines ?? [];
}
