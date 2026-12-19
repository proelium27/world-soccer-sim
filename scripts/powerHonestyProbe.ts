/**
 * Probe: does a Power ranking built on the engine's composites predict the
 * final table better than one built on listed squad OVR? MEASUREMENT ONLY.
 *
 *   SEED=1 SEASONS=8 npx tsx scripts/powerHonestyProbe.ts
 *
 * Emits one JSON line per club-season (OUT, default /tmp/power-honesty-<seed>.jsonl)
 * with the preseason candidates and the final position.
 */
import { writeFileSync, appendFileSync } from "node:fs";
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { teamSlots } from "../src/core/lineup/formations.js";
import { resolveXI } from "../src/core/lineup/resolveXI.js";
import { rollupComposites, withSlots } from "../src/core/composites.js";
import { computeTeamRating } from "../src/core/teams/teamRating.js";
import type { Composites } from "../src/engine/composites.js";
import type { Player } from "../src/core/players/types.js";

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 8);
const OUT = process.env.OUT ?? `/tmp/power-honesty-${SEED}.jsonl`;
writeFileSync(OUT, "");
const KEYS = ["attack", "finishing", "defense", "keeping", "control"] as const;

const rng = mulberry32(SEED);
let league: LeagueStore = createLeagueState(SPECTATOR_TID, rng);

for (let s = 0; s < SEASONS; s++) {
  const season = league.season;
  const byPid = new Map(league.players.map((p) => [p.pid, p]));
  const raw = new Map<number, Composites>();
  const ovr = new Map<number, number>();
  for (const t of league.teams) {
    const roster = t.roster.map((pid) => byPid.get(pid)).filter((p): p is Player => !!p);
    // Unrounded squad OVR, as the page ranks it (rounded ovr + form; preseason form = 0).
    ovr.set(t.tid, computeTeamRating(roster, t.starters, teamSlots(t)).ovr);
    const avail = roster.filter((p) => !p.injury);
    const slots = teamSlots(t);
    raw.set(t.tid, rollupComposites(withSlots(resolveXI(avail, slots, t.starters), slots), t.name));
  }
  const stats = (tids: number[]) => Object.fromEntries(KEYS.map((k) => {
    const v = tids.map((tid) => raw.get(tid)![k]);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
    return [k, { m, sd }];
  })) as Record<(typeof KEYS)[number], { m: number; sd: number }>;
  const world = stats(league.teams.map((t) => t.tid));
  const zOf = (tid: number, st: ReturnType<typeof stats>) =>
    KEYS.map((k) => (st[k].sd === 0 ? 0 : (raw.get(tid)![k] - st[k].m) / st[k].sd));
  const pre = new Map<number, { zL: number[]; zW: number[]; compId: number }>();
  for (const comp of league.competitions) {
    const tids = league.teams.filter((t) => t.compId === comp.id).map((t) => t.tid);
    const st = stats(tids);
    for (const tid of tids) pre.set(tid, { zL: zOf(tid, st), zW: zOf(tid, world), compId: comp.id });
  }

  for (let guard = 0; guard < 10 && league.phase === "regular"; guard++) league = simThrough(league, "season", rng);
  league = simOffseason(league, rng);
  const entry = league.seasonHistory.at(-1)!;
  for (const comp of league.competitions) {
    const tids = Object.entries(entry.compsByTid).filter(([, c]) => c === comp.id).map(([t]) => Number(t));
    const rows = entry.table.filter((r) => tids.includes(r.tid))
      .sort((a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf);
    rows.forEach((r, i) => {
      const p = pre.get(r.tid);
      if (!p || p.compId !== comp.id) return;
      appendFileSync(OUT, JSON.stringify({
        seed: SEED, season, comp: comp.id, tier: comp.tier, n: rows.length, tid: r.tid, pos: i + 1,
        ppg: r.points / Math.max(1, r.played), ovr: ovr.get(r.tid),
        zL: p.zL.map((x) => +x.toFixed(4)), zW: p.zW.map((x) => +x.toFixed(4)),
      }) + "\n");
    });
  }
  console.error(`seed ${SEED} season ${s + 1}/${SEASONS} done`);
}
