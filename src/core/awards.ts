import type { Player, Position, SeasonStats } from "./players/types.js";
import type { StandingsRow } from "./standings.js";
import { AWARD_OVR_BASELINE, TOTS_KEEPER_SAVE_PCT_BASELINE, POTS_SPREAD_SHRINK } from "./constants.js";
import { DEFAULT_AWARD_FORMULA, type AwardFormula } from "./awardFormula.js";

export type PositionGroup = "GK" | "DEF" | "MID" | "FWD";

/**
 * Which weight column an award scores a player under. The groups exist to price
 * end product by how hard it is to come by at that position — a defender's goal
 * is worth more than a striker's precisely because he gets so few.
 *
 * **AM is grouped with the forwards, not the midfielders (2026-08-14).** It
 * looks wrong next to the position's name and is right by the engine's own
 * numbers: an attacking midfielder is an attacker here. `SHOT_WEIGHTS.AM` is
 * 1.5 (against W's 2 and CM's 1) and `ASSIST_WEIGHTS.AM` is 3, the highest on
 * the pitch, so his output lands on the winger's side of the line rather than
 * the midfielder's. Measured over 8 seasons of a 240-club world, per player
 * season with 19+ appearances: AM 6.3 goals + 5.8 assists, W 7.9 + 5.6,
 * CM 4.3 + 5.4. AM and W are near enough the same player; AM and CM are not.
 *
 * Grouped as a midfielder he was paid MID rates (0.10/goal, 0.07/assist) for
 * winger production, a 25%/40% premium over the W beside him doing the same
 * job, which inflated attacking midfielders throughout the shortlists. Over
 * those same 8 seasons the correction moves the Ballon d'Or top ten from
 * 27 AM / 29 ST slots to 17 AM / 34 ST.
 *
 * Note what this does *not* fix: it changed none of the 8 winners. Those are
 * decided by the ovr terms (`AWARD_OVR_WEIGHT` + `WORLD_AWARD_OVR_WEIGHT`,
 * 0.20/point together), and elite ovr simply persists longer at AM than at ST
 * — a player who reaches 80 holds it for 3.1 seasons as an AM against 1.2 as a
 * striker, so the 80+ population is AM-heavy no matter how end product is
 * priced. That lives in `OVR_WEIGHTS` (ST is 35% physical/height, AM 8%), not
 * here, and moving it would retune every rating in every save.
 */
export function positionGroup(pos: Position): PositionGroup {
  switch (pos) {
    case "GK": return "GK";
    case "CB": case "FB": return "DEF";
    case "DM": case "CM": return "MID";
    case "AM": case "W": case "ST": return "FWD";
  }
}

/**
 * The eleven slots a Team of the Season is picked in.
 *
 * Deliberately its own list rather than FORMATIONS["4-3-3"], for two reasons.
 * A showcase XI never has to be a *fieldable* shape, so borrowing the sim's
 * formation table would let a future tactical retune silently reshape an award.
 * And the 4-3-3 has no AM slot at all, which made an attacking midfielder
 * structurally ineligible: he could win Player of the Season and never appear
 * in the XI. Measured over 6 seasons x 2 seeds x 16 competitions
 * (`scripts/totsSlotProbe.ts`), *every* AM who won Player of the Season missed
 * out — 14 of 14, two thirds of all misses — and swapping one CM slot for an
 * AM takes POTY-in-XI from 88.5% to 95.3%. 4-2-3-1 was the other candidate and
 * is worse (93.2%): it buys the AM slot with a CM slot, so CM winners start
 * missing instead (1 -> 5).
 *
 * Careful re-measuring those two figures, because changing this list shifts the
 * seeded RNG stream. `teamOfSeason` feeds `isProtectedStar`, and
 * `runAITransferMarket` skips a protected pid *before* that candidate's jitter
 * draw, so a different XI means a different draw count and a different world
 * from the next season on. That is inherent to the award gating the market and
 * would be true of any change here. It means a pre/post scoreline comparison
 * proves nothing, and that the probe's baseline row is only a true baseline on
 * an UNMODIFIED tree: rows inside one run share their worlds and compare
 * cleanly, but a "shipped" row measured on a tree that already carries this
 * change reads 82.8% against the 88.5% above.
 *
 * Still a 4-3-3 in shape — back four, midfield three, front three — so it reads
 * as a real formation on the pitch view; only the midfield trio changes, from
 * DM-CM-CM to DM-CM-AM.
 *
 * **The obvious alternative — let a slot take a player who covers it, the way a
 * real Team of the Year fields men out of position — was built two ways,
 * measured, and rejected both times.** Ranked against each other on identical
 * worlds (`scripts/totsSlotProbe.ts`): this list 91.7% POTY-in-XI, the shipped
 * exact-match list 82.8%, the engine's flat ADJACENCY table 86.5%, and real
 * per-player `secondaryPositions` **75.0%** — *below* the baseline it was meant
 * to beat. Both cover-rules wreck the XI the same way: centre-backs take 39-41%
 * of all slots and wingers fall from 18.2% to under 1%.
 *
 * The cause is not the versatility model, and this is the durable lesson.
 * `totsScore` is a *within-position* statistic: every position has its own
 * formula (TOTS_POSITION_WORK), and at the time this was measured the formula
 * paid a defender 0.03 per tackle and interception on season totals against a
 * forward's 0.01, on stats defenders collect in vastly greater volume, so a
 * centre-back's score was not commensurable with a winger's at all. Exact matching is not an
 * oversight hiding that — it is the guardrail that keeps the formula valid, by
 * only ever comparing a player against others at his own position.
 * `secondaryPositions` is the *better* of the two cover-rules by construction
 * (per-player, gated on his own rating at that slot, and COVERABLE never lets a
 * centre-back reach the wing) and it scored **worse**, which is the tell: the
 * count of eligible players was never the binding constraint, the score gap
 * was. Admitting even a calibrated few centre-backs hands them every full-back
 * and holding slot. Doing this properly means normalizing totsScore within each
 * position first — a separate design change, not a slot-list edit. The probe
 * keeps both cover-rules so the rejection stays reproducible.
 *
 * Changing this list does NOT rewrite history: migrate.ts only computes awards
 * for a season that has none, so seasons already played keep the XI they were
 * picked with. See the note on XI_SLOTS in frivolities/honours.ts for the one
 * visible consequence.
 */
export const TOTS_SLOTS: Position[] =
  ["GK", "CB", "CB", "FB", "FB", "DM", "CM", "AM", "W", "W", "ST"];

/** One completed season's individual/team honors, stored on SeasonHistoryEntry. */
export interface SeasonAwards {
  playerOfSeasonPid: number | null;
  goldenBootPid: number | null;
  /** 11 pids (or null if no eligible player existed), index-aligned with TOTS_SLOTS. */
  teamOfSeason: (number | null)[];
}

export function statsFor(p: Player, season: number): SeasonStats | undefined {
  return p.stats.find((s) => s.season === season);
}

/**
 * The ovr a player actually played `season` with — NOT p.ovr, which is
 * present-day and can be many seasons stale by the time this is called (see
 * migrate.ts's historical-award backfill, which recomputes awards for
 * arbitrary past seasons from today's player pool). progressPlayer tags each
 * p.hist entry with the season that just ended, but the ratings/ovr in that
 * entry are the *post-growth* values for the season being entered — so the
 * ovr a player carried into `season` is the hist entry tagged `season - 1`.
 * Falls back to the player's current ovr only when no such snapshot exists
 * (a save's very first season, before any progression has run yet — at that
 * point p.ovr *is* the season-1 ovr — or pre-hist legacy data).
 */
export function ovrDuringSeason(p: Player, season: number): number {
  const snapshot = p.hist.find((h) => h.season === season - 1);
  return snapshot?.ovr ?? p.ovr;
}

function ovrBonus(p: Player, season: number, f: AwardFormula): number {
  return (ovrDuringSeason(p, season) - AWARD_OVR_BASELINE) * f.ovrWeight;
}

/**
 * A player's Player of the Season case. `f` is the save's award formula
 * (`resolveAwardFormula(league.awardFormula)`), defaulting to the shipped
 * weights. With the default, `ratingWeight` is 1 and multiplying by exactly 1
 * is exact in floating point, so every score is bit-identical to the formula
 * before it became editable.
 */
export function potyScore(
  p: Player, s: SeasonStats, season: number, f: AwardFormula = DEFAULT_AWARD_FORMULA,
): number {
  const group = positionGroup(p.pos);
  return s.avgRating * f.ratingWeight + s.goals * f.goalWeight[group] + s.assists * f.assistWeight[group]
    + ovrBonus(p, season, f);
}

/**
 * A player's Team of the Season case, on his own position's formula: his Player
 * of the Season score plus the work his position does per game. See
 * TOTS_POSITION_WORK for the weights and the measurements behind them.
 *
 * Built on `potyScore` deliberately, so the two awards can only disagree about
 * a player by what his position does beyond the scoreline. For an attacker they
 * cannot disagree at all.
 */
export function totsScore(
  p: Player, s: SeasonStats, season: number, f: AwardFormula = DEFAULT_AWARD_FORMULA,
): number {
  const work = f.positionWork[p.pos];
  const games = Math.max(1, s.appearances);
  // A keeper who faced no shots has no save percentage; he reads as average
  // rather than being docked for it.
  const shotsFaced = s.saves + s.goalsAgainst;
  const savePct = shotsFaced > 0 ? s.saves / shotsFaced : TOTS_KEEPER_SAVE_PCT_BASELINE;
  return potyScore(p, s, season, f)
    + ((s.tackles + s.interceptions) / games) * work.defendingPerGame
    + (savePct - TOTS_KEEPER_SAVE_PCT_BASELINE) * work.savePct;
}

type Entry = { player: Player; stats: SeasonStats };

function pickGoldenBoot(entries: Entry[]): number | null {
  const scorers = entries.filter((e) => e.stats.goals > 0);
  if (scorers.length === 0) return null;
  let best = scorers[0];
  for (const e of scorers.slice(1)) {
    if (
      e.stats.goals > best.stats.goals ||
      (e.stats.goals === best.stats.goals &&
        (e.stats.appearances < best.stats.appearances ||
          (e.stats.appearances === best.stats.appearances &&
            (e.stats.assists > best.stats.assists ||
              (e.stats.assists === best.stats.assists && e.player.pid < best.player.pid)))))
    ) {
      best = e;
    }
  }
  return best.player.pid;
}

/**
 * How well each club finished its league, 0 (last) to 1 (top), for the league
 * awards' club-finish term. Ranked on points per game, so a split division whose
 * groups play different numbers of games still compares fairly, and scaled by
 * the table's own size, so a 10-club league and a 30-club league both run 0 to
 * 1. The champion always reads 1, which only matters where a title playoff
 * crowned someone other than the club that topped the table.
 */
export function clubFinishScores(
  table: readonly StandingsRow[],
  championTid: number | undefined,
): Map<number, number> {
  const perGame = (r: StandingsRow, k: number) => k / Math.max(1, r.played);
  const ranked = [...table].sort((a, b) =>
    perGame(b, b.points) - perGame(a, a.points)
    || perGame(b, b.gd) - perGame(a, a.gd)
    || perGame(b, b.gf) - perGame(a, a.gf)
    || a.tid - b.tid);
  const n = ranked.length;
  const out = new Map<number, number>();
  ranked.forEach((r, i) => out.set(r.tid, n > 1 ? 1 - i / (n - 1) : 1));
  if (championTid !== undefined && out.has(championTid)) out.set(championTid, 1);
  return out;
}

/**
 * A player's league-award score: his Team of the Season score plus what his
 * club's finish is worth (`AwardFormula.clubFinishWeight` x finish squared, so
 * the bonus sits mostly with the top few clubs). A club with no recorded finish
 * scores 0 on the term.
 */
function leagueAwardScore(
  e: Entry, season: number, f: AwardFormula, clubFinish: ReadonlyMap<number, number> | undefined,
): number {
  const finish = clubFinish?.get(e.stats.tid) ?? 0;
  return totsScore(e.player, e.stats, season, f) + f.clubFinishWeight * finish * finish;
}

function pickTeamOfSeason(
  entries: Entry[],
  formation: Position[],
  season: number,
  f: AwardFormula,
  clubFinish: ReadonlyMap<number, number> | undefined,
): (number | null)[] {
  const used = new Set<number>();
  return formation.map((slotPos) => {
    const candidates = entries.filter(
      (e) => e.player.pos === slotPos && e.stats.appearances > 0 && !used.has(e.player.pid),
    );
    if (candidates.length === 0) return null;
    let best = candidates[0];
    let bestScore = scoreForSlot(best);
    for (const c of candidates.slice(1)) {
      const score = scoreForSlot(c);
      if (score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    used.add(best.player.pid);
    return best.player.pid;

    function scoreForSlot(e: Entry): number {
      const qualifies = e.stats.appearances >= f.minAppearances;
      // Qualified players always outrank unqualified ones; within each group,
      // rank by the league-award score. Keeps every slot filled even when a
      // thin position has no one over the appearances bar.
      return (qualifies ? 1000 : 0) + leagueAwardScore(e, season, f, clubFinish);
    }
  });
}

/**
 * Player of the Season: the Team of the Season member who stood furthest above
 * the rest of the league at his own position.
 *
 * Each member's league-award score is measured against the qualified players at
 * his position, as (score - position mean) / spread. That is what stops the
 * award being a goals award: a striker's score spreads far wider than a
 * centre-back's because goals swing it, so the top striker always sat furthest
 * above everyone in raw points. The spread is halfway between his position's
 * own standard deviation and the league-wide one (`POTS_SPREAD_SHRINK`). Fully
 * per-position over-corrects (strikers fall to under one winner in five, and
 * the thinnest positions win on the strength of a small, tight group), and the
 * world awards' fully normalized version was reverted for costing winner
 * quality. Here quality is guarded twice: only an XI member can win, and his
 * score still carries the ovr term.
 *
 * Picked from the XI, so the Player of the Season is in the Team of the Season
 * by construction rather than by tuning.
 */
function pickPlayerOfSeason(
  entries: Entry[],
  xi: (number | null)[],
  season: number,
  f: AwardFormula,
  clubFinish: ReadonlyMap<number, number> | undefined,
): number | null {
  const qualified = entries.filter((e) => e.stats.appearances >= f.minAppearances);
  const field = qualified.length > 0 ? qualified : entries;
  const byPid = new Map(entries.map((e) => [e.player.pid, e]));
  const members = xi.flatMap((pid) => (pid === null ? [] : [byPid.get(pid)!]));
  const qualifiedMembers = members.filter((e) => e.stats.appearances >= f.minAppearances);
  const pool = qualifiedMembers.length > 0 ? qualifiedMembers : members;
  if (pool.length === 0) return null;

  const score = new Map(field.map((e) => [e.player.pid, leagueAwardScore(e, season, f, clubFinish)]));
  const byPos = new Map<Position, number[]>();
  for (const e of field) {
    const list = byPos.get(e.player.pos);
    if (list) list.push(score.get(e.player.pid)!);
    else byPos.set(e.player.pos, [score.get(e.player.pid)!]);
  }
  const mean = new Map<Position, number>();
  const sd = new Map<Position, number>();
  let pooledSq = 0;
  for (const [pos, xs] of byPos) {
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sq = xs.reduce((a, b) => a + (b - m) ** 2, 0);
    mean.set(pos, m);
    sd.set(pos, Math.sqrt(sq / xs.length));
    pooledSq += sq;
  }
  const pooled = Math.sqrt(pooledSq / field.length);

  const standing = (e: Entry): number => {
    const s = score.get(e.player.pid) ?? leagueAwardScore(e, season, f, clubFinish);
    const m = mean.get(e.player.pos) ?? s;
    const spread = POTS_SPREAD_SHRINK * (sd.get(e.player.pos) ?? pooled) + (1 - POTS_SPREAD_SHRINK) * pooled;
    return spread > 0 ? (s - m) / spread : 0;
  };

  let best = pool[0];
  let bestStanding = standing(best);
  for (const e of pool.slice(1)) {
    const st = standing(e);
    const bestGA = best.stats.goals + best.stats.assists;
    const ga = e.stats.goals + e.stats.assists;
    if (
      st > bestStanding ||
      (st === bestStanding && (ga > bestGA || (ga === bestGA && e.player.pid < best.player.pid)))
    ) {
      best = e;
      bestStanding = st;
    }
  }
  return best.player.pid;
}

/**
 * Compute a completed season's awards from the players who have a
 * SeasonStats entry for that season. Player.stats is append-only and never
 * pruned, so this can be run for any past season, not just the one that
 * just ended — used both by simOffseason (fresh) and migrateLeague
 * (backfilling old saves that predate this feature).
 *
 * `formula` is the save's award formula (God Mode can edit it); omitted, the
 * shipped weights apply. `clubFinish` is `clubFinishScores` for the
 * competition; omitted (old-save backfill, which has no reliable table for a
 * season that predates the record), every club scores 0 on the finish term.
 */
export function computeSeasonAwards(
  players: Player[],
  season: number,
  formula: AwardFormula = DEFAULT_AWARD_FORMULA,
  clubFinish?: ReadonlyMap<number, number>,
): SeasonAwards {
  const entries: Entry[] = [];
  for (const player of players) {
    const stats = statsFor(player, season);
    if (stats && stats.appearances > 0) entries.push({ player, stats });
  }

  const teamOfSeason = pickTeamOfSeason(entries, TOTS_SLOTS, season, formula, clubFinish);
  return {
    playerOfSeasonPid: pickPlayerOfSeason(entries, teamOfSeason, season, formula, clubFinish),
    goldenBootPid: pickGoldenBoot(entries),
    teamOfSeason,
  };
}
