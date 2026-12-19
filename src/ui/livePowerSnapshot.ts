import type { Player } from "../core/players/types.js";
import type { StoredTeam } from "../core/teams/clubs.js";
import type { PlayedMatch } from "../core/standings.js";
import {
  computePowerRankingSnapshot,
  type PowerRankingSnapshot,
} from "../core/teams/powerRanking.js";

/**
 * The live Power Rankings snapshot, shared by every screen that shows it (the
 * Power Rankings page, the dashboard panel, Season Preview, the Clubs
 * database) and cached on the three arrays it reads.
 *
 * A world-wide snapshot costs a few hundred ms (it picks an XI for every club
 * in the world, twice for clubs with someone injured or banned), and the league
 * object is fresh on every commit, so a per-component `useMemo([league])`
 * recomputed it after a scouting-slider nudge or a lineup drag on a club it
 * doesn't rank differently. The core is functional (unchanged arrays pass
 * through by reference), so the arrays themselves are the honest cache key: a
 * commit that touched no team, player or result hits; one that did misses.
 * WeakMaps, so an old league's entries go when the league does.
 */
const cache = new WeakMap<
  StoredTeam[],
  WeakMap<Player[], WeakMap<PlayedMatch[], PowerRankingSnapshot>>
>();

/** One shared empty result list, so a strength-only snapshot caches too. */
export const NO_MATCHES: PlayedMatch[] = [];

export function livePowerSnapshot(
  teams: StoredTeam[],
  players: Player[],
  played: PlayedMatch[],
  season: number,
  matchday = 0,
): PowerRankingSnapshot {
  let byPlayers = cache.get(teams);
  if (!byPlayers) cache.set(teams, (byPlayers = new WeakMap()));
  let byPlayed = byPlayers.get(players);
  if (!byPlayed) byPlayers.set(players, (byPlayed = new WeakMap()));
  const hit = byPlayed.get(played);
  if (hit && hit.season === season) {
    return hit.matchday === matchday ? hit : { ...hit, matchday };
  }
  const snapshot = computePowerRankingSnapshot(teams, players, played, season, matchday);
  byPlayed.set(played, snapshot);
  return snapshot;
}
