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
import type { CompletedTransfer } from "../transfers/negotiation.js";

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
  /** Distinct seasons with an appearance in a kept line. */
  seasons: number;
  apps: number;
  goals: number;
  assists: number;
  ratingSum: number;
}

/** One player's stat lines summed over the club-seasons `keep` accepts. */
function sumLines(rows: readonly SeasonStats[], keep: (tid: number, season: number) => boolean): LineTotals {
  const t: LineTotals = { seasons: 0, apps: 0, goals: 0, assists: 0, ratingSum: 0 };
  const seasons = new Set<number>();
  for (const row of rows) {
    for (const line of clubLines(row)) {
      if (!keep(line.tid, line.season)) continue;
      if (line.appearances > 0) seasons.add(line.season);
      t.apps += line.appearances;
      t.goals += line.goals;
      t.assists += line.assists;
      t.ratingSum += line.ratingSum;
    }
  }
  t.seasons = seasons.size;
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

interface Narrowed {
  career: CareerRow;
  narrowed: CareerRow;
  /** Seasons he spent at one club only (no mid-season move). */
  whole: ReadonlySet<number>;
}

interface Scored extends Narrowed {
  goat: number;
  honours: PlayerHonours;
}

/**
 * His season lines split by club, so a mid-season mover is scored at the club
 * he actually played for. `CareerRow.seasons` carries one line per season under
 * the club he FINISHED at, with the whole season's appearances, which would
 * drop a January sale and hand a January signing a full season.
 *
 * A season shared between two clubs still has to go to one of them for GOAT,
 * because the formula counts seasons, not games: it counts for the club he
 * played most of it for (its line keeps his appearances), and stays on the
 * other club's line as squad membership with 0 appearances. Without stat lines
 * (a retiree whose lines were never kept) the summary lines are all there is.
 */
function splitCareer(career: CareerRow, rows: readonly SeasonStats[] | undefined): {
  career: CareerRow;
  whole: Set<number>;
} {
  if (!rows) return { career, whole: new Set(career.seasons.map((s) => s.season)) };
  const ovrIn = new Map(career.seasons.map((s) => [s.season, s.ovr]));
  const seasons: CareerRow["seasons"] = [];
  const whole = new Set<number>();
  for (const row of rows) {
    const ovr = ovrIn.get(row.season) ?? career.peakOvr;
    const lines = clubLines(row);
    if (lines.length <= 1) {
      whole.add(row.season);
      seasons.push({ season: row.season, tid: row.tid, ovr, apps: row.appearances });
      continue;
    }
    for (const line of lines) {
      const most = line.appearances * 2 > row.appearances;
      seasons.push({ season: row.season, tid: line.tid, ovr, apps: most ? line.appearances : 0 });
    }
  }
  return { career: { ...career, seasons }, whole };
}

/**
 * Score a batch of narrowed careers. `computeHonours` keys by pid, so a batch
 * must hold each pid at most once; the award scope is that narrowed career's
 * own seasons, so an award won elsewhere can't follow him here.
 */
function scoreBatch(league: LeagueStore, batch: Narrowed[]): Scored[] {
  const sources = honourSourcesOf(league);
  // Awards only follow him from seasons he spent wholly with you: an award is
  // one per season and can't be split between the two clubs of a January move.
  const seasonsOf = new Map(batch.map((b) => [
    b.career.pid,
    new Set(b.narrowed.seasons.map((s) => s.season).filter((x) => b.whole.has(x))),
  ]));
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
  const linesOf = statLinesOf(league, retireeStats);
  const batch: Narrowed[] = [];
  // Players whose only time with you was the short end of a shared season:
  // their goals and games still count, they just earn no GOAT season.
  const statsOnly: CareerRow[] = [];
  for (const raw of allCareers(league)) {
    const { career, whole } = splitCareer(raw, linesOf(raw.pid));
    const narrowed = narrowCareer(career, (s) => mine(s.tid, s.season));
    if (narrowed) batch.push({ career: raw, narrowed, whole });
    else if (career.seasons.some((s) => mine(s.tid, s.season))) statsOnly.push(raw);
  }

  const row = (career: CareerRow, narrowed: CareerRow | null, goat: number): PlayerUnderYou | null => {
    const rows = linesOf(career.pid);
    const lines = rows ? sumLines(rows, mine) : null;
    const apps = lines ? lines.apps : narrowed?.totals.appearances ?? 0;
    if (apps <= 0) return null;
    const lastLine = rows
      ? [...rows].reverse().flatMap((r) => clubLines(r).reverse()).find((l) => l.appearances > 0 && mine(l.tid, l.season))
      : undefined;
    return {
      pid: career.pid,
      name: career.name,
      nationality: career.nationality,
      pos: career.pos,
      active: career.active,
      tid: lastLine?.tid ?? narrowed?.tid ?? career.tid ?? -1,
      seasons: lines ? lines.seasons : narrowed?.seasonsPlayed ?? 0,
      apps,
      goals: lines ? lines.goals : null,
      assists: lines ? lines.assists : null,
      avgRating: lines && lines.apps > 0 ? lines.ratingSum / lines.apps : null,
      trophies: narrowed ? trophiesTogether(trophies, narrowed) : 0,
      goat,
    };
  };

  return [
    ...scoreBatch(league, batch).map(({ career, narrowed, goat }) => row(career, narrowed, goat)),
    ...statsOnly.map((career) => row(career, null, 0)),
  ]
    .filter((r): r is PlayerUnderYou => r !== null)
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
  const linesOf = statLinesOf(league, retireeStats);
  const { stints } = league.manager;
  // A summer buy in the season God Mode handed you the club mid-way through was
  // made before you arrived. A winter one in that season can't be told apart.
  const boughtBeforeYou = (t: CompletedTransfer) => {
    if (t.window !== "summer") return false;
    const i = stintIndexFor(stints, t.season);
    return i > 0 && stints[i].startSeason === t.season && stints[i - 1].endSeason === t.season;
  };
  const signings = league.transfers
    .map((t, index) => ({ t, index }))
    .filter(({ t }) => !t.loanSeasons && !t.loanReturn && managed.has(key(t.toTid, t.season))
      && careers.has(t.pid) && !boughtBeforeYou(t));

  type Pending = {
    transfer: CompletedTransfer;
    career: CareerRow;
    narrowed: CareerRow | null;
    whole: Set<number>;
    keep: (tid: number, season: number) => boolean;
  };
  const pending: Pending[] = signings.map(({ t: transfer, index }) => {
    // His spell ends when he's sold (a loan out isn't a sale). The season he
    // leaves in still counts, through the club split of that season's lines.
    const sale = league.transfers.slice(index + 1).find((x) =>
      x.pid === transfer.pid && x.fromTid === transfer.toTid && !x.loanSeasons && !x.loanReturn);
    const until = sale ? sale.season : Infinity;
    const keep = (tid: number, season: number) => tid === transfer.toTid
      && season >= transfer.season && season <= until && managed.has(key(tid, season));
    const split = splitCareer(careers.get(transfer.pid)!, linesOf(transfer.pid));
    return {
      transfer,
      career: careers.get(transfer.pid)!,
      narrowed: narrowCareer(split.career, (s) => keep(s.tid, s.season)),
      whole: split.whole,
      keep,
    };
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
    const scored = scoreBatch(league, batch.map((p) => ({ career: p.career, narrowed: p.narrowed!, whole: p.whole })));
    batch.forEach((p, i) => goatOf.set(p, scored[i].goat));
    left = later;
  }

  const rows: SigningUnderYou[] = pending.map((p) => {
    const t = p.transfer;
    const lines = linesOf(t.pid);
    const summed = lines ? sumLines(lines, p.keep) : null;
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
      apps: summed ? summed.apps : p.narrowed?.totals.appearances ?? 0,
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
