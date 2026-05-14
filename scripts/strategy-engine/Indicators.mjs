// SMA(prices, period) → number
export function SMA(prices, period) {
  if (prices.length < period) return null;
  const slice = prices.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

// EMA(prices, period) → number
export function EMA(prices, period) {
  if (prices.length < period) return null;
  const k = 2 / (period + 1);
  let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < prices.length; i++) ema = prices[i] * k + ema * (1 - k);
  return ema;
}

// RSI(prices, period=14) → number 0-100
export function RSI(prices, period = 14) {
  if (prices.length < period + 1) return null;
  const slice = prices.slice(-(period + 1));
  let gains = 0,
    losses = 0;
  for (let i = 1; i < slice.length; i++) {
    const d = slice[i] - slice[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  const rs = gains / (losses || 1e-10);
  return 100 - 100 / (1 + rs);
}

// MACD(prices, fast=12, slow=26, signal=9) → {macd, signal, hist}
export function MACD(prices, fast = 12, slow = 26, sig = 9) {
  if (prices.length < slow + sig) return null;
  const macdLine = [];
  for (let i = slow - 1; i < prices.length; i++) {
    const fastEMA = EMA(prices.slice(0, i + 1), fast);
    const slowEMA = EMA(prices.slice(0, i + 1), slow);
    if (fastEMA != null && slowEMA != null) macdLine.push(fastEMA - slowEMA);
  }
  const sigLine = EMA(macdLine, sig);
  const last = macdLine[macdLine.length - 1];
  return sigLine != null ? { macd: last, signal: sigLine, hist: last - sigLine } : null;
}

// ATR(highs, lows, closes, period=14) → number
export function ATR(highs, lows, closes, period = 14) {
  if (closes.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < closes.length; i++) {
    trs.push(
      Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1]),
      ),
    );
  }
  return SMA(trs, period);
}

// BollingerBands(prices, period=20, stdDev=2) → {upper, middle, lower}
export function BollingerBands(prices, period = 20, stdDev = 2) {
  if (prices.length < period) return null;
  const slice = prices.slice(-period);
  const middle = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + Math.pow(b - middle, 2), 0) / period;
  const std = Math.sqrt(variance);
  return { upper: middle + stdDev * std, middle, lower: middle - stdDev * std };
}

// Supertrend(highs, lows, closes, period=10, multiplier=3) → {value, direction} direction: 1=up -1=down
export function Supertrend(highs, lows, closes, period = 10, multiplier = 3) {
  if (closes.length < period + 1) return null;
  const atr = ATR(highs, lows, closes, period);
  if (!atr) return null;
  const last = closes.length - 1;
  const hl2 = (highs[last] + lows[last]) / 2;
  const upperBand = hl2 + multiplier * atr;
  const lowerBand = hl2 - multiplier * atr;
  const currClose = closes[last];
  // Simplified: indicate trend direction based on price vs bands
  const direction = currClose > lowerBand ? 1 : -1;
  return { value: direction === 1 ? lowerBand : upperBand, direction };
}

// StochasticOscillator(highs, lows, closes, kPeriod=14, dPeriod=3) → {k, d}
export function Stochastic(highs, lows, closes, kPeriod = 14, dPeriod = 3) {
  if (closes.length < kPeriod + dPeriod) return null;
  const kValues = [];
  for (let i = kPeriod - 1; i < closes.length; i++) {
    const hSlice = highs.slice(i - kPeriod + 1, i + 1);
    const lSlice = lows.slice(i - kPeriod + 1, i + 1);
    const highest = Math.max(...hSlice);
    const lowest = Math.min(...lSlice);
    kValues.push(highest === lowest ? 50 : ((closes[i] - lowest) / (highest - lowest)) * 100);
  }
  const k = kValues[kValues.length - 1];
  const d = SMA(kValues, dPeriod);
  return { k, d };
}
