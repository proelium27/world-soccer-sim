import { Link } from "react-router-dom";
import { useLeague } from "../context/LeagueContext.js";
import type { LeagueStore } from "../../core/leagueState.js";
import { clubWorldCupPending, cwcStageName } from "../../core/clubWorldCup/clubWorldCup.js";
import { CLUB_WORLD_CUP_NAME } from "../../core/constants.js";

/** True when the offseason card should offer the Club World Cup's next stage. */
export function clubWorldCupStageOffered(league: LeagueStore): boolean {
  return league.phase === "offseason" && clubWorldCupPending(league.clubWorldCup, league.season);
}

/**
 * The offseason's Club World Cup block: play the next stage, or the rest of it
 * in one click. There is deliberately no "skip to the offseason" here: this
 * summer is also a World Cup qualifying leg, and skipping straight to the
 * advance would skip the internationals' card too (and a national-team
 * manager's squad pick). "Play the rest" is the one-click way past it, and
 * the internationals' card, with its own skip, comes next.
 */
export function ClubWorldCupStageCard({
  simming, spectator = false,
}: { simming: boolean; spectator?: boolean }) {
  const { league, playClubWorldCupAction } = useLeague();
  if (!league || !clubWorldCupStageOffered(league)) return null;
  const cwc = league.clubWorldCup!;
  const userIn = !spectator && cwc.entrants.some((e) => e.tid === league.meta.userTid);
  const starting = cwc.stagesPlayed === 0;

  return (
    <>
      <p className="card-text">
        {starting
          ? <>It&apos;s a {CLUB_WORLD_CUP_NAME} summer. The best 32 clubs in Europe and the Americas are drawn into eight groups. </>
          : <>The {CLUB_WORLD_CUP_NAME} is under way. </>}
        {userIn && <><strong>You&apos;re in it</strong>, playing with the lineup and tactics you have set. </>}
        {!spectator && !userIn && <>Your club didn&apos;t make it this time. </>}
        Follow it on the <Link to="/club-world-cup">{CLUB_WORLD_CUP_NAME}</Link> page.
      </p>
      <div className="d-flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={simming} onClick={() => void playClubWorldCupAction("stage")}>
          Play {cwcStageName(cwc.stagesPlayed)}
        </button>
        <button className="btn btn-outline-primary" disabled={simming} onClick={() => void playClubWorldCupAction("through")}>
          Play the rest of it
        </button>
      </div>
      <p className="card-text text-muted small mt-2 mb-0">
        Nothing that happens there follows anyone home: no prize money, and injuries and cards stay
        at the tournament.
      </p>
    </>
  );
}
