import os from "node:os";
import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import { formatBytes, formatPercent, formatUptime } from "../lib/format";

const schema = {
  format: z
    .enum(["raw", "summary"])
    .optional()
    .default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.overview",
  description:
    "Quick system health snapshot: CPU load %, memory %, disk usage %, uptime, and hostname.",
  annotations: { readOnlyHint: true },
};

export default async function systemOverview(args: InferSchema<typeof schema>) {
  const [load, mem, fs] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
  ]);

  const cpuLoad = load.currentLoad ?? 0;
  const memPercent = mem.total > 0 ? (mem.used / mem.total) * 100 : 0;

  const disks = Array.isArray(fs)
    ? fs.map((d) => ({
        mount: d.mount,
        size: d.size,
        used: d.used,
        use: d.use,
      }))
    : [];

  const raw = {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    uptime: os.uptime(),
    cpuLoad,
    memory: { total: mem.total, used: mem.used, free: mem.free, percent: memPercent },
    disks,
  };

  if (args.format === "raw") return raw;

  const diskLines = disks
    .map((d) => `  ${d.mount}: ${formatPercent(d.use)} of ${formatBytes(d.size)}`)
    .join("\n");

  return {
    summary: [
      `Host: ${raw.hostname} (${raw.platform}/${raw.arch})`,
      `Uptime: ${formatUptime(raw.uptime)}`,
      `CPU load: ${formatPercent(cpuLoad)}`,
      `Memory: ${formatPercent(memPercent)} (${formatBytes(mem.used)} / ${formatBytes(mem.total)})`,
      `Disks:\n${diskLines}`,
    ].join("\n"),
  };
}

export { schema };
