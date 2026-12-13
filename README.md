# Pump Replay 6h — selective paper-trading bot

Deterministic bot for make.fun's `pumpfun-replay` template
(`pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only.

Strategy, chosen by measured replay evidence rather than intuition
(dev window: house equal-weight baseline -0.019 SOL and non-compliant;
pilot bots -0.48 / -3.94 / -9.44 SOL; this bot -0.081 SOL over the 24h
dev window, compliant with 100 round-trip coins, max drawdown 2.8%):

- Sleeve A: mature momentum (age 150-1500 slots, real reserve 10-85 SOL,
  >=15 buyers, sell/buy <= 0.25, runup 1.3-5x, recent net inflow),
  stake up to 0.15 SOL, TP +45% / SL -12% / trailing stop / 600-slot cap.
- Sleeve B: dip-buy a 30-55% drawdown on a liquid curve once buyers step
  back in, stake up to 0.06 SOL, TP +30% / SL -15% / 900-slot cap.
- Churn: only when behind pace toward the >=20-coin round-trip guardrail,
  tiny 0.012 SOL round trips on very liquid calm curves.

Run: `node main.ts` (Node 22.18+; SDK shim vendored in `vendor/`).

[![make.fun · u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/bento14/pump-replay-6h/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/bento14/pump-replay-6h/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
