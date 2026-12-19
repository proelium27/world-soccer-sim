/**
 * The players who played for you, and the ones you bought, for the Manager
 * History page.
 *
 * Everything is counted on **your club-seasons only**: a season at a club you
 * were running (not jumped, and owned by your stint the same way the season
 * table owns it). A player who spent five years elsewhere and two under you is
 * scored on the two. GOAT points reuse the Frivolities formula through
 * `narrowCareer`, the same narrowing a club's all-time board uses, so this page
 * and Club History can never disagree about what a season was worth.
 *
 * Retirees need their per-season stat lines for goals, assists and rating, and
 * those live on disk (`retireeCareers`), not in memory. The caller loads the
 * ones `retireesUnderYou` names and passes them in; a retiree whose lines were
 * never kept shows appearances only.
 *
 * Pure and rng-free.
 */
import type { LeagueStore } from "../leagueState.js";
import type { SeasonStats, Position } from "../players/types.js";
import { clubLines } from "../players/seasonStints.js";
import { allCareers, type CareerRow } from "../frivolities/careers.js";
import { narrowCareer } from "../frivolities/clubGoat.js";
import {
  computeHonours, honourSourcesOf, scorePlayer, emptyHonours, type PlayerHonours,
} from "../frivolities/goat.js";
import { computeManagerCareer, stintIndexFor, type CareerTrophy } from "./careerHistory.js";

/** `${tid}:${season}` for every club-season you ran. */
export type ManagedSeasons = ReadonlySet<string>;

const key = (tid: number, season: number) => `${tid}:${season}`;

/**
 * Every club-season that counts as yours: inside a stint's range, owned by that
 * stint (a God Mode mid-season switch gives the season to the new job), up to
 * the season being played, and not played by a multi-season jump.
 */
export function managedClubSeasons(league: LeagueStore): ManagedSeasons {
  const { stints } = league.manager;
  const jumped = new Set(league.aiManagedSeasons ?? []);
  const out = new Set<string>();
  stints.forEach((stint, i) => {
    const last = Math.min(stint.endSeason ?? league.season, league.season);
    for (let season = stint.startSeason; season <= last; season++) {
      if (jumped.has(season)) continue;
      if (stintIndexFor(stints, season) === i) out.add(key(stint.tid, season));
    }
  });
  return out;
}

/** Retirees who played at least one of your club-seasons: the ones to load lines for. */
export function retireesUnderYou(league: LeagueStore, managed = managedClubSeasons(league)): number[] {
  return (league.retiredPlayers ?? [])
    .filter((r) => r.seasons.some((s) => s.apps > 0 && managed.has(key(s.tid, s.season))))
    .map((r) => r.pid);
}

interface LineTotals {
  apps: number;
  goals: number;
  assists: number;
  ratingSum: number;
}

/** One player's stat lines summed over the club-seasons `keep` accepts. */
function sumLines(rows: readonly SeasonStats[], keep: (tid: number, season: number) => boolean): LineTotals {
  const t: LineTotals = { apps: 0, goals: 0, assists: 0, ratingSum: 0 };
  for (const row of rows) {
    for (const line of clubLines(row)) {
      if (!keep(line.tid, line.season)) continue;
      t.apps += line.appearances;
      t.goals += line.goals;
      t.assists += line.assists;
      t.ratingSum += line.ratingSum;
    }
  }
  return t;
}

/**
 * Trophies he won with you: your own club trophies (the cabinet, so a
 * second-division title and the season just finished both count) in seasons
 * he was in that squad. The GOAT honours only credit top-flight titles and
 * filed seasons, which would show a Division 2 title winner as "0 trophies".
 */
function trophiesTogether(trophies: readonly CareerTrophy[], narrowed: CareerRow): number {
  const squad = new Set(narrowed.seasons.map((s) => key(s.tid, s.season)));
  return trophies.filter((t) => t.tid !== undefined && squad.has(key(t.tid, t.season))).length;
}

/** A player's time under you. */
export interface PlayerUnderYou {
  pid: number;
  name: string;
  nationality: string;
  pos: Position;
  active: boolean;
  /** The last of your clubs he played for. */
  tid: number;
  /** Seasons he made an appearance for you. */
  seasons: number;
  apps: number;
  /** Null for a retiree whose stat lines were never kept. */
  goals: number | null;
  assists: number | null;
  avgRating: number | null;
  /** Your club trophies (the cabinet) from seasons he was in that squad. */
  trophies: number;
  /** GOAT points earned under you (the Frivolities formula on these seasons only). */
  goat: number;
}

interface Scored {
  career: CareerRow;
  narrowed: CareerRow;
  goat: number;
  honours: PlayerHonours;
}

/**
 * Score a batch of narrowed careers. `computeHonours` keys by pid, so a batch
 * must hold each pid at most once; the award scope is that narrowed career's
 * own seasons, so an award won elsewhere can't follow him here.
 */
function scoreBatch(league: LeagueStore, batch: { career: CareerRow; narrowed: CareerRow }[]): Scored[] {
  const sources = honourSourcesOf(league);
  const seasonsOf = new Map(batch.map((b) => [b.career.pid, new Set(b.narrowed.seasons.map((s) => s.season))]));
  const honours = computeHonours(
    sources,
    batch.map((b) => b.narrowed),
    (pid, season) => seasonsOf.get(pid)?.has(season) === true,
  );
  const americas = new Set(sources.americasTids ?? []);
  return batch.map((b) => {
    const scored = scorePlayer(b.narrowed, honours.get(b.career.pid) ?? emptyHonours(), americas);
    return { ...b, goat: scored.score, honours: scored.honours };
  });
}

function statLinesOf(
  league: LeagueStore,
  retireeStats: ReadonlyMap<number, readonly SeasonStats[]>,
): (pid: number) => readonly SeasonStats[] | undefined {
  const living = new Map(league.players.map((p) => [p.pid, p.stats]));
  return (pid) => living.get(pid) ?? retireeStats.get(pid);
}

/** Every player who played for you, best first by GOAT points. */
export function playersUnderYou(
  league: LeagueStore,
  retireeStats: ReadonlyMap<number, readonly SeasonStats[]> = new Map(),
  managed: ManagedSeasons = managedClubSeasons(league),
  trophies: readonly CareerTrophy[] = computeManagerCareer(league).trophies,
): PlayerUnderYou[] {
  const mine = (tid: number, season: number) => managed.has(key(tid, season));
  const batch: { career: CareerRow; narrowed: CareerRow }[] = [];
  for (const career of allCareers(league)) {
    const narrowed = narrowCareer(career, (s) => mine(s.tid, s.season));
    if (narrowed) batch.push({ career, narrowed });
  }
  const linesOf = statLinesOf(league, retireeStats);

  return scoreBatch(league, batch)
    .map(({ career, narrowed, goat }): PlayerUnderYou => {
      const rows = linesOf(career.pid);
      const lines = rows ? sumLines(rows, mine) : null;
      return {
        pid: career.pid,
        name: career.name,
        nationality: career.nationality,
        pos: career.pos,
        active: career.active,
        tid: narrowed.tid ?? career.tid ?? -1,
        seasons: narrowed.seasonsPlayed,
        apps: lines?.apps || narrowed.totals.appearances,
        goals: lines ? lines.goals : null,
        assists: lines ? lines.assists : null,
        avgRating: lines && lines.apps > 0 ? lines.ratingSum / lines.apps : null,
        trophies: trophiesTogether(trophies, narrowed),
        goat,
      };
    })
    .sort((a, b) => b.goat - a.goat || b.apps - a.apps || a.pid - b.pid);
}

/** One player you bought, and what he gave you at that club afterwards. */
export interface SigningUnderYou {
  pid: number;
  name: string;
  nationality: string;
  pos: Position;
  active: boolean;
  /** The club you signed him for, and where from. */
  tid: number;
  fromTid: number;
  /** The season he arrived for. */
  season: number;
  fee: number;
  /** Came on a free (no fee), including free agents. */
  free: boolean;
  apps: number;
  goals: number | null;
  goat: number;
  /** GOAT points per million paid, with any fee under a million counted as one. */
  perMillion: number;
}

export interface SigningsUnderYou {
  /** Best value first. */
  best: SigningUnderYou[];
  /** Worst value first, from the bigger fees you paid. */
  flops: SigningUnderYou[];
}

/**
 * Your signings, ranked by what they gave you against what you paid.
 *
 * **What counts:** a permanent move into one of your clubs for a season you ran
 * it (a transfer's `season` is the one he plays for his new club in). Loans and
 * loan returns are left out, since you never bought those players. Free
 * signings stay on the best list, marked, ranked as if they cost a million.
 *
 * **Value** is GOAT points at that club from his arrival on, in your seasons
 * only, per million paid (`perMillion`, fee floored at a million so a bargain
 * isn't divided by almost nothing). **Best** is drawn from the top half by
 * value. **A flop** is any other paid signing at or above the median fee you
 * paid, with at least one finished season behind him (a summer signing hasn't
 * had a chance yet), worst value first.
 */
export function signingsUnderYou(
  league: LeagueStore,
  retireeStats: ReadonlyMap<number, readonly SeasonStats[]> = new Map(),
  managed: ManagedSeasons = managedClubSeasons(league),
  limit = 5,
): SigningsUnderYou {
  const careers = new Map(allCareers(league).map((c) => [c.pid, c]));
  const signings = league.transfers.filter((t) =>
    !t.loanSeasons && !t.loanReturn && managed.has(key(t.toTid, t.season)) && careers.has(t.pid));
  const linesOf = statLinesOf(league, retireeStats);

  type Pending = { transfer: (typeof signings)[number]; career: CareerRow; narrowed: CareerRow | null };
  const pending: Pending[] = signings.map((transfer) => {
    const career = careers.get(transfer.pid)!;
    const keep = (tid: number, season: number) =>
      tid === transfer.toTid && season >= transfer.season && managed.has(key(tid, season));
    return { transfer, career, narrowed: narrowCareer(career, (s) => keep(s.tid, s.season)) };
  });

  // Score in batches of distinct pids (a player you signed twice is two signings).
  const goatOf = new Map<Pending, number>();
  let left = pending.filter((p) => p.narrowed !== null);
  while (left.length > 0) {
    const seen = new Set<number>();
    const batch: Pending[] = [];
    const later: Pending[] = [];
    for (const p of left) {
      if (seen.has(p.career.pid)) later.push(p);
      else { seen.add(p.career.pid); batch.push(p); }
    }
    const scored = scoreBatch(league, batch.map((p) => ({ career: p.career, narrowed: p.narrowed! })));
    batch.forEach((p, i) => goatOf.set(p, scored[i].goat));
    left = later;
  }

  const rows: SigningUnderYou[] = pending.map((p) => {
    const t = p.transfer;
    const keep = (tid: number, season: number) =>
      tid === t.toTid && season >= t.season && managed.has(key(tid, season));
    const lines = linesOf(t.pid);
    const summed = lines ? sumLines(lines, keep) : null;
    const goat = goatOf.get(p) ?? 0;
    return {
      pid: t.pid,
      name: p.career.name,
      nationality: p.career.nationality,
      pos: p.career.pos,
      active: p.career.active,
      tid: t.toTid,
      fromTid: t.fromTid,
      season: t.season,
      fee: t.fee,
      free: t.fee <= 0,
      apps: summed?.apps || p.narrowed?.totals.appearances || 0,
      goals: summed ? summed.goals : null,
      goat,
      perMillion: goat / Math.max(1, t.fee / 1_000_000),
    };
  });

  // Best comes from the top half by value and flops from the rest, so a short
  // career doesn't put every signing on the good list and none on the bad.
  const ranked = [...rows].sort((a, b) => b.perMillion - a.perMillion || b.goat - a.goat || a.pid - b.pid);
  const best = ranked.slice(0, Math.ceil(ranked.length / 2)).filter((r) => r.goat > 0).slice(0, limit);

  const paid = rows.filter((r) => !r.free).map((r) => r.fee).sort((a, b) => a - b);
  const median = paid.length > 0 ? paid[Math.floor((paid.length - 1) / 2)] : Infinity;
  const bestSet = new Set(best);
  const flops = rows
    .filter((r) => !r.free && r.fee >= median && !bestSet.has(r)
      && (r.season < league.season || (r.season === league.season && league.phase === "offseason")))
    .sort((a, b) => a.perMillion - b.perMillion || b.fee - a.fee || a.pid - b.pid)
    .slice(0, limit);

  return { best, flops };
}
