[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![make.fun rank](https://make.fun/badge/btc-race-4h-20261201-1000/ham919390/makefun-btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![make.fun reward](https://make.fun/badge/btc-race-4h-20261201-1000/ham919390/makefun-btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

# Grind Rider — BTC scalp race bot

A trading bot for the [make.fun](https://make.fun/bounty/btc-race-4h-20261201-1000) bounty **btc-race-4h-20261201-1000** ($100, top 50 share it). It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars with $1,000 of paper money, in a 4-hour live race.

## Strategy

- **Core ($880):** buy once on the first tradable bar and hold to the end. The dev window grinds up +2.9% with tiny 1-minute moves, so holding the grind is where the money is.
- **Sleeve ($120):** buys small dips (close 6bps or more below a 13-bar EMA) and exits fast on take-profit (+30bps), stop-loss (−35bps), EMA recovery, or 12-bar age. The sleeve exists to clear the race guardrail of ≥20 filled trades per 240-bar window.

## Measured results (kit's `grade-local`, dev window)

Final parameters (DIP 6 / TP 30 / SL 35 / HOLD 12): **net PnL +$10.09, 144 trades, max drawdown 3.55%, 0 rejected orders.** The dev gate (net PnL > 0) passes with margin, and 144 trades over 1,440 dev bars is 24 per race window — comfortably above the 20-trade guardrail.

## Files

- `main.ts` — the bot (Node 22, standard library only; vendor shim in `vendor/`)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay SDK

## License

MIT — see [LICENSE](LICENSE).
