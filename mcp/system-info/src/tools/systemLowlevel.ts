import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import { collectSections, trimConnections } from "../lib/collectors";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
  maxConnections: z.number().int().positive().optional().default(200),
  latencyHost: z.string().optional().default("1.1.1.1"),
};

export const metadata: ToolMetadata = {
  name: "system.lowlevel",
  description:
    "Low-level OS metrics: file descriptor usage, disk I/O wait, filesystem stats, socket state counts, default gateway/interface, and latency.",
  annotations: { readOnlyHint: true },
};

export default async function systemLowlevel(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections({
    fsOpenFiles: () => si.fsOpenFiles(),
    fsStats: () => si.fsStats(),
    disksIO: () => si.disksIO(),
    networkConnections: async () =>
      trimConnections(await si.networkConnections(), args.maxConnections),
    networkGatewayDefault: () => si.networkGatewayDefault(),
    networkInterfaceDefault: () => si.networkInterfaceDefault(),
    inetLatency: () => si.inetLatency(args.latencyHost),
  });

  if (args.format === "raw") {
    return JSON.stringify({
      collectedAt: new Date().toISOString(),
      sections: data,
      errors,
    });
  }

  const lines: string[] = [];
  const openFiles = data.fsOpenFiles as
    | { max: number; allocated: number; available: number }
    | undefined;

  if (openFiles && typeof openFiles.max === "number") {
    const usedPct =
      openFiles.max > 0 ? (openFiles.allocated / openFiles.max) * 100 : 0;
    lines.push(
      `Open files: ${openFiles.allocated} / ${openFiles.max} (${formatPercent(usedPct)}) | available ${openFiles.available}`
    );
  }

  const fsStats = data.fsStats as
    | {
        rx: number;
        wx: number;
        tx: number;
        rx_sec: number | null;
        wx_sec: number | null;
        tx_sec: number | null;
      }
    | undefined;

  if (fsStats) {
    const rxSec =
      typeof fsStats.rx_sec === "number" ? fsStats.rx_sec : null;
    const wxSec =
      typeof fsStats.wx_sec === "number" ? fsStats.wx_sec : null;
    const txSec =
      typeof fsStats.tx_sec === "number" ? fsStats.tx_sec : null;
    const perSec =
      rxSec !== null || wxSec !== null || txSec !== null
        ? ` | ${formatBytes(rxSec ?? 0)}/s read, ${formatBytes(wxSec ?? 0)}/s write, ${formatBytes(txSec ?? 0)}/s total`
        : "";
    lines.push(
      `Filesystem I/O: ${formatBytes(fsStats.rx)} read, ${formatBytes(fsStats.wx)} write, ${formatBytes(fsStats.tx)} total${perSec}`
    );
  }

  const io = data.disksIO as
    | {
        rIO: number;
        wIO: number;
        tIO: number;
        rIO_sec: number | null;
        wIO_sec: number | null;
        tIO_sec: number | null;
        rWaitTime: number;
        wWaitTime: number;
        tWaitTime: number;
        rWaitPercent: number | null;
        wWaitPercent: number | null;
        tWaitPercent: number | null;
      }
    | undefined;

  if (io) {
    const waitPct =
      typeof io.tWaitPercent === "number"
        ? ` (${formatPercent(io.tWaitPercent)})`
        : "";
    lines.push(
      `Disk I/O: ${io.rIO} reads, ${io.wIO} writes (${io.tIO} total) | wait ${io.tWaitTime.toFixed(0)} ms${waitPct}`
    );
    if (
      typeof io.rIO_sec === "number" ||
      typeof io.wIO_sec === "number" ||
      typeof io.tIO_sec === "number"
    ) {
      lines.push(
        `I/O rate: ${io.rIO_sec ?? 0}/s reads, ${io.wIO_sec ?? 0}/s writes, ${io.tIO_sec ?? 0}/s total`
      );
    }
  }

  const conns = data.networkConnections as
    | Array<{ state?: string | null }>
    | undefined;
  if (Array.isArray(conns)) {
    const stateCounts: Record<string, number> = {};
    for (const conn of conns) {
      const state = String(conn.state ?? "UNKNOWN");
      stateCounts[state] = (stateCounts[state] ?? 0) + 1;
    }
    const topStates = Object.entries(stateCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([state, count]) => `${state} ${count}`)
      .join(", ");
    lines.push(`Sockets: ${conns.length} total${topStates ? ` | ${topStates}` : ""}`);
  }

  const iface = data.networkInterfaceDefault as string | undefined;
  const gateway = data.networkGatewayDefault as string | undefined;
  if (iface || gateway) {
    lines.push(
      `Default route: ${iface ?? "unknown interface"} -> ${gateway ?? "unknown gateway"}`
    );
  }

  const latency = data.inetLatency as number | undefined;
  if (typeof latency === "number" && Number.isFinite(latency) && latency >= 0) {
    lines.push(`Latency (${args.latencyHost}): ${latency.toFixed(1)} ms`);
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
