import { createServerFn } from "@tanstack/react-start";
import { CodexClient } from "./codex-client";
import { catalogPrompt } from "./catalog";
import { detectIntent, type Category } from "./intent";
import { fetchSystemContext, type SystemContext } from "./mcp-client";
import { logDebug, logError, logInfo, logWarn } from "./server-logger";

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
const DEFAULT_CATEGORIES: Category[] = [
  "overview",
  "cpu",
  "memory",
  "disk",
  "network",
  "hardware",
  "docker",
  "processes",
  "alerts",
];

/** Cached workspace ID — resolved once on first request. */
let _cachedWorkspaceId: string | null = null;

/**
 * Resolve a workspace ID from the daemon. Uses CODEX_WORKSPACE_ID env if set,
 * otherwise lists existing workspaces or auto-creates one for CODEX_WORKSPACE_PATH.
 */
async function resolveWorkspaceId(client: CodexClient): Promise<string> {
  // Explicit ID from env always wins
  const envId = process.env.CODEX_WORKSPACE_ID;
  if (envId) {
    logInfo("generate-ui", "using workspace id from env", {
      workspaceId: envId,
    });
    return envId;
  }

  // Return cached ID if we already resolved one
  if (_cachedWorkspaceId) {
    logDebug("generate-ui", "using cached workspace id", {
      workspaceId: _cachedWorkspaceId,
    });
    return _cachedWorkspaceId;
  }

  // Try to find an existing workspace for our path
  logDebug("generate-ui", "resolving workspace id", {
    workspacePath: CODEX_WORKSPACE_PATH,
  });
  const workspaces = (await client.call("list_workspaces", {})) as Array<{
    id: string;
    path: string;
  }>;
  logDebug("generate-ui", "received workspace list", {
    count: workspaces.length,
  });
  const match = workspaces.find((w) => w.path === CODEX_WORKSPACE_PATH);
  if (match) {
    logInfo("generate-ui", "matched workspace path", {
      workspaceId: match.id,
    });
    _cachedWorkspaceId = match.id;
    return match.id;
  }

  // None found — create one
  logInfo("generate-ui", "creating workspace", {
    workspacePath: CODEX_WORKSPACE_PATH,
  });
  const created = (await client.call("add_workspace", {
    path: CODEX_WORKSPACE_PATH,
  })) as { id: string };
  _cachedWorkspaceId = created.id;
  logInfo("generate-ui", "created workspace", { workspaceId: created.id });
  return created.id;
}

// ---------------------------------------------------------------------------
// JSON Schema for structured output — guarantees Codex produces valid Spec
// ---------------------------------------------------------------------------

/**
 * JSON Schema for the flat Spec format that @json-render expects.
 *
 * Passed to the OpenAI Responses API via text.format to enforce output shape.
 * Using strict: false because `props` is a dynamic object whose keys vary
 * per component type (Stat has "label"/"value", Progress has "value"/"max"/etc).
 */
const SPEC_JSON_SCHEMA = {
  type: "json_schema" as const,
  name: "ui_spec",
  strict: false,
  schema: {
    type: "object",
    properties: {
      root: {
        type: "string",
        description: "Key of the top-level element",
      },
      elements: {
        type: "object",
        description: "Flat map of all UI elements, keyed by unique string key",
        additionalProperties: {
          type: "object",
          properties: {
            key: { type: "string", description: "Same as the map key" },
            type: {
              type: "string",
              description:
                "Component name: Card, Grid, Stat, Progress, Table, Badge, Alert, Tabs, Button, Input, Label, Select, Separator, BarChart, PieChart, AreaChart",
            },
            props: {
              type: "object",
              description: "Component-specific props (varies by type)",
            },
            children: {
              type: "array",
              items: { type: "string" },
              description:
                "Keys of child elements (string references, NOT nested objects)",
            },
            parentKey: {
              type: "string",
              description:
                "Key of the parent element, empty string for root",
            },
          },
          required: ["key", "type", "props"],
        },
      },
    },
    required: ["root", "elements"],
  },
};

/**
 * Short format reminder included in the prompt. Since the JSON Schema handles
 * structural enforcement, this focuses on content guidance and a quick example.
 */
const SPEC_FORMAT = [
  "=== OUTPUT FORMAT ===",
  "Respond with a SINGLE JSON object (no markdown fences, no extra text).",
  "The JSON schema is enforced — output must have { root, elements }.",
  "",
  "Quick example:",
  '{',
  '  "root": "main-card",',
  '  "elements": {',
  '    "main-card": { "key": "main-card", "type": "Card", "props": { "title": "Status" }, "children": ["stats-grid"], "parentKey": "" },',
  '    "stats-grid": { "key": "stats-grid", "type": "Grid", "props": { "columns": 3 }, "children": ["cpu-stat", "mem-stat", "uptime-stat"], "parentKey": "main-card" },',
  '    "cpu-stat": { "key": "cpu-stat", "type": "Stat", "props": { "label": "CPU", "value": "42%" }, "children": [], "parentKey": "stats-grid" },',
  '    "mem-stat": { "key": "mem-stat", "type": "Stat", "props": { "label": "Memory", "value": "8.2 GB" }, "children": [], "parentKey": "stats-grid" },',
  '    "uptime-stat": { "key": "uptime-stat", "type": "Stat", "props": { "label": "Uptime", "value": "5d 4h" }, "children": [], "parentKey": "stats-grid" }',
  "  }",
  "}",
  "",
  "KEY RULES:",
  "- elements is a FLAT map — every element is a top-level entry, NOT nested",
  "- children contains STRING keys referencing other elements",
  "- Use descriptive keys: \"cpu-stat\", \"mem-progress\", \"disk-table\"",
  "=== END FORMAT ===",
].join("\n");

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
  const filteredCtx = filterContextForCategories(ctx, categories);
  const dataBlock = JSON.stringify(filteredCtx, null, 2).slice(0, 20000);
  const hasData = Object.entries(filteredCtx).some(
    ([key, value]) => key !== "fetchedAt" && value !== null
  );

  const dataNote = hasData
    ? "Below is LIVE system data fetched moments ago. Use these real values in the dashboard."
    : "System data is currently unavailable. Generate a placeholder dashboard noting the data source is offline, with sample values marked as N/A.";

  return [
    "You are a system dashboard generator.",
    dataNote,
    "",
    "COMPONENT GUIDANCE:",
    "- Card: group related metrics into a titled section. Children stack vertically.",
    "- Grid: arrange children in columns (props: columns 2|3|4). ALWAYS wrap multiple Stats or Progress bars in a Grid.",
    "- Stat: single headline metric (label, value, trend, description). Place inside a Grid, not directly in a Card.",
    "- Progress: capacity bars (memory usage, disk usage) — use color: success (<60%), warning (60-85%), destructive (>85%)",
    "- Table: process lists, disk mounts, network interfaces",
    "- Badge: status indicators (variant \"default\" for OK, \"destructive\" for critical)",
    "- Alert: breached thresholds (variant \"destructive\")",
    "- Tabs: organize multiple metric categories",
    "- BarChart: compare values across categories. Props: { title?, data: [{name, value}], color?, layout?: \"vertical\"|\"horizontal\" }. Use for: CPU load per core, top processes by CPU/MEM, disk usage per mount, network throughput per interface. Use layout=\"horizontal\" when category names are long.",
    "- PieChart: show composition/breakdown as a donut chart. Props: { title?, data: [{name, value}], colors?: string[] }. Use for: memory used vs available, disk space breakdown, CPU time split (user/system/idle).",
    "- AreaChart: show distribution or magnitude. Props: { title?, data: [{name, value}], color? }. Use for: resource usage across categories, comparative magnitude.",
    "",
    "CHART USAGE RULES:",
    "- Prefer charts over tables when showing fewer than 10 numeric comparisons",
    "- Use BarChart when comparing discrete categories (e.g. 8 CPU cores)",
    "- Use PieChart when showing parts of a whole (e.g. memory breakdown)",
    "- Use AreaChart for smooth distributions across ordered categories",
    "- Charts go directly inside a Card (they span full width like Tables)",
    "- Place a Grid of Stats above charts for key summary numbers",
    "",
    "LAYOUT RULES:",
    "- Structure: Card > Grid > [Stat, Stat, ...]. Never put Stat directly in Card — always use Grid between them.",
    "- Use Grid columns=3 for 3+ stats, columns=2 for 2 stats, columns=4 for 4+ small stats.",
    "- Tables, Progress bars, and Charts can go directly in a Card (they span full width).",
    "",
    "DETAIL GUIDANCE:",
    "- Use concrete numbers and units (e.g. \"3.2 GHz\", \"12.4 GB\", \"42%\", \"120 MB/s\")",
    "- Include CPU model/core counts if available",
    "- Show disk mounts with sizes/usage and I/O stats if present",
  "- Include network interfaces, IPs, and throughput if present",
  "- If lowlevelSummary exists, use it for FD usage, disk I/O wait, filesystem rates, socket states, default route, and latency (prefer summary over raw lowlevel sections)",
  "- If lowlevelSummary is missing, fall back to lowlevel sections or show unavailable for that subsection only",
  "- Include top processes with PID/CPU/MEM when available",
    "- If Docker data exists, show running containers and resource usage",
    "- If hardware data exists, show GPU/display/battery details",
    "",
    "ACTIONS AVAILABLE:",
    "- killProcess { pid, signal? } → use on Button.action to terminate a process",
    "- openFolder { path } → use on Button.action to open a folder",
    "- openFile { path } → open a file in the default app",
    "- revealPath { path } → reveal a file or folder in the file manager",
    "- openUrl { url } → open an http/https link in browser",
    "- setAlertRule { metric, comparator, threshold, label? } → set a metric alert",
    "Paths must be workspace-relative unless explicitly given in data.",
    "Do not include confirm/onSuccess/onError fields in actions.",
    "",
    "TABLE ACTION CELLS:",
    "For Table rows, you can set a cell value to an object:",
    '{ "label": "Kill", "variant": "destructive", "action": { "name": "killProcess", "params": { "pid": 123 } } }',
    "This renders a button in the table cell.",
    "",
    "RESPONSE FORMAT:",
    "Respond ONLY with a single JSON object matching the schema.",
    "No markdown fences, no explanation — just the JSON.",
    "",
    SPEC_FORMAT,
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

function filterContextForCategories(
  ctx: SystemContext,
  categories: string[]
): SystemContext {
  const keep = new Set(categories);
  const lowlevelSummary = keep.has("lowlevel") ? ctx.lowlevelSummary : null;
  const lowlevel =
    keep.has("lowlevel") && !lowlevelSummary ? ctx.lowlevel : null;
  return {
    overview: keep.has("overview") ? ctx.overview : null,
    alerts: keep.has("alerts") ? ctx.alerts : null,
    topProcesses: keep.has("processes") ? ctx.topProcesses : null,
    cpu: keep.has("cpu") ? ctx.cpu : null,
    memory: keep.has("memory") ? ctx.memory : null,
    lowlevelSummary,
    lowlevel,
    disk: keep.has("disk") ? ctx.disk : null,
    network: keep.has("network") ? ctx.network : null,
    hardware: keep.has("hardware") ? ctx.hardware : null,
    docker: keep.has("docker") ? ctx.docker : null,
    processes: keep.has("processes") ? ctx.processes : null,
    workspace: ctx.workspace,
    fetchedAt: ctx.fetchedAt,
  };
}

/**
 * Used for non-system queries (generic UI generation).
 */
const STATIC_INSTRUCTION = [
  "You are a UI generator. The user describes an interface and you build it.",
  "",
  "RESPONSE FORMAT:",
  "Respond ONLY with a single JSON object matching the schema.",
  "No markdown fences, no explanation — just the JSON.",
  "",
  SPEC_FORMAT,
  "",
  "Use these components to build the interface:",
  "- Card: group related content with a title (children stack vertically)",
  "- Grid: arrange children in columns (props: columns 2|3|4). Use between Card and Stats.",
  "- Stat: single headline metric (label, value, trend, description). Always place inside a Grid.",
  "- Progress: progress bars with labels",
  "- Table: data tables",
  "- Badge: status indicators or tags",
  "- Alert: callout messages",
  "- Tabs: tabbed interfaces",
  "- Button: clickable actions",
  "- Input: text fields for user data entry",
  "- Label: text labels paired with inputs",
  "- Select: dropdown selectors",
  "- Separator: visual dividers",
  "- BarChart: compare values across categories. Props: { title?, data: [{name, value}], color?, layout? }",
  "- PieChart: donut chart for composition/breakdown. Props: { title?, data: [{name, value}], colors? }",
  "- AreaChart: filled area chart for distributions. Props: { title?, data: [{name, value}], color? }",
  "",
  "ACTIONS AVAILABLE:",
  "- killProcess { pid, signal? } → use on Button.action to terminate a process",
  "- openFolder { path } → use on Button.action to open a folder",
  "- openFile { path } → open a file in the default app",
  "- revealPath { path } → reveal a file or folder in the file manager",
  "- openUrl { url } → open an http/https link in browser",
  "- setAlertRule { metric, comparator, threshold, label? } → set a metric alert",
  "Do not include confirm/onSuccess/onError fields in actions.",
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

function makeRequestId(): string {
  return `gen-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

function summarizeTurnStart(value: unknown): Record<string, unknown> {
  if (typeof value === "string" || typeof value === "number") {
    return { turnId: String(value), type: typeof value };
  }
  if (!value || typeof value !== "object") {
    return { type: typeof value };
  }
  const obj = value as Record<string, unknown>;
  const turnId =
    typeof obj.turnId === "string"
      ? obj.turnId
      : typeof obj.turn_id === "string"
      ? obj.turn_id
      : typeof obj.id === "string"
      ? obj.id
      : typeof obj.id === "number"
      ? String(obj.id)
      : null;
  return { turnId, keys: Object.keys(obj) };
}

export const generateUI = createServerFn({ method: "POST" })
  .validator((input: { query: string; model?: string }) => input)
  .handler(async ({ data }): Promise<GenerateUIResult> => {
    const startTime = Date.now();
    const requestId = makeRequestId();
    logInfo("generate-ui", "request start", {
      requestId,
      queryLength: data.query.length,
      model: data.model ?? null,
      daemonHost: CODEX_HOST,
      daemonPort: CODEX_PORT,
      workspacePath: CODEX_WORKSPACE_PATH,
      hasDaemonToken: Boolean(CODEX_TOKEN),
      hasWorkspaceIdEnv: Boolean(process.env.CODEX_WORKSPACE_ID),
    });
    const client = new CodexClient();
    const toolsCalled: string[] = [];
    let lastActivityAt = Date.now();
    let receivedText = false;
    let turnError: string | null = null;
    let lastEventMethod: string | null = null;
    let systemContext: SystemContext | null = null;

    try {
      const connectStartedAt = Date.now();
      await client.connect(CODEX_HOST, CODEX_PORT, CODEX_TOKEN);
      logInfo("generate-ui", "daemon connected", {
        requestId,
        durationMs: Date.now() - connectStartedAt,
      });

      // Resolve workspace (auto-provision if needed)
      const resolveStartedAt = Date.now();
      const workspaceId = await resolveWorkspaceId(client);
      logInfo("generate-ui", "workspace resolved", {
        requestId,
        workspaceId,
        durationMs: Date.now() - resolveStartedAt,
      });

      // Ensure the workspace has a live codex app-server session
      const connectWorkspaceAt = Date.now();
      await client.call("connect_workspace", { id: workspaceId });
      logInfo("generate-ui", "workspace connected", {
        requestId,
        workspaceId,
        durationMs: Date.now() - connectWorkspaceAt,
      });

      // Start a fresh thread
      const startThreadAt = Date.now();
      const { threadId } = await client.startThread(workspaceId);
      logInfo("generate-ui", "thread started", {
        requestId,
        workspaceId,
        threadId,
        durationMs: Date.now() - startThreadAt,
      });

      // Collect text from app-server-event notifications.
      // We track both streaming deltas and the final complete text from
      // item/completed. The complete text wins if present.
      let streamingText = "";
      let completeText: string | null = null;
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

        const paramKeys =
          inner.params && typeof inner.params === "object"
            ? Object.keys(inner.params as Record<string, unknown>)
            : [];
        const itemType =
          method.startsWith("item/") &&
          inner.params &&
          typeof inner.params === "object"
            ? ((inner.params as Record<string, unknown>).item as Record<
                string,
                unknown
              > | undefined)?.type ?? null
            : null;
        logDebug("generate-ui", "app-server event", {
          requestId,
          workspaceId: params.workspace_id ?? null,
          method,
          itemType,
          paramKeys,
        });

        if (method === "codex/parseError") {
          const p = inner.params as { error?: string; raw?: string };
          turnError = p?.error ?? "codex parse error";
          logWarn("generate-ui", "codex parse error", {
            requestId,
            workspaceId: params.workspace_id ?? null,
            error: turnError,
            rawPreview: p?.raw ? p.raw.slice(0, 200) : null,
          });
          turnDone = true;
          return;
        }
        if (method === "codex/disconnected") {
          turnError = "codex app-server disconnected";
          logWarn("generate-ui", "codex disconnected", {
            requestId,
            workspaceId: params.workspace_id ?? null,
          });
          turnDone = true;
          return;
        }
        if (method === "codex/stderr") {
          const p = inner.params as { message?: string };
          logWarn("generate-ui", "codex stderr", {
            requestId,
            workspaceId: params.workspace_id ?? null,
            message: p?.message ? p.message.slice(0, 500) : null,
          });
        }

        // Accumulate model text output
        if (method === "item/agentMessage/delta") {
          const p = inner.params as Record<string, unknown> | undefined;
          if (p && typeof p.delta === "string" && p.delta) {
            streamingText += p.delta;
            receivedText = true;
            logDebug("generate-ui", "delta received", {
              requestId,
              workspaceId: params.workspace_id ?? null,
              deltaLength: p.delta.length,
            });
          }
        }

        // Capture final complete agent message text (authoritative source)
        if (method === "item/completed") {
          const p = inner.params as Record<string, unknown> | undefined;
          const item = p?.item as Record<string, unknown> | undefined;
          if (item?.type === "agentMessage" && typeof item.text === "string") {
            completeText = item.text;
            receivedText = true;
            logDebug("generate-ui", "complete text received", {
              requestId,
              workspaceId: params.workspace_id ?? null,
              textLength: item.text.length,
            });
          }
        }

        // Legacy turn/text* events (fallback)
        if (method.startsWith("turn/") && method.includes("text")) {
          const textChunk = extractTurnText(method, inner.params);
          if (textChunk) {
            streamingText += textChunk;
            receivedText = true;
            logDebug("generate-ui", "legacy text chunk", {
              requestId,
              workspaceId: params.workspace_id ?? null,
              chunkLength: textChunk.length,
            });
          }
        }

        // Capture tool calls
        const toolName = extractToolName(method, inner.params);
        if (toolName && !toolsCalled.includes(toolName)) {
          toolsCalled.push(toolName);
        }

        // Mark turn completion
        const terminal = getTerminalTurnEvent(method, inner.params);
        if (terminal.done) {
          logDebug("generate-ui", "turn terminal event", {
            requestId,
            workspaceId: params.workspace_id ?? null,
            method,
            error: terminal.error ?? null,
          });
          if (terminal.error) {
            turnError = terminal.error;
          }
          turnDone = true;
        }
      });

      // Detect intent and build instruction accordingly
      const intent = detectIntent(data.query);
      const categories =
        intent.categories.length > 0 ? intent.categories : DEFAULT_CATEGORIES;
      logDebug("generate-ui", "intent detected", {
        requestId,
        alwaysFetchSystemData: true,
        categories,
      });
      toolsCalled.push("mcp.fetch");
      const fetchStartedAt = Date.now();
      const ctx = await fetchSystemContext();
      systemContext = ctx;
      logInfo("generate-ui", "system context fetched", {
        requestId,
        durationMs: Date.now() - fetchStartedAt,
        hasOverview: ctx.overview !== null,
        hasAlerts: ctx.alerts !== null,
        hasTopProcesses: ctx.topProcesses !== null,
      });
      const systemInstruction = buildDataDrivenInstruction(ctx, categories);

      // Send the user message (the system instruction + query)
      const message = `${systemInstruction}\n\n---\nUser request: ${data.query}`;
      logInfo("generate-ui", "sending message", {
        requestId,
        workspaceId,
        threadId,
        accessMode: "full-access",
        model: data.model ?? null,
        needsSystemData: intent.needsSystemData,
        instructionLength: systemInstruction.length,
        messageLength: message.length,
      });
      const sendAttemptAt = Date.now();
      let sendError: string | null = null;
      try {
        const turnStartResult = await withTimeout(
          client.sendMessage(workspaceId, threadId, message, {
            accessMode: "full-access",
            ...(data.model ? { model: data.model } : {}),
            responseFormat: SPEC_JSON_SCHEMA,
          }),
          10_000,
          "Codex did not acknowledge turn/start"
        );
        logDebug("generate-ui", "send_message acknowledged", {
          requestId,
          workspaceId,
          threadId,
          durationMs: Date.now() - sendAttemptAt,
          result: summarizeTurnStart(turnStartResult),
        });
      } catch (err) {
        sendError = err instanceof Error ? err.message : String(err);
        logWarn("generate-ui", "send_message failed", {
          requestId,
          workspaceId,
          threadId,
          error: sendError,
        });
      }

      // Wait for the turn to complete (poll with timeout).
      //
      // Three completion strategies:
      //  1. Terminal event received → wait a short grace period for late deltas
      //  2. Socket disconnected → bail immediately (no more events coming)
      //  3. Events flowing but no text for 30s → give up early
      const deadline = Date.now() + 120_000; // 2 minutes
      let turnCompletedAt: number | null = null;
      const GRACE_MS = 1_500; // grace period after terminal event for late deltas
      const NO_TEXT_TIMEOUT_MS = 30_000; // bail if events but no text for this long

      while (Date.now() < deadline) {
        const now = Date.now();

        // Strategy 1: terminal event + grace period elapsed
        if (turnDone) {
          if (!turnCompletedAt) turnCompletedAt = now;
          if (now - turnCompletedAt > GRACE_MS) break;
        }

        // Strategy 2: socket gone — no more events will arrive
        if (!client.connected && !turnDone) {
          logWarn("generate-ui", "socket disconnected during turn", {
            requestId,
            receivedText,
            lastEventMethod,
          });
          if (receivedText) break;
          if (now - lastActivityAt > 5_000) {
            turnError = turnError ?? "daemon connection lost before response";
            break;
          }
        }

        // Strategy 3: text received, idle for 3s
        if (receivedText && now - lastActivityAt > 3_000) {
          turnDone = true;
          break;
        }

        // Strategy 4: events flowing but no text for 30s
        if (
          lastEventMethod &&
          !receivedText &&
          now - sendAttemptAt > NO_TEXT_TIMEOUT_MS
        ) {
          logWarn("generate-ui", "events received but no text", {
            requestId,
            lastEventMethod,
            durationMs: now - sendAttemptAt,
          });
          turnError = turnError ?? `No text received after ${NO_TEXT_TIMEOUT_MS / 1000}s (last event: ${lastEventMethod})`;
          turnDone = true;
          break;
        }

        // Strategy 5: send failed, no activity — bail after 15s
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

      // Prefer the authoritative complete text; fall back to streaming deltas.
      // Note: completeText is assigned inside the onNotification callback so
      // TS narrows it to `never` — cast to undo the narrowing.
      const finalComplete = completeText as string | null;
      const resolvedText = finalComplete ?? streamingText;
      logDebug("generate-ui", "turn text resolved", {
        requestId,
        workspaceId,
        threadId,
        resolvedLength: resolvedText.length,
        completeLength: finalComplete?.length ?? null,
        streamingLength: streamingText.length,
        receivedText,
        turnDone,
        turnError,
      });
      logDebug("generate-ui", "resolved text preview", {
        requestId,
        workspaceId,
        threadId,
        preview: resolvedText.slice(0, 300),
      });

      if (!turnDone) {
        logWarn("generate-ui", "turn timed out", {
          requestId,
          workspaceId,
          threadId,
          lastEventMethod,
          lastActivityAgeMs: Date.now() - lastActivityAt,
          receivedText,
          sendError,
          durationMs: Date.now() - startTime,
        });
        return {
          specJson: null,
          rawOutput: resolvedText,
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
        logWarn("generate-ui", "turn finished with error", {
          requestId,
          workspaceId,
          threadId,
          error: turnError,
          durationMs: Date.now() - startTime,
        });
        return {
          specJson: null,
          rawOutput: resolvedText,
          steps: synthesizeSteps(toolsCalled, "complete"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: turnError,
        };
      }

      // Extract and validate JSON from the accumulated text
      try {
        let spec = extractSpec(resolvedText);
        if (systemContext) {
          spec = hydrateSpecWithSystemData(spec, systemContext);
        }
        logInfo("generate-ui", "turn completed", {
          requestId,
          workspaceId,
          threadId,
          rawLength: resolvedText.length,
          durationMs: Date.now() - startTime,
        });
        return {
          specJson: JSON.stringify(spec),
          rawOutput: resolvedText,
          steps: synthesizeSteps(toolsCalled, "complete"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: null,
        };
      } catch (err) {
        logWarn("generate-ui", "failed to parse spec", {
          requestId,
          workspaceId,
          threadId,
          error: err instanceof Error ? err.message : String(err),
          rawLength: resolvedText.length,
        });
        return {
          specJson: null,
          rawOutput: resolvedText,
          steps: synthesizeSteps(toolsCalled, "complete"),
          toolsCalled,
          durationMs: Date.now() - startTime,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    } catch (err) {
      logError("generate-ui", "request failed", {
        requestId,
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        specJson: null,
        rawOutput: "",
        steps: synthesizeSteps(toolsCalled, "complete"),
        toolsCalled,
        durationMs: Date.now() - startTime,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      logInfo("generate-ui", "request end", {
        requestId,
        durationMs: Date.now() - startTime,
      });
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
 * Validate a flat Spec for referential integrity. Repairs minor issues
 * (dangling children refs) and logs warnings instead of throwing, so
 * the renderer can attempt to display what it can.
 */
function validateSpec(spec: Record<string, unknown>): Record<string, unknown> {
  const root = spec.root as string;
  const elements = spec.elements as Record<string, Record<string, unknown>> | undefined;

  if (!elements || typeof elements !== "object") {
    logWarn("generate-ui", "validateSpec: missing elements map");
    return spec;
  }

  // Ensure root element exists
  if (!elements[root]) {
    const keys = Object.keys(elements);
    if (keys.length > 0) {
      logWarn("generate-ui", "validateSpec: root key not in elements, remapping", {
        declared: root,
        remapped: keys[0],
      });
      spec.root = keys[0];
    } else {
      logWarn("generate-ui", "validateSpec: empty elements map");
    }
    return spec;
  }

  // Prune dangling children refs
  for (const [key, el] of Object.entries(elements)) {
    if (!Array.isArray(el.children)) continue;
    const valid = (el.children as string[]).filter((childKey) => {
      if (typeof childKey !== "string" || !elements[childKey]) {
        logWarn("generate-ui", "validateSpec: pruning dangling child ref", {
          parent: key,
          child: childKey,
        });
        return false;
      }
      return true;
    });
    el.children = valid.length > 0 ? valid : undefined;
  }

  // Ensure every element has a type
  for (const [key, el] of Object.entries(elements)) {
    if (!el.type || typeof el.type !== "string") {
      logWarn("generate-ui", "validateSpec: element missing type, defaulting to Card", { key });
      el.type = "Card";
    }
  }

  return spec;
}

const PROCESS_TABLE_COLUMNS = [
  { header: "PID", accessor: "pid" },
  { header: "Process", accessor: "name" },
  { header: "CPU %", accessor: "cpu" },
  { header: "MEM %", accessor: "mem" },
  { header: "User", accessor: "user" },
  { header: "State", accessor: "state" },
  { header: "Action", accessor: "action" },
];

function hydrateSpecWithSystemData(
  spec: Record<string, unknown>,
  ctx: SystemContext
): Record<string, unknown> {
  const elements = spec.elements as Record<string, Record<string, unknown>> | undefined;
  if (!elements || typeof elements !== "object") return spec;

  const processRows = buildProcessRows(ctx);
  if (!processRows || processRows.length === 0) return spec;

  for (const el of Object.values(elements)) {
    if (!el || el.type !== "Table") continue;
    const props = el.props as Record<string, unknown> | undefined;
    if (!props || typeof props !== "object") continue;
    const columns = Array.isArray(props.columns) ? props.columns : null;
    if (!columns || !isProcessTable(columns)) continue;
    const rows = Array.isArray(props.rows) ? props.rows : [];
    if (!tableNeedsRows(rows, columns)) continue;
    props.columns = PROCESS_TABLE_COLUMNS;
    props.rows = processRows;
  }

  return spec;
}

function buildProcessRows(ctx: SystemContext): Array<Record<string, unknown>> | null {
  const fromProcesses = ctx.processes as Record<string, unknown> | null;
  const fromTop = ctx.topProcesses as Record<string, unknown> | null;
  const list =
    (fromProcesses &&
      Array.isArray(fromProcesses.list) &&
      fromProcesses.list) ||
    (fromTop && Array.isArray(fromTop.processes) && fromTop.processes) ||
    null;
  if (!list) return null;

  return list.slice(0, 20).map((proc) => {
    if (!proc || typeof proc !== "object") {
      return { pid: "", name: "" };
    }
    const p = proc as Record<string, unknown>;
    const pid = typeof p.pid === "number" ? p.pid : null;
    return {
      pid: pid ?? "",
      name:
        (typeof p.name === "string" && p.name) ||
        (typeof p.command === "string" && p.command) ||
        "",
      cpu: typeof p.cpu === "number" ? p.cpu.toFixed(2) : p.cpu ?? "",
      mem: typeof p.mem === "number" ? p.mem.toFixed(2) : p.mem ?? "",
      user: (typeof p.user === "string" && p.user) || "",
      state:
        (typeof p.state === "string" && p.state) ||
        (typeof p.status === "string" && p.status) ||
        "",
      action:
        pid !== null
          ? {
              label: "Kill",
              variant: "destructive",
              action: {
                name: "killProcess",
                params: { pid },
              },
            }
          : "",
    };
  });
}

function isProcessTable(columns: Array<unknown>): boolean {
  let hits = 0;
  for (const col of columns) {
    if (!col || typeof col !== "object") continue;
    const c = col as Record<string, unknown>;
    const key = (c.accessor ?? c.header) as string | undefined;
    if (!key) continue;
    const lower = String(key).toLowerCase();
    if (
      lower.includes("pid") ||
      lower.includes("process") ||
      lower.includes("cpu") ||
      lower.includes("mem") ||
      lower.includes("memory") ||
      lower.includes("user") ||
      lower.includes("state")
    ) {
      hits += 1;
    }
  }
  return hits >= 2;
}

function tableNeedsRows(
  rows: Array<Record<string, unknown>>,
  columns: Array<unknown>
): boolean {
  if (rows.length === 0) return true;

  const accessors = columns
    .map((col) =>
      col && typeof col === "object"
        ? (col as Record<string, unknown>).accessor
        : null
    )
    .filter((v): v is string => typeof v === "string");

  if (accessors.length === 0) return true;

  return !rows.some((row) => {
    if (!row || typeof row !== "object") return false;
    for (const accessor of accessors) {
      const value = row[accessor];
      if (value === null || value === undefined) continue;
      if (typeof value === "string" && value.trim() === "") continue;
      return true;
    }
    return false;
  });
}

/**
 * Compile JSONL SpecStream patches into a flat Spec object.
 * Each line is {"op":"set","path":"/root"|"/elements/<key>","value":...}
 * Returns null if the text is not valid JSONL patches.
 */
function compileJsonlPatches(text: string): Record<string, unknown> | null {
  // Strip markdown fences if present
  const stripped = text.replace(/```(?:jsonl?)?\s*\n?([\s\S]*?)\n?```/g, "$1");
  const lines = stripped.split("\n").filter((l) => l.trim());
  if (lines.length === 0) return null;

  // Quick sniff: first parseable line must look like a patch
  let foundPatch = false;
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj.op === "string" && typeof obj.path === "string") {
        foundPatch = true;
        break;
      }
      // Not a patch — bail early
      return null;
    } catch {
      continue; // skip blank/malformed lines, keep looking
    }
  }
  if (!foundPatch) return null;

  const elements: Record<string, Record<string, unknown>> = {};
  let root: string | null = null;

  for (const line of lines) {
    let patch: { op?: string; path?: string; value?: unknown };
    try {
      patch = JSON.parse(line);
    } catch {
      continue;
    }
    if (patch.op !== "set" || typeof patch.path !== "string") continue;

    if (patch.path === "/root") {
      root = typeof patch.value === "string" ? patch.value : null;
    } else if (patch.path.startsWith("/elements/")) {
      const key = patch.path.slice("/elements/".length);
      if (key && patch.value && typeof patch.value === "object") {
        elements[key] = patch.value as Record<string, unknown>;
      }
    }
  }

  if (root && Object.keys(elements).length > 0) {
    return { root, elements };
  }
  return null;
}

/**
 * Extract a Spec JSON object from raw model text.
 *
 * Attempts multiple strategies in order:
 *  1. JSONL SpecStream patches (the format we ask for)
 *  2. Single JSON that is already flat Spec ({root, elements})
 *  3. Single JSON nested tree ({type, props?, children?}) → flatten
 *  4. Wrapper object with a single value that is a spec or tree
 */
function extractSpec(text: string): Record<string, unknown> {
  // --- Strategy 1: JSONL SpecStream patches ---
  const fromPatches = compileJsonlPatches(text);
  if (fromPatches) {
    logDebug("generate-ui", "extractSpec: compiled from JSONL patches");
    return validateSpec(fromPatches);
  }

  // --- Strategy 2–4: Single JSON object ---
  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  const candidates = [fenceMatch ? fenceMatch[1] : null, text.trim()];
  const extracted = findFirstJsonValue(text);
  if (extracted) {
    candidates.push(extracted);
  }

  let parsed: Record<string, unknown> | null = null;
  let lastError: unknown = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      parsed = JSON.parse(candidate) as Record<string, unknown>;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!parsed) {
    throw new Error(
      `Failed to parse Codex output as JSON: ${lastError instanceof Error ? lastError.message : String(lastError)}\n\nRaw output:\n${text.slice(0, 500)}`
    );
  }

  // Strategy 2: Already flat Spec format
  if (typeof parsed.root === "string" && parsed.elements) {
    logDebug("generate-ui", "extractSpec: already flat Spec");
    return validateSpec(parsed);
  }

  // Strategy 3: Nested component tree → flatten
  if (typeof parsed.type === "string") {
    logDebug("generate-ui", "extractSpec: flattening nested tree", {
      type: parsed.type,
      keys: Object.keys(parsed),
    });
    return validateSpec(flattenNestedTree(parsed));
  }

  // Strategy 4: Wrapper object — e.g. {dashboard: {type:...}} or {spec: {root:...}}
  const values = Object.values(parsed);
  if (values.length === 1 && values[0] && typeof values[0] === "object") {
    const inner = values[0] as Record<string, unknown>;
    if (typeof inner.root === "string" && inner.elements) {
      logDebug("generate-ui", "extractSpec: unwrapped single-key wrapper (flat)");
      return validateSpec(inner);
    }
    if (typeof inner.type === "string") {
      logDebug("generate-ui", "extractSpec: unwrapped single-key wrapper (tree)");
      return validateSpec(flattenNestedTree(inner));
    }
  }

  throw new Error(
    `Codex output is valid JSON but not a recognized Spec or component tree shape.\n\nKeys: ${Object.keys(parsed).join(", ")}\nRaw output:\n${text.slice(0, 500)}`
  );
}

function findFirstJsonValue(text: string): string | null {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== "{" && ch !== "[") continue;
    const end = findMatchingJsonEnd(text, i);
    if (end === -1) continue;
    const candidate = text.slice(i, end + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Keep scanning for the next viable JSON block.
    }
  }
  return null;
}

function findMatchingJsonEnd(text: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "\"") {
        inString = false;
      }
      continue;
    }

    if (ch === "\"") {
      inString = true;
      continue;
    }

    if (ch === "{" || ch === "[") {
      stack.push(ch);
      continue;
    }

    if (ch === "}" || ch === "]") {
      if (stack.length === 0) return -1;
      const last = stack[stack.length - 1];
      const expected = last === "{" ? "}" : "]";
      if (ch !== expected) return -1;
      stack.pop();
      if (stack.length === 0) return i;
    }
  }

  return -1;
}

/** Keys that are structural (not forwarded to props) during tree flattening. */
const STRUCTURAL_KEYS = new Set(["type", "children", "key", "props"]);

/**
 * Convert a nested component tree (the shape LLMs naturally produce)
 * into the flat Spec format json-render expects.
 *
 * Handles both standard shape:
 *   { type: "Card", props: {...}, children: [{ type: "Stat", ... }] }
 * and non-standard shapes where extra keys sit alongside type:
 *   { type: "Dashboard", title: "Memory", data: {...} }
 *
 * Output: { root: "card-1", elements: { "card-1": {...}, "stat-1": {...} } }
 */
function flattenNestedTree(
  node: Record<string, unknown>
): Record<string, unknown> {
  const elements: Record<string, Record<string, unknown>> = {};
  let counter = 0;

  function makeKey(type: string): string {
    counter++;
    const base = type.replace(/\./g, "-").toLowerCase();
    return `${base}-${counter}`;
  }

  function walk(n: Record<string, unknown>): string {
    const type = (typeof n.type === "string" ? n.type : "Card");

    // Prefer explicit `key` from the node, otherwise generate one
    const key = (typeof n.key === "string" && n.key) ? n.key : makeKey(type);

    // Build props: use explicit `props` if present, otherwise collect all
    // non-structural keys. This handles models that output
    // {type:"Dashboard", title:"Memory", data:{...}} instead of using `props`.
    let props: Record<string, unknown>;
    if (n.props && typeof n.props === "object" && !Array.isArray(n.props)) {
      props = { ...(n.props as Record<string, unknown>) };
    } else {
      props = {};
      for (const [k, v] of Object.entries(n)) {
        if (STRUCTURAL_KEYS.has(k)) continue;
        props[k] = v;
      }
    }

    // Recurse into children (only objects with a `type` field)
    const childKeys: string[] = [];
    const rawChildren = n.children;
    if (Array.isArray(rawChildren)) {
      for (const child of rawChildren) {
        if (child && typeof child === "object" && typeof (child as Record<string, unknown>).type === "string") {
          childKeys.push(walk(child as Record<string, unknown>));
        }
      }
    }

    const element: Record<string, unknown> = { key, type, props };
    if (childKeys.length > 0) {
      element.children = childKeys;
    }
    elements[key] = element;
    return key;
  }

  const rootKey = walk(node);
  return { root: rootKey, elements };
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
  const p = params as Record<string, unknown> | null | undefined;
  if (!p) return null;

  // Streaming delta from item/agentMessage/delta
  if (method === "item/agentMessage/delta") {
    if (typeof p.delta === "string" && p.delta) return p.delta;
    return null;
  }

  // Final complete text from item/completed (agentMessage items)
  if (method === "item/completed") {
    const item = p.item as Record<string, unknown> | undefined;
    if (item?.type === "agentMessage" && typeof item.text === "string") {
      return item.text;
    }
    return null;
  }

  // Legacy turn/text* events (kept for compatibility)
  if (method.startsWith("turn/") && method.includes("text")) {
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
  }

  return null;
}

function extractToolName(method: string, params: unknown): string | null {
  const p = params as Record<string, unknown> | null | undefined;
  if (!p) return null;

  // Codex app-server exec command events
  if (method === "codex/event/exec_command_begin") {
    const msg = p.msg as Record<string, unknown> | undefined;
    const cmd = msg?.command ?? p.command;
    return typeof cmd === "string" ? cmd : null;
  }

  // item/started with tool-type items
  if (method === "item/started") {
    const item = p.item as Record<string, unknown> | undefined;
    if (item?.type === "commandExecution") {
      const cmd = item.command;
      return typeof cmd === "string" ? cmd : null;
    }
  }

  // Legacy turn/tool* events
  if (method.startsWith("turn/") && method.includes("tool")) {
    const name = p.name ?? p.toolName ?? p.tool;
    return typeof name === "string" ? name : null;
  }

  return null;
}

function getTerminalTurnEvent(
  method: string,
  params: unknown
): { done: boolean; error?: string } {
  // Codex-specific task completion
  if (method === "codex/event/task_complete") {
    return { done: true };
  }

  // Explicit error events (non turn/*)
  if (
    method === "error" ||
    method === "codex/event/stream_error" ||
    method === "codex/event/error"
  ) {
    return { done: true, error: extractTurnError(params) ?? "codex error" };
  }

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
  if (typeof p.message === "string") return p.message;
  if (typeof p.reason === "string") return p.reason;
  const nested = (p.error as Record<string, unknown> | undefined)?.message;
  if (typeof nested === "string") return nested;
  return null;
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string
): Promise<T> {
  promise.catch(() => {});
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
