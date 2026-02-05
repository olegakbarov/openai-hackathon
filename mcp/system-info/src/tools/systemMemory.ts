import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { memoryCollectors, collectSections } from "../lib/collectors";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.memory",
  description:
    "Memory info: total/used/free/available RAM, swap usage, and DIMM layout.",
  annotations: { readOnlyHint: true },
};

export default async function systemMemory(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections(memoryCollectors());

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), sections: data, errors });
  }

  const mem = data.mem as Record<string, number> | undefined;
  const layout = data.memLayout as Array<Record<string, unknown>> | undefined;

  const lines: string[] = [];

  if (mem) {
    const percent = mem.total > 0 ? (mem.used / mem.total) * 100 : 0;
    lines.push(
      `RAM: ${formatBytes(mem.used)} / ${formatBytes(mem.total)} (${formatPercent(percent)})`,
      `Free: ${formatBytes(mem.free)} | Available: ${formatBytes(mem.available)}`,
      `Swap: ${formatBytes(mem.swapused)} / ${formatBytes(mem.swaptotal)}`
    );
  }

  if (Array.isArray(layout) && layout.length > 0) {
    lines.push("DIMMs:");
    for (const dimm of layout) {
      const size = Number(dimm.size);
      if (size > 0) {
        lines.push(
          `  ${dimm.bank ?? "?"}: ${formatBytes(size)} ${dimm.type ?? ""} @ ${dimm.clockSpeed ?? "?"}MHz`
        );
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
