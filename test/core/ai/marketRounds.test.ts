import { describe, it, expect } from "vitest";
import {
  marketRoundDays, roundWindowOn, sellerRoundDay, dueRoundDays, isDeadlineDayDeal,
  ROUND_WEIGHT, ROUND_WEIGHT_DEADLINE,
} from "../../../src/core/ai/marketRounds.js";
import { remainingSeasonShare, seasonShareFrom, midSeasonWage } from "../../../src/core/finance/midSeasonWages.js";
import {
  SUMMER_WINDOW_CLOSE_MATCHDAY, TRANSFER_DEADLINE_MATCHDAY, WINTER_WINDOW_OPEN_MATCHDAY,
  SEASON_MATCHDAYS,
} from "../../../src/core/calendar.js";

describe("market round schedule", () => {
  it("runs a round on every in-season matchday a window is open, and no other", () => {
    expect(marketRoundDays("summer")).toEqual([1, 2, 3, 4]);
    expect(marketRoundDays("winter")).toEqual([18, 19, 20, 21, 22]);
    expect(marketRoundDays("summer").at(-1)).toBe(SUMMER_WINDOW_CLOSE_MATCHDAY);
    expect(marketRoundDays("winter")[0]).toBe(WINTER_WINDOW_OPEN_MATCHDAY);
    expect(marketRoundDays("winter").at(-1)).toBe(TRANSFER_DEADLINE_MATCHDAY);
    for (let md = 1; md <= SEASON_MATCHDAYS; md++) {
      const expected = md >= 18 && md <= 22 ? "winter" : null;
      expect(roundWindowOn(md)).toBe(expected);
    }
  });

  it("puts every club in exactly one round per window, with deadline day carrying the double share", () => {
    for (const window of ["summer", "winter"] as const) {
      const days = marketRoundDays(window);
      const counts = new Map<number, number>();
      const N = 6000;
      for (let tid = 0; tid < N; tid++) {
        const d = sellerRoundDay(1, 2030, window, tid);
        expect(days).toContain(d);
        // Deterministic.
        expect(sellerRoundDay(1, 2030, window, tid)).toBe(d);
        counts.set(d, (counts.get(d) ?? 0) + 1);
      }
      const total = (days.length - 1) * ROUND_WEIGHT + ROUND_WEIGHT_DEADLINE;
      for (const d of days) {
        const weight = d === days.at(-1) ? ROUND_WEIGHT_DEADLINE : ROUND_WEIGHT;
        expect((counts.get(d) ?? 0) / N).toBeCloseTo(weight / total, 1);
      }
    }
  });

  it("reshuffles which day a club sells on from season to season", () => {
    let moved = 0;
    for (let tid = 0; tid < 200; tid++) {
      if (sellerRoundDay(1, 2030, "winter", tid) !== sellerRoundDay(1, 2031, "winter", tid)) moved++;
    }
    expect(moved).toBeGreaterThan(100);
  });

  it("dueRoundDays runs each round once, catching up any skipped day", () => {
    expect(dueRoundDays(10, 2030, null)).toEqual([]);
    expect(dueRoundDays(18, 2030, null)).toEqual([18]);
    expect(dueRoundDays(18, 2030, { season: 2030, matchday: 18 })).toEqual([]);
    expect(dueRoundDays(19, 2030, { season: 2030, matchday: 18 })).toEqual([19]);
    // A matchday with no games anywhere must not drop its round.
    expect(dueRoundDays(21, 2030, { season: 2030, matchday: 18 })).toEqual([19, 20, 21]);
    // Entering the winter window having never run one this season.
    expect(dueRoundDays(20, 2030, { season: 2030, matchday: 4 })).toEqual([18, 19, 20]);
    // A marker left over from last season counts as none.
    expect(dueRoundDays(19, 2030, { season: 2029, matchday: 22 })).toEqual([18, 19]);
    // No AI rounds in the summer window's in-season days.
    expect(dueRoundDays(2, 2030, { season: 2029, matchday: 22 })).toEqual([]);
    expect(dueRoundDays(4, 2030, null)).toEqual([]);
    // An old save whose single winter market already ran is migrated to the
    // deadline marker, so nothing re-runs.
    expect(dueRoundDays(22, 2030, { season: 2030, matchday: 22 })).toEqual([]);
    // Deadline day with no fixtures anywhere: the sim goes 21 -> 23, out of the
    // window, and the round still runs.
    expect(dueRoundDays(23, 2030, { season: 2030, matchday: 21 })).toEqual([22]);
    expect(dueRoundDays(30, 2030, { season: 2030, matchday: 22 })).toEqual([]);
    // A window the sim never entered (a save loaded mid-season) isn't replayed.
    expect(dueRoundDays(10, 2030, null)).toEqual([]);
    expect(dueRoundDays(25, 2030, { season: 2030, matchday: 4 })).toEqual([]);
  });

  it("tags only a window's last in-season round as deadline day", () => {
    expect(isDeadlineDayDeal({ window: "winter", matchday: 22 })).toBe(true);
    expect(isDeadlineDayDeal({ window: "winter", matchday: 21 })).toBe(false);
    expect(isDeadlineDayDeal({ window: "summer", matchday: 4 })).toBe(true);
    expect(isDeadlineDayDeal({ window: "winter" })).toBe(false);
  });
});

describe("mid-season wage share", () => {
  it("is the matchdays still to play over the whole grid", () => {
    expect(seasonShareFrom(1)).toBe(1);
    expect(seasonShareFrom(18)).toBeCloseTo(21 / 38);
    expect(seasonShareFrom(22)).toBeCloseTo(17 / 38);
    expect(seasonShareFrom(SEASON_MATCHDAYS + 1)).toBe(0);
    expect(midSeasonWage(3_800_000, seasonShareFrom(18))).toBe(2_100_000);
  });

  it("is zero in the offseason and once the season is fully played", () => {
    expect(remainingSeasonShare({ phase: "offseason", schedule: [] })).toBe(0);
    expect(remainingSeasonShare({ phase: "regular", schedule: [] })).toBe(0);
    expect(remainingSeasonShare({
      phase: "regular",
      schedule: [{ matchday: 20, home: 0, away: 1 }, { matchday: 21, home: 1, away: 0 }],
    })).toBeCloseTo(19 / 38);
  });
});
