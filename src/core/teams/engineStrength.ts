import type { Composites } from "../../engine/composites.js";
import type { Player } from "../players/types.js";
import type { StoredTeam } from "./clubs.js";
import { resolveXI } from "../lineup/resolveXI.js";
import { teamSlots } from "../lineup/formations.js";
import { rollupComposites, withSlots } from "../composites.js";
import { isSuspended } from "../suspensions.js";

const KEYS = ["attack", "finishing", "defense", "keeping", "control"] as const;

/**
 * A club's raw (un-normalized) match composites for the XI it would field in
 * a league match today: injured and suspended players are out, the XI is
 * picked by `resolveXI` (slotValue, the user's manual lineup if set) in the
 * club's formation, and each player is rolled up in the slot he fills, out of
 * position penalty and all.
 *
 * This is exactly the per-team half of `leagueMatchData` (league/composites.ts)
 * with `isSuspended` as the `unavailable` test, the way simThrough builds a
 * league matchday. `test/core/teams/engineStrength.test.ts` holds the two
 * together: normalizing these within a competition must reproduce the
 * composites the sim plays with. Pure, no rng.
 */
export function rawSquadComposites(
  team: StoredTeam,
  byPid: Map<number, Player>,
  fullRosterXI?: Player[],
): Composites | null {
  const all = team.roster
    .map((pid) => byPid.get(pid))
    .filter((p): p is Player => p !== undefined);
  const roster = all.filter((p) => !p.injury && !isSuspended(p));
  if (roster.length === 0) return null;
  const slots = teamSlots(team);
  // With nobody unavailable the pool is the full roster, in the same order, so
  // an XI already picked from it (the listed-OVR pass) is exactly this one.
  // Picking the XI is ~90% of the cost of a world-wide pass.
  const xi = fullRosterXI && roster.length === all.length
    ? fullRosterXI
    : resolveXI(roster, slots, team.starters);
  return rollupComposites(withSlots(xi, slots), team.name);
}

/**
 * Engine strength for every club, on the OVR scale.
 *
 * The match engine never sees OVR. It plays five composites per side, each
 * z-normalized within the pool of clubs in the match's competition
 * (league/normalize.ts). Ranking clubs from different leagues needs one shared
 * baseline (CLAUDE.md: a cross-league comparison must pool every participant),
 * so the z-scores here are taken against every club passed in, i.e. the world.
 * Within one league that ranks clubs the same way the league's own baseline
 * would, up to the small difference in how much each composite varies in that
 * league versus the world: mean within-league Spearman 0.983 between the two
 * orders (docs/ledger/match-stats-awards.md, "Power Rankings rank on engine strength").
 *
 * The five z-scores are averaged with equal weight (weights fitted to points
 * per game predicted the final table no better, 0.716 vs 0.715 Spearman, see
 * the ledger), and the average is mapped linearly onto the listed squad-OVR
 * distribution of the same clubs (same mean, same spread). A 0 z-score reads
 * as the world's average squad OVR, so the number sits beside the OVR column
 * on a familiar scale. A club
 * with nobody fit to play gets the bottom of the scale it is drawn on.
 *
 * `ovrByTid` is the listed squad OVR the scale is anchored to.
 * `fullRosterXIByTid`, if given, is each club's XI already picked from its
 * whole roster; it is reused for clubs with nobody unavailable. Pure, no rng.
 */
export function engineStrengthByTid(
  teams: StoredTeam[],
  byPid: Map<number, Player>,
  ovrByTid: Map<number, number>,
  fullRosterXIByTid?: Map<number, Player[]>,
): Map<number, number> {
  const raw = new Map<number, Composites>();
  for (const t of teams) {
    const c = rawSquadComposites(t, byPid, fullRosterXIByTid?.get(t.tid));
    if (c) raw.set(t.tid, c);
  }
  const out = new Map<number, number>();
  if (raw.size === 0) {
    for (const t of teams) out.set(t.tid, 0);
    return out;
  }

  const comps = [...raw.values()];
  const stats = KEYS.map((k) => {
    const vals = comps.map((c) => c[k]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    return { mean, sd };
  });
  const score = new Map<number, number>();
  for (const [tid, c] of raw) {
    let s = 0;
    KEYS.forEach((k, i) => {
      const { mean, sd } = stats[i];
      if (sd > 0) s += (c[k] - mean) / sd;
    });
    score.set(tid, s / KEYS.length);
  }

  const meanSd = (vals: number[]) => {
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    return { mean, sd };
  };
  // Anchored on the same clubs the z-scores were taken over (those with anyone
  // fit to play), so an empty or fully injured squad can't drag the scale.
  const ovr = meanSd([...raw.keys()].map((tid) => ovrByTid.get(tid) ?? 0));
  const sc = meanSd([...score.values()]);
  const scale = sc.sd > 0 ? ovr.sd / sc.sd : 0;
  let floor = Infinity;
  for (const [tid, s] of score) {
    const v = ovr.mean + (s - sc.mean) * scale;
    out.set(tid, v);
    floor = Math.min(floor, v);
  }
  for (const t of teams) if (!out.has(t.tid)) out.set(t.tid, floor);
  return out;
}
