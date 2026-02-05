/**
 * HTTP client for the system-info MCP server.
 *
 * Talks to the MCP endpoint via JSON-RPC-style POST requests
 * and returns parsed tool results. Used by generate-ui.ts to
 * pre-fetch live system data before sending prompts to Codex.
 */
import { logDebug, logInfo, logWarn } from "./server-logger";

const MCP_URL = process.env.MCP_URL ?? "http://127.0.0.1:3001/mcp";

export interface SystemContext {
  overview: {
    hostname: string;
    platform: string;
    arch?: string;
    uptime?: number;
    cpuLoad: number;
    memory: { total: number; used: number; free?: number; percent: number };
    disks: Array<{ mount: string; size: number; used: number; use: number }>;
  } | null;
  alerts: {
    statuses: Array<{
      rule: {
        id: string;
        metric: string;
        comparator: string;
        threshold: number;
        label: string;
      };
      breached: boolean;
      currentValue: number;
      message: string;
    }>;
  } | null;
  topProcesses: {
    collectedAt: string;
    count: number;
    processes: Array<{
      pid: number;
      name: string;
      cpu: number;
      mem: number;
      [key: string]: unknown;
    }>;
  } | null;
  cpu: Record<string, unknown> | null;
  memory: Record<string, unknown> | null;
  disk: Record<string, unknown> | null;
  network: Record<string, unknown> | null;
  lowlevel: Record<string, unknown> | null;
  lowlevelSummary: Record<string, unknown> | null;
  hardware: Record<string, unknown> | null;
  docker: Record<string, unknown> | null;
  processes: Record<string, unknown> | null;
  workspace: { path: string };
  fetchedAt: string;
}

/**
 * Call a single MCP tool via HTTP POST.
 * Returns the parsed JSON result, or null on any failure.
 */
export async function callTool(
  name: string,
  args?: Record<string, unknown>
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const startedAt = Date.now();
  logDebug("mcp-client", "tool call start", {
    name,
    argsKeys: args ? Object.keys(args) : [],
    url: MCP_URL,
  });

  const requestId = `mcp-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  try {
    const res = await fetch(MCP_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        method: "tools/call",
        params: { name, arguments: args ?? {} },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      logWarn("mcp-client", "tool call failed", {
        name,
        status: res.status,
      });
      return null;
    }

    const body = (await res.json()) as {
      jsonrpc?: string;
      id?: string | number | null;
      result?: {
        content?: Array<{ type: string; text?: string }>;
        structuredContent?: unknown;
      };
      error?: { code?: number; message?: string; data?: unknown };
      content?: Array<{ type: string; text?: string }>;
      structuredContent?: unknown;
    };

    if (body.jsonrpc && body.jsonrpc !== "2.0") {
      logWarn("mcp-client", "unexpected jsonrpc version", {
        name,
        jsonrpc: body.jsonrpc,
      });
    }

    if (body.id != null && body.id !== requestId) {
      logWarn("mcp-client", "jsonrpc id mismatch", {
        name,
        expected: requestId,
        got: body.id,
      });
    }

    if (body.error) {
      logWarn("mcp-client", "tool call returned error", {
        name,
        code: body.error.code,
        message: body.error.message ?? "unknown error",
      });
      return null;
    }

    const structured = body.result?.structuredContent ?? body.structuredContent;
    if (structured && typeof structured === "object") {
      return structured;
    }

    const content = body.result?.content ?? body.content;
    const text = content?.find((c) => c.type === "text")?.text;
    if (!text) {
      logWarn("mcp-client", "tool call missing text", { name });
      return null;
    }

    try {
      return JSON.parse(text);
    } catch {
      // Tool returned plaintext instead of JSON (e.g. format:"raw" not applied).
      // Wrap the text so callers still get usable data.
      logWarn("mcp-client", "tool returned plaintext, wrapping", {
        name,
        preview: text.slice(0, 120),
      });
      return { _text: text };
    }
  } catch (err) {
    logWarn("mcp-client", "tool call error", {
      name,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    clearTimeout(timeout);
    logDebug("mcp-client", "tool call end", {
      name,
      durationMs: Date.now() - startedAt,
    });
  }
}

/**
 * Extract a typed field from a settled promise result.
 * If the tool returned a `{ _text }` wrapper (plaintext fallback),
 * return null for typed fields — the raw text will still be available
 * in the instruction builder via the data block stringification.
 */
function extractField<K extends keyof SystemContext>(
  result: PromiseSettledResult<unknown>,
  _key: K,
): SystemContext[K] | null {
  if (result.status !== "fulfilled" || result.value == null) return null;
  const v = result.value as Record<string, unknown>;
  // Plaintext fallback — not a structured object we can use directly
  if (typeof v._text === "string") return null;
  return result.value as SystemContext[K];
}

/**
 * Fetch system overview, alerts, and top processes in parallel.
 * Uses Promise.allSettled so one failure doesn't block the rest.
 */
export async function fetchSystemContext(): Promise<SystemContext> {
  const startedAt = Date.now();
  const [
    overviewResult,
    alertsResult,
    topProcessesResult,
    cpuResult,
    memoryResult,
    diskResult,
    networkResult,
    lowlevelResult,
    hardwareResult,
    dockerResult,
    processesResult,
  ] = await Promise.allSettled([
    callTool("system.overview", { format: "raw" }),
    callTool("system.alerts.check", { format: "raw" }),
    callTool("system.process.top", { sortBy: "cpu", count: 10, format: "raw" }),
    callTool("system.cpu", { format: "raw" }),
    callTool("system.memory", { format: "raw" }),
    callTool("system.disk", { format: "raw" }),
    callTool("system.network", { format: "raw", maxConnections: 200 }),
    callTool("system.lowlevel", { format: "raw", maxConnections: 200 }),
    callTool("system.hardware", { format: "raw" }),
    callTool("system.docker", { format: "raw" }),
    callTool("system.processes", { sortBy: "cpu", maxProcesses: 50, format: "raw" }),
  ]);

  logInfo("mcp-client", "system context fetched", {
    durationMs: Date.now() - startedAt,
    overview: overviewResult.status,
    alerts: alertsResult.status,
    topProcesses: topProcessesResult.status,
    cpu: cpuResult.status,
    memory: memoryResult.status,
    disk: diskResult.status,
    network: networkResult.status,
    lowlevel: lowlevelResult.status,
    hardware: hardwareResult.status,
    docker: dockerResult.status,
    processes: processesResult.status,
  });
  const lowlevel = extractField(lowlevelResult, "lowlevel");
  const lowlevelSummary = buildLowlevelSummary(lowlevel);
  return {
    overview: extractField(overviewResult, "overview"),
    alerts: extractField(alertsResult, "alerts"),
    topProcesses: extractField(topProcessesResult, "topProcesses"),
    cpu: extractField(cpuResult, "cpu"),
    memory: extractField(memoryResult, "memory"),
    disk: extractField(diskResult, "disk"),
    network: extractField(networkResult, "network"),
    lowlevel,
    lowlevelSummary,
    hardware: extractField(hardwareResult, "hardware"),
    docker: extractField(dockerResult, "docker"),
    processes: extractField(processesResult, "processes"),
    workspace: { path: process.cwd() },
    fetchedAt: new Date().toISOString(),
  };
}

function buildLowlevelSummary(
  lowlevel: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!lowlevel) return null;
  const sections = lowlevel.sections as Record<string, unknown> | undefined;
  if (!sections || typeof sections !== "object") return null;

  const openFiles = sections.fsOpenFiles as
    | { max?: number; allocated?: number; available?: number }
    | undefined;
  const fsStats = sections.fsStats as
    | {
        rx?: number;
        wx?: number;
        tx?: number;
        rx_sec?: number | null;
        wx_sec?: number | null;
        tx_sec?: number | null;
      }
    | undefined;
  const disksIO = sections.disksIO as
    | {
        rIO?: number;
        wIO?: number;
        tIO?: number;
        rIO_sec?: number | null;
        wIO_sec?: number | null;
        tIO_sec?: number | null;
        rWaitTime?: number;
        wWaitTime?: number;
        tWaitTime?: number;
        rWaitPercent?: number | null;
        wWaitPercent?: number | null;
        tWaitPercent?: number | null;
      }
    | undefined;
  const connections = sections.networkConnections as
    | Array<{ state?: string | null }>
    | undefined;

  const summary: Record<string, unknown> = {};

  if (openFiles && typeof openFiles.max === "number") {
    const usedPct =
      openFiles.max > 0 && typeof openFiles.allocated === "number"
        ? (openFiles.allocated / openFiles.max) * 100
        : null;
    summary.openFiles = {
      max: openFiles.max,
      allocated: openFiles.allocated ?? null,
      available: openFiles.available ?? null,
      usedPercent: usedPct,
    };
  }

  if (fsStats) {
    summary.fsIO = {
      readBytes: fsStats.rx ?? null,
      writeBytes: fsStats.wx ?? null,
      totalBytes: fsStats.tx ?? null,
      readPerSec: fsStats.rx_sec ?? null,
      writePerSec: fsStats.wx_sec ?? null,
      totalPerSec: fsStats.tx_sec ?? null,
    };
  }

  if (disksIO) {
    summary.diskIO = {
      reads: disksIO.rIO ?? null,
      writes: disksIO.wIO ?? null,
      total: disksIO.tIO ?? null,
      readPerSec: disksIO.rIO_sec ?? null,
      writePerSec: disksIO.wIO_sec ?? null,
      totalPerSec: disksIO.tIO_sec ?? null,
      waitMs: disksIO.tWaitTime ?? null,
      waitPercent: disksIO.tWaitPercent ?? null,
    };
  }

  if (Array.isArray(connections)) {
    const counts: Record<string, number> = {};
    for (const conn of connections) {
      const state = String(conn.state ?? "UNKNOWN");
      counts[state] = (counts[state] ?? 0) + 1;
    }
    summary.socketStates = {
      total: connections.length,
      states: counts,
    };
  }

  const iface = sections.networkInterfaceDefault as string | undefined;
  const gateway = sections.networkGatewayDefault as string | undefined;
  if (iface || gateway) {
    summary.defaultRoute = {
      interface: iface ?? null,
      gateway: gateway ?? null,
    };
  }

  const latency = sections.inetLatency as number | undefined;
  if (typeof latency === "number" && Number.isFinite(latency)) {
    summary.latencyMs = latency;
  }

  return Object.keys(summary).length > 0 ? summary : null;
}
