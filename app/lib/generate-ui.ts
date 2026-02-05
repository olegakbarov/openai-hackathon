import { createServerFn } from "@tanstack/start";
import { CodexClient } from "./codex-client";
import { catalogPrompt } from "./catalog";

/**
 * We return the Spec as a JSON string to avoid TanStack Start's
 * type serialization issues with `Record<string, unknown>`.
 * The client parses it back.
 */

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

/**
 * System prompt injected into the Codex thread so the model
 * knows which components it can use and how to format its output.
 */
const SYSTEM_INSTRUCTION = [
  "You are a UI generator. The user will describe the interface they want.",
  "Respond ONLY with a valid JSON object matching the Spec schema below.",
  "Do NOT include any explanation or markdown fences — just raw JSON.",
  "",
  catalogPrompt,
].join("\n");

/**
 * Server function: takes a natural-language query, sends it to the
 * Codex daemon, collects the model's text output, and parses it as
 * a json-render Spec.
 */
export const generateUI = createServerFn({ method: "POST" })
  .validator((input: { query: string }) => input)
  .handler(async ({ data }): Promise<string> => {
    const client = new CodexClient();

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

        // Accumulate model text output
        if (inner.method === "turn/text" || inner.method === "turn/textDelta") {
          const p = inner.params as { text?: string; delta?: string };
          textAccumulator += p.text ?? p.delta ?? "";
        }

        // Mark turn completion
        if (
          inner.method === "turn/finished" ||
          inner.method === "turn/completed"
        ) {
          turnDone = true;
        }
      });

      // Send the user message (the system instruction + query)
      const message = `${SYSTEM_INSTRUCTION}\n\n---\nUser request: ${data.query}`;
      await client.sendMessage(workspaceId, threadId, message);

      // Wait for the turn to complete (poll with timeout)
      const deadline = Date.now() + 120_000; // 2 minutes
      while (!turnDone && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
      }

      unsubscribe();

      if (!turnDone) {
        throw new Error("Codex turn timed out after 120 seconds");
      }

      // Extract and validate JSON from the accumulated text, return as string
      const spec = extractSpec(textAccumulator);
      return JSON.stringify(spec);
    } finally {
      client.close();
    }
  });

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
