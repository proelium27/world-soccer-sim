import type { LeagueStore } from "../leagueState.js";
import { SEASON_MATCHDAYS } from "../calendar.js";
import { nextMatchday } from "../transfers/window.js";

/**
 * The share of the season's wages still to be paid when a player changes clubs
 * now: the matchdays not yet played over the whole calendar grid.
 *
 * Every club pays its squad's full season wages up front at season start
 * (offseason.ts, step 6.5). A player who moves after that has already been paid
 * for by whoever held him then, so the one rule for a mid-season move is that
 * **each club pays for the matchdays he spends with it**: the buyer pays this
 * share of his salary and the seller is refunded the same amount, so the
 * season is paid for exactly once. The refund goes through the seller's budget
 * ceiling (clampBudget) like the fee does, so a club already at its ceiling
 * loses it, the same as it loses any fee that would take it over.
 *
 * Before 2026-12 the buyer paid the full season salary again and the seller got
 * nothing back, so a winter move charged the wage roughly one and a half times.
 * That was a money sink rather than the "dodge" the old open decision described.
 *
 * Read off the shared matchday grid, not a competition's game count: every
 * division spreads its rounds across the same SEASON_MATCHDAYS grid (see
 * MAX_DIVISION_TEAMS), so the share is the same for every club in the world.
 *
 * Zero in the offseason, because the upcoming season-start charge lands on
 * whoever holds him then, and zero once the season is fully played.
 */
export function remainingSeasonShare(
  league: Pick<LeagueStore, "phase" | "schedule">,
): number {
  if (league.phase !== "regular") return 0;
  const md = nextMatchday(league);
  return md === null ? 0 : seasonShareFrom(md);
}

/** The season share still to play when `matchday` is the next one to be played. */
export function seasonShareFrom(matchday: number): number {
  const remaining = SEASON_MATCHDAYS - matchday + 1;
  return Math.min(1, Math.max(0, remaining / SEASON_MATCHDAYS));
}

/** One player's wage for the rest of the season, at a given remaining share. */
export function midSeasonWage(salary: number, share: number): number {
  return Math.round(salary * share);
}
