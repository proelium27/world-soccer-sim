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
 * The offseason's Club World Cup block: play the next stage, play the rest, or
 * skip on to the offseason. Skipping still plays the games (the advance runs
 * every stage left on the same seeded streams), so the buttons only decide
 * whether you watch it happen.
 */
export function ClubWorldCupStageCard({
  simming, onSkip, spectator = false,
}: { simming: boolean; onSkip: () => void; spectator?: boolean }) {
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
        Follow it on the <Link to="/club-world-cup">{CLUB_WORLD_CUP_NAME}</Link> page.
      </p>
      <div className="d-flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={simming} onClick={() => void playClubWorldCupAction("stage")}>
          Play {cwcStageName(cwc.stagesPlayed)}
        </button>
        <button className="btn btn-outline-primary" disabled={simming} onClick={() => void playClubWorldCupAction("through")}>
          Play the rest of it
        </button>
        <button className="btn btn-outline-secondary" disabled={simming} onClick={onSkip}>
          Skip to the offseason
        </button>
      </div>
      <p className="card-text text-muted small mt-2 mb-0">
        Skipping still plays the games out, you just don&apos;t watch them. Nothing that happens there
        follows anyone home: no prize money, and injuries and cards stay at the tournament.
      </p>
    </>
  );
}
