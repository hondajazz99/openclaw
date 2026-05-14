// ContractSpecs.mjs — 海外期貨商品規格資料庫
// 涵蓋：CME / CBOT / NYMEX / COMEX / EUREX / HKEX / SGX
//
// 每個商品包含：
//   exchange      交易所
//   description   商品描述
//   currency      計價幣別
//   pointValue    每點價值（美元/港元等）
//   tickSize      最小跳動點數
//   tickValue     最小跳動價值
//   margin        預估保證金（美元，約略值）
//   tradingHours  交易時間 (UTC+8，台灣時間)
//   timezone      交易所時區
//   months        可交易月份代碼
//   underlying    標的說明

// ── CME 美國指數期貨 ─────────────────────────────────────────────
const CME_INDEX = {
  ES: {
    exchange: "CME",
    description: "E-mini S&P 500",
    currency: "USD",
    pointValue: 50,
    tickSize: 0.25,
    tickValue: 12.5,
    margin: 12000,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "S&P 500 Index",
    category: "index",
  },
  MES: {
    exchange: "CME",
    description: "Micro E-mini S&P 500",
    currency: "USD",
    pointValue: 5,
    tickSize: 0.25,
    tickValue: 1.25,
    margin: 1200,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "S&P 500 Index",
    category: "index",
  },
  NQ: {
    exchange: "CME",
    description: "E-mini Nasdaq-100",
    currency: "USD",
    pointValue: 20,
    tickSize: 0.25,
    tickValue: 5,
    margin: 17000,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "Nasdaq-100 Index",
    category: "index",
  },
  MNQ: {
    exchange: "CME",
    description: "Micro E-mini Nasdaq-100",
    currency: "USD",
    pointValue: 2,
    tickSize: 0.25,
    tickValue: 0.5,
    margin: 1700,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "Nasdaq-100 Index",
    category: "index",
  },
  YM: {
    exchange: "CBOT",
    description: "E-mini Dow Jones",
    currency: "USD",
    pointValue: 5,
    tickSize: 1,
    tickValue: 5,
    margin: 8500,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "Dow Jones Industrial Average",
    category: "index",
  },
  MYM: {
    exchange: "CBOT",
    description: "Micro E-mini Dow Jones",
    currency: "USD",
    pointValue: 0.5,
    tickSize: 1,
    tickValue: 0.5,
    margin: 850,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "Dow Jones Industrial Average",
    category: "index",
  },
  RTY: {
    exchange: "CME",
    description: "E-mini Russell 2000",
    currency: "USD",
    pointValue: 50,
    tickSize: 0.1,
    tickValue: 5,
    margin: 7000,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "Russell 2000 Index",
    category: "index",
  },
  M2K: {
    exchange: "CME",
    description: "Micro E-mini Russell 2000",
    currency: "USD",
    pointValue: 5,
    tickSize: 0.1,
    tickValue: 0.5,
    margin: 700,
    tradingHours: { regular: "21:30-04:00", extended: "06:00-05:00" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "Russell 2000 Index",
    category: "index",
  },
};

// ── CME VIX 期貨 ─────────────────────────────────────────────────
const VIX_FUTURES = {
  VX: {
    exchange: "CBOE",
    description: "CBOE Volatility Index Futures",
    currency: "USD",
    pointValue: 1000,
    tickSize: 0.05,
    tickValue: 50,
    margin: 5000,
    tradingHours: { regular: "21:30-04:15" },
    timezone: "America/Chicago",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "VIX Index",
    category: "volatility",
  },
};

// ── NYMEX / COMEX 商品期貨 ────────────────────────────────────────
const COMMODITIES = {
  CL: {
    exchange: "NYMEX",
    description: "WTI Crude Oil",
    currency: "USD",
    pointValue: 1000,
    tickSize: 0.01,
    tickValue: 10,
    margin: 5000,
    tradingHours: { regular: "06:00-05:00", pit: "21:00-04:15" },
    timezone: "America/New_York",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "West Texas Intermediate Crude Oil (1000 bbl)",
    category: "energy",
  },
  MCL: {
    exchange: "NYMEX",
    description: "Micro WTI Crude Oil (100bbl)",
    currency: "USD",
    pointValue: 100,
    tickSize: 0.01,
    tickValue: 1,
    margin: 500,
    tradingHours: { regular: "06:00-05:00" },
    timezone: "America/New_York",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "West Texas Intermediate Crude Oil (100 bbl)",
    category: "energy",
  },
  NG: {
    exchange: "NYMEX",
    description: "Natural Gas",
    currency: "USD",
    pointValue: 10000,
    tickSize: 0.001,
    tickValue: 10,
    margin: 3000,
    tradingHours: { regular: "06:00-05:00" },
    timezone: "America/New_York",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "Natural Gas (10,000 MMBtu)",
    category: "energy",
  },
  GC: {
    exchange: "COMEX",
    description: "Gold Futures",
    currency: "USD",
    pointValue: 100,
    tickSize: 0.1,
    tickValue: 10,
    margin: 8000,
    tradingHours: { regular: "06:00-05:00", pit: "20:20-01:30" },
    timezone: "America/New_York",
    months: ["G", "J", "M", "Q", "V", "Z"],
    underlying: "Gold (100 troy oz)",
    category: "metal",
  },
  MGC: {
    exchange: "COMEX",
    description: "Micro Gold Futures (10oz)",
    currency: "USD",
    pointValue: 10,
    tickSize: 0.1,
    tickValue: 1,
    margin: 800,
    tradingHours: { regular: "06:00-05:00" },
    timezone: "America/New_York",
    months: ["G", "J", "M", "Q", "V", "Z"],
    underlying: "Gold (10 troy oz)",
    category: "metal",
  },
  SI: {
    exchange: "COMEX",
    description: "Silver Futures",
    currency: "USD",
    pointValue: 5000,
    tickSize: 0.005,
    tickValue: 25,
    margin: 6000,
    tradingHours: { regular: "06:00-05:00" },
    timezone: "America/New_York",
    months: ["H", "K", "N", "U", "Z"],
    underlying: "Silver (5000 troy oz)",
    category: "metal",
  },
  HG: {
    exchange: "COMEX",
    description: "Copper Futures",
    currency: "USD",
    pointValue: 25000,
    tickSize: 0.0005,
    tickValue: 12.5,
    margin: 4500,
    tradingHours: { regular: "06:00-05:00" },
    timezone: "America/New_York",
    months: ["H", "K", "N", "U", "Z"],
    underlying: "Copper (25,000 lbs)",
    category: "metal",
  },
};

// ── CBOT 農產品 ───────────────────────────────────────────────────
const AGRICULTURE = {
  ZC: {
    exchange: "CBOT",
    description: "Corn Futures",
    currency: "USD",
    pointValue: 50,
    tickSize: 0.25,
    tickValue: 12.5,
    margin: 1200,
    tradingHours: { electronic: "19:00-07:45, 08:30-13:20", pit: "08:30-13:15" },
    timezone: "America/Chicago",
    months: ["H", "K", "N", "U", "Z"],
    underlying: "Corn (5000 bushels)",
    category: "agriculture",
  },
  ZS: {
    exchange: "CBOT",
    description: "Soybean Futures",
    currency: "USD",
    pointValue: 50,
    tickSize: 0.25,
    tickValue: 12.5,
    margin: 2500,
    tradingHours: { electronic: "19:00-07:45, 08:30-13:20", pit: "08:30-13:15" },
    timezone: "America/Chicago",
    months: ["F", "H", "K", "N", "Q", "U", "X"],
    underlying: "Soybeans (5000 bushels)",
    category: "agriculture",
  },
  ZW: {
    exchange: "CBOT",
    description: "Wheat Futures",
    currency: "USD",
    pointValue: 50,
    tickSize: 0.25,
    tickValue: 12.5,
    margin: 1500,
    tradingHours: { electronic: "19:00-07:45, 08:30-13:15", pit: "08:30-13:15" },
    timezone: "America/Chicago",
    months: ["H", "K", "N", "U", "Z"],
    underlying: "Wheat (5000 bushels)",
    category: "agriculture",
  },
};

// ── CME 利率期貨 ──────────────────────────────────────────────────
const RATES = {
  ZN: {
    exchange: "CBOT",
    description: "10-Year US Treasury Note",
    currency: "USD",
    pointValue: 1000,
    tickSize: 0.015625,
    tickValue: 15.625,
    margin: 1200,
    tradingHours: { electronic: "17:00-16:00 (次日)" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "10-Year US Treasury Note",
    category: "rates",
  },
  ZB: {
    exchange: "CBOT",
    description: "30-Year US Treasury Bond",
    currency: "USD",
    pointValue: 1000,
    tickSize: 0.03125,
    tickValue: 31.25,
    margin: 2200,
    tradingHours: { electronic: "17:00-16:00 (次日)" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "30-Year US Treasury Bond",
    category: "rates",
  },
  GE: {
    exchange: "CME",
    description: "Eurodollar",
    currency: "USD",
    pointValue: 2500,
    tickSize: 0.005,
    tickValue: 12.5,
    margin: 300,
    tradingHours: { electronic: "17:00-16:00 (次日)" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "3-Month LIBOR Rate",
    category: "rates",
  },
};

// ── CME FX 外匯期貨 ───────────────────────────────────────────────
const FX = {
  "6E": {
    exchange: "CME",
    description: "Euro FX Futures",
    currency: "USD",
    pointValue: 125000,
    tickSize: 0.00005,
    tickValue: 6.25,
    margin: 2000,
    tradingHours: { electronic: "17:00-16:00 (次日)" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "EUR/USD (125,000 EUR)",
    category: "fx",
  },
  "6J": {
    exchange: "CME",
    description: "Japanese Yen Futures",
    currency: "USD",
    pointValue: 12500000,
    tickSize: 0.0000005,
    tickValue: 6.25,
    margin: 2000,
    tradingHours: { electronic: "17:00-16:00 (次日)" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "USD/JPY (12,500,000 JPY)",
    category: "fx",
  },
  "6B": {
    exchange: "CME",
    description: "British Pound Futures",
    currency: "USD",
    pointValue: 62500,
    tickSize: 0.0001,
    tickValue: 6.25,
    margin: 2000,
    tradingHours: { electronic: "17:00-16:00 (次日)" },
    timezone: "America/Chicago",
    months: ["H", "M", "U", "Z"],
    underlying: "GBP/USD (62,500 GBP)",
    category: "fx",
  },
};

// ── EUREX 歐洲期貨 ────────────────────────────────────────────────
const EUREX = {
  FDAX: {
    exchange: "EUREX",
    description: "DAX Futures",
    currency: "EUR",
    pointValue: 25,
    tickSize: 0.5,
    tickValue: 12.5,
    margin: 20000,
    tradingHours: { regular: "15:00-23:00（台灣時間）" },
    timezone: "Europe/Frankfurt",
    months: ["H", "M", "U", "Z"],
    underlying: "DAX 40 Index",
    category: "index",
  },
  FESX: {
    exchange: "EUREX",
    description: "Euro Stoxx 50 Futures",
    currency: "EUR",
    pointValue: 10,
    tickSize: 1,
    tickValue: 10,
    margin: 3000,
    tradingHours: { regular: "15:00-23:00（台灣時間）" },
    timezone: "Europe/Frankfurt",
    months: ["H", "M", "U", "Z"],
    underlying: "Euro Stoxx 50 Index",
    category: "index",
  },
};

// ── HKEX 港股期貨 ─────────────────────────────────────────────────
const HKEX = {
  HSI: {
    exchange: "HKEX",
    description: "恒生指數期貨",
    currency: "HKD",
    pointValue: 50,
    tickSize: 1,
    tickValue: 50,
    margin: 80000,
    tradingHours: { morning: "09:15-12:00", afternoon: "13:00-16:30", evening: "17:15-03:00" },
    timezone: "Asia/Hong_Kong",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "恒生指數",
    category: "index",
  },
  MHI: {
    exchange: "HKEX",
    description: "小型恒生指數期貨",
    currency: "HKD",
    pointValue: 10,
    tickSize: 1,
    tickValue: 10,
    margin: 16000,
    tradingHours: { morning: "09:15-12:00", afternoon: "13:00-16:30", evening: "17:15-03:00" },
    timezone: "Asia/Hong_Kong",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "恒生指數",
    category: "index",
  },
  HHI: {
    exchange: "HKEX",
    description: "H 股指數期貨",
    currency: "HKD",
    pointValue: 50,
    tickSize: 1,
    tickValue: 50,
    margin: 30000,
    tradingHours: { morning: "09:15-12:00", afternoon: "13:00-16:30", evening: "17:15-03:00" },
    timezone: "Asia/Hong_Kong",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "HSCEI 國企指數",
    category: "index",
  },
};

// ── SGX 新加坡期貨 ────────────────────────────────────────────────
const SGX = {
  NK: {
    exchange: "SGX",
    description: "SGX Nikkei 225 Futures",
    currency: "JPY",
    pointValue: 500,
    tickSize: 5,
    tickValue: 2500,
    margin: 500000,
    tradingHours: { daytime: "07:30-14:25", evening: "16:55-02:05" },
    timezone: "Asia/Singapore",
    months: ["H", "M", "U", "Z"],
    underlying: "Nikkei 225 Index",
    category: "index",
  },
  CN: {
    exchange: "SGX",
    description: "SGX FTSE China A50 Futures",
    currency: "USD",
    pointValue: 1,
    tickSize: 0.5,
    tickValue: 0.5,
    margin: 1200,
    tradingHours: { daytime: "09:00-16:35", evening: "17:35-03:15" },
    timezone: "Asia/Singapore",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "FTSE China A50 Index",
    category: "index",
  },
  TW: {
    exchange: "SGX",
    description: "SGX MSCI Taiwan Futures",
    currency: "USD",
    pointValue: 100,
    tickSize: 0.1,
    tickValue: 10,
    margin: 3000,
    tradingHours: { daytime: "08:45-13:45", evening: "14:25-01:00" },
    timezone: "Asia/Singapore",
    months: ["H", "M", "U", "Z"],
    underlying: "MSCI Taiwan Index",
    category: "index",
  },
};

// ── 台灣期貨（整合到同一套系統）─────────────────────────────────
const TAIWAN = {
  TX: {
    exchange: "TAIFEX",
    description: "台指期大台",
    currency: "TWD",
    pointValue: 200,
    tickSize: 1,
    tickValue: 200,
    margin: 83000,
    tradingHours: { daytime: "08:45-13:45", evening: "15:00-05:00" },
    timezone: "Asia/Taipei",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "台灣加權股價指數",
    category: "index",
  },
  MTX: {
    exchange: "TAIFEX",
    description: "台指期小台",
    currency: "TWD",
    pointValue: 50,
    tickSize: 1,
    tickValue: 50,
    margin: 21000,
    tradingHours: { daytime: "08:45-13:45", evening: "15:00-05:00" },
    timezone: "Asia/Taipei",
    months: ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"],
    underlying: "台灣加權股價指數",
    category: "index",
  },
};

// ── 合併所有商品 ──────────────────────────────────────────────────
export const CONTRACT_SPECS = {
  ...CME_INDEX,
  ...VIX_FUTURES,
  ...COMMODITIES,
  ...AGRICULTURE,
  ...RATES,
  ...FX,
  ...EUREX,
  ...HKEX,
  ...SGX,
  ...TAIWAN,
};

/**
 * 取得商品規格
 * @param {string} symbol  商品代碼（如 'ES', 'NQ', 'GC'）
 * @returns {object|null}
 */
export function getSpec(symbol) {
  return CONTRACT_SPECS[symbol.toUpperCase()] ?? null;
}

/**
 * 計算 PnL
 * @param {string} symbol
 * @param {number} entryPrice
 * @param {number} exitPrice
 * @param {number} qty         合約口數
 * @returns {number}  以商品貨幣計算的損益
 */
export function calcPnl(symbol, entryPrice, exitPrice, qty = 1) {
  const spec = getSpec(symbol);
  if (!spec) throw new Error(`未知商品: ${symbol}`);
  return (exitPrice - entryPrice) * qty * spec.pointValue;
}

/**
 * 計算所需保證金
 * @param {string} symbol
 * @param {number} qty
 * @returns {number}
 */
export function calcMargin(symbol, qty = 1) {
  const spec = getSpec(symbol);
  if (!spec) return 0;
  return spec.margin * qty;
}

/**
 * 取得某類別的所有商品
 * @param {string} category  'index'|'energy'|'metal'|'agriculture'|'rates'|'fx'|'volatility'
 */
export function getByCategory(category) {
  return Object.entries(CONTRACT_SPECS)
    .filter(([, s]) => s.category === category)
    .map(([sym, s]) => ({ symbol: sym, ...s }));
}

/**
 * 列印商品規格表
 * @param {string[]} symbols  要列印的商品代碼（空陣列=全部）
 */
export function printSpecs(symbols = []) {
  const entries =
    symbols.length > 0
      ? symbols.map((s) => [s, getSpec(s)]).filter(([, v]) => v)
      : Object.entries(CONTRACT_SPECS);

  const cats = [...new Set(entries.map(([, s]) => s.category))];
  for (const cat of cats) {
    const items = entries.filter(([, s]) => s.category === cat);
    console.log(`\n  ── ${cat.toUpperCase()} ──────────────────────────────────`);
    console.log(
      `  ${"代碼".padEnd(6)} ${"交易所".padEnd(8)} ${"說明".padEnd(28)} ${"點值".padStart(8)} ${"Tick".padStart(8)} ${"保證金".padStart(10)}`,
    );
    for (const [sym, s] of items) {
      console.log(
        `  ${sym.padEnd(6)} ${s.exchange.padEnd(8)} ${s.description.padEnd(28)}` +
          ` ${String(s.pointValue).padStart(8)} ${String(s.tickSize).padStart(8)} ${String(s.margin).padStart(10)}`,
      );
    }
  }
}

// Month code → number
export const MONTH_CODES = {
  F: 1,
  G: 2,
  H: 3,
  J: 4,
  K: 5,
  M: 6,
  N: 7,
  Q: 8,
  U: 9,
  V: 10,
  X: 11,
  Z: 12,
};
export const MONTH_NAMES = {
  1: "Jan",
  2: "Feb",
  3: "Mar",
  4: "Apr",
  5: "May",
  6: "Jun",
  7: "Jul",
  8: "Aug",
  9: "Sep",
  10: "Oct",
  11: "Nov",
  12: "Dec",
};

/**
 * 將合約代碼解析為 { symbol, month, year }
 * 例：'ESZ24' → { symbol: 'ES', month: 12, year: 2024, monthCode: 'Z' }
 */
export function parseContractCode(code) {
  const m = code.match(/^([A-Z0-9]+?)([FGHJKMNQUVXZ])(\d{2,4})$/);
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + parseInt(m[3]) : parseInt(m[3]);
  return { symbol: m[1], monthCode: m[2], month: MONTH_CODES[m[2]], year, fullCode: code };
}

/**
 * 取得最近連續月合約代碼
 * @param {string} symbol
 * @param {number} n  取幾個連續月（預設 4）
 * @returns {string[]}
 */
export function getNearbyContracts(symbol, n = 4) {
  const spec = getSpec(symbol);
  if (!spec) return [];
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const result = [];
  let y = curYear,
    m = curMonth;
  while (result.length < n) {
    // 找下一個可交易月
    const code = Object.entries(MONTH_CODES).find(([, v]) => v === m)?.[0];
    if (code && spec.months.includes(code)) {
      const yy = String(y).slice(-2);
      result.push(`${symbol}${code}${yy}`);
    }
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return result;
}
