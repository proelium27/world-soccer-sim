/**
 * Realism audit: how closely do team results, top scorers and awards in the
 * sim follow squad quality, compared with the Big 5 leagues 2015-16..2024-25?
 * Report: docs/realism-audit.md. MEASUREMENT ONLY.
 *
 * One seed per process (full worlds never give memory back). Each run appends
 * JSON lines to OUT (default /tmp/realism-<seed>.jsonl); pool them with
 * scripts/realismAuditPool.ts.
 *
 *   SEED=1 SEASONS=15 npx tsx scripts/realismAudit.ts
 *   SEED=1 SEASONS=15 MODE=user npx tsx scripts/realismAudit.ts
 *
 * The world is a spectator save (SPECTATOR_TID), so every club is AI-managed
 * and there is no rotting user club to exclude. MODE=user additionally hands
 * the world's #1 club by preseason power to `meta.userTid` for each season's
 * play (then gives it back to the AI for the offseason), which exercises every
 * "user is excluded" branch in-season (winter market, formation refresh) on a
 * club that holds the best squad, i.e. the user's complaint, minus their own
 * lineup choices.
 *
 * Producers are TAGGED, not inferred:
 *  - power         = computeTeamRating's depth-weighted squad OVR (unrounded),
 *                    the number the Power Rankings page shows (minus form).
 *  - engine        = the mean of the five normalized match composites the
 *                    engine actually plays with (leagueMatchData), preseason.
 *  - formDelta     = teamSeasonFormDelta, the hidden +-0.12 "historic season".
 *  - relegated     = the club's competition after the offseason is a lower
 *                    tier of the same country (ground truth, not table rank).
 */
import { writeFileSync, appendFileSync } from "node:fs";
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { competitionOf } from "../src/core/competitions.js";
import { statsFor, totsScore, potyScore } from "../src/core/awards.js";
import { teamSlots } from "../src/core/lineup/formations.js";
import { resolveXI } from "../src/core/lineup/resolveXI.js";
import { leagueMatchData } from "../src/core/league/composites.js";
import type { LeagueTeam } from "../src/core/league/generate.js";
import type { StoredTeam } from "../src/core/teams/clubs.js";
import { teamSeasonFormDelta } from "../src/core/teamSeasonForm.js";
import {
  AWARD_MIN_APPEARANCES, BENCH_SIZE,
  TEAM_RATING_STARTER_WEIGHT, TEAM_RATING_BENCH_BASE_WEIGHT, TEAM_RATING_BENCH_DECAY,
} from "../src/core/constants.js";
import type { Player, Position } from "../src/core/players/types.js";

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 15);
const MODE = process.env.MODE ?? "ai";
const OUT = process.env.OUT ?? `/tmp/realism-${MODE}-${SEED}.jsonl`;
writeFileSync(OUT, "");
const emit = (row: object) => appendFileSync(OUT, JSON.stringify(row) + "\n");

/** computeTeamRating, unrounded (ties matter when ranking 20 clubs). */
function power(roster: Player[], starters: number[] | null | undefined, slots: Position[]): number {
  if (roster.length === 0) return 0;
  const xi = resolveXI(roster, slots, starters);
  const xiPids = new Set(xi.map((p) => p.pid));
  const bench = roster.filter((p) => !xiPids.has(p.pid)).sort((a, b) => b.ovr - a.ovr).slice(0, BENCH_SIZE);
  let w = 0; let s = 0;
  for (const p of xi) { w += TEAM_RATING_STARTER_WEIGHT; s += p.ovr * TEAM_RATING_STARTER_WEIGHT; }
  bench.forEach((p, i) => { const k = TEAM_RATING_BENCH_BASE_WEIGHT * TEAM_RATING_BENCH_DECAY ** i; w += k; s += p.ovr * k; });
  return s / w;
}

const rankDesc = (xs: number[]): number[] => {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]);
  const r = new Array<number>(xs.length);
  idx.forEach(([, i], k) => { r[i] = k + 1; });
  return r;
};

const toLeagueTeams = (ts: StoredTeam[]): LeagueTeam[] => ts.map((t) => ({
  tid: t.tid, name: t.name, roster: t.roster, avgOvr: 0, academyBase: t.academyBase, compId: t.compId,
  starters: t.starters, formation: t.formation, penaltyTaker: t.penaltyTaker, setPieceTaker: t.setPieceTaker,
  moreMinutes: t.moreMinutes,
} as LeagueTeam));

type Snap = { ovr: number; fin: number; pos: Position; tid: number; age: number };

const rng = mulberry32(SEED);
let league: LeagueStore = createLeagueState(SPECTATOR_TID, rng);
const t0 = Date.now();

for (let s = 0; s < SEASONS; s++) {
  const season = league.season;
  const byPid = new Map(league.players.map((p) => [p.pid, p]));
  // ---- preseason snapshot ----
  const snap = new Map<number, Snap>();
  for (const t of league.teams) {
    for (const pid of t.roster) {
      const p = byPid.get(pid);
      if (p) snap.set(pid, { ovr: p.ovr, fin: p.ratings.finishing, pos: p.pos, tid: t.tid, age: season - p.born });
    }
  }
  const tier1 = league.competitions.filter((c) => c.tier === 1);
  const preSize = new Map(league.teams.map((t) => [t.tid, (t as { size?: string }).size]));
  const pre = new Map<number, { power: number; engine: number; compId: number }>();
  for (const comp of league.competitions) {
    const compTeams = league.teams.filter((t) => t.compId === comp.id);
    const md = leagueMatchData({ teams: toLeagueTeams(compTeams), players: league.players });
    compTeams.forEach((t, i) => {
      const roster = t.roster.map((pid) => byPid.get(pid)!).filter(Boolean);
      const c = md[i].composites;
      pre.set(t.tid, {
        power: power(roster, t.starters, teamSlots(t)),
        engine: (c.attack + c.finishing + c.defense + c.keeping + c.control) / 5,
        compId: comp.id,
      });
    });
  }

  let userTid: number | null = null;
  if (MODE === "user") {
    // World #1 tier-1 club by power, handed to the "user" for the season.
    let best = -1;
    for (const comp of tier1) for (const t of league.teams.filter((x) => x.compId === comp.id)) {
      const p = pre.get(t.tid)!.power;
      if (p > best) { best = p; userTid = t.tid; }
    }
    league = { ...league, meta: { ...league.meta, userTid: userTid! } };
  }

  // A user club in a cup final makes simThrough stop before it (it hands
  // control back for the big game), so keep calling until the season is done.
  for (let guard = 0; guard < 10 && league.phase === "regular"; guard++) league = simThrough(league, "season", rng);
  if (MODE === "user") league = { ...league, meta: { ...league.meta, userTid: SPECTATOR_TID } };
  league = simOffseason(league, rng);

  const entry = league.seasonHistory.at(-1)!;
  if (entry.season !== season) throw new Error("season mismatch");
  const compAfter = new Map(league.teams.map((t) => [t.tid, t.compId]));
  const playersNow = new Map(league.players.map((p) => [p.pid, p]));

  for (const comp of tier1) {
    const tids = Object.entries(entry.compsByTid).filter(([, c]) => c === comp.id).map(([t]) => Number(t));
    const rows = entry.table.filter((r) => tids.includes(r.tid))
      .sort((a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf);
    if (rows.length < 4) continue;
    const n = rows.length;
    const posByTid = new Map(rows.map((r, i) => [r.tid, i + 1]));
    const powers = rows.map((r) => pre.get(r.tid)?.power ?? 0);
    const engines = rows.map((r) => pre.get(r.tid)?.engine ?? 0);
    const pRank = rankDesc(powers);
    const eRank = rankDesc(engines);
    const champ = entry.championTidByCompId[comp.id];
    const totalGoals = rows.reduce((a, r) => a + r.gf, 0);
    rows.forEach((r, i) => {
      const after = compAfter.get(r.tid);
      const afterTier = after === undefined ? 1 : competitionOf(league.competitions, after).tier;
      emit({
        k: "team", seed: SEED, mode: MODE, season, comp: comp.id, country: comp.country, n,
        tid: r.tid, pos: i + 1, pts: r.points, played: r.played, gf: r.gf, ga: r.ga,
        power: +powers[i].toFixed(2), pRank: pRank[i], engine: +engines[i].toFixed(4), eRank: eRank[i],
        champ: champ === r.tid, releg: afterTier > 1, form: teamSeasonFormDelta(league.lid, season, r.tid),
        user: r.tid === userTid,
        size: league.teams.find((t) => t.tid === r.tid)?.size ?? null,
        preSize: preSize.get(r.tid) ?? null,
      });
    });

    // ---- players of this competition ----
    const awards = entry.awards[comp.id];
    const xi = new Set((awards?.teamOfSeason ?? []).filter((x): x is number => x !== null));
    type PR = { pid: number; pos: Position; ovr: number; fin: number; age: number; goals: number; assists: number;
      apps: number; avgRating: number; tid: number; poty: number; tots: number };
    const pool: PR[] = [];
    for (const p of playersNow.values()) {
      const st = statsFor(p, season);
      if (!st || st.appearances === 0 || !tids.includes(st.tid)) continue;
      const sn = snap.get(p.pid);
      pool.push({
        pid: p.pid, pos: p.pos, ovr: sn?.ovr ?? p.ovr, fin: sn?.fin ?? p.ratings.finishing, age: sn?.age ?? 0,
        goals: st.goals, assists: st.assists, apps: st.appearances, avgRating: st.avgRating, tid: st.tid,
        poty: potyScore(p, st, season), tots: totsScore(p, st, season),
      });
    }
    // Percentile of OVR within same position among qualified players of this league (1 = best).
    const qual = pool.filter((x) => x.apps >= AWARD_MIN_APPEARANCES);
    const pct = (x: PR, key: "ovr" | "fin", samePos = true) => {
      const g = qual.filter((y) => !samePos || y.pos === x.pos);
      if (g.length === 0) return null;
      return g.filter((y) => y[key] < x[key]).length / Math.max(1, g.length - 1);
    };
    const ovrRank = (x: PR) => 1 + qual.filter((y) => y.pos === x.pos && y.ovr > x.ovr).length;
    const describe = (x: PR | undefined) => x && ({
      pid: x.pid, pos: x.pos, ovr: x.ovr, fin: x.fin, age: x.age, goals: x.goals, assists: x.assists, apps: x.apps,
      avgRating: +x.avgRating.toFixed(2), teamPos: posByTid.get(x.tid), teamPRank: pRank[rows.findIndex((r) => r.tid === x.tid)],
      ovrPct: pct(x, "ovr"), finPct: pct(x, "fin"), ovrRankAtPos: ovrRank(x), posCount: qual.filter((y) => y.pos === x.pos).length,
      leagueOvrPct: pct(x, "ovr", false),
    });
    const byP = new Map(pool.map((x) => [x.pid, x]));
    emit({
      k: "awards", seed: SEED, mode: MODE, season, comp: comp.id, country: comp.country, n, totalGoals,
      gb: describe(byP.get(awards?.goldenBootPid ?? -1)),
      poty: describe(byP.get(awards?.playerOfSeasonPid ?? -1)),
      potyInXI: awards?.playerOfSeasonPid != null && xi.has(awards.playerOfSeasonPid),
      gbInXI: awards?.goldenBootPid != null && xi.has(awards.goldenBootPid),
      xi: (awards?.teamOfSeason ?? []).map((pid) => describe(byP.get(pid ?? -1)) ?? null),
      // Best player (by OVR) at each position in the league — did he make the XI?
      bestAtPosInXI: (["GK", "CB", "FB", "DM", "CM", "AM", "W", "ST"] as Position[]).map((pos) => {
        const g = qual.filter((y) => y.pos === pos).sort((a, b) => b.ovr - a.ovr)[0];
        return g ? { pos, inXI: xi.has(g.pid) } : null;
      }).filter(Boolean),
    });
    // Every qualified attacker, for goals ~ quality + team regressions.
    for (const x of qual) {
      if (x.pos !== "ST" && x.pos !== "W" && x.pos !== "AM") continue;
      const ti = rows.findIndex((r) => r.tid === x.tid);
      emit({
        k: "att", seed: SEED, mode: MODE, season, comp: comp.id, n, pos: x.pos, ovr: x.ovr, fin: x.fin,
        goals: x.goals, apps: x.apps, teamPos: ti + 1, teamGF: rows[ti].gf, teamPower: +powers[ti].toFixed(2),
        teamPRank: pRank[ti], played: rows[ti].played,
      });
    }
  }
  console.error(`seed ${SEED} season ${s + 1}/${SEASONS} done (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
