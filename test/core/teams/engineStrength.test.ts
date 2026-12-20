import { describe, it, expect } from "vitest";
import { mulberry32 } from "../../../src/engine/rng.js";
import { generateLeague } from "../../../src/core/league/generate.js";
import { leagueMatchData } from "../../../src/core/league/composites.js";
import { normalizeLeague } from "../../../src/core/league/normalize.js";
import { isSuspended } from "../../../src/core/suspensions.js";
import { computeTeamRating } from "../../../src/core/teams/teamRating.js";
import { teamSlots } from "../../../src/core/lineup/formations.js";
import { resolveXI } from "../../../src/core/lineup/resolveXI.js";
import { rawSquadComposites, engineStrengthByTid } from "../../../src/core/teams/engineStrength.js";
import type { Player } from "../../../src/core/players/types.js";
import type { StoredTeam } from "../../../src/core/teams/clubs.js";

function fixture() {
  const league = generateLeague(mulberry32(7));
  const teams = league.teams.map((t) => ({
    tid: t.tid, name: t.name, roster: t.roster, compId: t.compId, starters: null, formation: "4-3-3",
  })) as unknown as StoredTeam[];
  return { league, teams, players: league.players };
}

const ovrMap = (teams: StoredTeam[], byPid: Map<number, Player>) => new Map(teams.map((t) => [
  t.tid, computeTeamRating(t.roster.map((pid) => byPid.get(pid)!), t.starters, teamSlots(t)).ovr,
]));

/** Sideline a club's best players (injury or ban) without touching anyone else. */
function sideline(players: Player[], pids: number[], how: "injury" | "ban"): Player[] {
  const set = new Set(pids);
  return players.map((p) => !set.has(p.pid) ? p : how === "injury"
    ? { ...p, injury: { type: "Hamstring", gamesRemaining: 5 } } as Player
    : { ...p, suspension: { matchesRemaining: 2 } } as unknown as Player);
}

describe("rawSquadComposites", () => {
  it("normalized within the league, reproduces the composites the sim plays a league match with", () => {
    const { league, teams, players } = fixture();
    // A couple of injuries and a ban so the availability filter is exercised too.
    const t0 = league.teams[0].roster;
    const t1 = league.teams[1].roster;
    const hurt = sideline(sideline(players, [t0[0], t0[5]], "injury"), [t1[3]], "ban");
    const byPid = new Map(hurt.map((p) => [p.pid, p]));

    const ours = normalizeLeague(teams.map((t) => rawSquadComposites(t, byPid)!));
    const sim = leagueMatchData({ teams: league.teams, players: hurt }, { unavailable: isSuspended });
    sim.forEach((d, i) => expect(ours[i]).toEqual(d.composites));
  });
});

describe("engineStrengthByTid", () => {
  it("sits on the squad-OVR scale: same mean as the listed OVRs", () => {
    const { teams, players } = fixture();
    const byPid = new Map(players.map((p) => [p.pid, p]));
    const ovr = ovrMap(teams, byPid);
    const strength = engineStrengthByTid(teams, byPid, ovr);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean([...strength.values()])).toBeCloseTo(mean([...ovr.values()]), 6);
  });

  it("drops a club whose best players are injured or banned, while listed OVR does not move", () => {
    const { teams, players } = fixture();
    const byPid = new Map(players.map((p) => [p.pid, p]));
    const ovr = ovrMap(teams, byPid);
    const before = engineStrengthByTid(teams, byPid, ovr);

    const target = teams[4];
    const stars = target.roster
      .map((pid) => byPid.get(pid)!)
      .filter((p) => p.pos !== "GK")
      .sort((a, b) => b.ovr - a.ovr)
      .slice(0, 4)
      .map((p) => p.pid);
    for (const how of ["injury", "ban"] as const) {
      const hurt = new Map(sideline(players, stars, how).map((p) => [p.pid, p]));
      const after = engineStrengthByTid(teams, hurt, ovr);
      expect(after.get(target.tid)!).toBeLessThan(before.get(target.tid)! - 0.5);
    }
  });

  it("playing people out of position costs strength (slot fit counts)", () => {
    const { teams, players } = fixture();
    const byPid = new Map(players.map((p) => [p.pid, p]));
    const ovr = ovrMap(teams, byPid);
    const before = engineStrengthByTid(teams, byPid, ovr);

    const target = teams[2];
    const slots = teamSlots(target);
    const roster = target.roster.map((pid) => byPid.get(pid)!);
    const xi = resolveXI(roster, slots, null).map((p) => p.pid);
    // Swap the first centre-back with the striker: both still play, both out of position.
    const cb = slots.indexOf("CB");
    const st = slots.indexOf("ST");
    [xi[cb], xi[st]] = [xi[st], xi[cb]];
    const bent = teams.map((t) => (t.tid === target.tid ? { ...t, starters: xi } : t));
    const after = engineStrengthByTid(bent, byPid, ovr);
    expect(after.get(target.tid)!).toBeLessThan(before.get(target.tid)! - 0.5);
  });

  it("reusing the full-roster XI changes nothing, injured clubs included", () => {
    const { league, teams, players } = fixture();
    const hurt = sideline(players, [league.teams[0].roster[0], league.teams[3].roster[2]], "injury");
    const byPid = new Map(hurt.map((p) => [p.pid, p]));
    const ovr = ovrMap(teams, byPid);
    const xiByTid = new Map(teams.map((t) => [
      t.tid, resolveXI(t.roster.map((pid) => byPid.get(pid)!), teamSlots(t), t.starters),
    ]));
    expect(engineStrengthByTid(teams, byPid, ovr, xiByTid)).toEqual(engineStrengthByTid(teams, byPid, ovr));
  });
});
