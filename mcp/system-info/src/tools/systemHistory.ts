import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { metricHistory } from "../lib/history";
import type { MetricPath } from "../lib/history";

const schema = {
  metric: z
    .string()
    .describe(
      "Metric path to retrieve. Available: cpu.load, memory.percent, disk.<mount>.percent, network.rx, network.tx"
    ),
  lastMinutes: z.number().positive().optional().default(5),
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.history",
  description:
    "Retrieve time-series metric history. Starts collection on first call. Available metrics: cpu.load, memory.percent, disk.<mount>.percent, network.rx, network.tx",
  annotations: { readOnlyHint: true },
};

export default async function systemHistory(
  args: InferSchema<typeof schema>
) {
  if (!metricHistory.isRunning) {
    metricHistory.start();
  }

  const snapshots = metricHistory.getRange(args.lastMinutes);

  if (snapshots.length === 0) {
    return {
      summary:
        "Metric collection just started. No data available yet — try again in 10-30 seconds.",
    };
  }

  const values = metricHistory.extractValues(
    snapshots,
    args.metric as MetricPath
  );

  if (args.format === "raw") {
    return {
      metric: args.metric,
      lastMinutes: args.lastMinutes,
      datapoints: values.length,
      values,
      timestamps: snapshots.map((s: { timestamp: number }) => s.timestamp),
    };
  }

  // Summary format
  const min = Math.min(...values);
  const max = Math.max(...values);
  const avg = values.reduce((a: number, b: number) => a + b, 0) / values.length;
  const current = values[values.length - 1];

  // Simple ASCII sparkline
  const sparklineChars = "▁▂▃▄▅▆▇█";
  const range = max - min || 1;
  const sparkline = values
    .map((v: number) => {
      const idx = Math.round(((v - min) / range) * (sparklineChars.length - 1));
      return sparklineChars[idx];
    })
    .join("");

  const lines: string[] = [
    `Metric: ${args.metric} (last ${args.lastMinutes} min)`,
    `Datapoints: ${values.length}`,
    `Current: ${current.toFixed(2)}`,
    `Min: ${min.toFixed(2)}  Max: ${max.toFixed(2)}  Avg: ${avg.toFixed(2)}`,
    `Sparkline: ${sparkline}`,
  ];

  return { summary: lines.join("\n") };
}

export { schema };
