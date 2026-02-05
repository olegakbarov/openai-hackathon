import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { alertEngine } from "../lib/alerts";
import { metricHistory } from "../lib/history";
import type { MetricPath } from "../lib/history";

const schema = {
  metric: z
    .string()
    .describe(
      "Metric path to monitor. Available: cpu.load, memory.percent, disk.<mount>.percent, network.rx, network.tx"
    ),
  comparator: z.enum(["gt", "lt", "gte", "lte", "eq"]),
  threshold: z.number(),
  label: z.string().optional(),
};

export const metadata: ToolMetadata = {
  name: "system.alerts.set",
  description:
    "Set a threshold alert on a system metric. Alerts trigger when the metric crosses the threshold.",
  annotations: { readOnlyHint: false },
};

export default async function alertsSet(
  args: InferSchema<typeof schema>
) {
  if (!metricHistory.isRunning) {
    metricHistory.start();
  }

  const rule = alertEngine.addRule(
    args.metric as MetricPath,
    args.comparator,
    args.threshold,
    args.label
  );

  return {
    summary: `Alert #${rule.id} created: ${rule.label} (${rule.metric} ${rule.comparator} ${rule.threshold})`,
    rule,
  };
}

export { schema };
