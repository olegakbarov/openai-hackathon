import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { alertEngine, type AlertRule } from "../lib/alerts";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.alerts.list",
  description: "List all configured alert rules.",
  annotations: { readOnlyHint: true },
};

export default async function alertsList(
  args: InferSchema<typeof schema>
) {
  const rules = alertEngine.listRules();

  if (rules.length === 0) {
    return "No alert rules configured.";
  }

  if (args.format === "raw") {
    return JSON.stringify({ rules });
  }

  const lines = rules.map(
    (r: AlertRule) => `#${r.id}: ${r.label} (${r.metric} ${r.comparator} ${r.threshold})`
  );

  return lines.join("\n");
}

export { schema };
