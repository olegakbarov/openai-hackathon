import { createServerFn } from "@tanstack/react-start";
import { CodexClient } from "./codex-client";
import { catalogPrompt } from "./catalog";
import { detectIntent } from "./intent";
import { fetchSystemContext, type SystemContext } from "./mcp-client";

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

export interface ProgressStep {
  label: string;
  description?: string;
  status: "complete" | "active" | "pending";
  toolName?: string;
}

export interface GenerateUIResult {
  /** JSON-stringified spec (parsed on client to avoid TanStack serialization issues) */
  specJson: string | null;
  rawOutput: string;
  steps: ProgressStep[];
  toolsCalled: string[];
  durationMs: number;
  error: string | null;
}

const CODEX_HOST = process.env.CODEX_DAEMON_HOST ?? "127.0.0.1";
const CODEX_PORT = Number(process.env.CODEX_DAEMON_PORT ?? "4732");
const CODEX_TOKEN = process.env.CODEX_DAEMON_TOKEN;
const CODEX_WORKSPACE_PATH = process.env.CODEX_WORKSPACE_PATH ?? process.cwd();

/** Cached workspace ID — resolved once on first request. */
let _cachedWorkspaceId: string | null = null;

/**
 * Resolve a workspace ID from the daemon. Uses CODEX_WORKSPACE_ID env if set,
 * otherwise lists existing workspaces or auto-creates one for CODEX_WORKSPACE_PATH.
 */
async function resolveWorkspaceId(client: CodexClient): Promise<string> {
  // Explicit ID from env always wins
  const envId = process.env.CODEX_WORKSPACE_ID;
  if (envId) return envId;

  // Return cached ID if we already resolved one
  if (_cachedWorkspaceId) return _cachedWorkspaceId;

  // Try to find an existing workspace for our path
  const workspaces = (await client.call("list_workspaces", {})) as Array<{
    id: string;
    path: string;
  }>;
  const match = workspaces.find((w) => w.path === CODEX_WORKSPACE_PATH);
  if (match) {
    _cachedWorkspaceId = match.id;
    return match.id;
  }

  // None found — create one
  const created = (await client.call("add_workspace", {
    path: CODEX_WORKSPACE_PATH,
  })) as { id: string };
  _cachedWorkspaceId = created.id;
  return created.id;
}

// ---------------------------------------------------------------------------
// System instructions — two paths depending on intent
// ---------------------------------------------------------------------------

/**
 * Build a data-driven instruction when the query is about system metrics.
 * The model receives pre-fetched data and renders it as a dashboard.
 */
function buildDataDrivenInstruction(
  ctx: SystemContext,
  categories: string[]
): string {
  const dataBlock = JSON.stringify(ctx, null, 2).slice(0, 8000);
  const hasData =
    ctx.overview !== null || ctx.alerts !== null || ctx.topProcesses !== null;

  const dataNote = hasData
    ? "Below is LIVE system data fetched moments ago. Use these real values in the dashboard."
    : "System data is currently unavailable. Generate a placeholder dashboard noting the data source is offline, with sample values marked as N/A.";

  return [
    "You are a system dashboard generator.",
    dataNote,
    "",
    "COMPONENT GUIDANCE:",
    "- Stat: headline metrics (CPU load, memory percent, uptime) — show trend if meaningful",
    "- Progress: capacity bars (memory usage, disk usage) — use color: success (<60%), warning (60-85%), destructive (>85%)",
    "- Table: process lists, disk mounts, network interfaces",
    "- Badge: status indicators (variant \"default\" for OK, \"destructive\" for critical)",
    "- Alert: breached thresholds (variant \"destructive\")",
    "- Card: group related metrics into sections",
    "- Tabs: organize multiple metric categories",
    "",
    "RESPONSE FORMAT:",
    "Respond ONLY with a valid JSON object matching the Spec schema below.",
    "Do NOT include any explanation or markdown fences — just raw JSON.",
    "",
    `Requested categories: ${categories.join(", ")}`,
    "",
    "=== LIVE SYSTEM DATA ===",
    dataBlock,
    "=== END DATA ===",
    "",
    catalogPrompt,
  ].join("\n");
}

/**
 * Used for non-system queries (generic UI generation).
 */
const STATIC_INSTRUCTION = [
  "You are a UI generator. The user describes an interface and you build it.",
  "",
  "RESPONSE FORMAT:",
  "Respond ONLY with a valid JSON object matching the Spec schema below.",
  "Do NOT include any explanation or markdown fences — just raw JSON.",
  "",
  "Use these components to build the interface:",
  "- Card: group related content with a title",
  "- Button: clickable actions",
  "- Input: text fields for user data entry",
  "- Label: text labels paired with inputs",
  "- Select: dropdown selectors",
  "- Badge: status indicators or tags",
  "- Alert: callout messages",
  "- Tabs: tabbed interfaces",
  "- Table: data tables",
  "- Separator: visual dividers",
  "- Progress: progress bars with labels",
  "- Stat: headline metric cards",
  "",
  catalogPrompt,
].join("\n");

/** Well-known tool/step names for label prettification. */
const TOOL_LABELS: Record<string, string> = {
  "mcp.fetch": "Fetching live system data",
  "system.overview": "Fetching system overview",
  "system.cpu": "Reading CPU metrics",
  "system.memory": "Reading memory usage",
  "system.disk": "Checking disk space",
  "system.network": "Inspecting network",
  "system.processes": "Listing processes",
  "system.docker": "Checking Docker",
  "system.hardware": "Scanning hardware",
  "system.process.find": "Finding process",
  "system.process.top": "Getting top processes",
  "system.history": "Loading metric history",
  "system.trend": "Analysing trend",
  "system.alerts.set": "Setting alert rule",
  "system.alerts.list": "Listing alert rules",
  "system.alerts.check": "Checking alerts",
};

export const generateUI = createServerFn({ method: "POST" })
  .validator((input: { query: string; model?: string }) => input)
  .handler(async ({ data }): Promise<GenerateUIResult> => {
    const startTime = Date.now();
    const client = new CodexClient();
    const toolsCalled: string[] = [];
    let lastActivityAt = Date.now();
    let receivedText = false;
    let turnError: string | null = null;
    let lastEventMethod: string | null = null;

    try {
      await client.connect(CODEX_HOST, CODEX_PORT, CODEX_TOKEN);

      // Resolve workspace (auto-provision if needed)
      const workspaceId = await resolveWorkspaceId(client);

      // Ensure the workspace has a live codex app-server session
      await client.call("connect_workspace", { id: workspaceId });

      // Start a fresh thread
      const { threadId } = await client.startThread(workspaceId);

      // Collect text chunks from app-server-event notifications
      let textAccumulator = "";
      let turnDone = false;

      const unsubscribe = client.onNotification((msg) => {
        if (msg.method !== "app-server-event") return;

        const params = msg.params as {
          workspace_id: string;
          message: Record<string, unknown>;
        };
        const inner = params.message;
        const method = typeof inner.method === "string" ? inner.method : null;
        if (!method) return;

        lastActivityAt = Date.now();
        lastEventMethod = method;

        if (method === "codex/parseError") {
          const p = inner.params as { error?: string };
          turnError = p?.error ?? "codex parse error";
          turnDone = true;
          return;
        }
        if (method === "codex/disconnected") {
          turnError = "codex app-server disconnected";
          turnDone = true;
          return;
        }

        // Accumulate model text output
        const textChunk = extractTurnText(method, inner.params);
        if (textChunk) {
          textAccumulator += textChunk;
          receivedText = true;
        }

        // Capture tool calls
        const toolName = extractToolName(method, inner.params);
        if (toolName && !toolsCalled.includes(toolName)) {
          toolsCalled.push(toolName);
        }

        // Mark turn completion
        const terminal = getTerminalTurnEvent(method, inner.params);
        if (terminal.done) {
          if (terminal.error) {
            turnError = terminal.error;
          }
          turnDone = true;
        }
      });

      // Detect intent and build instruction accordingly
      const intent = detectIntent(data.query);
      let systemInstruction: string;
      if (intent.needsSystemData) {
        toolsCalled.push("mcp.fetch");
        const ctx = await fetchSystemContext();
        systemInstruction = buildDataDrivenInstruction(ctx, intent.categories);
      } else {
        systemInstruction = STATIC_INSTRUCTION;
      }

      // Send the user message (the system instruction + query)
      const message = `${systemInstruction}\n\n---\nUser request: ${data.query}`;
      const sendAttemptAt = Date.now();
      let sendError: string | null = null;
      try {
        await withTimeout(
          client.sendMessage(workspaceId, threadId, message, {
            accessMode: "full-access",
            ...(data.model ? { model: data.model } : {}),
          }),
          10_000,
          "Codex did not acknowledge turn/start"
        );
      } catch (err) {
        sendError = err instanceof Error ? err.message : String(err);
      }

      // Wait for the turn to complete (poll with timeout)
      const deadline = Date.now() + 120_000; // 2 minutes
      while (!turnDone && Date.now() < deadline) {
        const now = Date.now();
        if (receivedText && now - lastActivityAt > 3_000) {
          turnDone = true;
          break;
        }
        if (
          sendError &&
          !receivedText &&
          !lastEventMethod &&
          now - sendAttemptAt > 15_000
        ) {
          turnError = sendError;
          turnDone = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      unsubscribe();

      if (!turnDone) {
        return {
          specJson: null,
          rawOutput: textAccumulator,
          steps: synthesizeSteps(toolsCalled, "active"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: [
            "Codex turn timed out after 120 seconds",
            lastEventMethod ? `last event: ${lastEventMethod}` : null,
          ]
            .filter(Boolean)
            .join(" — "),
        };
      }

      if (turnError) {
        return {
          specJson: null,
          rawOutput: textAccumulator,
          steps: synthesizeSteps(toolsCalled, "complete"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: turnError,
        };
      }

      // Extract and validate JSON from the accumulated text
      try {
        const spec = extractSpec(textAccumulator);
        return {
          specJson: JSON.stringify(spec),
          rawOutput: textAccumulator,
          steps: synthesizeSteps(toolsCalled, "complete"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: null,
        };
      } catch (err) {
        return {
          specJson: null,
          rawOutput: textAccumulator,
          steps: synthesizeSteps(toolsCalled, "complete"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    } catch (err) {
      return {
        specJson: null,
        rawOutput: "",
        steps: synthesizeSteps(toolsCalled, "complete"),
        toolsCalled,
        durationMs: Date.now() - startTime,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      client.close();
    }
  });

/**
 * Synthesize ProgressStep[] from captured tool names.
 * `finalStatus` is applied to all steps (or "active" for the last if still running).
 */
function synthesizeSteps(
  toolsCalled: string[],
  finalStatus: "complete" | "active"
): ProgressStep[] {
  const steps: ProgressStep[] = [
    { label: "Connecting to Codex", status: "complete", toolName: "connect" },
  ];

  for (let i = 0; i < toolsCalled.length; i++) {
    const tool = toolsCalled[i];
    const isLast = i === toolsCalled.length - 1;
    steps.push({
      label: TOOL_LABELS[tool] ?? `Calling ${tool}`,
      toolName: tool,
      status: isLast ? finalStatus : "complete",
    });
  }

  if (finalStatus === "complete") {
    steps.push({ label: "Building dashboard", status: "complete", toolName: "render" });
  }

  return steps;
}

/**
 * Extract a Spec JSON object from raw model text.
 * Handles cases where the model wraps JSON in markdown fences.
 */
function extractSpec(text: string): Record<string, unknown> {
  // Try to find a JSON block in markdown fences
  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  const jsonStr = fenceMatch ? fenceMatch[1] : text.trim();

  try {
    const parsed = JSON.parse(jsonStr);
    // Basic shape check
    if (parsed && typeof parsed.root === "string" && parsed.elements) {
      return parsed as Record<string, unknown>;
    }
    throw new Error("Parsed JSON does not match Spec shape (missing root or elements)");
  } catch (err) {
    throw new Error(
      `Failed to parse Codex output as Spec: ${err instanceof Error ? err.message : String(err)}\n\nRaw output:\n${text.slice(0, 500)}`
    );
  }
}

const TERMINAL_TURN_METHODS = new Set([
  "turn/finished",
  "turn/completed",
  "turn/complete",
  "turn/done",
  "turn/ended",
  "turn/end",
  "turn/stopped",
  "turn/aborted",
  "turn/canceled",
  "turn/cancelled",
  "turn/failed",
  "turn/error",
]);

const ERROR_TURN_METHODS = new Set([
  "turn/aborted",
  "turn/canceled",
  "turn/cancelled",
  "turn/failed",
  "turn/error",
]);

const TERMINAL_TURN_STATUSES = new Set([
  "completed",
  "complete",
  "finished",
  "done",
  "ended",
  "end",
  "stopped",
  "aborted",
  "canceled",
  "cancelled",
  "failed",
  "error",
]);

const ERROR_TURN_STATUSES = new Set([
  "aborted",
  "canceled",
  "cancelled",
  "failed",
  "error",
]);

function extractTurnText(method: string, params: unknown): string | null {
  if (!method.startsWith("turn/")) return null;
  if (!method.includes("text")) return null;

  const p = params as Record<string, unknown> | null | undefined;
  if (!p) return null;

  const direct =
    (typeof p.text === "string" && p.text) ||
    (typeof p.delta === "string" && p.delta) ||
    (typeof p.content === "string" && p.content) ||
    (typeof p.output_text === "string" && p.output_text) ||
    (typeof p.outputText === "string" && p.outputText);
  if (direct) return direct;

  const content = p.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      if (!item || typeof item !== "object") continue;
      const maybe = item as Record<string, unknown>;
      if (typeof maybe.text === "string" && maybe.text) return maybe.text;
    }
  }

  return null;
}

function extractToolName(method: string, params: unknown): string | null {
  if (!method.startsWith("turn/") || !method.includes("tool")) return null;
  const p = params as Record<string, unknown> | null | undefined;
  if (!p) return null;

  const name = p.name ?? p.toolName ?? p.tool;
  return typeof name === "string" ? name : null;
}

function getTerminalTurnEvent(
  method: string,
  params: unknown
): { done: boolean; error?: string } {
  if (!method.startsWith("turn/")) return { done: false };

  const lowered = method.toLowerCase();
  if (TERMINAL_TURN_METHODS.has(lowered)) {
    const error = ERROR_TURN_METHODS.has(lowered)
      ? extractTurnError(params)
      : null;
    return { done: true, error: error ?? undefined };
  }

  const p = params as Record<string, unknown> | null | undefined;
  const status = typeof p?.status === "string" ? p.status.toLowerCase() : null;
  if (status && TERMINAL_TURN_STATUSES.has(status)) {
    const error = ERROR_TURN_STATUSES.has(status)
      ? extractTurnError(params)
      : null;
    return { done: true, error: error ?? undefined };
  }

  return { done: false };
}

function extractTurnError(params: unknown): string | null {
  if (!params) return null;
  if (typeof params === "string") return params;
  if (typeof params !== "object") return null;

  const p = params as Record<string, unknown>;
  const err =
    (typeof p.message === "string" && p.message) ||
    (typeof p.reason === "string" && p.reason) ||
    (typeof (p.error as Record<string, unknown> | undefined)?.message ===
      "string" &&
      (p.error as Record<string, unknown>).message);
  return err ?? null;
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
