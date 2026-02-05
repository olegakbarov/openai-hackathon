import os from "node:os";
import * as si from "systeminformation";
import pidusage from "pidusage";

// ── Types ──────────────────────────────────────────────────────────

export type Collector = () => Promise<unknown>;

export type CollectionResult = {
  data: Record<string, unknown>;
  errors: Record<string, string>;
};

// ── Core helpers ───────────────────────────────────────────────────

export async function collectSections(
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
      const reason =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      const key = entries[i]?.[0] ?? "unknown";
      errors[key] = reason;
    }
  }

  return { data, errors };
}

export function filterCollectors(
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

export function trimProcesses(
  processes: si.Systeminformation.ProcessesData,
  max: number
) {
  if (!processes.list || processes.list.length <= max) {
    return processes;
  }

  const sorted = [...processes.list].sort((a, b) => {
    const scoreA = (a.cpu ?? 0) + (a.mem ?? 0);
    const scoreB = (b.cpu ?? 0) + (b.mem ?? 0);
    return scoreB - scoreA;
  });

  return { ...processes, list: sorted.slice(0, max) };
}

export function trimConnections(
  connections: si.Systeminformation.NetworkConnectionsData[],
  max: number
) {
  if (!Array.isArray(connections) || connections.length <= max) {
    return connections;
  }
  return connections.slice(0, max);
}

export function buildHostInfo() {
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    uptime: os.uptime(),
    loadavg: os.loadavg(),
    totalmem: os.totalmem(),
    freemem: os.freemem(),
  };
}

// ── Grouped collector factories ────────────────────────────────────

export function cpuCollectors(): Record<string, Collector> {
  return {
    cpu: () => si.cpu(),
    cpuFlags: () => si.cpuFlags(),
    cpuCache: () => si.cpuCache(),
    cpuCurrentSpeed: () => si.cpuCurrentSpeed(),
    cpuTemperature: () => si.cpuTemperature(),
    currentLoad: () => si.currentLoad(),
  };
}

export function memoryCollectors(): Record<string, Collector> {
  return {
    mem: () => si.mem(),
    memLayout: () => si.memLayout(),
  };
}

export function diskCollectors(): Record<string, Collector> {
  return {
    diskLayout: () => si.diskLayout(),
    blockDevices: () => si.blockDevices(),
    fsSize: () => si.fsSize(),
    fsStats: () => si.fsStats(),
    disksIO: () => si.disksIO(),
  };
}

export function networkCollectors(
  maxConnections: number = 200
): Record<string, Collector> {
  return {
    networkInterfaces: () => si.networkInterfaces(),
    networkStats: () => si.networkStats(),
    networkConnections: async () =>
      trimConnections(await si.networkConnections(), maxConnections),
    wifiInterfaces: () => si.wifiInterfaces(),
    wifiConnections: () => si.wifiConnections(),
  };
}

export function hardwareCollectors(): Record<string, Collector> {
  return {
    system: () => si.system(),
    bios: () => si.bios(),
    baseboard: () => si.baseboard(),
    chassis: () => si.chassis(),
    graphics: () => si.graphics(),
    audio: () => si.audio(),
    battery: () => si.battery(),
    bluetoothDevices: () => si.bluetoothDevices(),
    usb: () => si.usb(),
    printer: () => si.printer(),
  };
}

export function osCollectors(): Record<string, Collector> {
  return {
    osInfo: () => si.osInfo(),
    uuid: () => si.uuid(),
    versions: () => si.versions(),
    time: async () => si.time(),
  };
}

export function dockerCollectors(): Record<string, Collector> {
  return {
    dockerInfo: () => si.dockerInfo(),
    dockerContainers: () => si.dockerContainers(),
    dockerImages: () => si.dockerImages(),
    dockerContainerStats: () => si.dockerContainerStats(),
    dockerVolumes: () => si.dockerVolumes(),
  };
}

export function processCollectors(max: number = 200): Record<string, Collector> {
  return {
    processes: async () => trimProcesses(await si.processes(), max),
  };
}

export function nodeProcessCollector(): Record<string, Collector> {
  return {
    nodeProcess: async () => ({
      pid: process.pid,
      uptime: process.uptime(),
      memoryUsage: process.memoryUsage(),
      cpuUsage: process.cpuUsage(),
      resourceUsage: process.resourceUsage(),
      pidusage: await pidusage(process.pid),
    }),
  };
}
