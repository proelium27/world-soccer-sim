import { useState } from "react";
import { useLeague } from "../context/LeagueContext.js";
import type { TransferNegotiation } from "../../core/transfers/negotiation.js";
import { termsWageCharge } from "../../core/transfers/negotiation.js";
import { askAt } from "../../core/transfers/personalTerms.js";
import { WEEKS_PER_SEASON, weeklyWage } from "../../core/contracts.js";
import {
  EXTENSION_LENGTH_USER_MIN, EXTENSION_LENGTH_USER_MAX, TERMS_MAX_ROUNDS,
} from "../../core/constants.js";
import { currency, formatWeeklyWage } from "../format.js";

const LENGTH_OPTIONS = Array.from(
  { length: EXTENSION_LENGTH_USER_MAX - EXTENSION_LENGTH_USER_MIN + 1 },
  (_, i) => EXTENSION_LENGTH_USER_MIN + i,
);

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
  negotiation, budget, disabled,
}: {
  negotiation: TransferNegotiation;
  budget: number;
  disabled: boolean;
}) {
  const { league, offerTermsAction, acceptTermsAction, withdrawTermsAction } = useLeague();
  const terms = negotiation.terms!;
  const standing = terms.counter ?? terms.ask;
  const [length, setLength] = useState(standing.lengthSeasons);
  const [weekly, setWeekly] = useState(() => String(weeklyWage(standing.salary)));
  if (!league) return null;

  const pid = negotiation.pid;
  const salary = Math.round(Number(weekly)) * WEEKS_PER_SEASON;
  const due = (s: number) => terms.agreedFee + termsWageCharge(league, s);
  const offerValid = weekly !== "" && Number.isFinite(salary) && salary > 0 && due(salary) <= budget;
  const roundsLeft = TERMS_MAX_ROUNDS - terms.offers.length;
  const midSeason = league.phase === "regular";
  // What he'd open at for the length currently picked, so changing the length
  // shows the price of going off his preference before you offer anything.
  const askForLength = askAt(terms, length);

  return (
    <div className="d-flex flex-column gap-1">
      <small>
        Fee agreed: <strong>{currency.format(terms.agreedFee)}</strong>. Now agree his personal terms.
      </small>
      <small className="text-muted">
        {terms.counter
          ? <>He&apos;d sign for <strong>{formatWeeklyWage(terms.counter.salary)}</strong> over {seasons(terms.counter.lengthSeasons)}.</>
          : <>He wants <strong>{formatWeeklyWage(terms.ask.salary)}</strong> over {seasons(terms.ask.lengthSeasons)}.</>}
        {length !== standing.lengthSeasons && (
          <> For {seasons(length)} he&apos;d open at {formatWeeklyWage(askForLength)}.</>
        )}
        {" "}{roundsLeft === 1 ? "Last chance: one more offer." : `He'll hear ${roundsLeft} more offers.`}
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
          disabled={disabled || !offerValid}
          onClick={() => offerTermsAction(pid, salary, length)}
        >
          Offer terms
        </button>
        <button
          className="btn btn-sm btn-success text-nowrap"
          disabled={disabled || due(standing.salary) > budget}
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
          Signing mid-season also pays his full season's wages up front.
        </small>
      )}
      {!offerValid && weekly !== "" && due(salary) > budget && (
        <small className="text-danger">You can&apos;t cover the fee plus those wages right now.</small>
      )}
    </div>
  );
}
