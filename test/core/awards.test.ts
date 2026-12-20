import { describe, it, expect } from "vitest";
import {
  computeSeasonAwards, clubFinishScores, positionGroup, potyScore, totsScore, TOTS_SLOTS,
} from "../../src/core/awards.js";
import { emptySeasonStats, type Player, type Position } from "../../src/core/players/types.js";

const SEASON = 5;

interface PlayerSpec {
  pid: number;
  pos: Position;
  ovr?: number;
  goals?: number;
  assists?: number;
  avgRating?: number;
}

function player(spec: PlayerSpec): Player {
  const ovr = spec.ovr ?? 75;
  const appearances = 30;
  const stats = {
    ...emptySeasonStats(SEASON, 1),
    appearances,
    goals: spec.goals ?? 0,
    assists: spec.assists ?? 0,
    avgRating: spec.avgRating ?? 6.5,
    minutesPlayed: appearances * 90,
  };
  return {
    pid: spec.pid,
    name: `Player ${spec.pid}`,
    nationality: "England",
    born: SEASON - 26,
    pos: spec.pos,
    ovr,
    stats: [stats],
    // ovrDuringSeason reads the hist entry tagged `season - 1`.
    hist: [{ season: SEASON - 1, ovr, potential: ovr, academy: false, ratings: {} }],
  } as unknown as Player;
}

describe("award position groups", () => {
  it("scores an attacking midfielder as a forward, not a midfielder", () => {
    expect(positionGroup("AM")).toBe("FWD");
    expect(positionGroup("W")).toBe("FWD");
    expect(positionGroup("ST")).toBe("FWD");
  });

  it("still scores central and defensive midfielders as midfielders", () => {
    expect(positionGroup("CM")).toBe("MID");
    expect(positionGroup("DM")).toBe("MID");
  });

  it("gives an AM and a W with the same season the same end-product credit", () => {
    const am = player({ pid: 1, pos: "AM", goals: 12, assists: 10 });
    const w = player({ pid: 2, pos: "W", goals: 12, assists: 10 });
    expect(potyScore(am, am.stats[0], SEASON)).toBeCloseTo(potyScore(w, w.stats[0], SEASON), 10);
  });

  it("lets a winger with more goals beat an otherwise identical AM", () => {
    // Grouped as a midfielder the AM was paid 0.10/goal and 0.07/assist against
    // the winger's 0.08/0.05 — a 25%/40% premium for the same job — so he took
    // Player of the Season here (8.70 to 8.34) despite scoring one goal fewer.
    const am = player({ pid: 1, pos: "AM", goals: 12, assists: 10, avgRating: 6.8 });
    const winger = player({ pid: 2, pos: "W", goals: 13, assists: 10, avgRating: 6.8 });

    expect(computeSeasonAwards([am, winger], SEASON).playerOfSeasonPid).toBe(2);
  });

  it("keeps a defender's goals worth more than an attacker's", () => {
    // The groups exist to price end product by how hard it is to come by;
    // moving AM must not flatten that.
    const cb = player({ pid: 1, pos: "CB", goals: 10 });
    const st = player({ pid: 2, pos: "ST", goals: 10 });
    expect(potyScore(cb, cb.stats[0], SEASON)).toBeGreaterThan(potyScore(st, st.stats[0], SEASON));
  });
});

describe("Team of the Season slots", () => {
  it("gives the attacking midfielder a slot", () => {
    // Without one an AM is structurally ineligible: he can win Player of the
    // Season and never appear in the XI. Measured before this slot existed,
    // every AM who won it missed out — 14 of 14 over 6 seasons x 2 seeds.
    expect(TOTS_SLOTS).toContain("AM");
  });

  it("is eleven slots in a 4-3-3 shape", () => {
    // Still a real formation, so it reads correctly on the pitch view: one
    // keeper, a back four, a midfield three, a front three.
    expect(TOTS_SLOTS).toHaveLength(11);
    const count = (...of: Position[]) => TOTS_SLOTS.filter((p) => of.includes(p)).length;
    expect(count("GK")).toBe(1);
    expect(count("CB", "FB")).toBe(4);
    expect(count("DM", "CM", "AM")).toBe(3);
    expect(count("W", "ST")).toBe(3);
  });

  it("actually picks an attacking midfielder into the XI", () => {
    const am = player({ pid: 1, pos: "AM", goals: 15, assists: 12 });
    expect(computeSeasonAwards([am], SEASON).teamOfSeason).toContain(1);
  });
});

/** Same player with a season's defensive work, keeper numbers, or a different appearance count. */
function withStats(p: Player, extra: Partial<Player["stats"][number]>): Player {
  return { ...p, stats: [{ ...p.stats[0], ...extra }] };
}

describe("Team of the Season: a formula per position", () => {
  it("scores an attacker on exactly his Player of the Season score", () => {
    // Defensive work adds nothing up front, which is what makes a forward who
    // wins Player of the Season the best at his position by construction.
    for (const pos of ["AM", "W", "ST"] as Position[]) {
      const p = withStats(player({ pid: 1, pos, goals: 14, assists: 6 }), { tackles: 40, interceptions: 30 });
      expect(totsScore(p, p.stats[0], SEASON)).toBeCloseTo(potyScore(p, p.stats[0], SEASON), 10);
    }
  });

  it("no longer lets a busier striker take the spot off a better one", () => {
    // The reported shape: the old formula paid a forward 0.01 per tackle and
    // interception on season totals, so 120 of them outweighed a goal and a
    // point of rating.
    const better = player({ pid: 1, pos: "ST", ovr: 90, goals: 22, assists: 6, avgRating: 7.1 });
    const busier = withStats(
      player({ pid: 2, pos: "ST", ovr: 88, goals: 21, assists: 6, avgRating: 7.0 }),
      { tackles: 60, interceptions: 60 },
    );
    const awards = computeSeasonAwards([better, busier], SEASON);
    expect(awards.playerOfSeasonPid).toBe(1);
    expect(awards.teamOfSeason).toContain(1);
    expect(awards.teamOfSeason).not.toContain(2);
  });

  it("counts defending per game, not over the season", () => {
    // Same rate over more games is the same defender, not a better one.
    const base = player({ pid: 1, pos: "CB", avgRating: 6.6 });
    const regular = withStats(base, { appearances: 34, tackles: 68, interceptions: 68 });
    const longer = withStats(base, { appearances: 38, tackles: 76, interceptions: 76 });
    expect(totsScore(regular, regular.stats[0], SEASON))
      .toBeCloseTo(totsScore(longer, longer.stats[0], SEASON), 10);
    // A higher rate is.
    const busier = withStats(base, { appearances: 34, tackles: 102, interceptions: 102 });
    expect(totsScore(busier, busier.stats[0], SEASON)).toBeGreaterThan(totsScore(regular, regular.stats[0], SEASON));
  });

  it("gives a centre-back more for his defending than a central midfielder", () => {
    const cb = withStats(player({ pid: 1, pos: "CB" }), { tackles: 60, interceptions: 60 });
    const cm = withStats(player({ pid: 2, pos: "CM" }), { tackles: 60, interceptions: 60 });
    const work = (p: Player) => totsScore(p, p.stats[0], SEASON) - potyScore(p, p.stats[0], SEASON);
    expect(work(cb)).toBeGreaterThan(work(cm));
    expect(work(cm)).toBeGreaterThan(0);
  });

  it("judges a keeper on save percentage, not on saves or goals conceded", () => {
    // Behind a good defence: faces little, concedes little, but only stops 60%.
    const sheltered = withStats(player({ pid: 1, pos: "GK" }), { goalsAgainst: 20, saves: 30 });
    // Behind a bad one: concedes more and makes more saves, but stops 75%.
    const shotStopper = withStats(player({ pid: 2, pos: "GK" }), { goalsAgainst: 40, saves: 120 });
    expect(totsScore(shotStopper, shotStopper.stats[0], SEASON))
      .toBeGreaterThan(totsScore(sheltered, sheltered.stats[0], SEASON));
    expect(computeSeasonAwards([sheltered, shotStopper], SEASON).teamOfSeason[0]).toBe(2);
  });

  it("reads a keeper who faced no shots as average rather than docking him", () => {
    const idle = withStats(player({ pid: 1, pos: "GK" }), { goalsAgainst: 0, saves: 0 });
    expect(totsScore(idle, idle.stats[0], SEASON)).toBeCloseTo(potyScore(idle, idle.stats[0], SEASON), 10);
  });
});

describe("league awards favour clubs that finished well", () => {
  const row = (tid: number, points: number, played = 38) =>
    ({ tid, played, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points });
  const onClub = (p: Player, tid: number): Player =>
    ({ ...p, stats: p.stats.map((s) => ({ ...s, tid })) }) as Player;

  it("scores finish from 1 (top) to 0 (bottom) in table order", () => {
    const f = clubFinishScores([row(2, 40), row(1, 80), row(3, 70)], undefined);
    expect(f.get(1)).toBe(1);
    expect(f.get(3)).toBe(0.5);
    expect(f.get(2)).toBe(0);
  });

  it("keeps a split table's bottom group below its top group, whatever the points", () => {
    // Club 3 finished top of the relegation group with more points than club 2
    // managed in the championship group; it still finished below him.
    const f = clubFinishScores(
      [{ ...row(1, 70), group: 0 }, { ...row(2, 40), group: 0 }, { ...row(3, 50), group: 1 }],
      undefined,
    );
    expect(f.get(2)).toBeGreaterThan(f.get(3)!);
    expect(f.get(3)).toBe(0);
  });

  it("gives a title-playoff champion the full score", () => {
    const f = clubFinishScores([row(1, 80), row(2, 60), row(3, 40)], 2);
    expect(f.get(2)).toBe(1);
  });

  it("hands an even Team of the Season slot to the player at the better club", () => {
    const a = onClub(player({ pid: 1, pos: "ST", goals: 20 }), 1);
    const b = onClub(player({ pid: 2, pos: "ST", goals: 20 }), 2);
    const finish = clubFinishScores([row(1, 40), row(2, 80)], undefined);
    const st = TOTS_SLOTS.indexOf("ST");
    expect(computeSeasonAwards([a, b], SEASON, undefined, finish).teamOfSeason[st]).toBe(2);
  });

  it("always picks the Player of the Season from the Team of the Season", () => {
    const pool: Player[] = [];
    let pid = 1;
    for (const pos of ["GK", "CB", "FB", "DM", "CM", "AM", "W", "ST"] as Position[]) {
      for (let i = 0; i < 6; i++) {
        pool.push(onClub(player({
          pid, pos, ovr: 70 + ((pid * 7) % 20), goals: (pid * 5) % 25, assists: (pid * 3) % 12,
          avgRating: 6 + ((pid * 11) % 15) / 10,
        }), pid % 5));
        pid++;
      }
    }
    const finish = clubFinishScores([0, 1, 2, 3, 4].map((t) => row(t, 20 + 10 * t)), undefined);
    const a = computeSeasonAwards(pool, SEASON, undefined, finish);
    expect(a.teamOfSeason).toContain(a.playerOfSeasonPid);
  });

  it("doesn't give Player of the Season to the top scorer just for out-scoring a centre-back", () => {
    // Strikers' scores spread wide on goals; the best one is a little above a
    // wide field. The best centre-back is far above a tight one.
    const pool: Player[] = [];
    let pid = 1;
    for (const g of [30, 27, 25, 22, 20, 15, 10, 5]) pool.push(player({ pid: pid++, pos: "ST", goals: g, avgRating: 6.8 }));
    pool.push(player({ pid: 100, pos: "CB", avgRating: 7.6 }));
    for (let i = 0; i < 7; i++) pool.push(player({ pid: pid++, pos: "CB", avgRating: 6.6 }));
    expect(computeSeasonAwards(pool, SEASON).playerOfSeasonPid).toBe(100);
  });
});
