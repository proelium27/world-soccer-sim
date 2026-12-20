import type { PlayedMatch } from "../standings.js";
import type { Player } from "../players/types.js";
import type { StoredTeam } from "./clubs.js";
import { teamRatingFromXI } from "./teamRating.js";
import { resolveXI } from "../lineup/resolveXI.js";
import { teamSlots } from "../lineup/formations.js";
import { engineStrengthByTid } from "./engineStrength.js";
import {
  POWER_EXPECTED_POINTS_SLOPE,
  POWER_GD_WEIGHT,
  POWER_GD_CAP,
  POWER_PERFORMANCE_WEIGHT,
} from "../constants.js";

export interface TeamFormStats {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  /** OVR-scale bonus/penalty from current-season form; 0 for a team with no matches played yet. */
  performanceBonus: number;
}

/** Points a team "should" earn against a given opponent, purely from the strength gap — see POWER_* in constants.ts. */
function expectedPoints(ownOvr: number, oppOvr: number): number {
  const raw = 1.5 + POWER_EXPECTED_POINTS_SLOPE * (ownOvr - oppOvr);
  return Math.min(3, Math.max(0, raw));
}

/**
 * A team's record and current-season form bonus, from every match in
 * `matches` that involves `tid` (no pre-filtering required — matches
 * against teams outside the caller's interest are simply skipped). See
 * the POWER_* constants block in constants.ts for the formula.
 */
export function computeTeamForm(
  tid: number,
  ownStrength: number,
  matches: PlayedMatch[],
  strengthByTid: Map<number, number>,
): TeamFormStats {
  let played = 0;
  let won = 0;
  let drawn = 0;
  let lost = 0;
  let gf = 0;
  let ga = 0;
  let performanceTotal = 0;

  for (const m of matches) {
    let oppTid: number;
    let ownGoals: number;
    let oppGoals: number;
    if (m.home === tid) {
      oppTid = m.away;
      ownGoals = m.homeGoals;
      oppGoals = m.awayGoals;
    } else if (m.away === tid) {
      oppTid = m.home;
      ownGoals = m.awayGoals;
      oppGoals = m.homeGoals;
    } else {
      continue;
    }

    played++;
    gf += ownGoals;
    ga += oppGoals;
    if (ownGoals > oppGoals) won++;
    else if (ownGoals === oppGoals) drawn++;
    else lost++;

    const oppStrength = strengthByTid.get(oppTid) ?? ownStrength;
    const actualPoints = ownGoals > oppGoals ? 3 : ownGoals === oppGoals ? 1 : 0;
    const cappedGd = Math.min(POWER_GD_CAP, Math.max(-POWER_GD_CAP, ownGoals - oppGoals));
    performanceTotal += (actualPoints - expectedPoints(ownStrength, oppStrength)) + POWER_GD_WEIGHT * cappedGd;
  }

  return {
    played, won, drawn, lost, gf, ga, gd: gf - ga,
    performanceBonus: played > 0 ? (performanceTotal / played) * POWER_PERFORMANCE_WEIGHT : 0,
  };
}

/** One club's line in a power-rankings snapshot (rank = index in the sorted rows). */
export interface PowerRankingRow {
  tid: number;
  /** The club's competition at snapshot time — a later promotion/relegation shouldn't relabel history. */
  compId: number;
  /** Listed squad OVR (computeTeamRating): XI plus a depth-weighted bench. Shown, not ranked on. */
  ovr: number;
  pot: number;
  /**
   * Engine strength (engineStrength.ts, on the OVR scale) plus the form bonus.
   * The rows are sorted on this. Snapshots taken before 2026-12 hold squad OVR
   * plus form here instead; they are history and are not recomputed.
   */
  powerScore: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gd: number;
  performanceBonus: number;
}

/** The whole world's power rankings as they stood after a given matchday. */
export interface PowerRankingSnapshot {
  season: number;
  /** The league matchday just completed when this snapshot was taken. */
  matchday: number;
  /** Every club, sorted by powerScore descending. */
  rows: PowerRankingRow[];
}

/**
 * Rank every club by engine strength + form, exactly as the Power Rankings page
 * displays it. Used both for the page's live "Current" view and for the
 * persisted mid-season snapshots simThrough appends to
 * LeagueStore.powerRankingHistory (past rankings can't be recomputed later —
 * rosters change mid-season and `played` is wiped each offseason).
 */
export function computePowerRankingSnapshot(
  teams: StoredTeam[],
  players: Player[],
  played: PlayedMatch[],
  season: number,
  matchday: number,
): PowerRankingSnapshot {
  const playerByPid = new Map(players.map((p) => [p.pid, p]));
  const xiByTid = new Map<number, Player[]>();
  const withRatings = teams.map((team) => {
    const roster = team.roster
      .map((pid) => playerByPid.get(pid))
      .filter((p): p is Player => p !== undefined);
    if (roster.length === 0) return { team, rating: { ovr: 0, pot: 0 } };
    const xi = resolveXI(roster, teamSlots(team), team.starters);
    xiByTid.set(team.tid, xi);
    return { team, rating: teamRatingFromXI(roster, xi) };
  });
  const ovrByTid = new Map(withRatings.map(({ team, rating }) => [team.tid, rating.ovr]));
  // Rank on what the match engine plays (the composites of the XI that would
  // take the field today), not on listed OVR: the two drift apart as injuries,
  // bans and out-of-position players pile up, and over a long save as leagues
  // flatten (docs/ledger/match-stats-awards.md, "Power Rankings rank on engine strength").
  const strengthByTid = engineStrengthByTid(teams, playerByPid, ovrByTid, xiByTid);

  // Each club's matches, gathered in one pass rather than a scan of the whole
  // season per club (883 clubs × ~10k matches by the season's end).
  const matchesByTid = new Map<number, PlayedMatch[]>();
  for (const m of played) {
    for (const tid of [m.home, m.away]) {
      const list = matchesByTid.get(tid);
      if (list) list.push(m);
      else matchesByTid.set(tid, [m]);
    }
  }

  const rows = withRatings
    .map(({ team, rating }): PowerRankingRow => {
      const strength = strengthByTid.get(team.tid) ?? rating.ovr;
      const form = computeTeamForm(team.tid, strength, matchesByTid.get(team.tid) ?? [], strengthByTid);
      return {
        tid: team.tid,
        compId: team.compId,
        ovr: rating.ovr,
        pot: rating.pot,
        powerScore: strength + form.performanceBonus,
        played: form.played,
        won: form.won,
        drawn: form.drawn,
        lost: form.lost,
        gd: form.gd,
        performanceBonus: form.performanceBonus,
      };
    })
    .sort((a, b) => b.powerScore - a.powerScore);

  return { season, matchday, rows };
}
