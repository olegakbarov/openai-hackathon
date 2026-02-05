import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { diskCollectors, collectSections } from "../lib/collectors";
import { formatBytes, formatPercent } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.disk",
  description:
    "Disk info: filesystem sizes and usage, disk layout, block devices, and I/O stats.",
  annotations: { readOnlyHint: true },
};

export default async function systemDisk(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections(diskCollectors());

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), sections: data, errors });
  }

  const fs = data.fsSize as Array<Record<string, unknown>> | undefined;
  const io = data.disksIO as Record<string, number> | undefined;
  const layout = data.diskLayout as Array<Record<string, unknown>> | undefined;

  const lines: string[] = [];

  if (Array.isArray(fs) && fs.length > 0) {
    lines.push("Filesystems:");
    for (const vol of fs) {
      lines.push(
        `  ${vol.mount}: ${formatPercent(Number(vol.use))} used (${formatBytes(Number(vol.used))} / ${formatBytes(Number(vol.size))}) [${vol.fs}]`
      );
    }
  }

  if (Array.isArray(layout) && layout.length > 0) {
    lines.push("Physical disks:");
    for (const d of layout) {
      lines.push(
        `  ${d.name}: ${formatBytes(Number(d.size))} (${d.type}, ${d.interfaceType})`
      );
    }
  }

  if (io) {
    const rIO = io.rIO ?? 0;
    const wIO = io.wIO ?? 0;
    const rSec = io.rIO_sec ?? 0;
    const wSec = io.wIO_sec ?? 0;
    lines.push(
      `I/O: ${rIO} reads, ${wIO} writes total | ${rSec.toFixed(0)}/s reads, ${wSec.toFixed(0)}/s writes`
    );
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
