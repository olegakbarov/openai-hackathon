import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  count: z.number().int().positive().optional().default(10),
  sortBy: z.enum(["cpu", "memory"]).optional().default("cpu"),
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.process.top",
  description:
    "Show top N processes sorted by CPU or memory usage. Useful for identifying resource-heavy processes.",
  annotations: { readOnlyHint: true },
};

export default async function processTop(args: InferSchema<typeof schema>) {
  const [procs, mem] = await Promise.all([si.processes(), si.mem()]);

  const sorted = [...procs.list].sort((a, b) =>
    args.sortBy === "cpu" ? b.cpu - a.cpu : b.mem - a.mem
  );

  const top = sorted.slice(0, args.count);

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), count: top.length, processes: top });
  }

  const pidWidth = Math.max(3, ...top.map((p) => String(p.pid).length));
  const nameWidth = Math.max(4, ...top.map((p) => p.name.length));

  const header = [
    "PID".padStart(pidWidth),
    "CPU%".padStart(6),
    "MEM%".padStart(6),
    "NAME".padEnd(nameWidth),
  ].join("  ");

  const separator = "-".repeat(header.length);

  const lines: string[] = [
    `Top ${top.length} processes by ${args.sortBy === "cpu" ? "CPU" : "memory"} usage:`,
    "",
    header,
    separator,
  ];

  for (const p of top) {
    const memBytes = mem.total > 0 ? (p.mem / 100) * mem.total : 0;
    lines.push(
      [
        String(p.pid).padStart(pidWidth),
        formatPercent(p.cpu).padStart(6),
        formatPercent(p.mem).padStart(6),
        `${p.name}  (${formatBytes(memBytes)})`,
      ].join("  ")
    );
  }

  return lines.join("\n");
}

export { schema };
