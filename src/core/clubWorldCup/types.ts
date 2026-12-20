import type { ContinentalRegion } from "../constants.js";
import type { CupTie, LeaguePhaseMatch } from "../cup/types.js";

/**
 * Why a club is in the Club World Cup. Stored on the entrant rather than
 * re-derived, because the answer depends on four seasons of cup history and a
 * ranking that moves every year; by the time anything renders it, the inputs
 * have moved on.
 *
 *  - **continental-winner**: won its region's top competition (the Continental
 *    Cup in Europe, the Americas Cup in the Americas) in one of the cycle's
 *    four seasons. Always qualifies, cap or no cap.
 *  - **ranking**: the club ranking, points earned in that same competition
 *    over the same four seasons.
 *  - **squad-strength**: the fallback once the ranking runs dry (an early save,
 *    or a region whose competition never ran): the strongest remaining squads
 *    in the region's top flights.
 */
export type ClubWorldCupRoute = "continental-winner" | "ranking" | "squad-strength";

export interface ClubWorldCupEntrant {
  tid: number;
  country: string;
  region: ContinentalRegion;
  route: ClubWorldCupRoute;
  /** continental-winner only: the season(s) it won, oldest first. */
  wonSeasons?: number[];
  /** Club-ranking points over the cycle (0 for a club with none). */
  points: number;
  /** Squad strength at the draw (mean OVR of its best players); what the pots are drawn on. */
  strength: number;
  /** 1-based seed, strongest first. The pot is `ceil(seed / 8)`; also the last tiebreak in a group table. */
  seed: number;
}

/** A group game. `round` and `matchday` are both the group matchday (0-2). */
export interface ClubWorldCupMatch extends LeaguePhaseMatch {
  group: number;
}

/** One player's Club World Cup line, kept once box scores are dropped at the archive. */
export interface ClubWorldCupPlayerLine {
  pid: number;
  tid: number;
  /** Name at the time, so the record reads right even after the player is gone. */
  name: string;
  appearances: number;
  goals: number;
  assists: number;
}

/**
 * One edition of the Club World Cup.
 *
 * Eight groups of four play a single round robin over three matchdays; the top
 * two go to a Round of 16 and it is one-leg knockouts from there. Every game is
 * at a neutral venue. Played in seven stages (`CWC_STAGES`) in the summer break
 * after a `season % 4 == 3` season, and filed under that season.
 *
 * Live (`LeagueStore.clubWorldCup`) while its summer is being played, with box
 * scores; archived into `LeagueStore.clubWorldCupHistory` at the advance, when
 * the box scores are folded into `statLines` and dropped.
 */
export interface ClubWorldCup {
  /** The season whose summer hosted it, i.e. the season that just ended. */
  season: number;
  /** Seed order, strongest first. */
  entrants: ClubWorldCupEntrant[];
  /** Eight groups of four, each in pot order. Group 0 is Group A. */
  groups: number[][];
  /** The 48 group games. */
  matches: ClubWorldCupMatch[];
  /**
   * Knockout ties, in bracket order within a round (ties 2i and 2i+1 feed tie i
   * of the next round). Round 0 is the Round of 16, 3 the final.
   */
  ties: CupTie[];
  /** How many of the seven stages have been played. 7 means it is over. */
  stagesPlayed: number;
  championTid: number | null;
  /** Archived editions only: per-player lines folded from the box scores. */
  statLines?: ClubWorldCupPlayerLine[];
}
