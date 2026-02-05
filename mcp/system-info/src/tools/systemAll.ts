import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import {
  collectSections,
  filterCollectors,
  buildHostInfo,
  cpuCollectors,
  memoryCollectors,
  diskCollectors,
  networkCollectors,
  hardwareCollectors,
  osCollectors,
  dockerCollectors,
  processCollectors,
  nodeProcessCollector,
  type Collector,
} from "../lib/collectors";

const schema = {
  include: z.array(z.string()).optional(),
  exclude: z.array(z.string()).optional(),
  withProcesses: z.boolean().optional().default(true),
  withServices: z.boolean().optional().default(true),
  withDocker: z.boolean().optional().default(true),
  maxProcesses: z.number().int().positive().optional().default(200),
  maxNetworkConnections: z.number().int().positive().optional().default(200),
  format: z.enum(["raw", "summary"]).optional().default("raw"),
};

export const metadata: ToolMetadata = {
  name: "system.all",
  description:
    "Collects extensive system telemetry (hardware, OS, CPU, memory, disk, network, processes, services, and more). Some sections may be unavailable due to OS/permissions.",
  annotations: { readOnlyHint: true },
};

export default async function systemAll(args: InferSchema<typeof schema>) {
  const {
    include,
    exclude,
    withProcesses,
    withServices,
    withDocker,
    maxProcesses,
    maxNetworkConnections,
  } = args;

  const baseCollectors: Record<string, Collector> = {
    ...hardwareCollectors(),
    ...osCollectors(),
    ...cpuCollectors(),
    ...memoryCollectors(),
    ...diskCollectors(),
    ...networkCollectors(maxNetworkConnections),
    ...nodeProcessCollector(),
    users: () => si.users(),
  };

  if (withProcesses) {
    Object.assign(baseCollectors, processCollectors(maxProcesses));
  }

  if (withServices) {
    baseCollectors.services = () => si.services("*");
  }

  if (withDocker) {
    Object.assign(baseCollectors, dockerCollectors());
  }

  const collectors = filterCollectors(baseCollectors, include, exclude);
  const { data, errors } = await collectSections(collectors);

  return JSON.stringify({
    collectedAt: new Date().toISOString(),
    host: buildHostInfo(),
    sections: data,
    errors,
  });
}

export { schema };
