/**
 * Record results for the Manager History page: your biggest wins, heaviest
 * defeats and longest runs.
 *
 * League matches only. `played` is cleared at every rollover and nothing else
 * keeps a past season's individual results, so a season's results are
 * summarised by the board's review (`reviewSeason`, which already reads every
 * match) onto that season's `ManagerSeasonLog`. That makes them available from
 * the first season a save finishes after this shipped; the season being played
 * now is read live. A few dozen bytes a season.
 *
 * Pure and rng-free.
 */
import type { MatchScore } from "../standings.js";

/** How many wins and defeats each season keeps. */
export const RESULTS_KEPT_PER_SEASON = 3;

/** One match from your club's side. */
export interface ResultRef {
  opponent: number;
  home: boolean;
  /** Your goals. */
  gf: number;
  /** Theirs. */
  ga: number;
}

/** One season of your club's league results, boiled down. */
export interface SeasonResults {
  played: number;
  /** Biggest wins, best first (margin, then goals scored). */
  wins: ResultRef[];
  /** Heaviest defeats, worst first (margin, then goals conceded). */
  defeats: ResultRef[];
  longestUnbeaten: number;
  longestLosing: number;
  /**
   * The runs the season opened and closed on, so a run that spans a rollover
   * can be stitched back together. A season you never lost in opens and
   * closes on the same run, its whole length.
   */
  openingUnbeaten: number;
  closingUnbeaten: number;
  openingLosing: number;
  closingLosing: number;
}

const byWin = (a: ResultRef, b: ResultRef) => (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf;
const byDefeat = (a: ResultRef, b: ResultRef) => (b.ga - b.gf) - (a.ga - a.gf) || b.ga - a.ga;

/** Summarise one club's results, in the order they were played. */
export function summarizeResults(played: readonly MatchScore[], tid: number): SeasonResults {
  const mine: ResultRef[] = [];
  for (const m of played) {
    if (m.home === tid) mine.push({ opponent: m.away, home: true, gf: m.homeGoals, ga: m.awayGoals });
    else if (m.away === tid) mine.push({ opponent: m.home, home: false, gf: m.awayGoals, ga: m.homeGoals });
  }

  const runs = (counts: (r: ResultRef) => boolean) => {
    let longest = 0;
    let current = 0;
    let opening = 0;
    let openingDone = false;
    for (const r of mine) {
      if (counts(r)) {
        current++;
        if (current > longest) longest = current;
      } else {
        current = 0;
        openingDone = true;
      }
      if (!openingDone) opening = current;
    }
    return { longest, opening, closing: current };
  };
  const unbeaten = runs((r) => r.gf >= r.ga);
  const losing = runs((r) => r.gf < r.ga);

  return {
    played: mine.length,
    wins: mine.filter((r) => r.gf > r.ga).sort(byWin).slice(0, RESULTS_KEPT_PER_SEASON),
    defeats: mine.filter((r) => r.gf < r.ga).sort(byDefeat).slice(0, RESULTS_KEPT_PER_SEASON),
    longestUnbeaten: unbeaten.longest,
    longestLosing: losing.longest,
    openingUnbeaten: unbeaten.opening,
    closingUnbeaten: unbeaten.closing,
    openingLosing: losing.opening,
    closingLosing: losing.closing,
  };
}

/** A result with the season and club it belongs to. */
export interface CareerResult extends ResultRef {
  season: number;
  tid: number;
}

/** A run of league games, possibly across several seasons at one club. */
export interface CareerRun {
  length: number;
  tid: number;
  fromSeason: number;
  toSeason: number;
}

/** One season's results, tagged with where and when. */
export interface TaggedSeasonResults {
  season: number;
  tid: number;
  results: SeasonResults;
}

/**
 * The longest run, stitching consecutive seasons at the same club together.
 * `seasons` must be oldest first. A gap (a season with no summary, a different
 * club, a season skipped) breaks the run, since nothing says it carried on.
 */
function longestRun(
  seasons: readonly TaggedSeasonResults[],
  pick: (r: SeasonResults) => { longest: number; opening: number; closing: number },
): CareerRun | null {
  const found: { best: CareerRun | null } = { best: null };
  let carry: CareerRun | null = null;
  let prev: TaggedSeasonResults | null = null;
  const consider = (run: CareerRun) => {
    if (run.length > 0 && (found.best === null || run.length > found.best.length)) found.best = run;
  };
  for (const s of seasons) {
    const { longest, opening, closing } = pick(s.results);
    const continues = prev !== null && prev.tid === s.tid && prev.season + 1 === s.season;
    const inbound = (continues ? carry : null) as CareerRun | null;
    consider({ length: longest, tid: s.tid, fromSeason: s.season, toSeason: s.season });
    if (inbound) consider({ ...inbound, length: inbound.length + opening, toSeason: s.season });
    // What runs on into next season: the whole season stacked on the carry if
    // the run never broke, otherwise just the closing stretch.
    const whole = opening === s.results.played && s.results.played > 0;
    carry = whole && inbound
      ? { ...inbound, length: inbound.length + s.results.played, toSeason: s.season }
      : closing > 0
        ? { length: closing, tid: s.tid, fromSeason: s.season, toSeason: s.season }
        : null;
    prev = s;
  }
  return found.best;
}

export interface CareerRecords {
  /** Biggest wins, best first. */
  wins: CareerResult[];
  /** Heaviest defeats, worst first. */
  defeats: CareerResult[];
  longestUnbeaten: CareerRun | null;
  longestLosing: CareerRun | null;
  /** The first season these were kept for, or null if none yet. */
  firstSeason: number | null;
}

/** Your record results across every summarised season (oldest first in). */
export function careerRecords(seasons: readonly TaggedSeasonResults[], limit = 5): CareerRecords {
  const tag = (s: TaggedSeasonResults) => (r: ResultRef): CareerResult => ({ ...r, season: s.season, tid: s.tid });
  return {
    wins: seasons.flatMap((s) => s.results.wins.map(tag(s))).sort(byWin).slice(0, limit),
    defeats: seasons.flatMap((s) => s.results.defeats.map(tag(s))).sort(byDefeat).slice(0, limit),
    longestUnbeaten: longestRun(seasons, (r) => ({
      longest: r.longestUnbeaten, opening: r.openingUnbeaten, closing: r.closingUnbeaten,
    })),
    longestLosing: longestRun(seasons, (r) => ({
      longest: r.longestLosing, opening: r.openingLosing, closing: r.closingLosing,
    })),
    firstSeason: seasons.length > 0 ? Math.min(...seasons.map((s) => s.season)) : null,
  };
}
