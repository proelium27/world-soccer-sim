import type { ShotOutcome } from "./matchSim.js";
import { mulberry32 } from "./rng.js";
import {
  PASSES_PER_TICK,
  PASS_ATTEMPT_NOISE,
  PASS_COMPLETION_BASE,
  PASS_COMPLETION_CONTROL_K,
  CROSSES_PER_TICK,
  CROSS_NOISE,
  ATTRIBUTION_RATING_EXPONENT,
  SHOOTER_RATING_EXPONENT,
  BOOKED_FOUL_WEIGHT,
} from "./constants.js";

export type MatchPosition =
  | "GK" | "CB" | "FB" | "DM" | "CM" | "AM" | "W" | "ST";

export interface MatchPlayer {
  pid: number;
  /** The player's natural position — what he actually is, regardless of where he's playing today. */
  pos: MatchPosition;
  /**
   * The formation slot he currently occupies. Starters get their slot from the
   * team's formation; a substitute inherits the slot of the man he replaces.
   * Everything that asks "what job is he doing in this match" keys off this —
   * the composite rollup, the event attribution weights, the match rating —
   * while `pos` stays the answer to "what kind of player is he".
   *
   * Bench players carry their natural position here until they come on.
   */
  slot: MatchPosition;
  /**
   * Other positions he genuinely plays, derived from his attributes (see
   * core/players/positions.ts). Filling one of these costs him no familiarity
   * penalty — a utility player really can slot in, where a specialist in the
   * same slot is docked. Carried on the MatchPlayer rather than recomputed
   * because the derivation needs the per-position OVR model from core, which
   * the engine cannot import.
   */
  secondary: MatchPosition[];
  /** Overall rating — the substitution logic weighs a bench player's ovr against the tired starter's. */
  ovr: number;
  shooting: number;
  dribbling: number;
  tackling: number;
  keeping: number;
  positioning: number;
  heading: number;
  stamina: number;
  interceptions: number;
  /**
   * Vision and distribution — (shortPass + longPass) / 2.
   *
   * Added because the engine had no passing attribute at all, which is why
   * pickAssister had to weight the assist draw by `dribbling`: an assist was
   * effectively a dribbling stat. Measured over a simmed league season, that
   * left a creative midfielder's actual passing ability almost unrelated to his
   * assist count (r = 0.08); keying the draw off this instead takes it to
   * r = 0.31, so the board finally ranks the players it claims to.
   */
  passing: number;
  /**
   * User-flagged "give this player more minutes" (see StoredTeam.moreMinutes).
   * When true, this bench player gets a quality bonus in the sub decision so he's
   * subbed on more readily. Only ever set on the user's own bench players.
   */
  minutesBoost?: boolean;
  /**
   * The user named him penalty taker (StoredTeam.penaltyTaker): he takes every
   * penalty while he's on the pitch, and the sub logic is slow to take him off.
   */
  penaltyTaker?: boolean;
  /**
   * The user named him set-piece taker (StoredTeam.setPieceTaker): he delivers
   * the corners and shoots from free kicks while he's on the pitch.
   */
  setPieceTaker?: boolean;
}

export type MatchEventType =
  | "turnover"
  | "shot_blocked"
  | "shot_off_target"
  | "shot_saved"
  | "goal"
  | "yellow_card"
  | "red_card"
  | "substitution"
  | "corner"
  | "penalty"
  | "injury";

export interface MatchEvent {
  clock: number;
  type: MatchEventType;
  side: "home" | "away";
  pids: number[];
  /**
   * Open-play shots only: the zone the shot was taken from, as an index into
   * SHOT_ZONES (0 six-yard box, 1 rest of the area, 2 outside). It set the
   * shot's odds (see resolveShot), so the match feed reads it rather than
   * guessing. Absent on penalties, corners, free kicks, every other event, and
   * every shot recorded before zones existed; a number rather than a name
   * because it rides on ~20 events a match forever.
   */
  zone?: 0 | 1 | 2;
}

export interface PlayerMatchLine {
  pid: number;
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  /** Sum of pre-roll goal probability across this player's shots (incl. penalties); see engine/matchSim.ts's resolveShot. */
  xg: number;
  /** Goalkeepers only: the team's full-match goals conceded (0 for every other position). */
  goalsAgainst: number;
  /** Goalkeepers only: the opposing side's full-match attacking xG total, i.e. this keeper's "expected goals against." */
  xga: number;
  saves: number;
  tackles: number;
  interceptions: number;
  /** Passes attempted. Decorative (see attributeTouchStats) — never affects the scoreline. */
  passes: number;
  /** Passes completed; passesCompleted <= passes. */
  passesCompleted: number;
  /** Crosses attempted. */
  crosses: number;
  /** Fouls committed (every FOUL_BASE tick, whether or not it drew a card). */
  foulsCommitted: number;
  yellowCards: number;
  redCards: number;
  minutesPlayed: number;
  /**
   * The formation slot he actually played, which is what he was rated as (see
   * matchSim's finishLines) and what the lineup surfaces read to name a shape.
   *
   * Deliberately the SLOT, not his listed position: a winger filling in at
   * full-back played full-back, and a match report that called him a winger
   * would be describing the squad rather than the game. A substitute carries
   * the slot he inherited; a player who never came on carries his own position,
   * which is why "did he play" is answered by minutesPlayed and the
   * substitution events, never by this.
   *
   * Optional because a box score written before it existed has none — every
   * reader falls back to the player's listed position rather than guessing.
   */
  slot?: MatchPosition;
  /** FotMob-style 1-10 match performance rating; see engine/matchRating.ts. */
  rating: number;
}

export interface BoxScore {
  home: PlayerMatchLine[];
  away: PlayerMatchLine[];
  events: MatchEvent[];
  /**
   * The countdown clock when the whistle went — negative by however much
   * stoppage was played. Optional: absent on a box score written before
   * 2026-09-09, where every reader falls back to reading the end off the last
   * event.
   *
   * It has to be recorded rather than derived, and the live match rating is why.
   * Stoppage runs on past the final event, so the last event's clock understates
   * the end by however long the ball was in play afterwards — measured, up to
   * two minutes. `liveRatings` reconstructs minutes played from the stream and
   * has to land on exactly the figure `minutesFor` stored, so a player still on
   * at the whistle needs the real end clock and there is nowhere else to get it.
   * Output-only and rng-free, so no scoreline moves.
   */
  finalClock?: number;
  /**
   * Seconds of stoppage played at the end of the FIRST half.
   *
   * The one number needed to turn a clock reading into a displayed minute. The
   * clock counts playing time straight through both halves, so a second-half
   * event sits `firstHalfStoppage` seconds further down it than its match minute
   * implies — without this, every minute after the break reads late and nothing
   * can tell 45+2 from 47.
   *
   * Optional, and absent is EXACT rather than a guess: a box score written
   * before 2026-09-10 was produced by an engine that played both halves'
   * stoppage together at the end of the match, so its first half really did have
   * none. Those matches decode today exactly as they always have — nothing reads
   * 45+n, and everything past 90 reads 90+n — which is a true account of the
   * football they recorded.
   */
  firstHalfStoppage?: number;
  /**
   * Where extra time kicked off on the countdown clock, when the match had any.
   *
   * Extra time runs straight on down the same clock past the regulation whistle
   * for EXTRA_TIME_SECONDS, so its events sort after regulation's and the live
   * viewer can play on into them. This is the one number needed to label them
   * 91' to 120' rather than 90+n. It sits on the minute boundary at or after the
   * whistle, so every extra-time minute is a whole playing-time minute.
   *
   * `finalClock` stays the REGULATION whistle on purpose: it is what minutes
   * played and the live rating are measured to, and extra time adds to neither
   * (see playExtraTime in core/cup/simCup.ts).
   *
   * Optional, and absent means no extra-time events: a tie that never went to
   * extra time, or one played before 2026-09-27, whose extra time wrote its
   * shots into the player lines and left no timeline.
   */
  extraTimeClock?: number;
  /**
   * Set when this box score's detail — `events`, `home` and `away` — has been
   * emptied to keep it out of memory, rather than because the match recorded
   * none.
   *
   * A season's box scores are most of what a mid-season league weighs (~21 KB a
   * match on the shipped world), so `loadLeague` strips them and
   * `loadMatchBoxScore` reads one back when a screen needs it. The player lines
   * feed exactly one whole-season total, which `teamSeasonStatsFor` answers from
   * a fold taken as they went past.
   *
   * It is a marker rather than inferred from empty arrays because the two cases
   * have to be told apart: an unmarked empty box score means the match
   * genuinely recorded nothing, and a reader that refetched those would query
   * forever.
   *
   * THE INVARIANT THAT MATTERS: `saveLeague` must never write a box score
   * carrying this flag. The row on disk holds the real detail, and writing a
   * stripped copy over it destroys it silently — no throw, no type error, the
   * match simply loses its box score. `test/db/lazyMatchDetail.test.ts` is the
   * gate. For the same reason the flag must never reach a file:
   * `exportLeagueJSON` rehydrates from the store before writing.
   */
  detailElided?: true;
}

const SHOT_WEIGHTS: Record<MatchPosition, number> = {
  ST: 2.5, W: 2, AM: 1.5, CM: 1, DM: 0.5, FB: 0.3, CB: 0.2, GK: 0,
};

const ASSIST_WEIGHTS: Record<MatchPosition, number> = {
  AM: 3, W: 2.5, CM: 2, ST: 1.5, DM: 1, FB: 1, CB: 0.3, GK: 0.1,
};

const TACKLE_WEIGHTS: Record<MatchPosition, number> = {
  CB: 3, DM: 2.5, FB: 2, CM: 1.5, AM: 0.5, W: 0.5, ST: 0.2, GK: 0.1,
};

const FOUL_WEIGHTS: Record<MatchPosition, number> = {
  CB: 2.5, DM: 2.5, FB: 2, CM: 1.5, AM: 0.7, W: 0.5, ST: 0.5, GK: 0.1,
};

const HEADER_WEIGHTS: Record<MatchPosition, number> = {
  ST: 2.5, CB: 2, W: 1, AM: 1, CM: 0.8, DM: 0.7, FB: 0.5, GK: 0,
};

const CARRIER_WEIGHTS: Record<MatchPosition, number> = {
  AM: 2, W: 2, CM: 1.5, ST: 1.5, DM: 1, FB: 1, CB: 0.7, GK: 0.2,
};

function weightedPick(
  rng: () => number,
  players: MatchPlayer[],
  posWeights: Record<MatchPosition, number>,
  ratingKey: keyof MatchPlayer,
  exponent = 1,
  scale?: (p: MatchPlayer) => number,
): MatchPlayer {
  let total = 0;
  const weights: number[] = [];
  for (const p of players) {
    // Weighted by the slot he's filling, not what he is: the man playing centre
    // forward takes the centre forward's share of the shots even if he's a
    // centre-back doing an emergency job up there.
    const rating = (p[ratingKey] as number) + 10;
    const w = posWeights[p.slot] * (exponent === 1 ? rating : rating ** exponent) * (scale ? scale(p) : 1);
    weights.push(w);
    total += w;
  }
  let r = rng() * total;
  for (let i = 0; i < players.length; i++) {
    r -= weights[i];
    if (r <= 0) return players[i];
  }
  return players[players.length - 1];
}

/**
 * The rating the man who ends up taking the shot (or the corner header) has on
 * average: each outfielder's `key` weighted by exactly the odds `pickShooter` /
 * `pickHeader` give him. `finisherAdj` centres the individual-finisher effect
 * on this, so it is zero on average over a team's real shots and leaves
 * league scoring where the team composites put it, whatever the exponent.
 */
export function expectedFinisherRating(players: MatchPlayer[], key: "shooting" | "heading"): number {
  const posWeights = key === "shooting" ? SHOT_WEIGHTS : HEADER_WEIGHTS;
  const exponent = key === "shooting" ? SHOOTER_RATING_EXPONENT : ATTRIBUTION_RATING_EXPONENT;
  let total = 0;
  let sum = 0;
  for (const p of players) {
    if (p.slot === "GK") continue;
    const w = posWeights[p.slot] * (p[key] + 10) ** exponent;
    total += w;
    sum += w * p[key];
  }
  return total > 0 ? sum / total : 0;
}

export function pickShooter(rng: () => number, players: MatchPlayer[]): MatchPlayer {
  const outfield = players.filter((p) => p.slot !== "GK");
  if (outfield.length === 0) return players[0];
  return weightedPick(rng, outfield, SHOT_WEIGHTS, "shooting", SHOOTER_RATING_EXPONENT);
}

export function pickAssister(
  rng: () => number,
  players: MatchPlayer[],
  shooterPid: number,
): MatchPlayer | null {
  const candidates = players.filter((p) => p.slot !== "GK" && p.pid !== shooterPid);
  if (candidates.length === 0) return null;
  if (rng() < 0.25) return null;
  // Weighted by passing, not dribbling: the man who threads the pass is the one
  // credited. Same draw count as before, so the rng stream is unshifted — but a
  // different player is picked, his assists feed computeMatchRating, and match
  // ratings drive substitutions, so scorelines do move. See the scoreline
  // baseline note in touchStats.test.ts.
  return weightedPick(rng, candidates, ASSIST_WEIGHTS, "passing", ATTRIBUTION_RATING_EXPONENT);
}

/**
 * Shared by pickTackler/pickInterceptor: both use TACKLE_WEIGHTS' CB/DM/FB-leaning
 * position shape (the same positions that read the game well also tend to win
 * clean interceptions), differing only in which rating drives the pick.
 */
function pickDefensiveAction(
  rng: () => number,
  players: MatchPlayer[],
  ratingKey: "tackling" | "interceptions",
): MatchPlayer {
  const outfield = players.filter((p) => p.slot !== "GK");
  if (outfield.length === 0) return players[0];
  return weightedPick(rng, outfield, TACKLE_WEIGHTS, ratingKey, ATTRIBUTION_RATING_EXPONENT);
}

export function pickTackler(rng: () => number, players: MatchPlayer[]): MatchPlayer {
  return pickDefensiveAction(rng, players, "tackling");
}

/** Picks who wins a clean interception, keyed to the player's own `interceptions` rating. */
export function pickInterceptor(rng: () => number, players: MatchPlayer[]): MatchPlayer {
  return pickDefensiveAction(rng, players, "interceptions");
}

/** Picks who commits a foul. Weighted toward tackling, like a tackler, but any outfielder can foul. */
/**
 * Picks who commits a foul. A player already on a yellow (`bookings`) is picked
 * BOOKED_FOUL_WEIGHT as often, because a booked player eases off. Still exactly
 * one rng draw, so the booking discount reweights who fouls without moving the
 * stream.
 */
export function pickFouler(
  rng: () => number,
  players: MatchPlayer[],
  bookings?: ReadonlyMap<number, number>,
): MatchPlayer {
  const outfield = players.filter((p) => p.slot !== "GK");
  if (outfield.length === 0) return players[0];
  const scale = bookings
    ? (p: MatchPlayer) => ((bookings.get(p.pid) ?? 0) > 0 ? BOOKED_FOUL_WEIGHT : 1)
    : undefined;
  return weightedPick(rng, outfield, FOUL_WEIGHTS, "tackling", 1, scale);
}

/** Picks who gets on the end of a corner. Weighted toward heading, favoring CBs/STs at set pieces. */
export function pickHeader(rng: () => number, players: MatchPlayer[]): MatchPlayer {
  const outfield = players.filter((p) => p.slot !== "GK");
  if (outfield.length === 0) return players[0];
  return weightedPick(rng, outfield, HEADER_WEIGHTS, "heading", ATTRIBUTION_RATING_EXPONENT);
}

/**
 * The best outfielder on the pitch by `score`, or null with none. Ties go to
 * whoever is listed first, so the answer is the same every time it's asked:
 * a side has one taker, not a fresh draw per kick.
 */
function bestOutfielder(
  players: MatchPlayer[],
  score: (p: MatchPlayer) => number,
): MatchPlayer | null {
  let best: MatchPlayer | null = null;
  for (const p of players) {
    if (p.slot === "GK") continue;
    if (!best || score(p) > score(best)) best = p;
  }
  return best;
}

/**
 * Who steps up for a penalty: the user's named taker while he's on the pitch,
 * otherwise the side's best finisher. Deterministic (no rng draw), which is the
 * whole point: a real side has one regular taker, where a weighted draw per
 * kick handed a club's penalties to three or four different players a season.
 */
export function penaltyTakerOf(players: MatchPlayer[]): MatchPlayer | null {
  return players.find((p) => p.penaltyTaker && p.slot !== "GK")
    ?? bestOutfielder(players, (p) => p.shooting);
}

/**
 * Who delivers a corner: the user's named set-piece taker while he's on the
 * pitch, otherwise the side's best passer. `exclude` is the man attacking the
 * ball, who can't also be the one crossing it.
 */
export function cornerTakerOf(players: MatchPlayer[], exclude?: number): MatchPlayer | null {
  const pool = exclude === undefined ? players : players.filter((p) => p.pid !== exclude);
  return pool.find((p) => p.setPieceTaker && p.slot !== "GK")
    ?? bestOutfielder(pool, (p) => p.passing);
}

/** The user's named set-piece taker, if he's on the pitch. Free kicks go to him. */
export function namedSetPieceTakerOf(players: MatchPlayer[]): MatchPlayer | null {
  return players.find((p) => p.setPieceTaker && p.slot !== "GK") ?? null;
}

/** Picks who was carrying the ball when tackled, weighted toward ball-playing positions. */
export function pickCarrier(rng: () => number, players: MatchPlayer[]): MatchPlayer {
  const outfield = players.filter((p) => p.slot !== "GK");
  if (outfield.length === 0) return players[0];
  return weightedPick(rng, outfield, CARRIER_WEIGHTS, "dribbling");
}

export function eventTypeFromShot(outcome: ShotOutcome): MatchEventType {
  switch (outcome) {
    case "blocked": return "shot_blocked";
    case "off_target": return "shot_off_target";
    case "saved": return "shot_saved";
    case "goal": return "goal";
  }
}

export function emptyLine(pid: number): PlayerMatchLine {
  return {
    pid, goals: 0, assists: 0, shots: 0, shotsOnTarget: 0, xg: 0, goalsAgainst: 0, xga: 0, saves: 0, tackles: 0,
    interceptions: 0, passes: 0, passesCompleted: 0, crosses: 0, foulsCommitted: 0,
    yellowCards: 0, redCards: 0, minutesPlayed: 0, rating: 6.0,
  };
}

// --- Decorative touch attribution (passes / crosses) -----------------------
// Passes and crosses aren't modeled by the composite tick loop, so they're
// synthesized after the match from possession volume on a SEPARATE rng stream
// (see attributeTouchStats' seed in matchSim.ts) — they can never shift the
// scoreline or any stat the main stream drives. Fouls, by contrast, are real
// events: matchSim credits foulsCommitted directly off the existing pickFouler.

const clampNum = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** Per-position share of a team's passes (centre/deep positions circulate the ball most). */
const PASS_POS_WEIGHT: Record<MatchPosition, number> = {
  GK: 0.6, CB: 1.5, FB: 1.3, DM: 1.5, CM: 1.4, AM: 1.1, W: 0.95, ST: 0.75,
};

/** Per-position share of a team's crosses (wide players dominate). */
const CROSS_POS_WEIGHT: Record<MatchPosition, number> = {
  GK: 0, CB: 0.1, FB: 3, DM: 0.3, CM: 0.6, AM: 1.2, W: 4, ST: 0.5,
};

export interface TouchSidePlayer {
  pid: number;
  pos: MatchPosition;
  minutes: number;
}

export interface TouchSide {
  players: TouchSidePlayer[];
  /** This side's possession ticks (proxy for time on the ball). */
  ticks: number;
  /** Team control composite (0..1, 0.5 = league avg); drives pass completion. */
  control: number;
}

/**
 * Distribute an integer `total` across `weights` proportionally, using the
 * largest-remainder method so the parts always sum to exactly `total`.
 * Deterministic (index tie-break); no rng.
 */
function distributeInt(total: number, weights: number[]): number[] {
  const n = weights.length;
  const out = new Array<number>(n).fill(0);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return out;
  const quota = weights.map((w) => (w / sum) * total);
  const floors = quota.map((q) => Math.floor(q));
  const remainder = total - floors.reduce((a, b) => a + b, 0);
  const order = quota
    .map((q, i) => ({ i, frac: q - Math.floor(q) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < remainder; k++) floors[order[k].i]++;
  return floors;
}

function attributeSide(rng: () => number, lines: Map<number, PlayerMatchLine>, side: TouchSide): void {
  const players = side.players;
  if (players.length === 0 || side.ticks <= 0) return;
  const minShare = (m: number): number => Math.max(1, m) / 90;

  // Passes: team total from possession volume (± noise), split by position × minutes.
  const passNoise = 1 + PASS_ATTEMPT_NOISE * (rng() * 2 - 1);
  const teamPasses = Math.max(0, Math.round(side.ticks * PASSES_PER_TICK * passNoise));
  const passWeights = players.map((p) => PASS_POS_WEIGHT[p.pos] * minShare(p.minutes));
  const perPasses = distributeInt(teamPasses, passWeights);
  const compRate = clampNum(
    PASS_COMPLETION_BASE + PASS_COMPLETION_CONTROL_K * (side.control - 0.5),
    0.7,
    0.92,
  );
  for (let i = 0; i < players.length; i++) {
    const line = lines.get(players[i].pid);
    if (!line) continue;
    const att = perPasses[i];
    const rate = clampNum(compRate + (rng() * 2 - 1) * 0.05, 0.6, 0.98);
    line.passes += att;
    line.passesCompleted += Math.min(att, Math.round(att * rate));
  }

  // Crosses: team total from possession volume (± noise), split toward wide players.
  const crossNoise = 1 + CROSS_NOISE * (rng() * 2 - 1);
  const teamCrosses = Math.max(0, Math.round(side.ticks * CROSSES_PER_TICK * crossNoise));
  const crossWeights = players.map((p) => CROSS_POS_WEIGHT[p.pos] * minShare(p.minutes));
  const perCrosses = distributeInt(teamCrosses, crossWeights);
  for (let i = 0; i < players.length; i++) {
    const line = lines.get(players[i].pid);
    if (line) line.crosses += perCrosses[i];
  }
}

/**
 * Fill in passes/crosses for both sides on a completed match's box-score lines,
 * using a caller-supplied seed for its own rng stream. Never reads the match's
 * main rng, so scorelines and every other stat stay bit-identical.
 */
export function attributeTouchStats(
  lines: Map<number, PlayerMatchLine>,
  home: TouchSide,
  away: TouchSide,
  seed: number,
): void {
  const rng = mulberry32(seed);
  attributeSide(rng, lines, home);
  attributeSide(rng, lines, away);
}
