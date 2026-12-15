import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useLeague } from "../context/LeagueContext.js";
import { ClubLink } from "../components/ClubLink.js";
import { Flag } from "../components/Flag.js";
import { EmptyState } from "../components/EmptyState.js";
import { seasonYear, ordinal } from "../format.js";
import {
  computeManagerCareer,
  type CareerClubSeason,
  type CareerClubStint,
  type CareerNationalStint,
  type CareerTrophy,
  type Record6,
} from "../../core/manager/careerHistory.js";

/** Rows shown per job before "Show all"; a 90-season stint is a lot of table. */
const SEASONS_SHOWN = 10;
const TROPHIES_SHOWN = 20;
const OFFERS_SHOWN = 12;
/** Newest job cards shown before "Show all"; a 100-season save can hold dozens. */
const JOBS_SHOWN = 5;

function StatCard({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card h-100">
      <div className="card-body py-2 px-3">
        <div className="text-muted small">{label}</div>
        <div className="fs-4 fw-semibold">{value}</div>
        {sub !== undefined && <div className="text-muted small">{sub}</div>}
      </div>
    </div>
  );
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function wdl(r: Record6): string {
  return `${r.won}-${r.drawn}-${r.lost}`;
}

function winPct(r: Record6): string {
  return r.played > 0 ? `${Math.round((100 * r.won) / r.played)}% won` : "No games yet";
}

function span(start: number, end: number | null): string {
  return end === null
    ? `${seasonYear(start)} – now`
    : start === end
      ? `${seasonYear(start)}`
      : `${seasonYear(start)} – ${seasonYear(end)}`;
}

function Ending({ ending }: { ending: "sacked" | "left" | null }) {
  if (ending === "sacked") return <span className="badge bg-danger">Sacked</span>;
  if (ending === "left") return <span className="badge bg-secondary">Left</span>;
  return <span className="badge bg-primary">Current job</span>;
}

function ShowAll({ total, shown, open, onToggle, noun }: {
  total: number; shown: number; open: boolean; onToggle: () => void; noun: string;
}) {
  if (total <= shown) return null;
  return (
    <button className="btn btn-link btn-sm px-0" onClick={onToggle}>
      {open ? "Show fewer" : `Show all ${total} ${noun}`}
    </button>
  );
}

function confidenceMove(previous: number, now: number): ReactNode {
  const delta = Math.round(now - previous);
  return (
    <span className="text-nowrap">
      <span className={delta > 0 ? "text-success" : delta < 0 ? "text-danger" : "text-muted"}>
        {delta > 0 ? `+${delta}` : delta}
      </span>
      <span className="text-muted small">, now {Math.round(now)}</span>
    </span>
  );
}

const NOT_RECORDED = <span className="text-muted small">Not recorded</span>;

/** "Board expected" and "Confidence" cells for one club season. */
function boardCells(s: CareerClubSeason): [ReactNode, ReactNode] {
  if (s.jumped) return [<span className="text-muted">Jumped</span>, null];
  if (!s.board) return [NOT_RECORDED, null];
  return [
    <span className="text-nowrap">{ordinal(s.board.expectedRank)} of {s.board.clubs}</span>,
    confidenceMove(s.board.previousConfidence, s.board.confidence),
  ];
}

function cupsCell(s: CareerClubSeason): string {
  const r = s.record;
  const parts: string[] = [];
  if (r.domesticCupRun) parts.push(`Cup: ${r.domesticCupRun.note}`);
  if (r.cupRun) parts.push(`Continental Cup: ${r.cupRun.note}`);
  if (r.shieldRun) parts.push(`Shield: ${r.shieldRun.note}`);
  if (r.americasRun) parts.push(`Americas Cup: ${r.americasRun.note}`);
  return parts.join(" · ");
}

function ClubStintCard({ job }: { job: CareerClubStint }) {
  const [open, setOpen] = useState(false);
  const { stint } = job;
  const rows = open ? job.seasons : job.seasons.slice(0, SEASONS_SHOWN);
  return (
    <div className="card mb-3">
      <div className="card-body pb-2">
        <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
          <span className="fw-semibold fs-5">
            <ClubLink tid={stint.tid} crest crestSize={22} season={stint.endSeason ?? undefined} />
          </span>
          <span className="text-muted">{span(stint.startSeason, stint.endSeason)}</span>
          <Ending ending={stint.ending} />
        </div>
        <div className="text-muted small">
          {plural(job.seasons.filter((s) => !s.jumped).length, "completed season")} · league record {wdl(job.totals)}
          {" · "}{job.trophies.length} {job.trophies.length === 1 ? "trophy" : "trophies"}
          {job.promotions > 0 && ` · ${job.promotions} promoted`}
          {job.relegations > 0 && ` · ${job.relegations} relegated`}
        </div>
      </div>
      {job.seasons.length === 0 ? (
        <div className="card-body pt-0 text-muted small">
          {job.startsNextSeason
            ? "Your first season here starts next."
            : job.seasonInProgress
              ? "Your first season here is still being played."
              : "You didn't finish a season here."}
        </div>
      ) : (
        <div className="sh-scroll">
          <table className="table table-sm table-striped align-middle mb-0 sh-table">
            <thead>
              <tr>
                <th className="sh-season">Season</th>
                <th>League</th>
                <th className="text-end">Pos</th>
                <th className="text-end sh-divide">P</th>
                <th className="text-end">W</th>
                <th className="text-end">D</th>
                <th className="text-end">L</th>
                <th className="text-end">GD</th>
                <th className="text-end">Pts</th>
                <th className="sh-divide" title="Where the board expected you to finish">Board expected</th>
                <th title="How far the board's confidence in you moved that season, out of 100">Confidence</th>
                <th style={{ minWidth: "14rem" }}>Cups</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const r = s.record;
                const gd = r.row.gf - r.row.ga;
                return (
                  <tr key={s.season} className={s.jumped ? "text-muted" : undefined}>
                    <td className="sh-season">
                      {s.provisional
                        ? seasonYear(s.season)
                        : <Link to={`/club/${stint.tid}/${s.season}`}>{seasonYear(s.season)}</Link>}
                    </td>
                    <td className="text-nowrap">{s.competitionName}</td>
                    <td className="text-end">{ordinal(r.position)}<span className="text-muted small">/{r.teamsInComp}</span></td>
                    <td className="text-end sh-divide">{r.row.played}</td>
                    <td className="text-end">{r.row.won}</td>
                    <td className="text-end">{r.row.drawn}</td>
                    <td className="text-end">{r.row.lost}</td>
                    <td className="text-end">{gd > 0 ? `+${gd}` : gd}</td>
                    <td className="text-end">{r.row.points}</td>
                    <td className="sh-divide">{boardCells(s)[0]}</td>
                    <td>{boardCells(s)[1]}</td>
                    <td className="small">{cupsCell(s) || <span className="text-muted">None</span>}</td>
                    <td className="small">
                      <div className="d-flex flex-wrap gap-1">
                        {s.trophies.map((t) => (
                          <span key={`${t.kind}-${t.name}`} className="badge bg-success">{t.name}</span>
                        ))}
                        {r.promoted && <span className="badge bg-info text-dark">Promoted</span>}
                        {r.relegated && <span className="badge bg-warning text-dark">Relegated</span>}
                        {s.tookOverMidSeason && <span className="badge bg-secondary">Took over mid-season</span>}
                        {s.provisional && (
                          <span className="badge bg-secondary" title="It goes into the record books when the next season starts">
                            Just finished
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="card-body py-1">
        <ShowAll total={job.seasons.length} shown={SEASONS_SHOWN} open={open} onToggle={() => setOpen(!open)} noun="seasons" />
        {job.seasonInProgress && job.seasons.length > 0 && (
          <span className="text-muted small">The season in progress shows up here once it's over.</span>
        )}
      </div>
    </div>
  );
}

function NationalStintCard({ job }: { job: CareerNationalStint }) {
  const [open, setOpen] = useState(false);
  const { stint } = job;
  const rows = open ? job.campaigns : job.campaigns.slice(0, SEASONS_SHOWN);
  return (
    <div className="card mb-3">
      <div className="card-body pb-2">
        <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
          <span className="fw-semibold fs-5 d-inline-flex align-items-center gap-2">
            <Flag nationality={stint.nation} size={18} tip={false} />
            {stint.nation}
          </span>
          <span className="text-muted">{span(stint.startSeason, stint.endSeason)}</span>
          <Ending ending={stint.ending} />
        </div>
        <div className="text-muted small">
          {plural(job.campaigns.filter((c) => !c.jumped).length, "campaign")} · record {wdl(job.totals)}
          {" · "}{job.trophies.length} {job.trophies.length === 1 ? "title" : "titles"}
        </div>
      </div>
      {job.campaigns.length === 0 ? (
        <div className="card-body pt-0 text-muted small">
          No finished campaigns in charge yet.
        </div>
      ) : (
        <div className="sh-scroll">
          <table className="table table-sm table-striped align-middle mb-0 sh-table">
            <thead>
              <tr>
                <th className="sh-season">Season</th>
                <th>Competition</th>
                <th>Result</th>
                <th className="text-end sh-divide">P</th>
                <th className="text-end">W</th>
                <th className="text-end">D</th>
                <th className="text-end">L</th>
                <th className="text-end">GF</th>
                <th className="text-end">GA</th>
                <th className="sh-divide" title="Where the federation expected you to finish in the field">Federation expected</th>
                <th title="How far the federation's confidence in you moved, out of 100">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={`${c.season}-${c.competition}`} className={c.jumped ? "text-muted" : undefined}>
                  <td className="sh-season">{seasonYear(c.season)}</td>
                  <td className="text-nowrap">{c.competition}</td>
                  <td>
                    {c.result === "Champions"
                      ? <span className="badge bg-success">Champions</span>
                      : c.result}
                  </td>
                  <td className="text-end sh-divide">{c.record.played}</td>
                  <td className="text-end">{c.record.won}</td>
                  <td className="text-end">{c.record.drawn}</td>
                  <td className="text-end">{c.record.lost}</td>
                  <td className="text-end">{c.record.gf}</td>
                  <td className="text-end">{c.record.ga}</td>
                  <td className="sh-divide">
                    {c.jumped
                      ? <span className="text-muted">Jumped</span>
                      : c.federation
                        ? <span className="text-nowrap">{ordinal(c.federation.expectedRank)} of {c.federation.nations}</span>
                        : NOT_RECORDED}
                  </td>
                  <td>
                    {!c.jumped && c.federation
                      && confidenceMove(c.federation.previousConfidence, c.federation.confidence)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="card-body py-1">
        <ShowAll total={job.campaigns.length} shown={SEASONS_SHOWN} open={open} onToggle={() => setOpen(!open)} noun="campaigns" />
      </div>
    </div>
  );
}

function TrophyRow({ t }: { t: CareerTrophy }) {
  return (
    <li className="list-group-item d-flex align-items-center gap-2">
      <span className="text-muted" style={{ minWidth: "3.5rem" }}>{seasonYear(t.season)}</span>
      <span className="fw-semibold flex-grow-1">{t.name}</span>
      {t.tid !== undefined && <ClubLink tid={t.tid} season={t.season} crest crestSize={16} />}
      {t.nation !== undefined && (
        <span className="d-inline-flex align-items-center gap-1">
          <Flag nationality={t.nation} size={13} tip={false} />
          {t.nation}
        </span>
      )}
    </li>
  );
}

/**
 * The user's own managerial career: every club and country, every completed
 * season, the trophies, and who came calling. Derived from the stints and the
 * world's history (see `core/manager/careerHistory.ts`); the board's
 * expectation and the offers are only known from when they started being kept.
 */
export function ManagerHistory() {
  const { league } = useLeague();
  const career = useMemo(() => (league ? computeManagerCareer(league) : null), [league]);
  const [allTrophies, setAllTrophies] = useState(false);
  const [allOffers, setAllOffers] = useState(false);
  const [allJobs, setAllJobs] = useState(false);
  const [allNations, setAllNations] = useState(false);

  if (!league || !career) return <p className="p-3">Loading...</p>;

  const clubName = (tid: number) =>
    league.teams.find((t) => t.tid === tid)?.name
    ?? league.defunctTeams?.find((t) => t.tid === tid)?.name
    ?? `Club ${tid}`;

  const { totals } = career;
  const hasNational = career.nationalStints.length > 0;
  // Any season the game never kept a verdict for gets one page-level line,
  // rather than leaving a column of "Not recorded" unexplained.
  const unrecorded = career.clubStints.some((j) => j.seasons.some((x) => !x.jumped && !x.board))
    || career.nationalStints.some((j) => j.campaigns.some((x) => !x.jumped && !x.federation));
  const trophies = allTrophies ? career.trophies : career.trophies.slice(0, TROPHIES_SHOWN);
  const offers = allOffers ? career.offers : career.offers.slice(0, OFFERS_SHOWN);

  return (
    <div className="container-fluid p-3" style={{ maxWidth: 1100 }}>
      <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2">
        <h4>Manager history</h4>
        <Link to="/manager" className="small">Back to your job</Link>
      </div>
      <p className="text-muted">
        Every job you've held, every season you saw through, and everything you won along the way.
      </p>

      {unrecorded && (
        <p className="text-muted small">
          {career.firstLoggedSeason === null
            ? "What the board expected each season and who offered you a job are kept from your next finished season on. Your seasons before that say Not recorded."
            : `What the board expected each season and who offered you a job have been kept since ${seasonYear(career.firstLoggedSeason)}. Your seasons before that say Not recorded.`}
        </p>
      )}

      {career.clubStints.length === 0 && !hasNational ? (
        <EmptyState headline="No career yet">
          Once you're in charge of a club, every season you manage shows up here.
        </EmptyState>
      ) : (
        <>
          <div className={`row g-3 mb-4 row-cols-2 ${hasNational ? "row-cols-md-3 row-cols-xl-5" : "row-cols-md-4"}`}>
            <div className="col">
              <StatCard
                label="Seasons managed"
                value={totals.clubSeasons}
                sub={`${totals.clubs} ${totals.clubs === 1 ? "club" : "clubs"}`}
              />
            </div>
            <div className="col">
              <StatCard
                label="League record"
                value={wdl(totals.league)}
                sub={totals.league.played > 0 ? `${totals.league.played} games, ${winPct(totals.league)}` : "No games yet"}
              />
            </div>
            <div className="col">
              <StatCard
                label="Trophies"
                value={totals.trophies + totals.internationalTrophies}
                sub={plural(totals.leagueTitles, "league title")}
              />
            </div>
            <div className="col">
              <StatCard
                label="Ups and downs"
                value={`${totals.promotions} / ${totals.relegations}`}
                sub={`Promoted / relegated · ${totals.sackings} ${totals.sackings === 1 ? "sacking" : "sackings"}`}
              />
            </div>
            {hasNational && (
              <div className="col">
                <StatCard
                  label="International"
                  value={wdl(totals.international)}
                  sub={`${plural(totals.campaigns, "campaign")} with ${totals.nations} ${totals.nations === 1 ? "country" : "countries"}`}
                />
              </div>
            )}
          </div>

          <h5>Trophy cabinet</h5>
          {career.trophies.length === 0 ? (
            <p className="text-muted">Nothing in the cabinet yet. Win your league or a cup and it goes here.</p>
          ) : (
            <>
              <ul className="list-group mb-1">
                {trophies.map((t, i) => <TrophyRow key={`${t.season}-${t.kind}-${t.name}-${i}`} t={t} />)}
              </ul>
              <ShowAll
                total={career.trophies.length}
                shown={TROPHIES_SHOWN}
                open={allTrophies}
                onToggle={() => setAllTrophies(!allTrophies)}
                noun="trophies"
              />
            </>
          )}

          <h5 className="mt-4">Club jobs</h5>
          {(allJobs ? career.clubStints : career.clubStints.slice(0, JOBS_SHOWN)).map((job, i) => (
            <ClubStintCard key={`${job.stint.tid}-${job.stint.startSeason}-${i}`} job={job} />
          ))}
          <ShowAll
            total={career.clubStints.length}
            shown={JOBS_SHOWN}
            open={allJobs}
            onToggle={() => setAllJobs(!allJobs)}
            noun="club jobs"
          />
          <p className="text-muted small">
            League record counts league matches only. Seasons a multi-season jump played are
            shown greyed out and left out of your totals, since the AI was picking the team.
          </p>

          {hasNational && (
            <>
              <h5 className="mt-4">International jobs</h5>
              {(allNations ? career.nationalStints : career.nationalStints.slice(0, JOBS_SHOWN)).map((job, i) => (
                <NationalStintCard key={`${job.stint.nation}-${job.stint.startSeason}-${i}`} job={job} />
              ))}
              <ShowAll
                total={career.nationalStints.length}
                shown={JOBS_SHOWN}
                open={allNations}
                onToggle={() => setAllNations(!allNations)}
                noun="international jobs"
              />
            </>
          )}

          <h5 className="mt-4">Who came calling</h5>
          {career.offers.length === 0 ? (
            <p className="text-muted">
              {career.firstLoggedSeason === null
                ? "No offers on record yet. They're kept from your next finished season on."
                : "Nobody has offered you a job since offers started being kept."}
            </p>
          ) : (
            <>
              <ul className="list-group mb-1">
                {offers.map((o) => (
                  <li key={o.season} className="list-group-item">
                    <div className="d-flex flex-wrap align-items-baseline gap-2">
                      <span className="fw-semibold" style={{ minWidth: "3.5rem" }}>{seasonYear(o.season)}</span>
                      {o.sacked && <span className="badge bg-danger">Sacked</span>}
                      <span className="text-muted small">
                        {o.clubOffers.length > 0 && (
                          <>
                            Clubs: {o.clubOffers.map((tid) => (tid === o.tookClub ? `${clubName(tid)} (you took it)` : clubName(tid))).join(", ")}
                          </>
                        )}
                        {o.clubOffers.length > 0 && o.nationOffers.length > 0 && " · "}
                        {o.nationOffers.length > 0 && (
                          <>
                            Countries: {o.nationOffers.map((n) => (n === o.tookNation ? `${n} (you took it)` : n)).join(", ")}
                          </>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
              <ShowAll
                total={career.offers.length}
                shown={OFFERS_SHOWN}
                open={allOffers}
                onToggle={() => setAllOffers(!allOffers)}
                noun="summers"
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
