import { DataFeed } from "./DataFeed.mjs";
import { OrderRouter } from "./OrderRouter.mjs";
import { PositionSizer } from "./risk/PositionSizer.mjs";

export class StrategyEngine {
  constructor(config) {
    this.config = config;
    this.strategies = [];
    this.feed = new DataFeed();
    this.router = new OrderRouter(config.dryRun ?? true);
    this._running = false;
    this._pollInterval = config.pollMs ?? 1000;

    // 由 runner 注入（可選）
    this.notifier = null; // NotifyManager
    this.sizer = null; // PositionSizer
    this._dashboard = null; // DashboardServer
    this.riskController = null; // RiskController
    this.fillTracker = null; // FillTracker
    this.correlationMonitor = null; // CorrelationMonitor ← P1 新增
    this.logger = null; // LogManager         ← P1 新增

    // 訊號去重：記錄最近訊號避免同策略同方向重複觸發
    this._lastSignalKey = new Map(); // `${strategy}_${instrument}_${direction}` → timestamp
    this._dedupeMs = config.dedupeMs ?? 5000; // 5 秒內同方向訊號只通過一次

    // 相關性更新計數（每 N 次 loop 更新一次）
    this._loopCount = 0;
    this._corrUpdateEvery = config.corrUpdateEvery ?? 10;
  }

  addStrategy(strategy) {
    this.strategies.push(strategy);
    this.fillTracker?.registerStrategy(strategy);
    this.feed.subscribe(strategy.instrument, strategy.broker, (event) => {
      if (event.type === "bar") strategy.onBar(event.bar);
      if (event.type === "tick") strategy.onTick?.(event);
    });
  }

  async start() {
    this._running = true;
    const log = this.logger;
    const msg = `Starting ${this.strategies.length} strategies, dryRun=${this.router.dryRun}`;
    log ? log.info(msg) : console.log(`[StrategyEngine] ${msg}`);
    if (this.riskController)
      (log ? log.info : console.log)("[StrategyEngine] RiskController 已掛載");
    if (this.fillTracker) (log ? log.info : console.log)("[StrategyEngine] FillTracker 已掛載");
    if (this.correlationMonitor)
      (log ? log.info : console.log)("[StrategyEngine] CorrelationMonitor 已掛載");
    this._loop();
  }

  stop() {
    this._running = false;
    const msg = "[StrategyEngine] Stopped";
    this.logger ? this.logger.info(msg) : console.log(msg);
  }

  // ── 熱重載入口（由 ConfigWatcher 呼叫）──────────────────────────
  /**
   * @param {object} newConfig  解析好的新設定
   * @param {object} diff       ConfigWatcher._diff() 的輸出
   */
  async hotReload(newConfig, diff) {
    const log = this.logger;
    const info = (m) => (log ? log.info(m) : console.log(`[HotReload] ${m}`));

    info(`熱重載開始: +${diff.added.length} -${diff.removed.length} ~${diff.updated.length}`);

    // 1. 移除策略
    for (const name of diff.removed) {
      const idx = this.strategies.findIndex((s) => s.name === name);
      if (idx >= 0) {
        this.strategies[idx].disable();
        this.strategies.splice(idx, 1);
        info(`移除策略: ${name}`);
      }
    }

    // 2. 更新策略參數
    for (const { old: oldCfg, new: newCfg } of diff.updated) {
      const strat = this.strategies.find((s) => s.name === newCfg.name);
      if (strat) {
        const changes = strat.updateParams(newCfg.params ?? {}, newCfg);
        info(
          `更新策略 ${newCfg.name}: ${changes.map((c) => `${c.key}:${c.old}→${c.new}`).join(", ")}`,
        );
      }
    }

    // 3. 新增策略（動態 import）
    for (const cfg of diff.added) {
      try {
        const mod = await import(`./strategies/${cfg.class}.mjs`);
        const Cls = mod[cfg.class];
        if (!Cls) {
          info(`⚠️ 找不到策略類別 ${cfg.class}`);
          continue;
        }
        const strat = new Cls(cfg);
        this.addStrategy(strat);
        info(`新增策略: ${cfg.name} (${cfg.class})`);
      } catch (e) {
        info(`⚠️ 新增策略失敗 ${cfg.name}: ${e.message}`);
      }
    }

    // 4. 更新全域設定
    if (diff.globalChanged.pollMs) {
      this._pollInterval = diff.globalChanged.pollMs.new;
      info(`pollMs → ${this._pollInterval}`);
    }

    // 5. 廣播 hot_reload 事件到 Dashboard
    if (this._dashboard) {
      this._dashboard.pushHotReload(diff);
    }

    info(`熱重載完成，目前策略數: ${this.strategies.length}`);
    return diff;
  }

  async _loop() {
    while (this._running) {
      this.feed.pollCapital();
      this._loopCount++;

      for (const strat of this.strategies) {
        if (!strat._enabled) continue;
        const signals = strat.popSignals();

        for (const sig of signals) {
          // ── 1. 訊號去重 ───────────────────────────────────
          const dedupeKey = `${sig.strategy}_${sig.instrument}_${sig.direction}`;
          const lastTs = this._lastSignalKey.get(dedupeKey) ?? 0;
          if (Date.now() - lastTs < this._dedupeMs) continue;
          this._lastSignalKey.set(dedupeKey, Date.now());

          // ── 2. 倉位大小計算 ───────────────────────────────
          if (this.sizer && sig.qty == null) {
            sig.qty = this.sizer.calc({ price: sig.price ?? 0, bars: strat._priceHistory });
          }

          // ── 3. 相關性檢查 ─────────────────────────────────
          if (this.correlationMonitor) {
            const corrResult = this.correlationMonitor.check({
              strategy: sig.strategy ?? strat.name,
              direction: sig.direction,
              instrument: sig.instrument,
              qty: sig.qty ?? 1,
            });
            if (!corrResult.ok) {
              const reason = corrResult.reason;
              this.logger?.logRisk("CORR_BLOCK", reason, { sig });
              if (this._dashboard) this._dashboard.pushAlert(`相關性攔截: ${reason}`, "warning");
              continue;
            }
            // 降倉處理
            if (corrResult.scaledQty != null && corrResult.scaledQty !== sig.qty) {
              this.logger?.warn(`相關性降倉 ${sig.qty}→${corrResult.scaledQty}`, {
                strategy: sig.strategy,
              });
              sig.qty = corrResult.scaledQty;
            }
          }

          // ── 4. 風控閘門 ───────────────────────────────────
          if (this.riskController) {
            const { ok, reason } = this.riskController.check(sig);
            if (!ok) {
              const warnMsg = `攔截 ${sig.strategy} ${sig.direction} ${sig.instrument}: ${reason}`;
              this.logger
                ? this.logger.logRisk("RISK_BLOCK", reason, { sig })
                : console.warn(`[RiskCtrl] ❌ ${warnMsg}`);
              if (this._dashboard) this._dashboard.pushAlert(`風控攔截: ${reason}`, "warning");
              continue;
            }
          }

          // ── 5. 通知系統 ───────────────────────────────────
          this.logger?.logSignal({ ...sig, strategy: sig.strategy ?? strat.name });
          if (this.notifier) await this.notifier.signal(sig).catch(() => {});
          if (this._dashboard) this._dashboard.pushSignal(sig);

          // ── 6. 下單 / 印出 ────────────────────────────────
          if (sig.autoExecute || this.config.forceAutoAll) {
            await this.router.routeSignal(sig);

            // ── 7. 模擬成交回報（dryRun）─────────────────
            if (this.fillTracker && this.router.dryRun) {
              const bar = strat.lastBar?.();
              const fill = this.fillTracker.simulateFill(sig, bar?.close);
              this.logger?.logFill(fill);

              // 更新相關性監控的報酬
              if (this.correlationMonitor && fill?.pnl != null) {
                this.correlationMonitor.updateReturn(sig.strategy ?? strat.name, fill.pnl);
              }
            }
          } else {
            const dir = sig.direction?.toUpperCase() ?? "";
            const icon = dir === "BUY" ? "📈" : dir === "SELL" ? "📉" : "📌";
            const logLine = `${icon} [SIGNAL] ${sig.strategy} ${dir} ${sig.instrument} qty=${sig.qty} | ${sig.reason}`;
            this.logger ? this.logger.info(logLine) : console.log(logLine);
          }
        }
      }

      // ── Dashboard PnL 同步 ─────────────────────────────────
      if (this._dashboard && this.fillTracker) {
        const total = this.fillTracker.getTotalPnl();
        const daily = this.riskController?._dailyPnl ?? total;
        this._dashboard.pushPnl(daily, total);
      }

      // ── 定期相關性報告 ─────────────────────────────────────
      if (this.correlationMonitor && this._loopCount % (this._corrUpdateEvery * 100) === 0) {
        this.correlationMonitor.printReport();
      }

      await new Promise((r) => setTimeout(r, this._pollInterval));
    }
  }
}
