import os from "node:os";
import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import * as si from "systeminformation";
import pidusage from "pidusage";

type Collector = () => Promise<unknown>;

type CollectionResult = {
  data: Record<string, unknown>;
  errors: Record<string, string>;
};

const schema = {
  include: z.array(z.string()).optional(),
  exclude: z.array(z.string()).optional(),
  withProcesses: z.boolean().optional().default(true),
  withServices: z.boolean().optional().default(true),
  withDocker: z.boolean().optional().default(true),
  maxProcesses: z.number().int().positive().optional().default(200),
  maxNetworkConnections: z.number().int().positive().optional().default(200)
};

export const metadata: ToolMetadata = {
  name: "system.all",
  description:
    "Collects extensive system telemetry (hardware, OS, CPU, memory, disk, network, processes, services, and more). Some sections may be unavailable due to OS/permissions."
};

async function collectSections(
  collectors: Record<string, Collector>
): Promise<CollectionResult> {
  const entries = Object.entries(collectors);
  const results = await Promise.allSettled(
    entries.map(async ([key, fn]) => ({ key, value: await fn() }))
  );

  const data: Record<string, unknown> = {};
  const errors: Record<string, string> = {};

  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    if (result.status === "fulfilled") {
      data[result.value.key] = result.value.value;
    } else {
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      const key = entries[i]?.[0] ?? "unknown";
      errors[key] = reason;
    }
  }

  return { data, errors };
}

function filterCollectors(
  collectors: Record<string, Collector>,
  include?: string[],
  exclude?: string[]
): Record<string, Collector> {
  let selected: Record<string, Collector> = { ...collectors };

  if (include && include.length > 0) {
    selected = Object.fromEntries(
      Object.entries(selected).filter(([key]) => include.includes(key))
    );
  }

  if (exclude && exclude.length > 0) {
    selected = Object.fromEntries(
      Object.entries(selected).filter(([key]) => !exclude.includes(key))
    );
  }

  return selected;
}

function trimProcesses(processes: si.Systeminformation.ProcessesData, max: number) {
  if (!processes.list || processes.list.length <= max) {
    return processes;
  }

  const sorted = [...processes.list].sort((a, b) => {
    const scoreA = (a.pcpu ?? 0) + (a.pmem ?? 0);
    const scoreB = (b.pcpu ?? 0) + (b.pmem ?? 0);
    return scoreB - scoreA;
  });

  return {
    ...processes,
    list: sorted.slice(0, max)
  };
}

function trimConnections(
  connections: si.Systeminformation.NetworkConnectionsData[],
  max: number
) {
  if (!Array.isArray(connections) || connections.length <= max) {
    return connections;
  }

  return connections.slice(0, max);
}

export default async function systemAll(args: InferSchema<typeof schema>) {
  const {
    include,
    exclude,
    withProcesses,
    withServices,
    withDocker,
    maxProcesses,
    maxNetworkConnections
  } = args;

  const baseCollectors: Record<string, Collector> = {
    system: () => si.system(),
    bios: () => si.bios(),
    baseboard: () => si.baseboard(),
    chassis: () => si.chassis(),
    osInfo: () => si.osInfo(),
    uuid: () => si.uuid(),
    versions: () => si.versions(),
    time: () => si.time(),
    cpu: () => si.cpu(),
    cpuFlags: () => si.cpuFlags(),
    cpuCache: () => si.cpuCache(),
    cpuCurrentSpeed: () => si.cpuCurrentSpeed(),
    cpuTemperature: () => si.cpuTemperature(),
    currentLoad: () => si.currentLoad(),
    mem: () => si.mem(),
    memLayout: () => si.memLayout(),
    graphics: () => si.graphics(),
    audio: () => si.audio(),
    battery: () => si.battery(),
    diskLayout: () => si.diskLayout(),
    blockDevices: () => si.blockDevices(),
    fsSize: () => si.fsSize(),
    fsStats: () => si.fsStats(),
    disksIO: () => si.disksIO(),
    networkInterfaces: () => si.networkInterfaces(),
    networkStats: () => si.networkStats(),
    networkConnections: async () =>
      trimConnections(await si.networkConnections(), maxNetworkConnections),
    wifiInterfaces: () => si.wifiInterfaces(),
    wifiConnections: () => si.wifiConnections(),
    bluetoothDevices: () => si.bluetoothDevices(),
    usb: () => si.usb(),
    printer: () => si.printer(),
    users: () => si.users(),
    nodeProcess: async () => ({
      pid: process.pid,
      uptime: process.uptime(),
      memoryUsage: process.memoryUsage(),
      cpuUsage: process.cpuUsage(),
      resourceUsage: process.resourceUsage(),
      pidusage: await pidusage(process.pid)
    })
  };

  if (withProcesses) {
    baseCollectors.processes = async () =>
      trimProcesses(await si.processes(), maxProcesses);
  }

  if (withServices) {
    baseCollectors.services = () => si.services("*");
  }

  if (withDocker) {
    baseCollectors.dockerInfo = () => si.dockerInfo();
    baseCollectors.dockerContainers = () => si.dockerContainers();
    baseCollectors.dockerImages = () => si.dockerImages();
    baseCollectors.dockerContainerStats = () => si.dockerContainerStats();
    baseCollectors.dockerVolumes = () => si.dockerVolumes();
  }

  const collectors = filterCollectors(baseCollectors, include, exclude);
  const { data, errors } = await collectSections(collectors);

  return {
    collectedAt: new Date().toISOString(),
    host: {
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      release: os.release(),
      uptime: os.uptime(),
      loadavg: os.loadavg(),
      totalmem: os.totalmem(),
      freemem: os.freemem()
    },
    sections: data,
    errors
  };
}

export { schema };
