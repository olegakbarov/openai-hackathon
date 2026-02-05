import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Router } from "../router.js";
import type { HandlerContext } from "../types.js";
import { resolveCodexHome } from "../codex-home.js";
import { logDebug, logInfo, logWarn } from "../logger.js";

/** Lock file wait timeout (ms). */
const LOCK_WAIT_MS = 2_000;

/** Lock file staleness threshold (ms). */
const LOCK_STALE_MS = 30_000;

/** Polling interval for lock acquisition (ms). */
const LOCK_POLL_MS = 50;

/**
 * Register approval-related handlers.
 */
export function registerApprovalHandlers(router: Router): void {
  // ── respond_to_server_request ──

  router.register(
    "respond_to_server_request",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, requestId, result } = params as {
        workspaceId: string;
        requestId: string | number;
        result: unknown;
      };
      logDebug("approval", "respond_to_server_request", {
        workspaceId,
        requestId,
      });

      const session = ctx.sessionManager.get(workspaceId);
      if (!session?.alive) {
        throw new Error("workspace not connected");
      }

      session.respond(requestId, result);
      return { ok: true };
    },
  );

  // ── remember_approval_rule ──

  router.register(
    "remember_approval_rule",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, command } = params as {
        workspaceId: string;
        command: string[];
      };
      logInfo("approval", "remember_approval_rule", { workspaceId });

      const workspace = ctx.workspaceManager.get(workspaceId);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      // Resolve CODEX_HOME for this workspace
      const parentPath = workspace.parentId
        ? ctx.workspaceManager.get(workspace.parentId)?.path
        : undefined;
      const codexHome = resolveCodexHome(workspace.path, parentPath);

      // Build the rule content
      const rulePattern = command.join(" ");
      const ruleBlock = `\nprefix_rule(${JSON.stringify(rulePattern)})\n`;

      // Ensure rules directory exists
      const rulesDir = path.join(codexHome, "rules");
      await fs.mkdir(rulesDir, { recursive: true });

      const rulesPath = path.join(rulesDir, "default.rules");
      const lockPath = rulesPath + ".lock";

      // Acquire lock
      await acquireLock(lockPath);

      try {
        // Read existing rules
        let existingContent = "";
        try {
          existingContent = await fs.readFile(rulesPath, "utf-8");
        } catch {
          // File doesn't exist — we'll create it
        }

        // Check for duplicate
        const searchPattern = `prefix_rule(${JSON.stringify(rulePattern)})`;
        if (existingContent.includes(searchPattern)) {
          // Rule already exists — don't duplicate
          return { ok: true, rulesPath };
        }

        // Append rule
        await fs.writeFile(
          rulesPath,
          existingContent + ruleBlock,
          "utf-8",
        );
      } finally {
        // Release lock
        try {
          await fs.unlink(lockPath);
        } catch {
          logWarn("approval", "failed to remove lock file", {
            lockPath,
          });
          // best effort
        }
      }

      return { ok: true, rulesPath };
    },
  );
}

// ── Lock helpers ──

/**
 * Acquire a file-based lock with polling, wait timeout, and staleness detection.
 */
async function acquireLock(lockPath: string): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_MS;

  while (Date.now() < deadline) {
    try {
      // Attempt to create lock file exclusively
      const fd = await fs.open(lockPath, "wx");
      await fd.write(String(Date.now()));
      await fd.close();
      return; // Lock acquired
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        // Lock file exists — check staleness
        try {
          const stat = await fs.stat(lockPath);
          const age = Date.now() - stat.mtimeMs;
        if (age > LOCK_STALE_MS) {
          // Stale lock — remove it and retry
          try {
            await fs.unlink(lockPath);
          } catch {
            // Another process may have already removed it
          }
          continue;
        }
      } catch {
        // Lock file disappeared between check and stat — retry
        continue;
      }

        // Wait and retry
        await sleep(LOCK_POLL_MS);
        continue;
      }

      // Unexpected error — ensure parent dir exists and retry
      await fs.mkdir(path.dirname(lockPath), { recursive: true });
    }
  }

  // Timeout — proceed anyway (best-effort locking)
  logWarn("approval", "lock wait timeout", { lockPath });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
