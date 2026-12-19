import { describe, expect, it } from "vitest";
import {
  buildCompetitions, countriesOf, divisionsOf, worldCompetitions,
  type Competition, type LeagueSpec,
} from "../../src/core/competitions.js";
import {
  applyPendingCompetitions, discardCountryEdit, editedCountries, leagueSpecFromDivisions,
  cutReputations, queueCountryEdit, rebuildCountry, shiftAcademyBases,
} from "../../src/core/worldEdit.js";
import { competitionAcademyOffset, competitionStrengthOffset } from "../../src/core/competitions.js";
import type { StoredTeam } from "../../src/core/teams/clubs.js";
import { leagueCeiling } from "../../src/core/teams/reputation.js";
import { competitionForeignRules, competitionForeignRules as rulesOf } from "../../src/core/foreignRules.js";
import { createLeagueState } from "../../src/core/leagueState.js";
import { simThrough } from "../../src/core/simThrough.js";
import { simOffseason } from "../../src/core/offseason.js";
import { SPECTATOR_TID } from "../../src/core/spectator.js";
import { mulberry32 } from "../../src/engine/rng.js";

const WORLD = worldCompetitions();

describe("leagueSpecFromDivisions", () => {
  it("round-trips every shipped country through buildCompetitions", () => {
    for (const country of countriesOf(WORLD)) {
      const divs = divisionsOf(WORLD, country);
      const rebuilt = buildCompetitions([leagueSpecFromDivisions(divs)])
        .map((c, i) => ({ ...c, id: divs[i].id }));
      expect(rebuilt, country).toEqual(divs);
    }
  });

  it("round-trips a custom three-division league with every knob set", () => {
    const spec: LeagueSpec = {
      country: "Freedonia", divisions: 3, abbrev: "FRE",
      d1Teams: 24, d2Teams: 18, d3Teams: 16,
      d1Conferences: { names: ["East", "West"], crossRounds: 1 }, d2Conferences: null,
      d1Name: "Premier", d2Name: "Second", d3Name: "Third",
      strengthOffset: 8, academyOffset: 9, budgetScale: 0.6,
      cupSlots: 2, shieldSlots: 1, promotionSpots: 3, playoffFormat: "english",
      d3PromotionSpots: 0, d3PlayoffFormat: "none",
      nationalities: { Freedonia: 80, Brazil: 20 }, region: "europe", titlePlayoff: "single",
    };
    const built = buildCompetitions([spec]);
    expect(buildCompetitions([leagueSpecFromDivisions(built)])).toEqual(built);
  });
});

describe("rebuildCountry", () => {
  it("returns the same divisions for an unedited spec", () => {
    for (const country of countriesOf(WORLD)) {
      const divs = divisionsOf(WORLD, country);
      expect(rebuildCountry(divs, leagueSpecFromDivisions(divs)), country).toEqual(divs);
    }
  });

  it("applies editable knobs and keeps ids", () => {
    const divs = divisionsOf(WORLD, "England");
    const spec = { ...leagueSpecFromDivisions(divs), budgetScale: 0.7, promotionSpots: 2, d1Name: "First Division" };
    const out = rebuildCountry(divs, spec)!;
    expect(out.map((c) => c.id)).toEqual(divs.map((c) => c.id));
    expect(out[0].name).toBe("First Division");
    expect(out.every((c) => c.budgetScale === 0.7 && c.promotionSpots === 2)).toBe(true);
  });

  it("ignores edits to locked structure", () => {
    const divs = divisionsOf(WORLD, "England");
    const spec: LeagueSpec = {
      ...leagueSpecFromDivisions(divs), divisions: 1, d1Teams: 12, academyOffset: 9, region: "americas",
    };
    expect(rebuildCountry(divs, spec)).toEqual(divs);
  });

  it("moves strength, and the academy offset with it", () => {
    // A shipped league: strength comes from the country table, the academy
    // follows it, and an edit sets strength alone.
    const fr = divisionsOf(WORLD, "France");
    const out = rebuildCountry(fr, { ...leagueSpecFromDivisions(fr), strengthOffset: 12 })!;
    expect(out.map((c) => c.id)).toEqual(fr.map((c) => c.id));
    expect(out.every((c) => competitionStrengthOffset(c) === 12 && competitionAcademyOffset(c) === 12)).toBe(true);
    expect(out.every((c) => c.academyOffset === undefined)).toBe(true);
    // Setting it back to what it was is no edit: the table value stays absent.
    expect(rebuildCountry(fr, { ...leagueSpecFromDivisions(fr), strengthOffset: competitionStrengthOffset(fr[0]) }))
      .toEqual(fr);
    // A league built to rise keeps its gap, and its academy can't be set directly.
    const [rising] = buildCompetitions([{ country: "Atlantis", d1Teams: 12, strengthOffset: 8, academyOffset: 5 }]);
    const moved = rebuildCountry([rising], { ...leagueSpecFromDivisions([rising]), strengthOffset: 4 })!;
    expect([moved[0].strengthOffset, moved[0].academyOffset]).toEqual([4, 1]);
    const direct = rebuildCountry([rising], { ...leagueSpecFromDivisions([rising]), academyOffset: 0 })!;
    expect(direct[0].academyOffset).toBe(5);
  });

  it("clears the queue when a queued strength is set back to the live one", () => {
    const fr = divisionsOf(WORLD, "France");
    const queued = queueCountryEdit(WORLD, undefined, "France", { ...leagueSpecFromDivisions(fr), strengthOffset: 12 })!;
    expect(editedCountries(WORLD, queued)).toEqual(new Set(["France"]));
    const back = queueCountryEdit(WORLD, queued, "France", {
      ...leagueSpecFromDivisions(divisionsOf(queued, "France")), strengthOffset: competitionStrengthOffset(fr[0]),
    });
    expect(back).toBeUndefined();
  });

  it("refuses a split that the division's size can't lose", () => {
    const custom = buildCompetitions([{
      country: "Freedonia", d1Teams: 30, d1Conferences: { names: ["A", "B"], crossRounds: 0 },
    }]);
    const spec = { ...leagueSpecFromDivisions(custom), d1Conferences: null };
    expect(rebuildCountry(custom, spec)).toBeNull();
  });

  it("keeps a shipped league's foreign rules when its nationality mix is edited", () => {
    const divs = divisionsOf(WORLD, "Spain");
    const before = divs.map(rulesOf);
    expect(before[0].length).toBeGreaterThan(0);
    const spec = { ...leagueSpecFromDivisions(divs), nationalities: { Spain: 90, Brazil: 10 } };
    const out = rebuildCountry(divs, spec)!;
    expect(out.map(competitionForeignRules)).toEqual(before);
  });

  it("replaces every division's rules when given a new set", () => {
    const divs = divisionsOf(WORLD, "France");
    const rules = [{ kind: "foreignCap" as const, max: 3, basis: "nationality" as const }];
    const out = rebuildCountry(divs, leagueSpecFromDivisions(divs), rules)!;
    expect(out.map(competitionForeignRules)).toEqual(divs.map(() => rules));
  });
});

describe("queue and apply", () => {
  const live: Competition[] = WORLD;

  it("queues, reports and discards per country", () => {
    const spec = { ...leagueSpecFromDivisions(divisionsOf(live, "Italy")), budgetScale: 0.5 };
    const pending = queueCountryEdit(live, undefined, "Italy", spec)!;
    expect(pending).toBeDefined();
    expect([...editedCountries(live, pending)]).toEqual(["Italy"]);
    // Queuing the live spec again empties the queue.
    expect(queueCountryEdit(live, pending, "Italy", leagueSpecFromDivisions(divisionsOf(live, "Italy"))))
      .toBeUndefined();
    expect(discardCountryEdit(live, pending, "Italy")).toBeUndefined();
  });

  it("applies a queued table that lines up, and refuses one that doesn't", () => {
    const spec = { ...leagueSpecFromDivisions(divisionsOf(live, "Italy")), promotionSpots: 4 };
    const pending = queueCountryEdit(live, undefined, "Italy", spec)!;
    expect(applyPendingCompetitions(live, pending)).toEqual(pending);
    expect(applyPendingCompetitions(live, undefined)).toBe(live);
    const broken = pending.map((c) => (c.country === "Italy" && c.tier === 1 ? { ...c, teamCount: 12 } : c));
    expect(applyPendingCompetitions(live, broken)).toBe(live);
  });
});

describe("a queued edit takes over at the season rollover", () => {
  it("settles the finished season under the old rules, then plays the new ones", () => {
    const comps = buildCompetitions([{ country: "Atlantis", d1Teams: 12, d2Teams: 12, promotionSpots: 3 }]);
    let league = createLeagueState(SPECTATOR_TID, mulberry32(3), 3, "normal", comps);
    const spec: LeagueSpec = {
      ...leagueSpecFromDivisions(comps),
      d1Name: "Atlantis Premier",
      promotionSpots: 1,
      d1Conferences: { names: ["North", "South"], crossRounds: 0 },
      nationalities: { Brazil: 100 },
    };
    league = { ...league, pendingCompetitions: queueCountryEdit(league.competitions, undefined, "Atlantis", spec)! };

    league = simThrough(league, "season", mulberry32(4));
    const before = new Map(league.teams.map((t) => [t.tid, t.compId]));
    const existing = new Set(league.players.map((p) => p.pid));
    league = simOffseason(league, mulberry32(5));

    // The old rule (3 up, 3 down) decided the season that was played.
    expect(league.teams.filter((t) => t.compId !== before.get(t.tid))).toHaveLength(6);
    // The new table is live and nothing is left queued.
    expect(league.pendingCompetitions).toBeUndefined();
    expect(league.competitions[0].name).toBe("Atlantis Premier");
    expect(league.competitions[0].promotionSpots).toBe(1);
    // The top flight is now split, and every club in it was seated in a half.
    for (const t of league.teams) {
      expect(t.conference !== undefined).toBe(t.compId === comps[0].id);
    }
    // The summer's youth intake drew from the new mix.
    const intake = league.players.filter((p) => !existing.has(p.pid));
    expect(intake.length).toBeGreaterThan(0);
    expect(intake.filter((p) => p.nationality === "Brazil").length / intake.length).toBeGreaterThan(0.9);
  }, 240_000);
});

describe("shiftAcademyBases", () => {
  const team = (tid: number, compId: number, academyBase: number) => ({ tid, compId, academyBase }) as StoredTeam;
  const [d1, d2] = buildCompetitions([{ country: "Atlantis", d1Teams: 12, d2Teams: 12, strengthOffset: 4 }]);
  const other = { ...buildCompetitions([{ country: "Lemuria", d1Teams: 12 }])[0], id: 9 };
  const teams = [team(0, d1.id, 70), team(1, d1.id, 66), team(2, d2.id, 60), team(3, other.id, 72), team(4, d1.id, 70)];

  it("moves every club by its league's change and keeps the spread", () => {
    const after = [{ ...d1, strengthOffset: 10 }, { ...d2, strengthOffset: 10 }, other];
    const out = shiftAcademyBases(teams, [d1, d2, other], after, new Set([4]));
    expect(out.map((t) => t.academyBase)).toEqual([64, 60, 54, 72, 70]);
    expect(out[3]).toBe(teams[3]);
    expect(out[4]).toBe(teams[4]);
  });

  it("passes an unedited world through by reference", () => {
    expect(shiftAcademyBases(teams, [d1, d2, other], [d1, d2, other])).toBe(teams);
  });
});

describe("cutReputations", () => {
  const team = (tid: number, compId: number, reputation: number) => ({ tid, compId, reputation, hype: 0 }) as StoredTeam;
  const [d1, d2] = buildCompetitions([{ country: "Atlantis", d1Teams: 12, d2Teams: 12, strengthOffset: 4 }]);
  const teams = [team(0, d1.id, 60), team(1, d2.id, 30), team(2, d1.id, 50)];

  it("scales a weakened league's clubs by the new ceiling over the old", () => {
    const after = [{ ...d1, strengthOffset: 12 }, { ...d2, strengthOffset: 12 }];
    const ratio = leagueCeiling(after[0]) / leagueCeiling(d1);
    expect(ratio).toBeCloseTo(leagueCeiling(after[1]) / leagueCeiling(d2), 12);
    const out = cutReputations(teams, [d1, d2], after, new Set([2]));
    expect(out[0].reputation).toBeCloseTo(60 * ratio, 9);
    expect(out[1].reputation).toBeCloseTo(30 * ratio, 9);
    expect(out[2]).toBe(teams[2]);
  });

  it("leaves a strengthened or unedited league alone", () => {
    const stronger = [{ ...d1, strengthOffset: 0 }, { ...d2, strengthOffset: 0 }];
    expect(cutReputations(teams, [d1, d2], stronger)).toBe(teams);
    expect(cutReputations(teams, [d1, d2], [d1, d2])).toBe(teams);
  });
});

describe("a queued strength edit at the rollover", () => {
  it("moves the academies and the summer's intake, not the players already there", () => {
    const comps = buildCompetitions([
      { country: "Atlantis", d1Teams: 12, d2Teams: 12, strengthOffset: 0 },
      { country: "Lemuria", d1Teams: 12, strengthOffset: 0 },
    ]);
    let start = createLeagueState(SPECTATOR_TID, mulberry32(7), 7, "normal", comps);
    start = simThrough(start, "season", mulberry32(8));
    const atlantis = divisionsOf(start.competitions, "Atlantis");
    const edited = {
      ...start,
      pendingCompetitions: queueCountryEdit(start.competitions, undefined, "Atlantis",
        { ...leagueSpecFromDivisions(atlantis), strengthOffset: 8 })!,
    };
    const control = simOffseason(start, mulberry32(9));
    const after = simOffseason(edited, mulberry32(9));

    expect(after.pendingCompetitions).toBeUndefined();
    const isAtlantis = new Set(atlantis.map((c) => c.id));
    const base = new Map(control.teams.map((t) => [t.tid, t.academyBase]));
    for (const t of after.teams) {
      const shift = isAtlantis.has(t.compId) ? -8 : 0;
      expect(t.academyBase).toBeCloseTo(base.get(t.tid)! + shift, 9);
    }
    // Weakened, so the league's reputations are cut by the ceiling ratio; the
    // other country's are untouched.
    const ratio = leagueCeiling(after.competitions[0]) / leagueCeiling(control.competitions[0]);
    expect(ratio).toBeLessThan(1);
    const rep = new Map(control.teams.map((t) => [t.tid, t.reputation!]));
    for (const t of after.teams) {
      expect(t.reputation).toBeCloseTo(rep.get(t.tid)! * (isAtlantis.has(t.compId) ? ratio : 1), 9);
    }
    // Everyone who was here before the summer carries the same ratings either way.
    const existing = new Set(start.players.map((p) => p.pid));
    const ovr = new Map(control.players.map((p) => [p.pid, p.ovr]));
    for (const p of after.players) if (existing.has(p.pid)) expect(p.ovr).toBe(ovr.get(p.pid));
    // The summer's intake at Atlantis clubs comes in weaker; Lemuria's doesn't move.
    const intakeMean = (l: typeof after, atl: boolean) => {
      const club = new Map(l.teams.flatMap((t) => t.roster.map((pid) => [pid, t] as const)));
      const ovrs = l.players
        .filter((p) => !existing.has(p.pid) && club.has(p.pid) && isAtlantis.has(club.get(p.pid)!.compId) === atl)
        .map((p) => p.ovr);
      return ovrs.reduce((a, b) => a + b, 0) / ovrs.length;
    };
    expect(intakeMean(control, true) - intakeMean(after, true)).toBeGreaterThan(3);
    expect(Math.abs(intakeMean(control, false) - intakeMean(after, false))).toBeLessThan(1);
  }, 240_000);
});
