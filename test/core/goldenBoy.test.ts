import { describe, it, expect } from "vitest";
import { computeWorldAwards, goldenBoyEligible, type WorldAwardContext } from "../../src/core/worldAwards.js";
import { emptySeasonStats, type Player, type Position } from "../../src/core/players/types.js";
import {
  AWARD_MIN_APPEARANCES, GOLDEN_BOY_MAX_AGE, GOLDEN_BOY_SHORTLIST,
} from "../../src/core/constants.js";
import { awardWinnerPids } from "../../src/core/awardWinners.js";
import { seasonAwardNews, awardNewsScope } from "../../src/core/awardNews.js";
import { computePlayerHonors } from "../../src/core/playerHonors.js";
import type { SeasonHistoryEntry } from "../../src/core/standings.js";

const SEASON = 5;

function ctx(): WorldAwardContext {
  return {
    compsByTid: { 1: 0, 2: 0, 11: 1 },
    competitions: [
      { id: 0, country: "England", tier: 1, name: "Strong League" },
      { id: 1, country: "France", tier: 1, name: "Weak League" },
    ],
    championTidByCompId: {},
    cup: null,
    worldCupChampion: null,
  };
}

interface Spec {
  pid: number;
  age: number;
  tid?: number;
  ovr?: number;
  pos?: Position;
  goals?: number;
  assists?: number;
  avgRating?: number;
  appearances?: number;
}

function player(s: Spec): Player {
  const appearances = s.appearances ?? 30;
  const tid = s.tid ?? 1;
  const ovr = s.ovr ?? 80;
  return {
    pid: s.pid,
    name: `Player ${s.pid}`,
    nationality: "England",
    born: SEASON - s.age,
    pos: s.pos ?? "ST",
    ovr,
    stats: [{
      ...emptySeasonStats(SEASON, tid),
      appearances,
      goals: s.goals ?? 0,
      assists: s.assists ?? 0,
      avgRating: s.avgRating ?? 6.5,
      minutesPlayed: appearances * 90,
    }],
    hist: [{ season: SEASON - 1, ovr, potential: ovr, academy: false, ratings: {} }],
  } as unknown as Player;
}

describe("Golden Boy", () => {
  it("is open to players aged GOLDEN_BOY_MAX_AGE (20) or younger by season - born, and nobody older", () => {
    expect(GOLDEN_BOY_MAX_AGE).toBe(20);
    expect(goldenBoyEligible({ born: SEASON - 20 }, SEASON)).toBe(true);
    expect(goldenBoyEligible({ born: SEASON - 21 }, SEASON)).toBe(false);

    const players = [
      // A 21-year-old with the best season in the world: Ballon d'Or, not Golden Boy.
      player({ pid: 1, age: 21, goals: 30, assists: 10, avgRating: 7.6, ovr: 88 }),
      player({ pid: 2, age: 20, goals: 12, assists: 4, avgRating: 7.0 }),
      player({ pid: 3, age: 18, goals: 6, assists: 2, avgRating: 6.7 }),
      player({ pid: 4, age: 28, goals: 20, assists: 8, avgRating: 7.2, ovr: 86 }),
    ];
    const world = computeWorldAwards(players, SEASON, ctx());
    expect(world.ballonDOr[0].pid).toBe(1);
    expect(world.goldenBoy!.map((e) => e.pid)).toEqual([2, 3]);
  });

  it("scores a young player exactly as the Ballon d'Or does", () => {
    const players = [
      player({ pid: 1, age: 19, goals: 15, assists: 6, avgRating: 7.1, tid: 11 }),
      player({ pid: 2, age: 20, goals: 9, assists: 9, avgRating: 7.0 }),
      player({ pid: 3, age: 30, goals: 12, assists: 3, avgRating: 6.8, tid: 2, ovr: 84 }),
    ];
    const world = computeWorldAwards(players, SEASON, ctx());
    for (const boy of world.goldenBoy!) {
      const same = world.ballonDOr.find((e) => e.pid === boy.pid);
      expect(same).toEqual(boy);
    }
  });

  it("puts a qualified youngster ahead of a better one who didn't play enough, and falls back if nobody qualified", () => {
    const short = player({ pid: 1, age: 19, goals: 15, avgRating: 7.5, appearances: AWARD_MIN_APPEARANCES - 1 });
    const regular = player({ pid: 2, age: 19, goals: 3, avgRating: 6.6, appearances: AWARD_MIN_APPEARANCES });
    const vet = player({ pid: 3, age: 29 });
    expect(computeWorldAwards([short, regular, vet], SEASON, ctx()).goldenBoy![0].pid).toBe(2);
    // Nobody under 21 has the games: the best of the youngsters who played wins it.
    expect(computeWorldAwards([short, vet], SEASON, ctx()).goldenBoy![0].pid).toBe(1);
    // ...but the bar only drops to half the busiest youngster's games, so a
    // one-game cameo with a huge rating can't beat a near-regular.
    const cameo = player({ pid: 4, age: 18, goals: 2, avgRating: 9.5, appearances: 1 });
    const busy = player({ pid: 5, age: 19, goals: 4, avgRating: 6.9, appearances: AWARD_MIN_APPEARANCES - 4 });
    const pool = computeWorldAwards([cameo, busy, vet], SEASON, ctx()).goldenBoy!;
    expect(pool.map((e) => e.pid)).toEqual([5]);
  });

  it("keeps a shortlist of GOLDEN_BOY_SHORTLIST, and is empty when there are no under-21s", () => {
    const many = Array.from({ length: GOLDEN_BOY_SHORTLIST + 3 }, (_, i) =>
      player({ pid: i + 1, age: 18, goals: i }));
    expect(computeWorldAwards(many, SEASON, ctx()).goldenBoy).toHaveLength(GOLDEN_BOY_SHORTLIST);
    expect(computeWorldAwards([player({ pid: 1, age: 25 })], SEASON, ctx()).goldenBoy).toEqual([]);
    expect(computeWorldAwards([], SEASON, ctx()).goldenBoy).toEqual([]);
  });

  it("is not added to the Americas' own set", () => {
    const c = ctx();
    c.competitions = [...c.competitions, { id: 2, country: "Brazil", tier: 1, name: "Brazil League" }];
    c.compsByTid = { ...c.compsByTid, 21: 2 };
    const world = computeWorldAwards([
      player({ pid: 1, age: 19, tid: 21, goals: 10 }),
      player({ pid: 2, age: 27, tid: 1 }),
    ], SEASON, c);
    expect(world.americas).toBeDefined();
    expect("goldenBoy" in world.americas!).toBe(false);
    expect(world.goldenBoy!.map((e) => e.pid)).toEqual([1]);
  });

  it("reaches the winners snapshot, the news feed and the player's honours", () => {
    const boy = player({ pid: 7, age: 19, goals: 10 });
    const world = computeWorldAwards([boy, player({ pid: 8, age: 30 })], SEASON, ctx());
    const entry = {
      season: SEASON, table: [], awards: {}, world, compsByTid: ctx().compsByTid, championTidByCompId: {},
    } as unknown as SeasonHistoryEntry;
    expect(awardWinnerPids(entry).has(7)).toBe(true);
    const news = seasonAwardNews(entry).filter((n) => n.kind === "goldenBoy");
    expect(news.map((n) => n.pid)).toEqual([7]);
    expect(awardNewsScope(news[0])).toBe("world");
    expect(computePlayerHonors(boy, [entry], {}).goldenBoy).toEqual([SEASON]);
  });
});
