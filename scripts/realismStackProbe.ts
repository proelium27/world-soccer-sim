/**
 * Does Power (squad OVR) say the same thing the match engine plays? Part of
 * docs/realism-audit.md. Static: no season is simmed, so it runs in seconds
 * after world generation.
 *
 * Takes one mid-table English top-flight club and swaps in a hand-built
 * squad (players are removed from the clubs they came from, as if bought),
 * then prices every variant two ways:
 *   - power: computeTeamRating's squad OVR (what the Power Rankings show)
 *   - xPts:  expected points over a 38-game season, from 400 engine matches
 *            home and away against each league opponent's normalized
 *            composites (simMatch, the composite-only engine).
 *
 *   SEED=1 npx tsx scripts/realismStackProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { simMatch } from "../src/engine/matchSim.js";
import { createLeagueState } from "../src/core/leagueState.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { computeTeamRating } from "../src/core/teams/teamRating.js";
import { teamSlots } from "../src/core/lineup/formations.js";
import { leagueMatchData } from "../src/core/league/composites.js";
import type { LeagueTeam } from "../src/core/league/generate.js";
import type { StoredTeam } from "../src/core/teams/clubs.js";
import type { Position } from "../src/core/players/types.js";
import type { Composites } from "../src/engine/composites.js";

const SEED = Number(process.env.SEED ?? 1);
const N = Number(process.env.N ?? 400);
const league = createLeagueState(SPECTATOR_TID, mulberry32(SEED));
const byPid = new Map(league.players.map((p) => [p.pid, p]));
const eng = league.competitions.find((c) => c.country === "England" && c.tier === 1)!;
const toLT = (ts: StoredTeam[]): LeagueTeam[] => ts.map((t) => ({
  tid: t.tid, name: t.name, roster: t.roster, avgOvr: 0, academyBase: t.academyBase, compId: t.compId,
  starters: t.starters, formation: t.formation, penaltyTaker: null, setPieceTaker: null, moreMinutes: [],
} as LeagueTeam));
const powerOf = (t: StoredTeam) => computeTeamRating(t.roster.map((p) => byPid.get(p)!), t.starters, teamSlots(t)).ovr;

function evaluate(label: string, teams: StoredTeam[], targetTid: number) {
  const md = leagueMatchData({ teams: toLT(teams), players: league.players });
  const comps = new Map<number, Composites>(teams.map((t, i) => [t.tid, md[i].composites]));
  const xpts = new Map<number, number>();
  const rng = mulberry32(99);
  for (const a of teams) {
    let pts = 0;
    for (const b of teams) {
      if (a.tid === b.tid) continue;
      for (let i = 0; i < N; i++) {
        const h = simMatch(rng, comps.get(a.tid)!, comps.get(b.tid)!);
        pts += h.home > h.away ? 3 : h.home === h.away ? 1 : 0;
        const w = simMatch(rng, comps.get(b.tid)!, comps.get(a.tid)!);
        pts += w.away > w.home ? 3 : w.home === w.away ? 1 : 0;
      }
    }
    xpts.set(a.tid, pts / N);
  }
  const table = [...teams].sort((x, y) => xpts.get(y.tid)! - xpts.get(x.tid)!);
  const powers = teams.map((t) => ({ tid: t.tid, p: powerOf(t) })).sort((x, y) => y.p - x.p);
  const t = teams.find((x) => x.tid === targetTid)!;
  const c = comps.get(targetTid)!;
  const xi = md[teams.indexOf(t)].xi;
  const offPos = xi.filter((m) => byPid.get(m.pid)!.pos !== m.slot).length;
  console.log(`${label.padEnd(34)} power ${powerOf(t)} (rank ${powers.findIndex((x) => x.tid === targetTid) + 1}, next best ${powers.find((x) => x.tid !== targetTid)!.p})`
    + `  xPts ${xpts.get(targetTid)!.toFixed(1)} (rank ${table.findIndex((x) => x.tid === targetTid) + 1}; league best other ${xpts.get(table.find((x) => x.tid !== targetTid)!.tid)!.toFixed(1)})`
    + `  comps att ${c.attack.toFixed(2)} fin ${c.finishing.toFixed(2)} def ${c.defense.toFixed(2)} gk ${c.keeping.toFixed(2)} ctl ${c.control.toFixed(2)}  off-position starters ${offPos}`);
}

const engTeams = league.teams.filter((t) => t.compId === eng.id);
const sortedByPower = [...engTeams].sort((a, b) => powerOf(b) - powerOf(a));
const target = sortedByPower[Math.floor(engTeams.length / 2)];
console.log(`seed ${SEED}: England top flight, ${engTeams.length} clubs, target = mid-table ${target.name}\n`);
evaluate("as generated (mid-table club)", engTeams, target.tid);

/** Swap `pids` into the target; remove them from wherever they were. */
function withSquad(pids: number[]): StoredTeam[] {
  const set = new Set(pids);
  return engTeams.map((t) => t.tid === target.tid
    ? { ...t, roster: pids, starters: null }
    : { ...t, roster: t.roster.filter((p) => !set.has(p)), starters: null });
}
const pool = engTeams.flatMap((t) => t.roster).map((p) => byPid.get(p)!);
const byOvr = [...pool].sort((a, b) => b.ovr - a.ovr);

// 1. OVR-stacked: best keeper + the 24 highest-OVR outfielders, positions ignored.
const gk = byOvr.find((p) => p.pos === "GK")!;
const stacked = [gk.pid, ...byOvr.filter((p) => p.pos !== "GK").slice(0, 24).map((p) => p.pid)];
const stackedPos = new Map<Position, number>();
for (const pid of stacked) { const p = byPid.get(pid)!; stackedPos.set(p.pos, (stackedPos.get(p.pos) ?? 0) + 1); }
evaluate("OVR-stacked (positions ignored)", withSquad(stacked), target.tid);
console.log(`   stacked squad positions: ${[...stackedPos].map(([k, v]) => `${k}:${v}`).join(" ")}`);

// 2. Balanced: best two per position + extra by OVR to 25 (roughly what an AI shops for).
const need: Record<Position, number> = { GK: 2, CB: 4, FB: 4, DM: 2, CM: 3, AM: 2, W: 4, ST: 4 };
const balanced: number[] = [];
for (const [pos, k] of Object.entries(need) as [Position, number][]) {
  balanced.push(...byOvr.filter((p) => p.pos === pos).slice(0, k).map((p) => p.pid));
}
evaluate("balanced superteam (best per pos)", withSquad(balanced), target.tid);

// 3. The real power #1 club, as generated.
evaluate("real power #1 as generated", engTeams, sortedByPower[0].tid);
