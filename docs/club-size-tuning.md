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
