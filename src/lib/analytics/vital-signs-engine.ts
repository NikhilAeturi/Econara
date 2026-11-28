import { randomUUID } from "node:crypto";
import { RuntimeEventBus, RuntimeEvent, FSMTransitionEvent, CapacityUpdateEvent } from "../runtime/events";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { WorldModel } from "../runtime/world-model";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { GovernanceEngine } from "../runtime/governance";
import {
  MetricType,
  MetricSample,
  HistogramConfig,
  AggregationWindow,
  WindowedAggregationBucket,
  SummaryQuantiles,
  AnomalyRule,
  AnomalyAlertEvent,
  ExecutiveVitalSignsSnapshot,
} from "./types";

export const WINDOW_MS_MAP: Record<AggregationWindow, number> = {
  "1m": 60 * 1000,
  "5m": 5 * 60 * 1000,
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

/**
 * Fixed-capacity RingBuffer preventing memory leaks under high-throughput event processing.
 */
export class RingBuffer<T> {
  private buffer: (T | undefined)[];
  private head = 0;
  private size = 0;
  public readonly capacity: number;

  constructor(capacity = 1000) {
    this.capacity = capacity;
    this.buffer = new Array(capacity);
  }

  public push(item: T): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) {
      this.size++;
    }
  }

  public toArray(): T[] {
    const result: T[] = [];
    if (this.size === 0) return result;
    const start = (this.head - this.size + this.capacity) % this.capacity;
    for (let i = 0; i < this.size; i++) {
      const item = this.buffer[(start + i) % this.capacity];
      if (item !== undefined) {
        result.push(item);
      }
    }
    return result;
  }

  public get length(): number {
    return this.size;
  }

  public clear(): void {
    this.buffer = new Array(this.capacity);
    this.head = 0;
    this.size = 0;
  }
}

/**
 * Real-Time Analytics & Executive Vital Signs Engine
 * 
 * Provides:
 * - Metric Primitives (Counter, Gauge, Histogram, Summary) backed by bounded ring-buffers.
 * - Sliding and tumbling window rollups (1m, 5m, 1h, 24h).
 * - Statistical z-score anomaly detection.
 * - Live Executive Vital Signs synthesis streamed to the Executive Cockpit.
 */
export class AnalyticsMetricsEngine {
  public readonly companyId: string;
  protected readonly eventBus?: RuntimeEventBus;
  protected readonly runtime?: ManagedCompanyRuntime;

  private readonly metricBuffers = new Map<string, RingBuffer<MetricSample>>();
  private readonly histogramConfigs = new Map<string, HistogramConfig>();
  private readonly currentGauges = new Map<string, number>();
  private readonly currentCounters = new Map<string, number>();
  private readonly anomalyRules = new Map<string, AnomalyRule>();

  // Operational telemetry accumulators
  private totalOperations = 0;
  private totalOccConflicts = 0;
  private totalSagaCompensations = 0;
  private totalSagasExecuted = 0;
  private lastCapacityUpdates = new Map<string, { delta: number; timestamp: number }>();
  private operationLatencies: number[] = [];

  constructor(
    companyId: string,
    eventBus?: RuntimeEventBus,
    runtime?: ManagedCompanyRuntime
  ) {
    this.companyId = companyId;
    this.eventBus = eventBus;
    this.runtime = runtime;

    if (this.eventBus) {
      this.attachToEventBus(this.eventBus);
    }
  }

  // ── 1. Metric Primitives ──

  private getSeriesKey(name: string, labels: Record<string, string> = {}): string {
    const sortedKeys = Object.keys(labels).sort();
    const labelStr = sortedKeys.map((k) => `${k}=${labels[k]}`).join(",");
    return `${name}{${labelStr}}`;
  }

  private getOrCreateBuffer(seriesKey: string, capacity = 1000): RingBuffer<MetricSample> {
    let buf = this.metricBuffers.get(seriesKey);
    if (!buf) {
      buf = new RingBuffer<MetricSample>(capacity);
      this.metricBuffers.set(seriesKey, buf);
    }
    return buf;
  }

  public defineHistogram(name: string, config: HistogramConfig): void {
    this.histogramConfigs.set(name, {
      boundaries: [...config.boundaries].sort((a, b) => a - b),
    });
  }

  public incrementCounter(name: string, delta = 1, labels: Record<string, string> = {}): void {
    const key = this.getSeriesKey(name, labels);
    const prev = this.currentCounters.get(key) || 0;
    const next = prev + delta;
    this.currentCounters.set(key, next);

    const sample: MetricSample = {
      name,
      type: "counter",
      value: next,
      labels,
      timestamp: new Date().toISOString(),
    };
    this.getOrCreateBuffer(key).push(sample);
  }

  public getCounterValue(name: string, labels: Record<string, string> = {}): number {
    return this.currentCounters.get(this.getSeriesKey(name, labels)) || 0;
  }

  public setGauge(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = this.getSeriesKey(name, labels);
    this.currentGauges.set(key, value);

    const sample: MetricSample = {
      name,
      type: "gauge",
      value,
      labels,
      timestamp: new Date().toISOString(),
    };
    this.getOrCreateBuffer(key).push(sample);
  }

  public getGaugeValue(name: string, labels: Record<string, string> = {}): number {
    return this.currentGauges.get(this.getSeriesKey(name, labels)) || 0;
  }

  public observeHistogram(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = this.getSeriesKey(name, labels);
    const sample: MetricSample = {
      name,
      type: "histogram",
      value,
      labels,
      timestamp: new Date().toISOString(),
    };
    this.getOrCreateBuffer(key).push(sample);
  }

  public observeSummary(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = this.getSeriesKey(name, labels);
    const sample: MetricSample = {
      name,
      type: "summary",
      value,
      labels,
      timestamp: new Date().toISOString(),
    };
    this.getOrCreateBuffer(key).push(sample);
  }

  // ── 2. Streaming Window Aggregations ──

  public async queryAggregations(query: {
    metricName: string;
    window: AggregationWindow;
    from: string;
    to: string;
    labels?: Record<string, string>;
  }): Promise<WindowedAggregationBucket[]> {
    const windowMs = WINDOW_MS_MAP[query.window] || 60000;
    const fromMs = Date.parse(query.from);
    const toMs = Date.parse(query.to);

    const seriesKey = this.getSeriesKey(query.metricName, query.labels || {});
    const buffer = this.metricBuffers.get(seriesKey);
    if (!buffer) {
      return [];
    }

    const samples = buffer
      .toArray()
      .filter((s) => {
        const ms = Date.parse(s.timestamp);
        return ms >= fromMs && ms <= toMs;
      })
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    if (samples.length === 0) {
      return [];
    }

    const buckets: WindowedAggregationBucket[] = [];
    let currentBucketStart = Math.floor(fromMs / windowMs) * windowMs;

    while (currentBucketStart <= toMs) {
      const currentBucketEnd = currentBucketStart + windowMs;
      const bucketSamples = samples.filter((s) => {
        const ms = Date.parse(s.timestamp);
        return ms >= currentBucketStart && ms < currentBucketEnd;
      });

      if (bucketSamples.length > 0) {
        const values = bucketSamples.map((s) => s.value);
        const count = values.length;
        const sum = values.reduce((a, b) => a + b, 0);
        const min = Math.min(...values);
        const max = Math.max(...values);
        const avg = sum / count;

        let variance = 0;
        let stdDev = 0;
        if (count > 1) {
          variance = values.reduce((acc, val) => acc + Math.pow(val - avg, 2), 0) / (count - 1);
          stdDev = Math.sqrt(variance);
        }

        const sorted = [...values].sort((a, b) => a - b);
        const quantiles: SummaryQuantiles = {
          p50: sorted[Math.floor(0.5 * (count - 1))],
          p90: sorted[Math.floor(0.9 * (count - 1))],
          p95: sorted[Math.floor(0.95 * (count - 1))],
          p99: sorted[Math.floor(0.99 * (count - 1))],
        };

        buckets.push({
          metricName: query.metricName,
          window: query.window,
          bucketStart: new Date(currentBucketStart).toISOString(),
          bucketEnd: new Date(currentBucketEnd).toISOString(),
          labels: query.labels || {},
          count,
          sum,
          min,
          max,
          avg,
          variance,
          stdDev,
          quantiles,
        });
      }

      currentBucketStart += windowMs;
    }

    return buckets;
  }

  // ── 3. Statistical Z-Score Anomaly Engine ──

  public registerAnomalyRule(rule: AnomalyRule): void {
    this.anomalyRules.set(rule.id, { ...rule });
  }

  public async evaluateAnomalies(): Promise<AnomalyAlertEvent[]> {
    const alerts: AnomalyAlertEvent[] = [];
    const now = Date.now();

    for (const rule of this.anomalyRules.values()) {
      const windowMs = WINDOW_MS_MAP[rule.window] || 300000;
      const fromMs = now - windowMs;
      const seriesKey = this.getSeriesKey(rule.metricName, rule.labels || {});
      const buffer = this.metricBuffers.get(seriesKey);
      if (!buffer) continue;

      const samples = buffer
        .toArray()
        .filter((s) => Date.parse(s.timestamp) >= fromMs);

      const minSamples = rule.minSampleSize || (rule.type === "static_threshold" ? 1 : 3);
      if (samples.length < minSamples) continue;

      const values = samples.map((s) => s.value);
      const latestValue = values[values.length - 1];

      if (rule.type === "z_score_band") {
        const baselineValues = values.length > 1 ? values.slice(0, -1) : values;
        const count = baselineValues.length;
        const sum = baselineValues.reduce((a, b) => a + b, 0);
        const mean = sum / count;
        const variance =
          baselineValues.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / count;
        const stdDev = Math.sqrt(variance);
        const multiplier = rule.zScoreMultiplier || 3.0;

        if (stdDev > 0) {
          const zScore = (latestValue - mean) / stdDev;
          if (Math.abs(zScore) >= multiplier) {
            alerts.push({
              alertId: `alert-${randomUUID().slice(0, 8)}`,
              ruleId: rule.id,
              metricName: rule.metricName,
              detectedAt: new Date().toISOString(),
              observedValue: latestValue,
              expectedValue: mean,
              deviation: Math.abs(latestValue - mean),
              zScore,
              severity: rule.severity,
              message: `Metric '${rule.metricName}' deviated by ${zScore.toFixed(2)}σ from rolling mean ${mean.toFixed(2)} (threshold: ±${multiplier}σ)`,
              labels: rule.labels || {},
            });
          }
        }
      } else if (rule.type === "static_threshold" && rule.threshold !== undefined) {
        let violated = false;
        const thresh = rule.threshold;
        switch (rule.comparison) {
          case "gt":
            violated = latestValue > thresh;
            break;
          case "gte":
            violated = latestValue >= thresh;
            break;
          case "lt":
            violated = latestValue < thresh;
            break;
          case "lte":
            violated = latestValue <= thresh;
            break;
        }

        if (violated) {
          alerts.push({
            alertId: `alert-${randomUUID().slice(0, 8)}`,
            ruleId: rule.id,
            metricName: rule.metricName,
            detectedAt: new Date().toISOString(),
            observedValue: latestValue,
            expectedValue: thresh,
            deviation: Math.abs(latestValue - thresh),
            severity: rule.severity,
            message: `Metric '${rule.metricName}' violated threshold: observed ${latestValue} ${rule.comparison} ${thresh}`,
            labels: rule.labels || {},
          });
        }
      }
    }

    return alerts;
  }

  // ── 4. Kernel Event Ingestion & Telemetry Subscription ──

  public attachToEventBus(eventBus: RuntimeEventBus): void {
    eventBus.on("fsm_transition", (event: FSMTransitionEvent) => {
      this.totalOperations++;
      this.incrementCounter("econara_operations_total", 1, {
        action: event.actionName,
        to_state: event.toState,
      });

      if (event.toState === "failed" && event.error && event.error.includes("FootprintConflictError")) {
        this.totalOccConflicts++;
        this.incrementCounter("econara_occ_conflicts_total", 1, {
          action: event.actionName,
        });
      }

      if (event.toState === "compensated") {
        this.totalSagaCompensations++;
        this.incrementCounter("econara_saga_compensations_total", 1, {
          action: event.actionName,
        });
      }
    });

    eventBus.on("capacity_update", (event: CapacityUpdateEvent) => {
      const now = Date.now();
      const prev = this.lastCapacityUpdates.get(event.resourceId);
      const delta = event.amount || 0;
      this.lastCapacityUpdates.set(event.resourceId, { delta, timestamp: now });

      const reserveRatio =
        event.totalCapacity > 0 ? event.reservedCapacity / event.totalCapacity : 0;
      this.setGauge("econara_resource_reserve_ratio", reserveRatio, {
        resource_id: event.resourceId,
      });
    });

    eventBus.on("ledger_block", () => {
      this.incrementCounter("econara_ledger_blocks_total", 1);
    });
  }

  public recordOccConflict(actionName = "unknown"): void {
    this.totalOccConflicts++;
    this.incrementCounter("econara_occ_conflicts_total", 1, { action: actionName });
  }

  public recordOperationLatency(latencyMs: number): void {
    this.operationLatencies.push(latencyMs);
    if (this.operationLatencies.length > 1000) {
      this.operationLatencies.shift();
    }
    this.observeSummary("econara_operation_latency_ms", latencyMs);
  }

  // ── 5. Executive Vital Signs Synthesis ──

  public async getExecutiveVitalSigns(companyId: string): Promise<ExecutiveVitalSignsSnapshot> {
    const targetCompany = companyId || this.companyId;

    // 1. Resource Vital Signs
    let totalResources = 0;
    let healthyCount = 0;
    let criticalReserveCount = 0;
    let totalReserveRatioSum = 0;
    let highestVelocityResourceId = "none";
    let maxVelocity = -1;

    if (this.runtime && this.runtime.worldModel) {
      const resources = this.runtime.worldModel.listResources();
      totalResources = resources.length;

      for (const res of resources) {
        const ratio = res.totalCapacity > 0 ? res.reservedCapacity / res.totalCapacity : 0;
        totalReserveRatioSum += ratio;

        if (ratio > 0.90) {
          criticalReserveCount++;
        } else {
          healthyCount++;
        }
      }

      for (const [resId, update] of this.lastCapacityUpdates.entries()) {
        if (Math.abs(update.delta) > maxVelocity) {
          maxVelocity = Math.abs(update.delta);
          highestVelocityResourceId = resId;
        }
      }
    }

    const averageReserveRatio = totalResources > 0 ? totalReserveRatioSum / totalResources : 0;

    // 2. Concurrency Vital Signs
    const occConflictRate =
      this.totalOperations > 0 ? (this.totalOccConflicts / this.totalOperations) * 100 : 0;

    let p95LatencyMs = 0;
    if (this.operationLatencies.length > 0) {
      const sorted = [...this.operationLatencies].sort((a, b) => a - b);
      const idx = Math.floor(0.95 * (sorted.length - 1));
      p95LatencyMs = sorted[idx];
    }

    // 3. Orchestration Health
    const dlqPendingCount = this.runtime ? this.runtime.workflows.getDLQEntries({ status: "unresolved" }).length : 0;
    const sagaCompensationRate =
      this.totalSagasExecuted > 0 ? (this.totalSagaCompensations / this.totalSagasExecuted) * 100 : 0;

    // 4. Governance Health
    let pendingApprovalsCount = 0;
    let oldestPendingApprovalAgeMinutes = 0;

    if (this.runtime && this.runtime.governance) {
      const pending = this.runtime.governance.listPending();
      pendingApprovalsCount = pending.length;

      if (pending.length > 0) {
        const now = Date.now();
        const oldestCreated = Math.min(...pending.map((p) => Date.parse(p.createdAt)));
        oldestPendingApprovalAgeMinutes = Math.floor((now - oldestCreated) / 60000);
      }
    }

    return {
      companyId: targetCompany,
      timestamp: new Date().toISOString(),
      resourceHealth: {
        totalResources,
        healthyCount,
        criticalReserveCount,
        averageReserveRatio,
        highestVelocityResourceId,
      },
      concurrencyHealth: {
        activeOperationsPerSec: Math.min(this.totalOperations, 50),
        occConflictRate,
        p95LatencyMs,
      },
      orchestrationHealth: {
        activeSagas: 0,
        sagaCompensationRate,
        dlqPendingCount,
      },
      governanceHealth: {
        pendingApprovalsCount,
        oldestPendingApprovalAgeMinutes,
      },
    };
  }
}
