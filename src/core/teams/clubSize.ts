/**
 * Club size: how big a club is in its own country, as a few real clubs simply
 * are. Hidden, slow-moving, and rng-free.
 *
 * Four classes. A country's clubs are ranked by reputation across ALL of its
 * divisions, and the top CLUB_SIZE_COUNTS.giant are giants, the next
 * CLUB_SIZE_COUNTS.big are big, the next CLUB_SIZE_COUNTS.mid are mid, and the
 * rest are small. That ranking is only where a club's size is *heading*: the
 * stored size moves one class at a time, and only after the ranking has
 * disagreed with it for CLUB_SIZE_DRIFT_SEASONS offseasons in a row, so a club
 * rises or falls over a decade of results rather than on one season.
 *
 * Why ranked within the country, unlike stature (which must never be): a size
 * is about who dominates a league, and a Serbian giant should dominate Serbia
 * the way an English giant dominates England. Everything a size pays out is
 * scaled by the club's own league (financeScale) or measured against its own
 * league (the squad target), so a giant in a weak league is a big fish in a
 * small pond, never a world power.
 *
 * What a size does (each reads `sizeOf`):
 *  - income: CLUB_SIZE_INCOME × the league's finance scale, every season
 *    (finance/budget.ts, `seasonRevenue`).
 *  - the squad level the AI defends: CLUB_SIZE_TARGET_OFFSET above its
 *    competition's mean squad strength (ai/clubContext.ts, `sizeGap`), which
 *    makes a club below it value upgrades more (ai/evaluate.ts).
 *  - how hard its players are to prise away (CLUB_SIZE_KEEP_PREMIUM).
 *  - how well its players develop (CLUB_SIZE_DEVELOPMENT, players/progression.ts).
 * The user's club has a size like any other and takes its income; the AI-only
 * parts never act for the user (the AI market skips the user's club).
 *
 * See docs/realism-audit.md for the measurements that motivated it.
 */
import type { Competition } from "../competitions.js";
import type { StoredTeam } from "./clubs.js";
import { teamReputation } from "./reputation.js";
import {
  CLUB_SIZE_COUNTS, CLUB_SIZE_DEVELOPMENT, CLUB_SIZE_DRIFT_SEASONS, CLUB_SIZE_INCOME, CLUB_SIZE_KEEP_PREMIUM, CLUB_SIZE_TARGET_OFFSET,
} from "../constants.js";

export const CLUB_SIZES = ["small", "mid", "big", "giant"] as const;
export type ClubSize = (typeof CLUB_SIZES)[number];

/** A club's size; a club without one (never seeded) reads as mid. */
export function sizeOf(t: Pick<StoredTeam, "size">): ClubSize {
  return t.size ?? "mid";
}

export function sizeIncome(size: ClubSize): number {
  return CLUB_SIZE_INCOME[size];
}

export function sizeTargetOffset(size: ClubSize): number {
  return CLUB_SIZE_TARGET_OFFSET[size];
}

export function sizeKeepPremium(size: ClubSize): number {
  return CLUB_SIZE_KEEP_PREMIUM[size];
}

/**
 * The development edge a club of this size gives its players for a season
 * (CLUB_SIZE_DEVELOPMENT), or undefined for none. A club without a size gets
 * none, which keeps any caller that never seeded sizes bit-identical.
 */
export function developmentEdge(size: ClubSize | undefined): { growth: number; decline: number } | undefined {
  if (size === undefined) return undefined;
  const e = CLUB_SIZE_DEVELOPMENT[size];
  return e.growth === 1 && e.decline === 1 ? undefined : e;
}

/**
 * The size each club's reputation points at: its rank among every club of its
 * country (all divisions), highest reputation first, ties by tid so the
 * answer never depends on array order. Clubs whose competition is unknown are
 * left out.
 */
export function indicatedSizes(
  teams: readonly Pick<StoredTeam, "tid" | "compId" | "reputation" | "hype">[],
  competitions: readonly Competition[],
): Map<number, ClubSize> {
  const countryOf = new Map(competitions.map((c) => [c.id, c.country]));
  const byCountry = new Map<string, (typeof teams)[number][]>();
  for (const t of teams) {
    const country = countryOf.get(t.compId);
    if (country === undefined) continue;
    if (!byCountry.has(country)) byCountry.set(country, []);
    byCountry.get(country)!.push(t);
  }
  const out = new Map<number, ClubSize>();
  const giantEnd = CLUB_SIZE_COUNTS.giant;
  const bigEnd = giantEnd + CLUB_SIZE_COUNTS.big;
  const midEnd = bigEnd + CLUB_SIZE_COUNTS.mid;
  for (const group of byCountry.values()) {
    const ranked = [...group].sort((a, b) => (teamReputation(b) - teamReputation(a)) || a.tid - b.tid);
    ranked.forEach((t, i) => {
      out.set(t.tid, i < giantEnd ? "giant" : i < bigEnd ? "big" : i < midEnd ? "mid" : "small");
    });
  }
  return out;
}

/**
 * Give every club without a size the one its reputation points at. Clubs that
 * have one keep it (pass `force` to re-seed everyone). Run after reputations
 * are seeded: at world creation, roster import, migration, and for clubs a
 * world restructure creates.
 */
export function seedClubSizes(
  teams: StoredTeam[],
  competitions: readonly Competition[],
  force = false,
): StoredTeam[] {
  if (!force && teams.every((t) => t.size !== undefined)) return teams;
  const indicated = indicatedSizes(teams, competitions);
  return teams.map((t) => {
    if (!force && t.size !== undefined) return t;
    const size = indicated.get(t.tid);
    return size === undefined ? t : { ...t, size, sizeDrift: 0 };
  });
}

/**
 * One offseason of drift, run right after reputations step. A club whose
 * reputation rank points above its size gains a season of upward pressure (and
 * loses any downward), and vice versa; agreement resets the count. At
 * CLUB_SIZE_DRIFT_SEASONS the size moves ONE class toward where it points.
 * Unchanged clubs pass through by reference.
 */
export function driftClubSizes(
  teams: StoredTeam[],
  competitions: readonly Competition[],
): StoredTeam[] {
  const indicated = indicatedSizes(teams, competitions);
  return teams.map((t) => {
    const target = indicated.get(t.tid);
    if (target === undefined || t.size === undefined) return t;
    const now = CLUB_SIZES.indexOf(t.size);
    const want = CLUB_SIZES.indexOf(target);
    const prev = t.sizeDrift ?? 0;
    const drift = want > now ? Math.max(0, prev) + 1 : want < now ? Math.min(0, prev) - 1 : 0;
    if (Math.abs(drift) >= CLUB_SIZE_DRIFT_SEASONS) {
      return { ...t, size: CLUB_SIZES[now + Math.sign(drift)], sizeDrift: 0 };
    }
    return drift === prev ? t : { ...t, sizeDrift: drift };
  });
}
