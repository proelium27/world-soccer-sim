# Club size: tuning log

Approach B from `docs/realism-audit.md` (branch `claude/realism-audit`), approved by the user 2026-12-20: a hidden club size (giant / big / mid / small) that earns money and that the AI defends. Everything here is measured with `scripts/realismAudit.ts` + `scripts/realismAuditPool.ts` (all-AI worlds, Big 5 top flights) unless noted.

## Targets (Big 5, seasons 10-15)

| Metric | `main` (4 seeds) | Target |
|---|---|---|
| Founding top 3: mean squad rank | 7.7-10.2 by season 15 (2 seeds) | ≤ ~3 |
| #1-#5 squad gap | 1.4-1.9 OVR | ≥ 3 OVR |
| Best squad wins the title | 13-23% | 45-60% |
| Different champions per decade | 6.35 | 3-4.5 |

## Round 1: income 60M/25M, targets +6/+3/0/−3, hunger 0.08/pt (max 0.6), keep premium 0.3/0.15, player picks the biggest bidder

2 seeds × 15 seasons. **Failed: back to `main` by seasons 10-15.**

| Seasons | #1-#5 gap | Best squad wins | Rank correlation |
|---|---|---|---|
| 1-3 | 3.88 | 33% | 0.82 |
| 4-6 | 3.57 | 43% | 0.69 |
| 10-12 | 1.91 | 23% | 0.56 |
| 13-15 | 1.73 | 17% | 0.56 |

Distinct champions/decade 5.6.

**Diagnosis:** the top doesn't fall in absolute terms. The #1 squad stays ~85-86 OVR throughout (`main` too), while the league mean rises 78 → 82 and last place 70 → 77. Leagues compress from below; giants just don't pull away.

## Round 2: + generation head start (top-flight giants +5, big +2, zero-sum), income 70M/30M, targets +8/+4, hunger 0.1/pt (max 0.8), keep 0.4/0.2

2 seeds × 15 seasons. Giants' mean squad rank by block: **1.6 → 2.1 → 6.1**. Titles by size:

| Seasons | Giants | Big | Mid | Small |
|---|---|---|---|---|
| 1-5 | 40 of 50 | 7 | 3 | 0 |
| 6-10 | 21 | 18 | 6 | 5 |
| 11-15 | 8 | 11 | 16 | 15 |

The head start works, but it decays after season 10.

**Diagnostic (`scripts/clubSizeDiagProbe.ts`, seed 1):** giants buy 6-7 players a season, but averaging 70-75 OVR against their own 85 squad. Their budgets fall from ~£250M (season 4) to ~£100-125M with £55-60M of wages, against ~£90M+ asking prices for stars. Money binds.

## Round 3: income raised to 160M / 60M (scaled by league)

1 seed × 15 seasons.

| Seasons | #1-#5 gap | Best squad wins | Champion pts/38 |
|---|---|---|---|
| 1-3 | 5.51 | 53% | 87 |
| 4-6 | 5.12 | 33% | |
| 7-9 | 3.87 | 40% | |
| 10-12 | 2.91 | 33% | |
| 13-15 | 2.22 | 50% | |

Giants' squad rank 1.5 → 1.8 → 2.7. Better than round 2, still fading. Top-3 squads relegated 0.5%; top-4 squads in the bottom half 7.9% (`main` 15.8%).

**Diagnostic on round 3:** even with £150-275M budgets, giants still buy ~6-7 players a season at ~74 OVR. Money is no longer the block. Star deals don't clear the seller's asking price: the seller values his star against its own second-best at that position, while the giant values him only against its already-strong starter.

## Round 4: + star premium for big clubs (giant +30%, big +15% for any upgrade), hunger 0.25/pt (max +100%)

1 seed × 15 seasons.

| Seasons | #1-#5 gap | Best squad wins | Giants' squad rank | Titles: giant / big / mid / small |
|---|---|---|---|---|
| 1-5 | 5.3 | 40% | 1.5 | 17 / 8 / 0 / 0 |
| 6-10 | 3.5 | 20% | 1.8 | 11 / 6 / 5 / 3 |
| 11-15 | 1.6 | 7% | 3.8 | 6 / 6 / 5 / 8 |

No better than round 3.

## Where this stands

Every market lever moved the first ~10 seasons and none held after that: money (×2.7 in round 3), a defended target, the player picking the biggest club, a star premium and strong hunger. Across all rounds, the `main` comparison shows the same underlying fact. **The top doesn't fall; everyone else rises.** The #1 squad stays ~85-86 OVR, while the league mean rises ~4 OVR and last place ~7 over 15 seasons. That's the development model: `growthDamping` throttles growth from 76 OVR up (`GROWTH_DAMPING_START`, `constants.ts`), so every squad converges toward the damping zone, and elite players are too scarce for a few clubs to buy their way above it for long.

Two ways forward need a user call, because they touch a core invariant or a scoped-out item:
- **Development edge at big clubs:** players at giants/big clubs grow a little more and decline a little slower ("better facilities"). It counters the measured −0.9 OVR/yr drag at the top directly. Risk: the anti-inflation equilibrium (core invariant; dynasty audits) and the user's club gets it too.
- **The sd floor (option C):** stop the engine reading a compressing league as more even. It doesn't keep giants ahead in squad terms, but it keeps whatever gap remains decisive.
- Or **accept the partial result:** about a decade of giant dominance from each new world, then a more open era.

## Round 5: + development edge (user call 2026-12-21). Gains ×1.3 / losses ×0.7 at giants, ×1.15 / ×0.85 at big clubs

Applied after every progression draw (hash-rounded, so the mean is exact and no shared rng moves). 1 seed × 15 seasons:

| Seasons | #1-#5 gap | Best squad wins | Giants' squad rank | Titles: giant / big / mid / small |
|---|---|---|---|---|
| 1-5 | 5.4 | 33% | 1.5 | 14 / 9 / 2 / 0 |
| 6-10 | 4.1-5.1 | 33% | 1.5 | 16 / 5 / 3 / 1 |
| 11-15 | 3.0-3.6 | 30-40% | 1.6 | 11 / 6 / 1 / 2 |

**First round where the giants hold all the way through.** The #1-#5 gap target (≥3) is met. Still short: the best squad wins 30-40% (target 45-60%) and there are 5.0 champions per decade (target 3-4.5). Part of that is structural: each league's two giants started with the same head start, so they split titles.

## Round 6: uneven head start [7, 4, 2, 2, 2], development edge 1.4 / 0.6 (giant) and 1.2 / 0.8 (big)

1 seed × 15 seasons. **Meets the realism targets:**

| Metric | Round 6 | Target | `main` |
|---|---|---|---|
| Best squad wins, all seasons / seasons 10-15 | 59% / 47% | 45-60% | 13-23% |
| Champions per decade | 3.4 | 3-4.5 | 6.35 |
| Top club's title share | 62% | ~66% real | 32% |
| #1-#5 gap, seasons 10-15 | 3.9 / 2.9 | ≥3 | 1.4-1.9 |
| Giants' squad rank, seasons 11-15 | 1.6 | ≤3 | — |
| Top-4 squad in bottom half | 3.3% | ~2% real | 16% |
| Top-3 squad relegated | 0.4% | 0 real | 0.9% |

Titles by size (giant / big / mid / small): 23 / 2 / 0 / 0 in seasons 1-5, 19 / 4 / 2 / 0 in seasons 6-10, 16 / 6 / 1 / 2 in seasons 11-15.

## Gate: `weakLeaguesAudit`, 20 seasons, seed 1. **FAILS**

| | `main` seed 1 | Branch seed 1 |
|---|---|---|
| Solvency | SOLVENT, 0 clubs in deficit | **DEFICIT**: min −£23.6M (season 1, Italy); 15 / 882 at once; deficit in 6 of 42 samples |
| BIG4 D1 mean OVR at season 21 | 71.0 | **76.4** |
| France / Serbia D1 at season 21 | 66.2 / 58.0 | 72.8 / 60.4 |
| BIG4→Serbia | 12.99 | **16.04** (ladder widens) |
| Ladder | OK | OK, but Greece→Scotland −1.87 on this seed (`main` seed 3 shows the same rung at −1.03, so that one is noise) |

- **The season-1 deficits are mechanical:** giants are generated stronger, so their opening wage bill is bigger, while size income only arrives at settlement. Fixed: a one-season size-income grant at world creation (`leagueState.ts`). Whether deficits remain later is unmeasured.
- **The OVR rise is the open problem.** Big 5 top-flight squad power by seasons 11-15 (`realismAudit`, seed 1): `main` 81.9, round 1 (market only, no edge) 83.2, round 4 83.1, round 5 83.7, round 6 84.1. So the market levers add ~1.3 to the top flights (talent pulled up from weaker leagues: the ladder widening) and the development edge ~1 more. The audit's all-player D1 mean moves much more (+5.4). The ledger warns that estimator moves with roster make-up (squad mix, prospects carried), so part of that +5 may be composition rather than inflation. It is still the core anti-inflation invariant, though, and not mine to wave through.
