import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { AnalyticsMetricsEngine, RingBuffer } from "../../src/lib/analytics/vital-signs-engine";
import { AnomalyRule } from "../../src/lib/analytics/types";
import { runtimeService } from "../../src/lib/runtime-service";
import { RuntimeEventBus } from "../../src/lib/runtime/events";

describe("Step 13: Analytics & Metrics Substrate", () => {
  const companyId = "company-test-analytics";

  it("1. accurately accumulates Counter and Gauge metric primitives", () => {
    const engine = new AnalyticsMetricsEngine(companyId);

    // Counter
    engine.incrementCounter("http_requests_total", 1, { method: "GET", status: "200" });
    engine.incrementCounter("http_requests_total", 4, { method: "GET", status: "200" });
    engine.incrementCounter("http_requests_total", 2, { method: "POST", status: "201" });

    assert.equal(engine.getCounterValue("http_requests_total", { method: "GET", status: "200" }), 5);
    assert.equal(engine.getCounterValue("http_requests_total", { method: "POST", status: "201" }), 2);

    // Gauge
    engine.setGauge("gpu_memory_used_bytes", 4294967296, { device: "gpu0" });
    assert.equal(engine.getGaugeValue("gpu_memory_used_bytes", { device: "gpu0" }), 4294967296);

    engine.setGauge("gpu_memory_used_bytes", 6442450944, { device: "gpu0" });
    assert.equal(engine.getGaugeValue("gpu_memory_used_bytes", { device: "gpu0" }), 6442450944);
  });

  it("2. enforces fixed-capacity RingBuffer boundaries preventing heap memory leaks", () => {
    const buffer = new RingBuffer<number>(100);

    for (let i = 1; i <= 250; i++) {
      buffer.push(i);
    }

    assert.equal(buffer.length, 100);
    const items = buffer.toArray();
    assert.equal(items.length, 100);
    // Oldest 150 items discarded; newest 100 items (151 to 250) retained in order
    assert.equal(items[0], 151);
    assert.equal(items[items.length - 1], 250);
  });

  it("3. computes windowed aggregations with sum, min, max, avg, stdDev, and quantiles", async () => {
    const engine = new AnalyticsMetricsEngine(companyId);
    const now = new Date();
    const from = new Date(now.getTime() - 60000).toISOString();
    const to = new Date(now.getTime() + 60000).toISOString();

    // Ingest summary observations
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    for (const val of values) {
      engine.observeSummary("task_latency_ms", val, { region: "us-east" });
    }

    const buckets = await engine.queryAggregations({
      metricName: "task_latency_ms",
      window: "1m",
      from,
      to,
      labels: { region: "us-east" },
    });

    assert.ok(buckets.length >= 1);
    const b = buckets[0];
    assert.equal(b.count, 10);
    assert.equal(b.sum, 550);
    assert.equal(b.min, 10);
    assert.equal(b.max, 100);
    assert.equal(b.avg, 55);
    assert.ok(b.stdDev !== undefined && b.stdDev > 25, "Standard deviation should be calculated");
    assert.ok(b.quantiles !== undefined);
    assert.equal(b.quantiles.p50, 50);
    assert.equal(b.quantiles.p90, 90);
  });

  it("4. detects statistical z-score anomalies deviating by ±k·σ from moving mean", async () => {
    const engine = new AnalyticsMetricsEngine(companyId);

    // Register anomaly rule for 3.0 sigma deviation on 5m window
    const rule: AnomalyRule = {
      id: "rule-gpu-temp-anomaly",
      name: "GPU Temperature Z-Score Anomaly",
      metricName: "gpu_core_temp_celsius",
      window: "5m",
      type: "z_score_band",
      zScoreMultiplier: 3.0,
      minSampleSize: 5,
      severity: "critical",
      labels: { node: "node-01" },
    };
    engine.registerAnomalyRule(rule);

    // Normal samples centered around 65°C with small variance
    const normalTemps = [64.8, 65.2, 65.0, 64.9, 65.1, 65.3, 65.0, 64.7];
    for (const temp of normalTemps) {
      engine.setGauge("gpu_core_temp_celsius", temp, { node: "node-01" });
    }

    // No anomalies initially
    let alerts = await engine.evaluateAnomalies();
    assert.equal(alerts.length, 0);

    // Inject massive outlier (+4σ or more): 105°C
    engine.setGauge("gpu_core_temp_celsius", 105.0, { node: "node-01" });

    alerts = await engine.evaluateAnomalies();
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].ruleId, "rule-gpu-temp-anomaly");
    assert.equal(alerts[0].severity, "critical");
    assert.ok(alerts[0].zScore !== undefined && alerts[0].zScore > 3.0);
    assert.match(alerts[0].message, /deviated by .* from rolling mean/);
  });

  it("5. detects static threshold violations with directional comparisons", async () => {
    const engine = new AnalyticsMetricsEngine(companyId);

    engine.registerAnomalyRule({
      id: "rule-disk-usage-high",
      name: "Disk Usage Exceeds 90%",
      metricName: "disk_used_percent",
      window: "5m",
      type: "static_threshold",
      threshold: 90,
      comparison: "gt",
      severity: "warning",
      labels: { mount: "/data" },
    });

    engine.setGauge("disk_used_percent", 82, { mount: "/data" });
    let alerts = await engine.evaluateAnomalies();
    assert.equal(alerts.length, 0);

    // Spike past threshold
    engine.setGauge("disk_used_percent", 94, { mount: "/data" });
    alerts = await engine.evaluateAnomalies();
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].ruleId, "rule-disk-usage-high");
    assert.equal(alerts[0].observedValue, 94);
    assert.equal(alerts[0].expectedValue, 90);
  });

  it("6. ingests real-time runtime events and updates metrics automatically", () => {
    const eventBus = new RuntimeEventBus();
    const engine = new AnalyticsMetricsEngine(companyId, eventBus);

    // Capacity update
    eventBus.emitCapacityUpdate({
      companyId,
      resourceId: "res-usd-cash",
      resourceName: "USD Operating Cash",
      unit: "USD",
      totalCapacity: 100000,
      availableCapacity: 60000,
      reservedCapacity: 40000,
      operationType: "reserve",
      amount: 40000,
      timestamp: new Date().toISOString(),
      invariantVerified: true,
      maxDelta: 0,
    });

    const reserveRatio = engine.getGaugeValue("econara_resource_reserve_ratio", {
      resource_id: "res-usd-cash",
    });
    assert.equal(reserveRatio, 0.4);

    // FSM transition
    eventBus.emitFSMTransition({
      companyId,
      operationId: "op-test-1",
      actionName: "fund_transfer",
      toState: "authorized",
      timestamp: new Date().toISOString(),
    });

    assert.equal(
      engine.getCounterValue("econara_operations_total", {
        action: "fund_transfer",
        to_state: "authorized",
      }),
      1
    );
  });

  it("7. tracks State Footprint OCC conflicts and records conflict rate", () => {
    const engine = new AnalyticsMetricsEngine(companyId);

    engine.recordOccConflict("disburse_funds");
    engine.recordOccConflict("disburse_funds");

    assert.equal(
      engine.getCounterValue("econara_occ_conflicts_total", { action: "disburse_funds" }),
      2
    );
  });

  it("8. synthesizes complete Executive Vital Signs snapshot from kernel state", async () => {
    const runtime = new ManagedCompanyRuntime("company-vital-signs");
    const engine = runtime.analytics;

    // Register a resource
    runtime.worldModel.registerResource({
      id: "res-maritime-teu",
      name: "Container Berthing Capacity",
      type: "capacity",
      totalCapacity: 1000,
      availableCapacity: 950,
      reservedCapacity: 50,
      unit: "TEU",
      companyId: "company-vital-signs",
    });

    // Record latency
    engine.recordOperationLatency(45);
    engine.recordOperationLatency(120);

    const vitals = await engine.getExecutiveVitalSigns("company-vital-signs");

    assert.equal(vitals.companyId, "company-vital-signs");
    assert.equal(vitals.resourceHealth.totalResources, 1);
    assert.equal(vitals.resourceHealth.healthyCount, 1);
    assert.equal(vitals.resourceHealth.criticalReserveCount, 0);
    assert.equal(vitals.resourceHealth.averageReserveRatio, 0.05);
    assert.ok(vitals.concurrencyHealth.p95LatencyMs > 0);
    assert.equal(vitals.governanceHealth.pendingApprovalsCount, 0);
  });

  it("9. executes analytics substrate queries and vital signs seamlessly via singleton runtimeService", async () => {
    runtimeService.incrementMetricCounter("econara_test_hits", 3);
    const vitals = await runtimeService.getExecutiveVitalSigns();

    assert.equal(vitals.companyId, runtimeService.companyId);
    assert.ok(vitals.resourceHealth.totalResources >= 0);
    assert.ok(vitals.timestamp);
  });
});
