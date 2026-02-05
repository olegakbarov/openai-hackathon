import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  name: z.string().optional(),
  pid: z.number().int().optional(),
  port: z.number().int().optional(),
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.process.find",
  description:
    "Find processes by name (substring match), PID, or listening port. At least one filter is required.",
  annotations: { readOnlyHint: true },
};

export default async function processFind(args: InferSchema<typeof schema>) {
  if (!args.name && args.pid == null && args.port == null) {
    return { error: "Provide at least one of: name, pid, or port" };
  }

  const procs = await si.processes();
  let matches = procs.list;

  // If searching by port, resolve PID from network connections first
  let portPids: Set<number> | undefined;
  if (args.port != null) {
    const conns = await si.networkConnections();
    portPids = new Set(
      conns
        .filter(
          (c) =>
            c.localPort === String(args.port) ||
            c.peerPort === String(args.port)
        )
        .map((c) => c.pid)
        .filter((pid): pid is number => pid != null)
    );
  }

  matches = matches.filter((p) => {
    if (args.pid != null && p.pid !== args.pid) return false;
    if (args.name && !p.name.toLowerCase().includes(args.name.toLowerCase()))
      return false;
    if (portPids && !portPids.has(p.pid)) return false;
    return true;
  });

  if (args.format === "raw") {
    return { collectedAt: new Date().toISOString(), count: matches.length, processes: matches };
  }

  if (matches.length === 0) {
    return { summary: "No matching processes found" };
  }

  const mem = await si.mem();

  const lines: string[] = [`Found ${matches.length} matching process(es):`, ""];

  for (const p of matches.slice(0, 50)) {
    const memBytes = mem.total > 0 ? (p.mem / 100) * mem.total : 0;
    lines.push(
      `PID ${p.pid}: ${p.name} (CPU: ${formatPercent(p.cpu)}, Mem: ${formatPercent(p.mem)} / ${formatBytes(memBytes)}, State: ${p.state})`
    );
    if (p.command) {
      lines.push(`  cmd: ${p.command}`);
    }
  }

  if (matches.length > 50) {
    lines.push(`\n... and ${matches.length - 50} more`);
  }

  return { summary: lines.join("\n") };
}

export { schema };
