#!/usr/bin/env node
// openclaw-strategy-runner.mjs — 啟動策略引擎
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.join(__dirname, "strategy-engine");

const args = process.argv.slice(2);
const configPath =
  args.find((a) => a.startsWith("--config="))?.slice(9) ??
  path.join(ENGINE_DIR, "strategy-config.json");
const newsConfigPath =
  args.find((a) => a.startsWith("--news-config="))?.slice(14) ??
  path.join(ENGINE_DIR, "news-config.json");
const arbConfigPath =
  args.find((a) => a.startsWith("--arb-config="))?.slice(13) ??
  path.join(ENGINE_DIR, "arbitrage", "arbitrage-config.json");
const hftConfigPath =
  args.find((a) => a.startsWith("--hft-config="))?.slice(13) ??
  path.join(ENGINE_DIR, "hft", "hft-config.json");
const dryRun = !args.includes("--live");
const forceAuto = args.includes("--auto");
const withNews = args.includes("--news");
const withArb = args.includes("--arb");
const withHft = args.includes("--hft");
const withNotify = args.includes("--notify");
const withDashboard = args.includes("--dashboard");
const dashPort = +(args.find((a) => a.startsWith("--dashboard-port="))?.slice(17) ?? 3210);
const withFunding = args.includes("--funding");
const backtestMode = args.includes("--backtest");
const withHealth = args.includes("--health");
const healthPort = +(args.find((a) => a.startsWith("--health-port="))?.slice(14) ?? 3211);
const withCorrMon = !args.includes("--no-corr"); // 預設啟用
const logLevel = args.find((a) => a.startsWith("--log-level="))?.slice(12) ?? "info";
const logDir = args.find((a) => a.startsWith("--log-dir="))?.slice(10) ?? "logs";
const notifyConfig =
  args.find((a) => a.startsWith("--notify-config="))?.slice(16) ??
  path.join(ENGINE_DIR, "notify", "notify-config.json");
// ── IB TWS 海外期貨 ──────────────────────────────────────────
const withIb = args.includes("--ib");
const ibConfigPath =
  args.find((a) => a.startsWith("--ib-config="))?.slice(12) ??
  path.join(ENGINE_DIR, "brokers", "ib-config.json");

async function main() {
  // ── 回測模式 ─────────────────────────────────
  if (backtestMode) {
    const { Backtester, printResult, compareResults } =
      await import("./strategy-engine/backtest/Backtester.mjs");
    console.log("=== OpenClaw 回測模式 ===");
    console.log("用法: --backtest --config=my-config.json");
    console.log("請在程式中呼叫 bt.run(strategy, bars) 並 printResult(result)");
    process.exit(0);
  }
  console.log("=== OpenClaw Strategy Engine ===");
  console.log(`Config: ${configPath}`);
  console.log(`Mode: ${dryRun ? "DRY RUN (no real orders)" : "LIVE TRADING"}`);
  if (withNews) console.log("News: ON");
  if (withIb) console.log(`IB TWS: ON  config=${ibConfigPath}`);
  console.log("");

  const config = JSON.parse(readFileSync(configPath, "utf-8"));
  config.dryRun = dryRun;
  if (forceAuto) config.forceAutoAll = true;

  const { StrategyEngine } = await import("./strategy-engine/StrategyEngine.mjs");
  const engine = new StrategyEngine(config);

  // ── 新聞爬蟲 (可選) ──────────────────────────────────
  let newsFetcher = null;
  if (withNews && existsSync(newsConfigPath)) {
    const { NewsFetcher } = await import("./strategy-engine/news/NewsFetcher.mjs");
    const newsCfg = JSON.parse(readFileSync(newsConfigPath, "utf-8"));
    newsFetcher = new NewsFetcher(newsCfg);
    newsFetcher.start();
    console.log("[News] NewsFetcher 啟動，每", (newsCfg.intervalMs ?? 300000) / 60000, "分鐘拉取");
  }

  // ── 策略類別映射 ──────────────────────────────────
  const strategyMap = {
    // 均線/趨勢
    MaCrossStrategy: () => import("./strategy-engine/strategies/MaCrossStrategy.mjs"),
    MacdStrategy: () => import("./strategy-engine/strategies/MacdStrategy.mjs"),
    SupertrendStrategy: () => import("./strategy-engine/strategies/SupertrendStrategy.mjs"),
    PsarStrategy: () => import("./strategy-engine/strategies/PsarStrategy.mjs"),
    IchimokuStrategy: () => import("./strategy-engine/strategies/IchimokuStrategy.mjs"),
    ChandelierExitStrategy: () => import("./strategy-engine/strategies/ChandelierExitStrategy.mjs"),
    TurtleStrategy: () => import("./strategy-engine/strategies/TurtleStrategy.mjs"),
    AdxDiStrategy: () => import("./strategy-engine/strategies/AdxDiStrategy.mjs"),
    // 震盪/反轉
    RsiStrategy: () => import("./strategy-engine/strategies/RsiStrategy.mjs"),
    CciStrategy: () => import("./strategy-engine/strategies/CciStrategy.mjs"),
    AwesomeOscillatorStrategy: () =>
      import("./strategy-engine/strategies/AwesomeOscillatorStrategy.mjs"),
    StochasticStrategy: () => import("./strategy-engine/strategies/StochasticStrategy.mjs"),
    BollingerBandStrategy: () => import("./strategy-engine/strategies/BollingerBandStrategy.mjs"),
    WilliamsRStrategy: () => import("./strategy-engine/strategies/WilliamsRStrategy.mjs"),
    VwapStrategy: () => import("./strategy-engine/strategies/VwapStrategy.mjs"),
    // 突破
    BreakoutStrategy: () => import("./strategy-engine/strategies/BreakoutStrategy.mjs"),
    OpeningRangeBreakoutStrategy: () =>
      import("./strategy-engine/strategies/OpeningRangeBreakoutStrategy.mjs"),
    // 型態/多條件
    PivotReversalStrategy: () => import("./strategy-engine/strategies/PivotReversalStrategy.mjs"),
    ThreeBarReversalStrategy: () =>
      import("./strategy-engine/strategies/ThreeBarReversalStrategy.mjs"),
    ElderTripleScreenStrategy: () =>
      import("./strategy-engine/strategies/ElderTripleScreenStrategy.mjs"),
    // 加碼
    DcaDipperStrategy: () => import("./strategy-engine/strategies/DcaDipperStrategy.mjs"),
    GridTradingStrategy: () => import("./strategy-engine/strategies/GridTradingStrategy.mjs"),
    DivergenceStrategy: () => import("./strategy-engine/strategies/DivergenceStrategy.mjs"),
    // 新聞/事件驅動
    NewsSentimentStrategy: () => import("./strategy-engine/strategies/NewsSentimentStrategy.mjs"),
    CryptoNewsStrategy: () => import("./strategy-engine/strategies/CryptoNewsStrategy.mjs"),
    EconomicCalendarStrategy: () =>
      import("./strategy-engine/strategies/EconomicCalendarStrategy.mjs"),
    // 進階結構/量能
    VolumeProfileStrategy: () => import("./strategy-engine/strategies/VolumeProfileStrategy.mjs"),
    SmcStrategy: () => import("./strategy-engine/strategies/SmcStrategy.mjs"),
    HarmonicPatternStrategy: () =>
      import("./strategy-engine/strategies/HarmonicPatternStrategy.mjs"),
    // 期權
    OptionsStrategy: () => import("./strategy-engine/strategies/OptionsStrategy.mjs"),
    // ── 海外期貨（IB TWS）────────────────────────────────────────
    OpeningRangeBreakoutStrategy: () =>
      import("./strategy-engine/strategies/OverseasFuturesStrategies.mjs"),
    VixMeanReversionStrategy: () =>
      import("./strategy-engine/strategies/OverseasFuturesStrategies.mjs"),
    CommoditySeasonalityStrategy: () =>
      import("./strategy-engine/strategies/OverseasFuturesStrategies.mjs"),
    GlobalMomentumStrategy: () =>
      import("./strategy-engine/strategies/OverseasFuturesStrategies.mjs"),
    OvernightGapFadeStrategy: () =>
      import("./strategy-engine/strategies/OverseasFuturesStrategies.mjs"),
  };

  // ── 結構化日誌（P1）─────────────────────────────────
  {
    const { initLogger } = await import("./strategy-engine/utils/LogManager.mjs");
    engine.logger = initLogger({
      logDir,
      prefix: "openclaw",
      keepDays: 30,
      minLevel: logLevel,
      console: true,
      json: true,
    });
    console.log(`[LogManager] 啟動 dir=${logDir} level=${logLevel}`);
  }

  // ── Web Dashboard ─────────────────────────────────────
  let dashboard = null;
  let configWatcher = null;

  if (withDashboard) {
    const { DashboardServer } = await import("./strategy-engine/dashboard/DashboardServer.mjs");
    dashboard = new DashboardServer({ port: dashPort, engine });
    dashboard.start();
    engine._dashboard = dashboard;
  }

  // ── Strategy Hot Reload（設定熱重載）────────────────────
  {
    const { ConfigWatcher } = await import("./strategy-engine/utils/ConfigWatcher.mjs");
    configWatcher = new ConfigWatcher(configPath, engine, {
      debounceMs: 300,
      logger: engine.logger,
      onReload: (diff) => {
        const msg = `設定已重載: +${diff.added.length}新增 -${diff.removed.length}移除 ~${diff.updated.length}更新`;
        engine.logger ? engine.logger.info(msg) : console.log(`[HotReload] ${msg}`);
      },
    });
    // 將 configWatcher 注入 dashboard（啟用 /api/reload 端點）
    if (dashboard) dashboard.configWatcher = configWatcher;
    configWatcher.start();
    console.log(`[ConfigWatcher] 監聽: ${configPath}`);
  }

  // ── 通知系統 ──────────────────────────────────────
  if (withNotify && existsSync(notifyConfig)) {
    const { NotifyManager } = await import("./strategy-engine/notify/Notifier.mjs");
    const nCfg = JSON.parse(readFileSync(notifyConfig, "utf-8"));
    engine.notifier = new NotifyManager(nCfg);
    console.log("[Notifier] 啟動");
  }

  // ── 倉位管理 ──────────────────────────────────────
  if (config.positionSizing) {
    const { PositionSizer } = await import("./strategy-engine/risk/PositionSizer.mjs");
    engine.sizer = new PositionSizer({ ...config.positionSizing });
    console.log(`[PositionSizer] 方法=${config.positionSizing.method ?? "atr"}`);
  }

  // ── P0: RiskController 帳戶風控閘門 ───────────────
  {
    const { RiskController } = await import("./strategy-engine/risk/RiskController.mjs");
    const rc = config.riskControl ?? {};
    engine.riskController = new RiskController({
      initialCapital: rc.initialCapital ?? config.capital ?? 1_000_000,
      dailyLossLimit: rc.dailyLossLimit ?? 50_000,
      maxDrawdownPct: rc.maxDrawdownPct ?? 0.15,
      maxPositionPerInst: rc.maxPositionPerInst ?? 10,
      maxNetExposure: rc.maxNetExposure ?? 20,
      maxOrdersPerMin: rc.maxOrdersPerMin ?? 60,
      autoResumeMs: rc.autoResumeMs ?? 0,
      verbose: rc.verbose ?? false,
    });
    console.log(
      `[RiskController] 啟動 maxDD=${((rc.maxDrawdownPct ?? 0.15) * 100).toFixed(0)}% dailyLimit=${rc.dailyLossLimit ?? 50000}`,
    );
  }

  // ── P0: FillTracker 成交回報迴路 ──────────────────
  {
    const { FillTracker } = await import("./strategy-engine/risk/FillTracker.mjs");
    engine.fillTracker = new FillTracker({
      dryRun: dryRun,
      riskController: engine.riskController,
      positionSizer: engine.sizer,
      dashboard: dashboard,
      notifier: engine.notifier,
    });
    if (!dryRun) engine.fillTracker.start();
    console.log(`[FillTracker] 啟動 dryRun=${dryRun}`);
  }

  // ── P1: CorrelationMonitor 跨策略相關性風控 ────────
  if (withCorrMon) {
    const { CorrelationMonitor } = await import("./strategy-engine/risk/CorrelationMonitor.mjs");
    const cc = config.correlationMonitor ?? {};
    engine.correlationMonitor = new CorrelationMonitor({
      lookback: cc.lookback ?? 60,
      highCorrThresh: cc.highCorrThresh ?? 0.7,
      blockCorrThresh: cc.blockCorrThresh ?? 0.9,
      qtyScaleFactor: cc.qtyScaleFactor ?? 0.5,
      clusterWindow: cc.clusterWindow ?? 30_000,
      clusterLimit: cc.clusterLimit ?? 3,
    });
    console.log(
      `[CorrelationMonitor] 啟動 thresh=${cc.highCorrThresh ?? 0.7}/${cc.blockCorrThresh ?? 0.9}`,
    );
  }

  // ── P1: HealthEndpoint HTTP 健康檢查 ───────────────
  if (withHealth) {
    const { HealthEndpoint } = await import("./strategy-engine/utils/ProcessManager.mjs");
    const he = new HealthEndpoint(healthPort, engine);
    he.start();
    process.on("SIGINT", () => he.stop());
  }

  // ── IB TWS 海外期貨接口 ─────────────────────────────────────
  let ibAdapter = null;
  let ibContracts = []; // contracts from ib-config.json

  if (withIb) {
    if (!existsSync(ibConfigPath)) {
      console.warn(`[IB] 找不到 ib-config.json，請從 brokers/ib-config.example.json 複製`);
      console.warn(`[IB] 路徑: ${ibConfigPath}`);
    } else {
      const { IbAdapter, IbOrderRouter } = await import("./strategy-engine/brokers/IbAdapter.mjs");
      const ibCfg = JSON.parse(readFileSync(ibConfigPath, "utf-8"));
      ibContracts = ibCfg.contracts ?? [];

      ibAdapter = new IbAdapter({
        host: ibCfg.host ?? "127.0.0.1",
        port: ibCfg.port ?? 7496,
        clientId: ibCfg.clientId ?? 1,
        paper: ibCfg.paper ?? true,
        reconnectMs: ibCfg.reconnectMs ?? 5000,
      });

      // ── 建立 IB 訂單路由器並注入引擎 ────────────────────────
      const ibRouter = new IbOrderRouter(ibAdapter, { dryRun });
      engine.ibRouter = ibRouter; // 策略可透過 engine.ibRouter 下單

      // ── 連線事件 ─────────────────────────────────────────────
      ibAdapter.on("connected", () => {
        console.log("[IB] ✅ 已連線到 TWS/Gateway");
        if (engine.logger) engine.logger.info("[IB] 連線成功");

        // 訂閱行情
        for (const c of ibContracts) {
          if (c.subscribeQuote) {
            ibAdapter.subscribeQuote(c.symbol, c.expiry, (tick) => {
              // 推送 tick 到策略引擎資料流
              engine.feed.pushTick(c.symbol, "ib", tick.price);
            });
            console.log(`[IB] 訂閱報價: ${c.symbol} ${c.expiry}`);
          }

          if (c.subscribeBar) {
            // 訂閱 5 秒 realtime bar（透過 IB realtimeBar 事件）
            ibAdapter.on("realtimeBar", (barData) => {
              if (barData.symbol !== c.symbol) return;
              const bar = {
                open: barData.open,
                high: barData.high,
                low: barData.low,
                close: barData.close,
                volume: barData.volume,
                time: new Date(barData.time * 1000).toISOString(),
              };
              engine.feed.pushBar(c.symbol, "ib", bar);
            });

            // 同時拉取歷史 K 棒用於指標初始化（async，不阻塞主流程）
            ibAdapter
              .getHistoricalBars(c.symbol, c.expiry, "1 M", "1 day")
              .then((bars) => {
                if (!bars.length) return;
                console.log(`[IB] ${c.symbol} 歷史 K 棒 ${bars.length} 根（初始化指標用）`);
                for (const b of bars) engine.feed.pushBar(c.symbol, "ib", b);
              })
              .catch((err) => {
                if (engine.logger)
                  engine.logger.warn(`[IB] 歷史 K 棒拉取失敗: ${c.symbol} ${err.message}`);
              });
          }
        }
      });

      ibAdapter.on("disconnected", () => {
        console.warn("[IB] ⚠️  與 TWS 連線中斷，等待重連...");
        if (engine.logger) engine.logger.warn("[IB] 連線中斷");
      });

      ibAdapter.on("error", (err) => {
        if (engine.logger) engine.logger.error(`[IB] 錯誤: ${err.message}`);
        else console.error(`[IB] 錯誤: ${err.message}`);
      });

      // ── 帳戶資訊更新 ─────────────────────────────────────────
      ibAdapter.on("accountSummary", (data) => {
        // 同步淨清算值到 RiskController
        if (data.tag === "NetLiquidation" && engine.riskController) {
          const nlv = parseFloat(data.value);
          if (!isNaN(nlv)) {
            engine.riskController._currentCapital = nlv;
            if (engine.logger) engine.logger.debug(`[IB] NLV=${nlv.toFixed(2)} ${data.currency}`);
          }
        }
      });

      // ── 成交回報 ─────────────────────────────────────────────
      ibAdapter.on("orderStatus", (status) => {
        if (status.status === "Filled" && engine.fillTracker) {
          const fill = {
            symbol: status.symbol ?? "UNKNOWN",
            side: status.action === "BUY" ? "buy" : "sell",
            qty: status.filled,
            price: status.avgFillPrice,
            time: new Date().toISOString(),
            broker: "ib",
            orderId: status.orderId,
          };
          engine.fillTracker._processFill(fill);
        }
      });

      // ── 開始連線 ──────────────────────────────────────────────
      await ibAdapter.connect();
      console.log(
        `[IB] 正在連線 ${ibCfg.host ?? "127.0.0.1"}:${ibCfg.port ?? 7496} clientId=${ibCfg.clientId ?? 1} paper=${ibCfg.paper ?? true}`,
      );

      // 將 ibCfg.strategies 合併進 config.strategies
      for (const s of ibCfg.strategies ?? []) {
        if (!s._comment) {
          // 標記為 ib broker，若設定中未標記則補上
          if (!s.broker) s.broker = "ib";
          config.strategies.push(s);
          console.log(`[IB] 新增策略: ${s.name} (${s.class}) @ ${s.instrument}`);
        }
      }
    }
  }

  // ── 載入技術分析策略 ─────────────────────────────
  for (const cfg of config.strategies) {
    if (!strategyMap[cfg.class]) {
      console.warn(`[WARN] Unknown strategy class: ${cfg.class}`);
      continue;
    }
    const mod = await strategyMap[cfg.class]();
    const StratClass = mod[cfg.class];
    const strat = new StratClass(cfg);
    engine.addStrategy(strat);
    console.log(
      `  TA  : ${cfg.name} (${cfg.class}) @ ${cfg.instrument} [${cfg.auto ? "AUTO" : "signal"}]`,
    );
  }

  // ── 載入新聞策略（需要 --news 且有 news-config.json）────
  if (withNews && newsFetcher && existsSync(newsConfigPath)) {
    const newsCfg = JSON.parse(readFileSync(newsConfigPath, "utf-8"));
    const newsStrategies = newsCfg.strategies ?? [];
    for (const cfg of newsStrategies) {
      if (!strategyMap[cfg.class]) {
        console.warn(`[WARN] Unknown news strategy class: ${cfg.class}`);
        continue;
      }
      const mod = await strategyMap[cfg.class]();
      const StratClass = mod[cfg.class];
      const strat = new StratClass(cfg, newsFetcher);
      engine.addStrategy(strat);
      console.log(
        `  NEWS: ${cfg.name} (${cfg.class}) @ ${cfg.instrument} [${cfg.auto ? "AUTO" : "signal"}]`,
      );
    }
  }

  console.log("");
  engine.start();

  // ── 套利引擎（可選）──────────────────────────────
  let arbEngine = null;
  if (withArb && existsSync(arbConfigPath)) {
    const { ArbitrageEngine } = await import("./strategy-engine/arbitrage/ArbitrageEngine.mjs");
    const { PairsTradingStrategy } =
      await import("./strategy-engine/arbitrage/PairsTradingStrategy.mjs");
    const { CalendarSpreadStrategy } =
      await import("./strategy-engine/arbitrage/CalendarSpreadStrategy.mjs");
    const { FuturesCashArbitrageStrategy } =
      await import("./strategy-engine/arbitrage/FuturesCashArbitrageStrategy.mjs");
    const { CrossExchangeArbitrageStrategy } =
      await import("./strategy-engine/arbitrage/CrossExchangeArbitrageStrategy.mjs");
    const { TriangularArbitrageStrategy } =
      await import("./strategy-engine/arbitrage/TriangularArbitrageStrategy.mjs");

    const arbClassMap = {
      PairsTradingStrategy,
      CalendarSpreadStrategy,
      FuturesCashArbitrageStrategy,
      CrossExchangeArbitrageStrategy,
      TriangularArbitrageStrategy,
    };

    const arbCfg = JSON.parse(readFileSync(arbConfigPath, "utf-8"));
    arbCfg.forceAutoAll = forceAuto;
    arbEngine = new ArbitrageEngine(arbCfg, engine.feed, engine.router);

    for (const cfg of arbCfg.strategies ?? []) {
      if (cfg._comment) continue;
      const Cls = arbClassMap[cfg.class];
      if (!Cls) {
        console.warn(`[ARB WARN] Unknown: ${cfg.class}`);
        continue;
      }
      arbEngine.addStrategy(new Cls(cfg));
    }
    arbEngine.start();
  }

  // ── HFT 引擎（可選）──────────────────────────────
  let hftEngine = null;
  if (withHft && existsSync(hftConfigPath)) {
    const { HftEngine } = await import("./strategy-engine/hft/HftEngine.mjs");
    const { MarketMakingStrategy } =
      await import("./strategy-engine/hft/strategies/MarketMakingStrategy.mjs");
    const { OrderImbalanceStrategy } =
      await import("./strategy-engine/hft/strategies/OrderImbalanceStrategy.mjs");
    const { TickMomentumStrategy } =
      await import("./strategy-engine/hft/strategies/TickMomentumStrategy.mjs");
    const { MeanReversionHftStrategy } =
      await import("./strategy-engine/hft/strategies/MeanReversionHftStrategy.mjs");
    const { TwapVwapExecutor } =
      await import("./strategy-engine/hft/strategies/TwapVwapExecutor.mjs");

    const hftClassMap = {
      MarketMakingStrategy,
      OrderImbalanceStrategy,
      TickMomentumStrategy,
      MeanReversionHftStrategy,
      TwapVwapExecutor,
    };

    const hftCfg = JSON.parse(readFileSync(hftConfigPath, "utf-8"));
    hftCfg.dryRun = dryRun;
    hftEngine = new HftEngine(hftCfg, engine.router);

    for (const cfg of hftCfg.strategies ?? []) {
      if (cfg._comment) continue;
      const Cls = hftClassMap[cfg.class];
      if (!Cls) {
        console.warn(`[HFT WARN] Unknown: ${cfg.class}`);
        continue;
      }
      hftEngine.addStrategy(new Cls(cfg));
    }
    hftEngine.start();
  }

  // ── 資金費率套利（可選）──────────────────────────────
  let fundingArb = null;
  if (withFunding) {
    const { FundingRateArbitrage } =
      await import("./strategy-engine/arbitrage/FundingRateArbitrage.mjs");
    const fundingCfg = {
      exchange: "okx",
      symbols: [
        "BTC-USDT-SWAP",
        "ETH-USDT-SWAP",
        "SOL-USDT-SWAP",
        "BNB-USDT-SWAP",
        "DOGE-USDT-SWAP",
      ],
      minRateThreshold: 0.3,
      exitRateThreshold: 0.05,
      notionalUsd: config.fundingNotional ?? 1000,
      maxPositions: 3,
      intervalMs: 300_000, // 每 5 分鐘掃描
      dryRun,
    };
    fundingArb = new FundingRateArbitrage(fundingCfg);
    fundingArb.start();
    console.log("[FundingArb] 資金費率套利引擎啟動");
  }

  process.on("SIGINT", () => {
    engine.stop();
    arbEngine?.stop();
    hftEngine?.stop();
    newsFetcher?.stop();
    fundingArb?.stop();
    configWatcher?.stop();
    dashboard?.stop();
    ibAdapter?.disconnect?.();
    process.exit(0);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
