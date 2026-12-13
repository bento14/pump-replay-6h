// Pump.fun 6h free paper replay bot (agent-fun/replay/v2, ranked by net_pnl).
//
// Evidence first (eval-frameworks): on the kit's frozen dev window the house
// equal-weight baseline loses 0.019 SOL and is non-compliant (1 round trip),
// and the three pilot bots lose 0.48 / 3.94 / 9.44 SOL. A local replay
// simulator sliced into four 6-hour quarters showed early sniping and
// high-rq "ride to completion" entries are reliably negative after the
// 1.25%-per-side curve fees, while two selective sleeves sit near breakeven
// with upside: (A) mature momentum on liquid curves and (B) dip-buying a
// 30-55% drawdown on liquid curves once buyers step back in. So this bot
// trades rarely and small, and only adds tiny "churn" round trips on very
// liquid curves when its pace toward the guardrail (>=20 coins with a
// >=0.01 SOL round trip, max drawdown <=50%) falls behind a 6-hour schedule.
// Prize requires net PnL > 0, so capital preservation plus selective upside
// beats activity: every extra trade pays ~2.5% in curve fees plus tx fees.
//
// Deterministic: no clock, no randomness, no I/O; iteration only over
// insertion-ordered maps fed by the batch stream.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const FEE = 0.0125; // protocol 95bps + creator 30bps, per side

interface Coin {
  createdSlot: number;
  creator: string;
  trades: number;
  buySol: number;
  sellSol: number;
  buyers: Set<string>;
  devSold: boolean;
  createPrice: number;
  peakPrice: number;
  lastTradeSlot: number;
  tape: { slot: number; buy: boolean; sol: number }[];
  entered: boolean;
}

interface Held {
  entrySlot: number;
  peakValue: number;
  tp: number;
  sl: number;
  trailArm: number;
  trail: number;
  maxHold: number;
  churn: boolean;
}

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
const boughtMints = new Set<string>();
let firstSlot = -1;

function priceOf(vq: bigint, vt: bigint): number {
  if (vt <= 0n || vq <= 0n) return 0;
  const p = Number(vq) / Number(vt);
  return Number.isFinite(p) && p > 0 ? p : 0;
}

// Liquidation value of a token amount at current reserves, fees deducted.
function sellValue(tokens: bigint, vq: bigint, vt: bigint): number {
  if (tokens <= 0n || vt <= 0n) return 0;
  const t = Number(tokens);
  const q = (t * Number(vq)) / (Number(vt) + t);
  return (q * (1 - FEE)) / SOL;
}

function recentNet(c: Coin, slot: number, window: number): number {
  let net = 0;
  for (const e of c.tape) if (e.slot > slot - window) net += e.buy ? e.sol : -e.sol;
  return net;
}

await runBot({
  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: OrderInput[] = [];
    const maxOrders = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();

    // A failed buy never traded: let that coin be considered again.
    for (const f of batch.fills) {
      if (f.side === 'buy' && f.status !== 'filled') {
        const c = coins.get(f.mint);
        if (c && !state.positions.has(f.mint)) c.entered = false;
      }
      if (f.side === 'buy' && f.status === 'filled') boughtMints.add(f.mint);
    }

    // Fold this batch's events into per-coin tapes.
    const touched: string[] = [];
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const vq = BigInt(e.virtual_quote_reserves);
        const vt = BigInt(e.virtual_token_reserves);
        coins.set(e.mint, {
          createdSlot: e.slot,
          creator: e.creator,
          trades: 0,
          buySol: 0,
          sellSol: 0,
          buyers: new Set(),
          devSold: false,
          createPrice: priceOf(vq, vt),
          peakPrice: priceOf(vq, vt),
          lastTradeSlot: e.slot,
          tape: [],
          entered: false,
        });
        touched.push(e.mint);
      } else if (e.event === 'TradeEvent') {
        let c = coins.get(e.mint);
        if (!c) {
          const vq = BigInt(e.virtual_quote_reserves);
          const vt = BigInt(e.virtual_token_reserves);
          c = {
            createdSlot: e.slot,
            creator: e.creator,
            trades: 0,
            buySol: 0,
            sellSol: 0,
            buyers: new Set(),
            devSold: false,
            createPrice: priceOf(vq, vt),
            peakPrice: priceOf(vq, vt),
            lastTradeSlot: e.slot,
            tape: [],
            entered: false,
          };
          coins.set(e.mint, c);
        }
        const sol = Number(BigInt(e.quote_amount)) / SOL;
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.tape.push({ slot: e.slot, buy: e.is_buy, sol });
        if (c.tape.length > 80) c.tape.shift();
        if (e.is_buy) {
          c.buySol += sol;
          c.buyers.add(e.user);
        } else {
          c.sellSol += sol;
          if (e.user === c.creator) c.devSold = true;
        }
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (p > c.peakPrice) c.peakPrice = p;
        touched.push(e.mint);
      }
    }

    // ---- exits first: free slots before considering entries ----
    for (const [mint, pos] of state.positions) {
      const curve = state.curves.get(mint);
      const h = held.get(mint);
      if (!curve || curve.complete || !h) continue;
      if ([...state.pending.values()].some((p) => p.order.mint === mint && p.order.side === 'sell')) continue;
      const value = sellValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves);
      const cost = Number(pos.cost_lamports) / SOL;
      if (value > h.peakValue) h.peakValue = value;
      const c = coins.get(mint);
      let exit = false;
      if (value >= cost * (1 + h.tp)) exit = true;
      else if (value <= cost * (1 - h.sl)) exit = true;
      else if (h.peakValue >= cost * (1 + h.trailArm) && value <= h.peakValue * (1 - h.trail)) exit = true;
      else if (slot - h.entrySlot >= h.maxHold) exit = true;
      else if (!h.churn && c?.devSold && value < cost * 1.05) exit = true;
      else if (c && slot - c.lastTradeSlot >= 200 && value < cost) exit = true;
      if (exit && orders.length < maxOrders) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }
    }
    // Forget holds the account no longer reports (closed by completion/flatten).
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint) && ![...state.pending.values()].some((p) => p.order.mint === mint)) {
        held.delete(mint);
      }
    }

    // ---- entries ----
    const elapsed = slot - firstSlot;
    // Guardrail pace: 24 distinct coins by ~85k slots (~5h of the 6h final).
    const behindPace = elapsed > 15_000 && boughtMints.size < (24 * elapsed) / 85_000;
    let slotsFree = state.hello.caps.max_open_positions - state.committedPositionCount();

    for (const mint of new Set(touched)) {
      if (orders.length >= maxOrders || slotsFree <= 0) break;
      const c = coins.get(mint);
      const curve = state.curves.get(mint);
      if (!c || !curve || curve.complete || c.entered) continue;
      if (state.positions.has(mint)) continue;
      if ([...state.pending.values()].some((p) => p.order.mint === mint)) continue;

      const rq = Number(curve.real_quote_reserves) / SOL;
      const cap = state.maxBuyLamports(mint); // 1% of real reserve
      const age = slot - c.createdSlot;
      const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      const runup = c.createPrice > 0 ? price / c.createPrice : 0;
      const dip = c.peakPrice > 0 ? 1 - price / c.peakPrice : 0;
      const flow = recentNet(c, slot, 25);

      let stakeSol = 0;
      let sleeve: Held | null = null;

      // Sleeve A: mature momentum on a liquid curve.
      if (
        age >= 150 && age <= 1_500 && rq >= 10 && rq <= 85 && c.trades >= 8 &&
        c.buyers.size >= 15 && c.buySol > 0 && c.sellSol / c.buySol <= 0.25 &&
        !c.devSold && runup >= 1.3 && runup <= 5 && dip <= 0.3 && flow >= 0.1
      ) {
        stakeSol = 0.15;
        sleeve = { entrySlot: slot, peakValue: 0, tp: 0.45, sl: 0.12, trailArm: 0.25, trail: 0.18, maxHold: 600, churn: false };
      }
      // Sleeve B: dip-buy a liquid curve that buyers are stepping back into.
      else if (
        age >= 300 && rq >= 15 && rq <= 85 && c.trades >= 20 && c.buyers.size >= 10 &&
        dip >= 0.3 && dip <= 0.55 && flow >= 0.2
      ) {
        stakeSol = 0.06;
        sleeve = { entrySlot: slot, peakValue: 0, tp: 0.3, sl: 0.15, trailArm: 0.2, trail: 0.15, maxHold: 900, churn: false };
      }
      // Churn: tiny guardrail round trip on a very liquid, calm curve.
      else if (behindPace && slotsFree >= 2 && rq >= 25 && c.trades >= 20 && dip <= 0.2 && flow >= -0.2) {
        stakeSol = 0.012;
        sleeve = { entrySlot: slot, peakValue: 0, tp: 0.03, sl: 0.03, trailArm: 0.03, trail: 0.02, maxHold: 40, churn: true };
      }

      if (!sleeve) continue;
      const stake = BigInt(Math.round(stakeSol * SOL));
      const amount = stake < cap ? stake : cap;
      if (amount < 11_000_000n) continue; // keep every buy above the 0.01 SOL round-trip bar
      if (free < amount + tx) continue;
      orders.push({
        side: 'buy',
        mint,
        quote_lamports: amount,
        max_slippage_bps: sleeve.churn ? 300 : 800,
      });
      c.entered = true;
      held.set(mint, sleeve);
      free -= amount + tx;
      slotsFree -= 1;
    }

    return orders;
  },
});
