import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
  sortBy: z.enum(["cpu", "memory", "name"]).optional().default("cpu"),
  maxProcesses: z.number().int().positive().optional().default(200),
};

export const metadata: ToolMetadata = {
  name: "system.processes",
  description:
    "Process list with sorting by CPU, memory, or name. Returns top N processes.",
  annotations: { readOnlyHint: true },
};

export default async function systemProcesses(
  args: InferSchema<typeof schema>
) {
  const procs = await si.processes();
  const mem = await si.mem();

  let list = [...procs.list];

  // Sort
  switch (args.sortBy) {
    case "cpu":
      list.sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0));
      break;
    case "memory":
      list.sort((a, b) => (b.mem ?? 0) - (a.mem ?? 0));
      break;
    case "name":
      list.sort((a, b) => a.name.localeCompare(b.name));
      break;
  }

  list = list.slice(0, args.maxProcesses);

  if (args.format === "raw") {
    return JSON.stringify({
      collectedAt: new Date().toISOString(),
      all: procs.all,
      running: procs.running,
      blocked: procs.blocked,
      sleeping: procs.sleeping,
      list,
    });
  }

  const lines: string[] = [
    `Processes: ${procs.all} total, ${procs.running} running, ${procs.blocked} blocked, ${procs.sleeping} sleeping`,
    `Sorted by: ${args.sortBy} (top ${list.length})`,
    "",
    "PID      CPU%    MEM%    NAME",
    "─".repeat(50),
  ];

  for (const p of list.slice(0, 30)) {
    const memBytes = mem.total > 0 ? (p.mem / 100) * mem.total : 0;
    lines.push(
      `${String(p.pid).padEnd(9)}${formatPercent(p.cpu).padEnd(8)}${formatPercent(p.mem).padEnd(8)}${p.name} ${memBytes > 0 ? `(${formatBytes(memBytes)})` : ""}`
    );
  }

  if (list.length > 30) {
    lines.push(`... and ${list.length - 30} more`);
  }

  return lines.join("\n");
}

export { schema };
