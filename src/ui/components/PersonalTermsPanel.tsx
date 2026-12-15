import { useMemo, useState } from "react";
import { useLeague } from "../context/LeagueContext.js";
import type { TransferNegotiation } from "../../core/transfers/negotiation.js";
import {
  termsWageCharge, termsBlockReason, userSpendPolicy,
} from "../../core/transfers/negotiation.js";
import {
  askAt, lengthOutlook, offerStrength, type TermsMood,
} from "../../core/transfers/personalTerms.js";
import { affordable } from "../../core/finance/debt.js";
import { WEEKS_PER_SEASON, weeklyWage } from "../../core/contracts.js";
import {
  EXTENSION_LENGTH_USER_MIN, EXTENSION_LENGTH_USER_MAX, TERMS_MAX_ROUNDS,
} from "../../core/constants.js";
import { currency, formatWeeklyWage } from "../format.js";

const LENGTH_OPTIONS = Array.from(
  { length: EXTENSION_LENGTH_USER_MAX - EXTENSION_LENGTH_USER_MIN + 1 },
  (_, i) => EXTENSION_LENGTH_USER_MIN + i,
);

/**
 * How he haggles over money, so you can read him (personalTerms.ts). Worded
 * apart from the Interest tag beside it (Keen / Open / Reluctant), which is how
 * he feels about the club, not about the wage. Every mood says where he walks.
 */
const MOOD_COPY: Record<TermsMood, { label: string; detail: string; tone: string }> = {
  keen: {
    label: "Flexible on wages",
    detail: "he'll come a long way down and only walks if you're well short.",
    tone: "text-success",
  },
  open: {
    label: "Will meet you partway",
    detail: "come in clearly short and he walks, and each offer he turns down nudges his price up.",
    tone: "text-body",
  },
  hard: {
    label: "Holding out for his number",
    detail: "he'll barely move, walks if you're even a little short, and every offer he turns down costs you.",
    tone: "text-warning",
  },
};

/** How he weighs contract length, in his own terms (personalTerms.ts lengthFactor). */
const LENGTH_HINT: Record<ReturnType<typeof lengthOutlook>, string> = {
  young: "He backs himself, so tying him down longer costs extra.",
  prime: "",
  veteran: "He'd take a little less for the security of a longer deal.",
};

function seasons(n: number): string {
  return `${n} season${n === 1 ? "" : "s"}`;
}

/**
 * The second half of buying a player: the fee is agreed, now his wage and
 * contract length (core/transfers/personalTerms.ts). He signs, counters or
 * walks; walking or withdrawing kills the deal for the window, and nothing is
 * paid until he signs.
 */
export function PersonalTermsPanel({
  negotiation, disabled,
}: {
  negotiation: TransferNegotiation;
  disabled: boolean;
}) {
  const { league, offerTermsAction, acceptTermsAction, withdrawTermsAction } = useLeague();
  const terms = negotiation.terms!;
  const standing = terms.counter ?? terms.ask;
  const [length, setLength] = useState(standing.lengthSeasons);
  const [weekly, setWeekly] = useState(() => String(weeklyWage(standing.salary)));
  const pid = negotiation.pid;
  // Re-runs every purchase gate, which builds the world's club contexts, so
  // only when the league changes rather than on each keystroke.
  const block = useMemo(() => (league ? termsBlockReason(league, pid) : null), [league, pid]);
  const blocked = block !== null;
  if (!league) return null;
  const user = league.teams.find((t) => t.tid === league.meta.userTid);
  const player = league.players.find((p) => p.pid === pid);
  if (!user || !player) return null;

  // The same affordability rule the signing uses, overdraft included.
  const policy = userSpendPolicy(league, user);
  const canCover = (s: number) =>
    affordable(user.budget, terms.agreedFee + termsWageCharge(league, player, s), policy);
  const salary = Math.round(Number(weekly)) * WEEKS_PER_SEASON;
  const numeric = weekly !== "" && Number.isFinite(salary) && salary > 0;
  // An offer no better than your last ends talks, so don't let one through by
  // accident (the fee controls refuse a non-improving bid the same way).
  const bestPrior = terms.offers.length > 0
    ? Math.max(...terms.offers.map((o) => offerStrength(terms, o)))
    : null;
  const notImproving = numeric && bestPrior !== null
    && offerStrength(terms, { salary, lengthSeasons: length }) <= bestPrior;
  const offerValid = numeric && canCover(salary) && !notImproving;
  const roundsLeft = TERMS_MAX_ROUNDS - terms.offers.length;
  const midSeason = league.phase === "regular";
  // What he'd open at for the length currently picked, so changing the length
  // shows the price of going off his preference before you offer anything.
  const askForLength = askAt(terms, length);

  if (block === "dead") {
    return (
      <div className="d-flex flex-column gap-1 align-items-start">
        <small className="text-danger">
          He&apos;s gone elsewhere, so this deal is off. Nothing was paid.
        </small>
        <button
          className="btn btn-sm btn-outline-secondary"
          disabled={disabled}
          onClick={() => withdrawTermsAction(pid)}
        >
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="d-flex flex-column gap-1">
      <small>
        Fee agreed: <strong>{currency.format(terms.agreedFee)}</strong>. Now agree his personal terms.
      </small>
      <small className={MOOD_COPY[terms.mood].tone}>
        <strong>{MOOD_COPY[terms.mood].label}</strong>: {MOOD_COPY[terms.mood].detail}
      </small>
      <small className="text-muted">
        {terms.counter
          ? <>He&apos;d sign for <strong>{formatWeeklyWage(terms.counter.salary)}</strong> over {seasons(terms.counter.lengthSeasons)}.</>
          : <>He wants <strong>{formatWeeklyWage(terms.ask.salary)}</strong> over {seasons(terms.ask.lengthSeasons)}.</>}
        {length !== standing.lengthSeasons && (
          <> For {seasons(length)} he&apos;d open at {formatWeeklyWage(askForLength)}.</>
        )}
        {" "}{roundsLeft === 1
          ? "Last chance: if this offer isn't enough, he walks."
          : terms.offers.length === 0
            ? `He'll hear ${roundsLeft} offers.`
            : `He'll hear ${roundsLeft} more offers.`}
        {" "}{LENGTH_HINT[lengthOutlook(terms.age)]}
      </small>
      <div className="d-flex gap-1 align-items-center flex-wrap">
        <div className="input-group input-group-sm w-auto">
          <span className="input-group-text">$/wk</span>
          <input
            type="number"
            className="form-control form-control-sm offer-input"
            min={0}
            step={100}
            value={weekly}
            disabled={disabled}
            onChange={(e) => setWeekly(e.target.value)}
            aria-label="Weekly wage offer"
          />
        </div>
        <select
          className="form-select form-select-sm w-auto"
          value={length}
          disabled={disabled}
          onChange={(e) => setLength(Number(e.target.value))}
          aria-label="Contract length"
        >
          {LENGTH_OPTIONS.map((yrs) => (
            <option key={yrs} value={yrs}>{yrs}y</option>
          ))}
        </select>
        <button
          className="btn btn-sm btn-primary text-nowrap"
          disabled={disabled || blocked || !offerValid}
          title={notImproving ? "Must improve on your last offer" : undefined}
          onClick={() => offerTermsAction(pid, salary, length)}
        >
          Offer terms
        </button>
        <button
          className="btn btn-sm btn-outline-success text-nowrap"
          disabled={disabled || blocked || !canCover(standing.salary)}
          onClick={() => acceptTermsAction(pid)}
        >
          Sign at {formatWeeklyWage(standing.salary)}
        </button>
        <button
          className="btn btn-sm btn-outline-danger text-nowrap"
          disabled={disabled}
          onClick={() => withdrawTermsAction(pid)}
        >
          Walk away
        </button>
      </div>
      {midSeason && (
        <small className="text-muted">
          Signing mid-season also pays his wages for this season up front, at the new rate.
        </small>
      )}
      {blocked && (
        <small className="text-danger">
          You can&apos;t sign him right now: your squad is full, you&apos;re under a registration
          ban, your league&apos;s rules won&apos;t take him, or he&apos;s gone off the idea. Free a
          squad place and try again before the window shuts, or walk away.
        </small>
      )}
      {!blocked && numeric && !canCover(salary) && (
        <small className="text-danger">You can&apos;t cover the fee plus those wages right now.</small>
      )}
      {!blocked && notImproving && (
        <small className="text-danger">
          Offer him more than last time, or he&apos;ll walk. A shorter or longer deal than he wants
          needs a bit more on top.
        </small>
      )}
    </div>
  );
}
