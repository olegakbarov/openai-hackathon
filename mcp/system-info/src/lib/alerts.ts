import { metricHistory, type MetricPath } from "./history";

// ── Types ──────────────────────────────────────────────────────────

export type Comparator = "gt" | "lt" | "gte" | "lte" | "eq";

export interface AlertRule {
  id: string;
  metric: MetricPath;
  comparator: Comparator;
  threshold: number;
  label: string;
}

export interface AlertStatus {
  rule: AlertRule;
  breached: boolean;
  currentValue: number;
  message: string;
}

// ── Engine ─────────────────────────────────────────────────────────

let nextId = 1;

class AlertEngine {
  private rules: Map<string, AlertRule> = new Map();

  addRule(
    metric: MetricPath,
    comparator: Comparator,
    threshold: number,
    label?: string
  ): AlertRule {
    const id = String(nextId++);
    const rule: AlertRule = {
      id,
      metric,
      comparator,
      threshold,
      label: label ?? `${metric} ${comparator} ${threshold}`,
    };
    this.rules.set(id, rule);
    return rule;
  }

  removeRule(id: string): boolean {
    return this.rules.delete(id);
  }

  listRules(): AlertRule[] {
    return [...this.rules.values()];
  }

  check(): AlertStatus[] {
    const latest = metricHistory.getLatest();
    if (!latest) {
      return this.listRules().map((rule) => ({
        rule,
        breached: false,
        currentValue: 0,
        message: "No metric data available yet",
      }));
    }

    return this.listRules().map((rule) => {
      const values = metricHistory.extractValues([latest], rule.metric);
      const currentValue = values[0] ?? 0;
      const breached = this.evaluate(currentValue, rule.comparator, rule.threshold);

      const message = breached
        ? `${rule.label}: ${currentValue.toFixed(1)} ${comparatorSymbol(rule.comparator)} ${rule.threshold} — BREACHED`
        : `${rule.label}: ${currentValue.toFixed(1)} ${comparatorSymbol(rule.comparator)} ${rule.threshold} — OK`;

      return { rule, breached, currentValue, message };
    });
  }

  private evaluate(value: number, comparator: Comparator, threshold: number): boolean {
    switch (comparator) {
      case "gt":
        return value > threshold;
      case "lt":
        return value < threshold;
      case "gte":
        return value >= threshold;
      case "lte":
        return value <= threshold;
      case "eq":
        return value === threshold;
    }
  }
}

function comparatorSymbol(c: Comparator): string {
  switch (c) {
    case "gt":  return ">";
    case "lt":  return "<";
    case "gte": return ">=";
    case "lte": return "<=";
    case "eq":  return "==";
  }
}

// ── Singleton ──────────────────────────────────────────────────────

export const alertEngine = new AlertEngine();
