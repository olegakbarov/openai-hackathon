import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import {
  cpuCollectors,
  collectSections,
} from "../lib/collectors";
import {
  formatPercent,
  formatFrequency,
  formatTemperature,
} from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.cpu",
  description:
    "CPU details: model, cores, per-core load, speed, temperature, flags, and cache.",
  annotations: { readOnlyHint: true },
};

export default async function systemCpu(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections(cpuCollectors());

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), sections: data, errors });
  }

  const cpu = data.cpu as Record<string, unknown> | undefined;
  const load = data.currentLoad as Record<string, unknown> | undefined;
  const speed = data.cpuCurrentSpeed as Record<string, unknown> | undefined;
  const temp = data.cpuTemperature as Record<string, unknown> | undefined;
  const cache = data.cpuCache as Record<string, unknown> | undefined;

  const lines: string[] = [];

  if (cpu) {
    lines.push(
      `CPU: ${cpu.manufacturer} ${cpu.brand}`,
      `Cores: ${cpu.physicalCores} physical, ${cpu.cores} logical`
    );
  }

  if (speed) {
    lines.push(`Speed: ${formatFrequency(Number(speed.avg) * 1000)} (avg)`);
  }

  if (load) {
    lines.push(`Load: ${formatPercent(Number(load.currentLoad))}`);
    const cpus = load.cpus as Array<{ load: number }> | undefined;
    if (cpus && cpus.length > 0) {
      const perCore = cpus.map((c, i) => `  Core ${i}: ${formatPercent(c.load)}`);
      lines.push(`Per-core:\n${perCore.join("\n")}`);
    }
  }

  if (temp) {
    const main = Number(temp.main);
    if (main > 0) lines.push(`Temperature: ${formatTemperature(main)}`);
  }

  if (cache) {
    const l1d = Number(cache.l1d);
    const l1i = Number(cache.l1i);
    const l2 = Number(cache.l2);
    const l3 = Number(cache.l3);
    const parts: string[] = [];
    if (l1d) parts.push(`L1d=${l1d}KB`);
    if (l1i) parts.push(`L1i=${l1i}KB`);
    if (l2) parts.push(`L2=${l2}KB`);
    if (l3) parts.push(`L3=${l3}KB`);
    if (parts.length) lines.push(`Cache: ${parts.join(", ")}`);
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable sections: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
