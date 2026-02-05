import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { metricHistory } from "../lib/history";
import type { MetricPath, TrendDirection } from "../lib/history";

const schema = {
  metric: z
    .string()
    .describe(
      "Metric path to analyze. Available: cpu.load, memory.percent, disk.<mount>.percent, network.rx, network.tx"
    ),
  lastMinutes: z.number().positive().optional().default(5),
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.trend",
  description:
    "Analyze metric trends over time. Returns min/max/avg/current values and trend direction (rising/falling/stable).",
  annotations: { readOnlyHint: true },
};

const directionArrow: Record<TrendDirection, string> = {
  rising: "\u2191",
  falling: "\u2193",
  stable: "\u2192",
};

export default async function systemTrend(
  args: InferSchema<typeof schema>
) {
  if (!metricHistory.isRunning) {
    metricHistory.start();
  }

  const trend = metricHistory.getTrend(
    args.metric as MetricPath,
    args.lastMinutes
  );

  if (trend.datapoints === 0) {
    return {
      summary:
        "Insufficient data to determine trend. Collection may have just started — try again in 10-30 seconds.",
    };
  }

  if (args.format === "raw") {
    return {
      ...trend,
      collectedAt: new Date().toISOString(),
    };
  }

  // Build a friendly metric label from the path
  const label = args.metric
    .replace(/\./g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  const arrow = directionArrow[trend.direction];

  const lines: string[] = [
    `${label} (last ${args.lastMinutes} min):`,
    `  Current: ${trend.current.toFixed(2)}`,
    `  Min: ${trend.min.toFixed(2)}  Max: ${trend.max.toFixed(2)}  Avg: ${trend.avg.toFixed(2)}`,
    `  Trend: ${trend.direction} ${arrow}`,
    `  Datapoints: ${trend.datapoints}`,
  ];

  return { summary: lines.join("\n") };
}

export { schema };
