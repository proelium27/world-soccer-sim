/**
 * Pools the JSONL rows scripts/realismAudit.ts writes and prints the sim side
 * of the docs/realism-audit.md tables.
 *
 *   npx tsx scripts/realismAuditPool.ts <dir-or-files...>
 *
 * Every figure is printed twice: "big5" (England/Spain/Italy/Germany/France
 * top flights, the benchmark's own leagues) and "all" (every tier-1 league).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const files = args.flatMap((a) => statSync(a).isDirectory()
  ? readdirSync(a).filter((f) => f.endsWith(".jsonl")).map((f) => join(a, f)) : [a]);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const rows: Row[] = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const BIG5 = new Set(["England", "Spain", "Italy", "Germany", "France"]);

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const pct = (k: number, n: number) => `${((100 * k) / Math.max(1, n)).toFixed(1)}% (${k}/${n})`;
const f2 = (x: number) => x.toFixed(2);
function pearson(x: number[], y: number[]) {
  const mx = mean(x), my = mean(y);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; }
  return a / Math.sqrt(b * c);
}
const z = (xs: number[]) => { const m = mean(xs); const sd = Math.sqrt(mean(xs.map((v) => (v - m) ** 2))) || 1; return xs.map((v) => (v - m) / sd); };
/** OLS of y on two standardized regressors; returns the two betas. */
function ols2(y: number[], a: number[], b: number[]) {
  const Y = z(y), A = z(a), B = z(b);
  const raa = mean(A.map((v) => v * v)), rbb = mean(B.map((v) => v * v)), rab = mean(A.map((v, i) => v * B[i]));
  const ray = mean(A.map((v, i) => v * Y[i])), rby = mean(B.map((v, i) => v * Y[i]));
  const det = raa * rbb - rab * rab;
  return [(rbb * ray - rab * rby) / det, (raa * rby - rab * ray) / det];
}
const groupBy = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k)!.push(x); }
  return m;
};

for (const mode of [...new Set(rows.map((r) => r.mode))]) {
  for (const scope of ["big5", "all"] as const) {
    const inScope = (r: Row) => r.mode === mode && (scope === "all" || BIG5.has(r.country));
    const teams = rows.filter((r) => r.k === "team" && inScope(r));
    const awards = rows.filter((r) => r.k === "awards" && inScope(r));
    const compIdsInScope = new Set(awards.map((a) => `${a.seed}|${a.comp}`));
    const att = rows.filter((r) => r.k === "att" && r.mode === mode && compIdsInScope.has(`${r.seed}|${r.comp}`));
    if (teams.length === 0) continue;
    const seasons = groupBy(teams, (r) => `${r.seed}|${r.season}|${r.comp}`);
    console.log(`\n================ mode=${mode} scope=${scope}: ${seasons.size} league-seasons, seeds ${[...new Set(teams.map((t) => t.seed))].join(",")} ================`);

    // ---------- A. team ----------
    let favTitle = 0, favPos: number[] = [], top3Rel = 0, top3N = 0, top4BotHalf = 0, top4N = 0;
    let engFavTitle = 0, spear: number[] = [], spearEng: number[] = [], champPts: number[] = [], lastPts: number[] = [];
    let champPowerRank: number[] = [], relegPowerRank: number[] = [];
    let top3RelForm = 0, top3BotHalfForm = 0;
    const gapVsTitle: { gap: number; won: boolean }[] = [];
    for (const g of seasons.values()) {
      const n = g[0].n;
      const fav = g.find((t) => t.pRank === 1)!;
      if (fav.champ) favTitle++;
      favPos.push(fav.pos);
      const efav = g.find((t) => t.eRank === 1)!;
      if (efav.champ) engFavTitle++;
      const second = g.find((t) => t.pRank === 2)!;
      gapVsTitle.push({ gap: fav.power - second.power, won: fav.champ });
      for (const t of g) {
        if (t.pRank <= 3) { top3N++; if (t.releg) { top3Rel++; if (t.form < 0) top3RelForm++; } }
        if (t.pRank <= 4) { top4N++; if (t.pos > n / 2) { top4BotHalf++; if (t.form < 0) top3BotHalfForm++; } }
        if (t.champ) champPowerRank.push(t.pRank);
        if (t.releg) relegPowerRank.push(t.pRank);
      }
      const d2 = g.reduce((a, t) => a + (t.pRank - t.pos) ** 2, 0);
      spear.push(1 - (6 * d2) / (n * (n * n - 1)));
      const e2 = g.reduce((a, t) => a + (t.eRank - t.pos) ** 2, 0);
      spearEng.push(1 - (6 * e2) / (n * (n * n - 1)));
      const sorted = [...g].sort((a, b) => a.pos - b.pos);
      champPts.push((38 * sorted[0].pts) / sorted[0].played);
      lastPts.push((38 * sorted.at(-1)!.pts) / sorted.at(-1)!.played);
    }
    const S = seasons.size;
    console.log("A. TEAM");
    console.log(`  power #1 wins title            ${pct(favTitle, S)}   (engine-composite #1: ${pct(engFavTitle, S)})`);
    console.log(`  power #1 avg finish            ${f2(mean(favPos))}  median ${median(favPos)}  worst ${Math.max(...favPos)}`);
    console.log(`  power #1 finish dist           ${[1, 2, 3, 4, 5].map((k) => `${k}:${favPos.filter((p) => p === k).length}`).join(" ")} 6+:${favPos.filter((p) => p >= 6).length}`);
    console.log(`  top-3 power relegated          ${pct(top3Rel, top3N)}  (of which season-from-hell form: ${top3RelForm})`);
    console.log(`  top-4 power in bottom half     ${pct(top4BotHalf, top4N)}  (with -form: ${top3BotHalfForm})`);
    console.log(`  Spearman power vs finish       mean ${f2(mean(spear))}  median ${f2(median(spear))}  (engine composites: ${f2(mean(spearEng))})`);
    console.log(`  champion pts /38               ${f2(mean(champPts))}   last place ${f2(mean(lastPts))}`);
    console.log(`  champion's power rank          mean ${f2(mean(champPowerRank))}  dist ${[1, 2, 3, 4].map((k) => `${k}:${champPowerRank.filter((p) => p === k).length}`).join(" ")} 5+:${champPowerRank.filter((p) => p >= 5).length}`);
    console.log(`  relegated clubs' power rank    mean ${f2(mean(relegPowerRank))}  top-half-power share ${pct(relegPowerRank.filter((p) => p <= 10).length, relegPowerRank.length)}`);
    const gb = (lo: number, hi: number) => { const s = gapVsTitle.filter((x) => x.gap >= lo && x.gap < hi); return `${pct(s.filter((x) => x.won).length, s.length)}`; };
    console.log(`  fav title rate by power gap to #2: <1 ${gb(0, 1)} | 1-2 ${gb(1, 2)} | 2-4 ${gb(2, 4)} | 4+ ${gb(4, 99)}`);
    const powerSpread = [...seasons.values()].map((g) => { const p = g.map((t) => t.power); return Math.max(...p) - Math.min(...p); });
    console.log(`  squad power spread #1-#last    mean ${f2(mean(powerSpread))} OVR pts`);
    // Title concentration over the first 10 seasons of each league (real Big 5
    // 2015-16..2024-25: 3.2 distinct champions, top club ~66% of titles).
    const byLeague = groupBy(teams.filter((t) => t.champ), (t) => `${t.seed}|${t.comp}`);
    const distinct: number[] = [], domShare: number[] = [];
    for (const cs of byLeague.values()) {
      const f0 = Math.min(...cs.map((c) => c.season));
      const ten = cs.filter((c) => c.season < f0 + 10);
      if (ten.length < 10) continue;
      const counts = [...groupBy(ten, (c) => String(c.tid)).values()].map((v) => v.length);
      distinct.push(counts.length); domShare.push(Math.max(...counts) / ten.length);
    }
    console.log(`  per 10 seasons: distinct champions ${f2(mean(distinct))}  top club's title share ${(100 * mean(domShare)).toFixed(0)}%  (n=${distinct.length} leagues)`);
    // Does predictability decay as the world ages?
    const first = new Map<number, number>();
    for (const t of teams) first.set(t.seed, Math.min(first.get(t.seed) ?? 1e9, t.season));
    const byIdx = groupBy([...seasons.values()], (g) => String(Math.floor((g[0].season - first.get(g[0].seed)!) / 3)));
    for (const [idx, gs] of [...byIdx].sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const sp = gs.map((g) => { const n = g[0].n; return 1 - (6 * g.reduce((a, t) => a + (t.pRank - t.pos) ** 2, 0)) / (n * (n * n - 1)); });
      const spread = gs.map((g) => { const p = g.map((t) => t.power); return Math.max(...p) - Math.min(...p); });
      const gap = gs.map((g) => g.find((t) => t.pRank === 1).power - g.find((t) => t.pRank === 2).power);
      const top4 = gs.map((g) => { const s = [...g].sort((a, b) => b.power - a.power); return s[0].power - s[4].power; });
      const fav = gs.filter((g) => g.find((t) => t.pRank === 1).champ).length;
      const spE = gs.map((g) => { const n = g[0].n; return 1 - (6 * g.reduce((a, t) => a + (t.eRank - t.pos) ** 2, 0)) / (n * (n * n - 1)); });
      const ovrE = gs.map((g) => { const n = g[0].n; return 1 - (6 * g.reduce((a, t) => a + (t.eRank - t.pRank) ** 2, 0)) / (n * (n * n - 1)); });
      const cp = gs.map((g) => { const c = [...g].sort((a, b) => a.pos - b.pos)[0]; return (38 * c.pts) / c.played; });
      const z1 = gs.map((g) => (Math.max(...g.map((t) => t.engine)) - 0.5) / 0.08);
      const skew = gs.map((g) => { const p = g.map((t) => t.power); const m = mean(p); const sd = Math.sqrt(mean(p.map((x) => (x - m) ** 2))); return mean(p.map((x) => ((x - m) / sd) ** 3)); });
      console.log(`  seasons ${Number(idx) * 3 + 1}-${Number(idx) * 3 + 3}: top club's engine z ${f2(mean(z1))}  power skew ${(mean(skew) >= 0 ? "+" : "") + f2(mean(skew))}`);
      console.log(`  seasons ${Number(idx) * 3 + 1}-${Number(idx) * 3 + 3}: Spearman ${f2(mean(sp))} (engine ${f2(mean(spE))}, power-vs-engine ${f2(mean(ovrE))})  power spread ${f2(mean(spread))}  #1-#2 gap ${f2(mean(gap))}  #1-#5 gap ${f2(mean(top4))}  fav title ${pct(fav, gs.length)}  champ pts/38 ${f2(mean(cp))}`);
    }
    if (mode === "user") {
      const u = teams.filter((t) => t.user);
      console.log(`  USER club (world #1 power) n=${u.length}: title ${pct(u.filter((t) => t.champ).length, u.length)}  avg finish ${f2(mean(u.map((t) => t.pos)))}  dist ${u.map((t) => t.pos).join(",")}`);
    }

    // ---------- B. players ----------
    const gbs = awards.map((a) => ({ ...a.gb, n: a.n, totalGoals: a.totalGoals })).filter((x) => x.pid !== undefined);
    console.log("B. PLAYERS (Golden Boot)");
    console.log(`  winner goals                   mean ${f2(mean(gbs.map((x) => (38 * x.goals) / x.apps)))} per-38-apps; raw mean ${f2(mean(gbs.map((x) => x.goals)))} median ${median(gbs.map((x) => x.goals))}`);
    console.log(`  share of league goals          ${(100 * mean(gbs.map((x) => x.goals / x.totalGoals))).toFixed(2)}%`);
    console.log(`  winner position                ${[...groupBy(gbs, (x) => x.pos)].map(([k, v]) => `${k}:${v.length}`).join(" ")}`);
    console.log(`  winner OVR rank at his pos     median ${median(gbs.map((x) => x.ovrRankAtPos))}  mean ${f2(mean(gbs.map((x) => x.ovrRankAtPos)))}  #1: ${pct(gbs.filter((x) => x.ovrRankAtPos === 1).length, gbs.length)}  top-3: ${pct(gbs.filter((x) => x.ovrRankAtPos <= 3).length, gbs.length)}`);
    console.log(`  winner OVR percentile at pos   mean ${f2(mean(gbs.map((x) => x.ovrPct)))}  below pos median: ${pct(gbs.filter((x) => x.ovrPct < 0.5).length, gbs.length)}`);
    console.log(`  winner finishing pct at pos    mean ${f2(mean(gbs.map((x) => x.finPct)))}`);
    console.log(`  winner's club finish           top-3 ${pct(gbs.filter((x) => x.teamPos <= 3).length, gbs.length)}  champion ${pct(gbs.filter((x) => x.teamPos === 1).length, gbs.length)}  bottom half ${pct(gbs.filter((x) => x.teamPos > x.n / 2).length, gbs.length)}  mean ${f2(mean(gbs.map((x) => x.teamPos)))}`);
    console.log(`  winner's club power rank       mean ${f2(mean(gbs.map((x) => x.teamPRank)))}  top-3 ${pct(gbs.filter((x) => x.teamPRank <= 3).length, gbs.length)}`);
    console.log(`  winner OVR (abs)               mean ${f2(mean(gbs.map((x) => x.ovr)))}  min ${Math.min(...gbs.map((x) => x.ovr))}`);
    for (const pos of ["ST", "W", "AM"]) {
      const a = att.filter((x) => x.pos === pos);
      if (a.length < 20) continue;
      const gpa = a.map((x) => x.goals / x.apps);
      // within-league z so league quality differences don't leak in
      const byL = groupBy(a, (x) => `${x.seed}|${x.season}|${x.comp}`);
      const zo: number[] = [], zt: number[] = [], zg: number[] = [], zf: number[] = [];
      for (const g of byL.values()) {
        if (g.length < 4) continue;
        zo.push(...z(g.map((x) => x.ovr))); zt.push(...z(g.map((x) => x.teamGF / x.played)));
        zg.push(...z(g.map((x) => x.goals / x.apps))); zf.push(...z(g.map((x) => x.fin)));
      }
      const [bo, bt] = ols2(zg, zo, zt);
      console.log(`  ${pos} (n=${a.length}) goals/app: r(ovr) ${f2(pearson(zo, zg))}  r(finishing) ${f2(pearson(zf, zg))}  r(team GF/g) ${f2(pearson(zt, zg))}  r(ovr,teamGF) ${f2(pearson(zo, zt))}  | beta ovr ${f2(bo)} team ${f2(bt)}  | mean goals ${f2(mean(a.map((x) => x.goals)))} max ${Math.max(...a.map((x) => x.goals))}`);
      void gpa;
    }
    // Top-5 scorers per league: how many are from top-4 power clubs / are the best-OVR strikers?
    const stsByL = groupBy(att.filter((x) => x.pos === "ST"), (x) => `${x.seed}|${x.season}|${x.comp}`);
    let bestStGoalsRank: number[] = [];
    for (const g of stsByL.values()) {
      const best = [...g].sort((a, b) => b.ovr - a.ovr)[0];
      const rank = 1 + g.filter((x) => x.goals > best.goals).length;
      bestStGoalsRank.push(rank);
    }
    // How much of the spread in striker goal tallies is skill rather than luck?
    // For a fixed expected rate, Poisson noise alone gives var = mean, so
    // (var - mean) / var is the share of variance that is real differences.
    const reg = att.filter((x) => x.pos === "ST" && x.apps >= 30);
    if (reg.length > 20) {
      const g = reg.map((x) => x.goals);
      const m = mean(g), v = mean(g.map((y) => (y - m) ** 2));
      const top = [...stsByL.values()].map((l) => [...l].sort((a, b) => b.ovr - a.ovr)[0].goals);
      console.log(`  ST 30+ apps: goals mean ${f2(m)} sd ${f2(Math.sqrt(v))}; skill share of variance ${(100 * Math.max(0, (v - m) / v)).toFixed(0)}% (rest is Poisson luck)`);
      const xo = reg.map((x) => x.ovr), yg = reg.map((x) => (38 * x.goals) / x.apps);
      const slope = pearson(xo, yg) * Math.sqrt(mean(yg.map((y) => (y - mean(yg)) ** 2))) / Math.sqrt(mean(xo.map((y) => (y - mean(xo)) ** 2)));
      const lo = reg.filter((x) => x.ovr <= 72), hi = reg.filter((x) => x.ovr >= 85);
      console.log(`  ST goals per 38 apps: +${f2(slope)} per OVR point; OVR<=72 mean ${f2(mean(lo.map((x) => (38 * x.goals) / x.apps)))} (n=${lo.length}) vs OVR>=85 mean ${f2(mean(hi.map((x) => (38 * x.goals) / x.apps)))} (n=${hi.length})`);
      console.log(`  best-OVR ST per league scores  mean ${f2(mean(top))}  vs Golden Boot winner ${f2(mean(gbs.map((x) => x.goals)))}`);
    }
    console.log(`  best-OVR ST's goals rank among league STs  median ${median(bestStGoalsRank)}  is #1: ${pct(bestStGoalsRank.filter((r) => r === 1).length, bestStGoalsRank.length)}  top-3: ${pct(bestStGoalsRank.filter((r) => r <= 3).length, bestStGoalsRank.length)}`);

    // ---------- C. awards ----------
    console.log("C. AWARDS");
    console.log(`  POTY in TOTS                   ${pct(awards.filter((a) => a.potyInXI).length, awards.length)}   Golden Boot in TOTS ${pct(awards.filter((a) => a.gbInXI).length, awards.length)}`);
    const potys = awards.map((a) => ({ ...a.poty, n: a.n })).filter((x) => x.pid !== undefined);
    console.log(`  POTY club finish               top-3 ${pct(potys.filter((x) => x.teamPos <= 3).length, potys.length)}  champion ${pct(potys.filter((x) => x.teamPos === 1).length, potys.length)}  bottom half ${pct(potys.filter((x) => x.teamPos > x.n / 2).length, potys.length)}`);
    console.log(`  POTY OVR rank at pos           median ${median(potys.map((x) => x.ovrRankAtPos))}  league-wide OVR pct mean ${f2(mean(potys.map((x) => x.leagueOvrPct)))}  pos: ${[...groupBy(potys, (x) => x.pos)].map(([k, v]) => `${k}:${v.length}`).join(" ")}`);
    const xi = awards.flatMap((a) => a.xi.filter(Boolean).map((x: Row) => ({ ...x, n: a.n })));
    console.log(`  TOTS members                   n=${xi.length}`);
    console.log(`  TOTS OVR pct at pos            mean ${f2(mean(xi.map((x) => x.ovrPct)))}  below pos median ${pct(xi.filter((x) => x.ovrPct < 0.5).length, xi.length)}  bottom quartile ${pct(xi.filter((x) => x.ovrPct < 0.25).length, xi.length)}`);
    console.log(`  TOTS OVR rank at pos           median ${median(xi.map((x) => x.ovrRankAtPos))}  rank>10: ${pct(xi.filter((x) => x.ovrRankAtPos > 10).length, xi.length)}`);
    console.log(`  TOTS club finish               top-4 ${pct(xi.filter((x) => x.teamPos <= 4).length, xi.length)}  bottom half ${pct(xi.filter((x) => x.teamPos > x.n / 2).length, xi.length)}  bottom-3 ${pct(xi.filter((x) => x.teamPos > x.n - 3).length, xi.length)}`);
    console.log(`  TOTS from champion             ${pct(xi.filter((x) => x.teamPos === 1).length, xi.length)}  (avg per XI ${f2(xi.filter((x) => x.teamPos === 1).length / awards.length)})`);
    const perXIbottom = awards.map((a) => a.xi.filter((x: Row) => x && x.teamPos > a.n / 2).length);
    console.log(`  XIs with >=1 bottom-half player ${pct(perXIbottom.filter((k) => k > 0).length, awards.length)}  mean per XI ${f2(mean(perXIbottom))}`);
    const best = awards.flatMap((a) => a.bestAtPosInXI);
    console.log(`  best-OVR player at pos in TOTS ${pct(best.filter((b: Row) => b.inXI).length, best.length)}`);
    const byPos = groupBy(xi, (x) => x.pos);
    console.log(`  TOTS OVR pct by pos            ${[...byPos].map(([k, v]) => `${k} ${f2(mean(v.map((x) => x.ovrPct)))}`).join("  ")}`);
  }
}
