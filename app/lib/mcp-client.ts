/**
 * HTTP client for the system-info MCP server.
 *
 * Talks to the MCP endpoint via JSON-RPC-style POST requests
 * and returns parsed tool results. Used by generate-ui.ts to
 * pre-fetch live system data before sending prompts to Codex.
 */

const MCP_URL = process.env.MCP_URL ?? "http://127.0.0.1:3001/mcp";

export interface SystemContext {
  overview: {
    hostname: string;
    platform: string;
    cpuLoad: number;
    memory: { total: number; used: number; percent: number };
    disks: Array<{ fs: string; size: number; used: number; use: number }>;
  } | null;
  alerts: {
    statuses: Array<{
      rule: string;
      breached: boolean;
      currentValue: number;
      message: string;
    }>;
  } | null;
  topProcesses: {
    processes: Array<{ pid: number; name: string; cpu: number; mem: number }>;
  } | null;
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

  try {
    const res = await fetch(MCP_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args ?? {} },
      }),
      signal: controller.signal,
    });

    if (!res.ok) return null;

    const body = (await res.json()) as {
      result?: { content?: Array<{ type: string; text?: string }> };
      content?: Array<{ type: string; text?: string }>;
    };

    const content = body.result?.content ?? body.content;
    const text = content?.find((c) => c.type === "text")?.text;
    if (!text) return null;

    return JSON.parse(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch system overview, alerts, and top processes in parallel.
 * Uses Promise.allSettled so one failure doesn't block the rest.
 */
export async function fetchSystemContext(): Promise<SystemContext> {
  const [overviewResult, alertsResult, processesResult] =
    await Promise.allSettled([
      callTool("system.overview"),
      callTool("system.alerts.check"),
      callTool("system.process.top", { sortBy: "cpu", limit: 10 }),
    ]);

  return {
    overview:
      overviewResult.status === "fulfilled"
        ? (overviewResult.value as SystemContext["overview"])
        : null,
    alerts:
      alertsResult.status === "fulfilled"
        ? (alertsResult.value as SystemContext["alerts"])
        : null,
    topProcesses:
      processesResult.status === "fulfilled"
        ? (processesResult.value as SystemContext["topProcesses"])
        : null,
    fetchedAt: new Date().toISOString(),
  };
}
