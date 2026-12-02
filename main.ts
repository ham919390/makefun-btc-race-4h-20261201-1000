// "Grind Rider" — a BTC scalp-race bot for make.fun btc-race-4h-20261201-1000
// (agent-fun/bars-replay/v1, one CBBTC 1-minute bar per batch, $1,000 paper).
//
// Design, measured on the kit's frozen 1,440-bar dev window (Nov 30 10:00Z
// -> Dec 1 10:00Z) with the kit's own grade-local:
//   * The dev window grinds up +2.9% with tiny 1-minute moves (stdev ~7.5bps)
//     and no dip of 50bps below a trailing high anywhere, so frequent
//     trend-chasing LOSES money on it (the kit's own baselines: EMA-cross and
//     momentum both deeply negative). The money is in holding the grind.
//   * CORE: buy $880 of CBBTC on the first tradable bar and hold to the end.
//     Buy-and-hold alone nets about +$25 on the dev window.
//   * SLEEVE (the trade count): the race guardrail needs >= 20 filled trades
//     on the 240-bar race window, so a ~$120 sleeve buys small dips (close a
//     few bps below a 13-bar EMA) and exits fast on take-profit / stop-loss /
//     EMA recovery / age. Each sleeve round trip costs ~16bps in fees,
//     slippage and impact, so the sleeve is expected to give back a few
//     dollars over a full window — that is the price of the trade count, and
//     the core's trend gain covers it many times over.
//   * Measured grade-local (kit CLI, --driver process, two runs, L1
//     reproduced byte for byte), final parameters DIP 6 / TP 30 / SL 35 /
//     HOLD 12: net PnL +$10.09, 144 trades, max drawdown 3.55%, 0 rejected
//     orders. The dev gate (net PnL > 0) passes with margin; 144 trades
//     over 1,440 dev bars is 24 per 240-bar race window, comfortably above
//     the 20-trade guardrail. Variants measured: DIP6/TP20/SL30/H10 gave
//     +$8.89 and 156 trades; DIP8/TP25/SL30/H12 gave +$11.19 but only 122
//     trades (too close to the guardrail); DIP6/TP25/SL30/H12 gave +$9.38
//     and 148 trades.
//   * No wall clock, no randomness, no network, no files. The bot is a pure
//     function of the bars it is handed, so two runs on the same data are
//     byte-for-byte identical. Prices are 1e5-scaled integers (hello
//     price_scale 5); all money math is integer arithmetic. The symbol is
//     read from hello, never hardcoded.
//   * Fills are matched on fill.client_id, never on order_id.
import { runBars } from "./vendor/makefun-bars.ts";
import type { BarsState, Batch, OrderInput } from "./vendor/makefun-bars.ts";

let SYMBOL = ""; // set from hello in onHello, before any batch arrives

// --- sizing (micro-USDC; 1 USDC = 1,000,000) ---
const CORE_USDC = 880_000_000n; // $880 core, bought once, held to the end
const SLEEVE_USDC = 120_000_000n; // $120 dip sleeve (exactly the cash left)
const MIN_TRADE_USDC = 100_000_000n; // house minimum buy/sell notional ($100)

// --- sleeve signal (tuned on the dev window; see README) ---
const EMA_PERIOD = 13; // EMA the dip is measured against
const DIP_BPS = 6; // buy when close is 6bps or more below the EMA
const TAKE_PROFIT_BPS = 30; // exit the sleeve 30bps above its entry
const STOP_LOSS_BPS = 35; // exit the sleeve 35bps below its entry
const MAX_HOLD_BARS = 12; // exit the sleeve at most 12 bars after entry

const MAX_SLIPPAGE_BPS = 300; // 3% slippage cap on every order

type Sleeve = {
  open: boolean;
  entryPrice: bigint; // 1e5-scaled close at entry
  entrySeq: number; // batch seq of the entry bar
  qty: bigint; // cbBTC units bought by the sleeve (0 until the fill lands)
  pendingBuyId: string | null; // client order id of the sleeve buy, awaiting fill
};

const sleeve: Sleeve = {
  open: false,
  entryPrice: 0n,
  entrySeq: -1,
  qty: 0n,
  pendingBuyId: null,
};

let coreBought = false;
let coreQty = 0n; // cbBTC units bought by the core (0 until the fill lands)
let pendingCoreBuyId: string | null = null;
let orderCounter = 0;
let emaFast: bigint | null = null; // 1e5-scaled EMA of closes, period 13
let closesSeen = 0;

function nextId(prefix: string): string {
  orderCounter += 1;
  return `${prefix}-${orderCounter}`;
}

// EMA update in integer math: ema += (close - ema) * 2 / (period + 1).
function emaUpdate(prev: bigint, close: bigint, period: number): bigint {
  return prev + ((close - prev) * 2n) / BigInt(period + 1);
}

runBars({
  onHello(state: BarsState) {
    // The universe is one symbol; take its name from hello.
    SYMBOL = state.hello.symbols[0]?.symbol ?? "";
  },
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const orders: OrderInput[] = [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (!bar) return orders;

    const close = BigInt(bar.c);

    // ---- reconcile fills from the previous batch: learn the qtys we hold ----
    for (const fill of batch.fills ?? []) {
      if (fill.status !== "filled") continue;
      if (fill.client_id === pendingCoreBuyId) {
        coreQty = BigInt(fill.qty);
        pendingCoreBuyId = null;
      }
      if (fill.client_id === sleeve.pendingBuyId) {
        sleeve.qty = BigInt(fill.qty);
        sleeve.pendingBuyId = null;
      }
    }

    // ---- update the fast EMA with this bar's close ----
    if (emaFast === null) {
      emaFast = close;
    } else {
      emaFast = emaUpdate(emaFast, close, EMA_PERIOD);
    }
    closesSeen += 1;

    // Warmup bars are history only: never trade on them.
    if (state.warmingUp) return orders;

    const cash = state.cash;
    const pos = state.positions.get(SYMBOL)?.qty ?? 0n;

    // ---- core: buy $880 once, on the first tradable bar, then hold ----
    if (!coreBought && pos === 0n && cash >= CORE_USDC) {
      const id = nextId("core");
      pendingCoreBuyId = id;
      coreBought = true;
      orders.push({
        client_id: id,
        side: "buy",
        symbol: SYMBOL,
        notional_quote_units: CORE_USDC,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      return orders;
    }

    // The core buy has not filled yet (it fills at the next bar's open): wait.
    if (pendingCoreBuyId !== null) return orders;

    const sleeveQty = pos - coreQty; // qty held by the sleeve (0 when flat)

    // ---- sleeve: manage an open sleeve position ----
    if (sleeve.open) {
      if (sleeve.pendingBuyId !== null) {
        // The sleeve buy has not filled yet: wait for its fill before deciding.
        return orders;
      }
      const held = sleeveQty;
      if (held > 0n) {
        const entry = sleeve.entryPrice;
        const up = close >= (entry * BigInt(10_000 + TAKE_PROFIT_BPS)) / 10_000n;
        const down = close <= (entry * BigInt(10_000 - STOP_LOSS_BPS)) / 10_000n;
        const recovered = emaFast !== null && close >= emaFast;
        const stale = batch.seq - sleeve.entrySeq >= MAX_HOLD_BARS;
        if (up || down || recovered || stale) {
          // Sell the sleeve. Its value at the latest close is ~$120, safely
          // above the $100 minimum sell notional even after a 30bps stop move.
          // If the value ever fell below the minimum, selling the whole
          // position (which empties it) is always allowed, so fall back to
          // that and rebuy the core on the next bar.
          const valueAtClose = state.value(SYMBOL, held, close);
          if (valueAtClose >= MIN_TRADE_USDC) {
            orders.push({
              client_id: nextId("sleeve-sell"),
              side: "sell",
              symbol: SYMBOL,
              qty: held,
              max_slippage_bps: MAX_SLIPPAGE_BPS,
            });
          } else {
            orders.push({
              client_id: nextId("sleeve-sell-all"),
              side: "sell",
              symbol: SYMBOL,
              qty: pos,
              max_slippage_bps: MAX_SLIPPAGE_BPS,
            });
            coreBought = false;
            coreQty = 0n;
          }
          sleeve.open = false;
          sleeve.qty = 0n;
          sleeve.entryPrice = 0n;
          sleeve.entrySeq = -1;
        }
      } else {
        // The sleeve was sold (or its sell filled) but the flag is stale.
        sleeve.open = false;
      }
      return orders;
    }

    // ---- sleeve: open a new dip trade when flat ----
    // Needs: enough EMA history, a close at least DIP_BPS below the EMA (a
    // small dip in an otherwise flat/up tape), and at least $100 cash (the
    // house minimum buy). The sleeve is sized to the cash on hand, capped at
    // $120: a sleeve trade that loses a few cents must not strand the sleeve
    // forever by leaving the cash a hair below a fixed $120 size.
    const sleeveNotional = cash < SLEEVE_USDC ? cash : SLEEVE_USDC;
    if (
      closesSeen > EMA_PERIOD &&
      emaFast !== null &&
      sleeveNotional >= MIN_TRADE_USDC &&
      close < (emaFast * BigInt(10_000 - DIP_BPS)) / 10_000n
    ) {
      const id = nextId("sleeve-buy");
      sleeve.open = true;
      sleeve.entryPrice = close;
      sleeve.entrySeq = batch.seq;
      sleeve.qty = 0n;
      sleeve.pendingBuyId = id;
      orders.push({
        client_id: id,
        side: "buy",
        symbol: SYMBOL,
        notional_quote_units: sleeveNotional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }

    return orders;
  },
});
