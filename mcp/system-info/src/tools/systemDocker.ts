import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { dockerCollectors, collectSections } from "../lib/collectors";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.docker",
  description:
    "Docker info: daemon status, containers, images, per-container stats, and volumes.",
  annotations: { readOnlyHint: true },
};

export default async function systemDocker(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections(dockerCollectors());

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), sections: data, errors });
  }

  const info = data.dockerInfo as Record<string, unknown> | undefined;
  const containers = data.dockerContainers as Array<Record<string, unknown>> | undefined;
  const images = data.dockerImages as Array<Record<string, unknown>> | undefined;
  const stats = data.dockerContainerStats as Array<Record<string, unknown>> | undefined;

  const lines: string[] = [];

  if (info) {
    lines.push(
      `Docker: ${info.serverVersion ?? "unknown"} (${info.operatingSystem ?? "?"})`
    );
    lines.push(
      `Containers: ${info.containersRunning ?? 0} running, ${info.containersPaused ?? 0} paused, ${info.containersStopped ?? 0} stopped`
    );
    lines.push(`Images: ${info.images ?? 0}`);
  }

  if (Array.isArray(containers) && containers.length > 0) {
    lines.push("\nContainers:");
    for (const c of containers) {
      lines.push(
        `  ${c.name}: ${c.state} (${c.image}) — ${c.status}`
      );
    }
  }

  if (Array.isArray(stats) && stats.length > 0) {
    lines.push("\nContainer stats:");
    for (const s of stats) {
      lines.push(
        `  ${s.name}: CPU ${formatPercent(Number(s.cpuPercent))}, Mem ${formatBytes(Number(s.memUsage))} / ${formatBytes(Number(s.memLimit))}`
      );
    }
  }

  if (Array.isArray(images) && images.length > 0) {
    lines.push(`\n${images.length} images loaded`);
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
