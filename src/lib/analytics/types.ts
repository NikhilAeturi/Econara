export type MetricType = "counter" | "gauge" | "histogram" | "summary";
export type AggregationWindow = "1m" | "5m" | "15m" | "1h" | "6h" | "24h" | "7d";

export interface MetricSample {
  name: string;
  type: MetricType;
  value: number;
  labels: Record<string, string>;
  timestamp: string; // ISO 8601
}

export interface HistogramConfig {
  boundaries: number[]; // e.g. [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
}

export interface SummaryQuantiles {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
}

export interface WindowedAggregationBucket {
  metricName: string;
  window: AggregationWindow;
  bucketStart: string;
  bucketEnd: string;
  labels: Record<string, string>;
  count: number;
  sum: number;
  min: number;
  max: number;
  avg: number;
  variance?: number;
  stdDev?: number;
  quantiles?: SummaryQuantiles;
}

export interface AnomalyRule {
  id: string;
  name: string;
  metricName: string;
  window: AggregationWindow;
  type: "static_threshold" | "z_score_band" | "rate_of_change";
  threshold?: number;
  comparison?: "gt" | "lt" | "gte" | "lte";
  zScoreMultiplier?: number; // e.g. 3.0 for 99.7% confidence
  minSampleSize?: number; // minimum data points before triggering
  severity: "warning" | "critical" | "emergency";
  labels?: Record<string, string>;
}

export interface AnomalyAlertEvent {
  alertId: string;
  ruleId: string;
  metricName: string;
  detectedAt: string;
  observedValue: number;
  expectedValue: number;
  deviation: number;
  zScore?: number;
  severity: "warning" | "critical" | "emergency";
  message: string;
  labels: Record<string, string>;
}

export interface ExecutiveVitalSignsSnapshot {
  companyId: string;
  timestamp: string;
  resourceHealth: {
    totalResources: number;
    healthyCount: number;
    criticalReserveCount: number;
    averageReserveRatio: number;
    highestVelocityResourceId: string;
  };
  concurrencyHealth: {
    activeOperationsPerSec: number;
    occConflictRate: number; // percentage of operations experiencing state footprint conflict
    p95LatencyMs: number;
  };
  orchestrationHealth: {
    activeSagas: number;
    sagaCompensationRate: number; // percentage of sagas requiring reverse compensation
    dlqPendingCount: number;
  };
  governanceHealth: {
    pendingApprovalsCount: number;
    oldestPendingApprovalAgeMinutes: number;
  };
  financialHealth?: {
    cashRunwayDays?: number;
    netCashReserveRatio?: number;
  };
}
