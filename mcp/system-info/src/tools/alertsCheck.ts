import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { alertEngine, type AlertStatus } from "../lib/alerts";
import { metricHistory } from "../lib/history";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.alerts.check",
  description:
    "Check all alert rules against current metric values. Returns which alerts are breached.",
  annotations: { readOnlyHint: true },
};

export default async function alertsCheck(
  args: InferSchema<typeof schema>
) {
  if (!metricHistory.isRunning) {
    metricHistory.start();
  }

  const statuses = alertEngine.check();

  if (args.format === "raw") {
    return JSON.stringify({ statuses });
  }

  if (statuses.length === 0) {
    return "No alert rules configured.";
  }

  const lines = statuses.map((s: AlertStatus) => {
    const prefix = s.breached ? "[BREACHED] " : "[OK]       ";
    return `${prefix}${s.message}`;
  });

  return lines.join("\n");
}

export { schema };
