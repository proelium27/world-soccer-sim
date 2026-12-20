import { hashInts } from "../../engine/rng.js";
import {
  SUMMER_WINDOW_CLOSE_MATCHDAY,
  TRANSFER_DEADLINE_MATCHDAY,
  WINTER_WINDOW_OPEN_MATCHDAY,
} from "../calendar.js";
import type { TransferWindowKind } from "../transfers/window.js";
import { nextMatchday } from "../transfers/window.js";
import type { LeagueStore } from "../leagueState.js";

/**
 * In-season AI↔AI market rounds.
 *
 * While the winter window is open (WINTER_WINDOW_OPEN_MATCHDAY to
 * TRANSFER_DEADLINE_MATCHDAY) the AI market runs once per matchday, before that
 * matchday's games, over a slice of the world's selling clubs. Every AI club is
 * a seller in exactly one round of each window, so the whole window costs about
 * one full market run (one run is ~9s on the 883-club world), and the window's
 * business lands over its matchdays instead of all at once.
 *
 * Deadline day carries a double share of sellers (ROUND_WEIGHT_DEADLINE), which
 * is where the late flurry comes from. The offseason summer market is separate
 * and unchanged: it still runs once, over every seller, inside simOffseason.
 *
 * There are no AI rounds in the summer window's in-season days (MD1 to
 * SUMMER_WINDOW_CLOSE_MATCHDAY). They were tried and dropped: a second summer
 * market straight after the offseason one moved enough stars to flip the
 * US→Greece rung of the country ladder (weakLeaguesAudit, 4 seeds pooled:
 * -1.35 against -0.13 on the merge base). The user can still deal on those
 * days, and `marketRoundDays("summer")` still defines that window's deadline
 * day for labelling their deals.
 */

/** The windows whose in-season days carry AI market rounds. */
export const AI_ROUND_WINDOWS: readonly TransferWindowKind[] = ["winter"];

/** Weight of an ordinary round day in the seller partition. */
export const ROUND_WEIGHT = 1;
/** Weight of the window's last day (deadline day): a third of a winter window's sellers. */
export const ROUND_WEIGHT_DEADLINE = 2;

/** Seed tag for the in-season market's streams (the winter market has always used 8). */
const MARKET_SEED_TAG = 8;
/** Separate tag for the seller partition, so it never correlates with a jitter stream. */
const PARTITION_SEED_TAG = 81;

/** The matchdays on which an in-season round of this window runs, in order. */
export function marketRoundDays(window: TransferWindowKind): number[] {
  const [first, last] = window === "summer"
    ? [1, SUMMER_WINDOW_CLOSE_MATCHDAY]
    : [WINTER_WINDOW_OPEN_MATCHDAY, TRANSFER_DEADLINE_MATCHDAY];
  const days: number[] = [];
  for (let md = first; md <= last; md++) days.push(md);
  return days;
}

/** The in-season window whose AI round runs on a matchday, or null if none runs that day. */
export function roundWindowOn(matchday: number): TransferWindowKind | null {
  if (matchday >= WINTER_WINDOW_OPEN_MATCHDAY && matchday <= TRANSFER_DEADLINE_MATCHDAY) {
    return "winter";
  }
  return null;
}

/**
 * The round day on which a club sells this window. Deterministic in
 * (lid, season, window, tid) and drawn from its own hash, so it takes nothing
 * from any shared stream.
 */
export function sellerRoundDay(
  lid: number, season: number, window: TransferWindowKind, tid: number,
): number {
  const days = marketRoundDays(window);
  const weights = days.map((_, i) => (i === days.length - 1 ? ROUND_WEIGHT_DEADLINE : ROUND_WEIGHT));
  const total = weights.reduce((a, b) => a + b, 0);
  let slot = hashInts(lid, season, PARTITION_SEED_TAG, window === "summer" ? 0 : 1, tid) % total;
  for (let i = 0; i < days.length; i++) {
    if (slot < weights[i]) return days[i];
    slot -= weights[i];
  }
  return days[days.length - 1];
}

/**
 * The jitter seed for a window's in-season market, the same for every round of
 * it (the single winter market's seed). Every round re-plans the whole window
 * from the window-open rosters (transferMarket.ts), so every round has to see
 * the same draws or the rounds would disagree about the plan.
 */
export function windowMarketSeed(lid: number, season: number): number {
  return hashInts(lid, season, MARKET_SEED_TAG);
}

/**
 * Which rounds are due when a sim reaches `matchday`: every round day up to and
 * including it that hasn't run yet this season, in order, from
 *   - the window `matchday` is in, and
 *   - a window that has already started (the marker is inside or past its
 *     first day) but whose later days were skipped.
 * Catch-up rather than "this matchday only", so a matchday on which no game is
 * scheduled anywhere can never skip its round. The second case is what keeps
 * deadline day when it has no fixtures: a world of 10-club divisions plays
 * matchdays 21 and 23 but not 22, so the sim jumps straight past the window.
 *
 * A window the sim never entered at all is not caught up afterwards: that only
 * happens to a save that was loaded partway through a season, and running a
 * closed window's market then would log business on days long gone.
 *
 * `lastRun` is the persisted marker of the last round run (LeagueStore
 * `aiMarketLastRound`); a marker from another season counts as none.
 */
export function dueRoundDays(
  matchday: number,
  season: number,
  lastRun: { season: number; matchday: number } | null,
): number[] {
  const current = roundWindowOn(matchday);
  const after = lastRun && lastRun.season === season ? lastRun.matchday : 0;
  const due: number[] = [];
  for (const window of AI_ROUND_WINDOWS) {
    const days = marketRoundDays(window);
    if (window !== current && after < days[0]) continue;
    for (const d of days) if (d <= matchday && d > after) due.push(d);
  }
  return due;
}

/** True for a deal done in a window's last in-season round (deadline day). */
export function isDeadlineDayDeal(t: { window: TransferWindowKind; matchday?: number }): boolean {
  if (t.matchday === undefined) return false;
  const days = marketRoundDays(t.window);
  return t.matchday === days[days.length - 1];
}

/**
 * The matchday stamp for a deal the user does right now: `{ matchday }` during
 * the season (the next matchday to be played, the same day an AI round on it
 * runs before), nothing in the offseason. Spread into a CompletedTransfer so
 * the user's in-season deals sort on the same clock as the AI's rounds.
 */
export function dealMatchday(
  league: Pick<LeagueStore, "phase" | "schedule">,
): { matchday?: number } {
  if (league.phase !== "regular") return {};
  const md = nextMatchday(league);
  return md === null ? {} : { matchday: md };
}
