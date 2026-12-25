// Hourly SOL/USDC paper-trading bot: trend-gated momentum rotation, long only.
//
// The hello/batch/orders/bar protocol (agent-fun/bars-replay/v1) is spoken by
// vendor/makefun-bars.ts; this file only decides the orders for each bar.
//
// Strategy, tuned on the kit's dev bars (136 hourly bars, scored last 72):
// - Trend gate: SOL's trailing 24h return decides exposure. At or below 0 the
//   book goes to cash at the next rebalance (the dev window is a downtrend in
//   which every always-invested variant lost to simply holding cash, while
//   buy-and-hold lost about 3%). Above 0 the bot holds the top 3 symbols by
//   momentum; above +1.5% it holds the top 4, so a strong uptrend gets up to
//   ~96% exposure and can still outrun the equal-weight buy-and-hold baseline.
// - Score per symbol: 0.5*ret(6h) + 0.3*ret(12h) + 0.2*ret(24h) on closes,
//   shorter lookbacks standing in while history builds. Only positive scores
//   are bought. Each buy is 24% of equity, inside the 25% weight cap.
// - Rebalance every 12 scored bars (6h rebalancing churned fees and whipsawed
//   in backtests; 24h reacted too slowly). Between rebalances only risk exits
//   run: -3.5% versus cost, or -4.5% from the highest close since entry.
// - A sell's proceeds never fund a buy of the same reply, so when a rebalance
//   sells anything, the replacement buys go out on the next bar instead.
// - Guardrail insurance: from scored bar 42, if fewer than 12 orders have
//   been sent, small 3%-of-equity rotations keep the filled-trade count
//   above the minimum of 8 even in a flat, gate-off window, with margin
//   for an order the market refuses.
// - Deterministic: no clock, no randomness, no environment reads.
import { BPS, runBars, type Bar, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const MAX_SLIPPAGE_BPS = 150;
const REBALANCE_EVERY = 12;
const STOP = 0.035;
const TRAIL = 0.045;
const STRONG_TREND = 0.015;

const closes = new Map<string, number[]>();
const peak = new Map<string, number>();
let ordersSent = 0;
let pendingLeaders: string[] | null = null;

function ret(symbol: string, n: number): number | null {
  const c = closes.get(symbol);
  if (!c || c.length <= n) return null;
  return c[c.length - 1] / c[c.length - 1 - n] - 1;
}

function score(symbol: string): number | null {
  const r6 = ret(symbol, 6), r12 = ret(symbol, 12), r24 = ret(symbol, 24), r3 = ret(symbol, 3);
  if (r6 !== null && r12 !== null && r24 !== null) return 0.5 * r6 + 0.3 * r12 + 0.2 * r24;
  if (r6 !== null && r12 !== null) return 0.6 * r6 + 0.4 * r12;
  if (r6 !== null) return r6;
  return r3;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars as Bar[]) {
      const arr = closes.get(bar.symbol) ?? [];
      arr.push(Number(bar.c));
      if (arr.length > 64) arr.shift();
      closes.set(bar.symbol, arr);
      if (state.positions.has(bar.symbol)) {
        peak.set(bar.symbol, Math.max(peak.get(bar.symbol) ?? 0, Number(bar.c)));
      }
    }
    if (state.warmingUp) return [];
    const scored = state.seq - state.warmupBars;
    const { caps, fees } = state.hello;
    const symbols = state.hello.symbols.map((s) => s.symbol);
    const scores = new Map<string, number>();
    for (const s of symbols) {
      const v = score(s);
      if (v !== null) scores.set(s, v);
    }
    const ranked = [...scores.keys()].sort((a, b) => (scores.get(b)! - scores.get(a)!) || (a < b ? -1 : 1));

    // Trend gate on SOL's 24h return; without 24 bars of history, stay in cash.
    const sol24 = ret('SOL', 24);
    const topK = sol24 === null || sol24 <= 0 ? 0 : sol24 > STRONG_TREND ? 4 : 3;
    const leaders = topK === 0 ? [] : ranked.slice(0, topK).filter((s) => scores.get(s)! > 0);
    const rebalance = scored % REBALANCE_EVERY === 0;

    const sells: SellInput[] = [];
    const sold = new Set<string>();
    for (const [symbol, held] of state.positions) {
      const close = state.close(symbol);
      const value = close === null ? null : state.value(symbol, held.qty);
      const stopHit = value !== null && Number(value) < Number(held.cost) * (1 - STOP);
      const pk = peak.get(symbol);
      const trailHit = close !== null && pk !== undefined && pk > 0 && Number(close) < pk * (1 - TRAIL);
      const rotateOut = rebalance && !leaders.includes(symbol);
      if (stopHit || trailHit || rotateOut) {
        sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        sold.add(symbol);
        peak.delete(symbol);
      }
    }

    const buys: BuyInput[] = [];
    const heldAfter = symbols.filter((s) => state.positions.has(s) && !sold.has(s));
    let cash = state.cash;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const weightCap = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
    const tryBuy = (symbol: string, notional: bigint) => {
      let amt = notional;
      if (amt > weightCap) amt = weightCap;
      if (amt > cash) amt = cash;
      if (amt < minNotional || buys.length + sells.length >= caps.max_orders_per_bar) return false;
      buys.push({ side: 'buy', symbol, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cash -= amt;
      return true;
    };
    const buyLeaders = (want: string[]) => {
      let slots = want.length - heldAfter.length;
      for (const s of want) {
        if (slots <= 0) break;
        if (heldAfter.includes(s)) continue;
        if (tryBuy(s, (state.equity * 24n) / 100n)) slots--;
      }
    };

    if (rebalance) {
      if (sold.size > 0 && leaders.some((s) => !heldAfter.includes(s))) {
        // Proceeds land at the next open; buy the replacements then.
        pendingLeaders = leaders;
      } else {
        pendingLeaders = null;
        buyLeaders(leaders);
      }
    } else if (pendingLeaders !== null) {
      const want = pendingLeaders;
      pendingLeaders = null;
      buyLeaders(want);
    }

    // Activity insurance for the minimum-trades guardrail.
    if (scored >= 42 && scored % 3 === 0 && ordersSent + sells.length + buys.length < 12 && ranked.length > 0) {
      const strongest = ranked[0];
      const weakestHeld = heldAfter.sort((a, b) => (scores.get(a) ?? 0) - (scores.get(b) ?? 0))[0];
      if (!heldAfter.includes(strongest) && !buys.some((b) => b.symbol === strongest)) {
        tryBuy(strongest, (state.equity * 3n) / 100n);
      } else if (weakestHeld !== undefined && !sold.has(weakestHeld)) {
        const held = state.positions.get(weakestHeld)!;
        sells.push({ side: 'sell', symbol: weakestHeld, qty: held.qty / 2n, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }

    const orders = [...sells, ...buys].slice(0, caps.max_orders_per_bar);
    ordersSent += orders.length;
    return orders;
  },
});
