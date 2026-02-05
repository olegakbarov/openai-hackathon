import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { networkCollectors, collectSections } from "../lib/collectors";
import { formatBytes } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
  maxConnections: z.number().int().positive().optional().default(200),
};

export const metadata: ToolMetadata = {
  name: "system.network",
  description:
    "Network info: interfaces, throughput stats, active connections, and WiFi.",
  annotations: { readOnlyHint: true },
};

export default async function systemNetwork(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections(
    networkCollectors(args.maxConnections)
  );

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), sections: data, errors });
  }

  const ifaces = data.networkInterfaces as Array<Record<string, unknown>> | undefined;
  const stats = data.networkStats as Array<Record<string, unknown>> | undefined;
  const conns = data.networkConnections as Array<Record<string, unknown>> | undefined;

  const lines: string[] = [];

  if (Array.isArray(ifaces) && ifaces.length > 0) {
    lines.push("Interfaces:");
    for (const iface of ifaces) {
      if (iface.ip4) {
        lines.push(
          `  ${iface.iface}: ${iface.ip4} (${iface.type}, ${iface.operstate})`
        );
      }
    }
  }

  if (Array.isArray(stats) && stats.length > 0) {
    lines.push("Throughput:");
    for (const s of stats) {
      const rxSec = Number(s.rx_sec) || 0;
      const txSec = Number(s.tx_sec) || 0;
      if (rxSec > 0 || txSec > 0) {
        lines.push(
          `  ${s.iface}: ↓${formatBytes(rxSec)}/s ↑${formatBytes(txSec)}/s`
        );
      }
    }
  }

  if (Array.isArray(conns)) {
    const established = conns.filter((c) => c.state === "ESTABLISHED");
    lines.push(`Connections: ${conns.length} total, ${established.length} established`);
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
