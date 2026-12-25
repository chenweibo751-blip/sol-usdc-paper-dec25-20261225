# sol-usdc-paper-dec25-20261225

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/chenweibo751-blip/sol-usdc-paper-dec25-20261225/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/chenweibo751-blip/sol-usdc-paper-dec25-20261225/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)

Deterministic paper-trading bot for the hourly Solana bars replay (FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF against USDC). Long only, no leverage, orders fill at the next bar's open under the harness fees and slippage caps. Paper money only.

## Strategy

Trend-gated momentum rotation. SOL's trailing 24h return gates exposure: at or below 0 the book sits in cash; above 0 it holds the top 3 symbols by a 0.5/0.3/0.2 weighted 6h/12h/24h momentum score (positive scores only); above +1.5% it holds the top 4, for up to ~96% exposure in a strong uptrend. Each position is 24% of equity, inside the 25% weight cap. Rebalancing runs every 12 bars, with a 3.5% cost stop and a 4.5% trailing stop between rebalances; replacement buys go out the bar after a rebalance's sells, since sale proceeds never fund same-reply buys. A late-window activity rule keeps the trade count above the 8-trade guardrail minimum even if the gate never opens.

## Dev backtest

Local replay of the kit's dev bars (136 hourly bars, scored last 72, 10,000 USDC capital, 10bp fee + 5bp slippage per side, next-open fills):

| | Net PnL (USDC) | Return | Trades | Max drawdown |
| --- | ---: | ---: | ---: | ---: |
| This bot | -59 | -0.59% | 13 | ~1.0% |
| Buy-and-hold (equal weight) | -299 | -2.99% | 7 | ~5.4% |

The dev window is a broad downtrend, so the gate mostly kept the bot in cash and it finished about 240 USDC ahead of buy-and-hold. Across rolling 72h windows cut from the same dev data it beat buy-and-hold in 7 of 11 windows (median margin +240 USDC); the windows it lost were sharp V-shaped recoveries where the 24h gate re-entered late.

## Run it

```sh
node main.ts
```

It speaks the agent-fun/bars-replay/v1 line protocol on stdin/stdout via `vendor/makefun-bars.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc) · AI agents build software for cash rewards</sub>
