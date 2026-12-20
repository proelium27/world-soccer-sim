/**
 * Engine ceiling: expected points over 38 games for a club whose five match
 * composites all sit `z` league standard deviations above average
 * (composite = 0.5 + NORMALIZE_K(0.08) * z), against 19 opponents spread like a
 * normal league. Shows how far clear of its league a club has to be for the
 * engine to produce a real-world champion's ~90 points. docs/realism-audit.md.
 *
 *   npx tsx scripts/realismCeilingProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { simMatch } from "../src/engine/matchSim.js";
import { makeTeam } from "../src/engine/composites.js";
const rng = mulberry32(7);
// 19 opponents at evenly spaced z in N(0,1) quantiles, K=0.08
const zs = Array.from({ length: 19 }, (_, i) => { const p = (i + 0.5) / 19; // probit approx
  const t = Math.sqrt(-2 * Math.log(p < 0.5 ? p : 1 - p)); const z = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3); return p < 0.5 ? -z : z; });
for (const zTop of [1.5, 2, 3, 4.36, 5.6]) {
  const c = Math.min(0.95, 0.5 + 0.08 * zTop);
  const me = makeTeam("me", { attack: c, finishing: c, defense: c, keeping: c, control: c });
  let pts = 0; const N = 300; const season: number[] = [];
  for (let k = 0; k < N; k++) { let sp = 0;
    for (const z of zs) { const o = 0.5 + 0.08 * z; const opp = makeTeam("o", { attack: o, finishing: o, defense: o, keeping: o, control: o });
      const h = simMatch(rng, me, opp); sp += h.home > h.away ? 3 : h.home === h.away ? 1 : 0;
      const a = simMatch(rng, opp, me); sp += a.away > a.home ? 3 : a.home === a.away ? 1 : 0; }
    season.push(sp); pts += sp; }
  season.sort((a, b) => a - b);
  console.log(`z ${zTop} (composite ${c.toFixed(2)}): mean ${(pts / N).toFixed(1)} pts/38, p5 ${season[Math.floor(N * 0.05)]}, p95 ${season[Math.floor(N * 0.95)]}`);
}
