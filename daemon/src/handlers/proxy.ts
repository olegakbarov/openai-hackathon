import type { Router } from "../router.js";
import type { HandlerContext, IWorkspaceSession } from "../types.js";
import { logDebug, logInfo, logWarn } from "../logger.js";

/**
 * Register proxy handlers that forward calls to the per-workspace
 * codex app-server session.
 */
export function registerProxyHandlers(router: Router): void {
  // ── start_thread ──

  router.register(
    "start_thread",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId } = params as { workspaceId: string };
      logInfo("proxy", "start_thread", { workspaceId });
      const { session, workspace } = getSession(workspaceId, ctx);
      try {
        const result = await session.call("thread/start", {
          cwd: workspace.path,
          approvalPolicy: "on-request",
        });
        logInfo("proxy", "start_thread ok", {
          workspaceId,
          resultType: typeof result,
          resultKeys:
            result && typeof result === "object"
              ? Object.keys(result as Record<string, unknown>)
              : null,
        });
        return result;
      } catch (err) {
        logWarn("proxy", "start_thread failed", {
          workspaceId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
  );

  // ── resume_thread ──

  router.register(
    "resume_thread",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, threadId } = params as {
        workspaceId: string;
        threadId: string;
      };
      logDebug("proxy", "resume_thread", { workspaceId, threadId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("thread/resume", { threadId });
    },
  );

  // ── list_threads ──

  router.register(
    "list_threads",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, cursor, limit } = params as {
        workspaceId: string;
        cursor?: string;
        limit?: number;
      };
      logDebug("proxy", "list_threads", { workspaceId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("thread/list", { cursor, limit });
    },
  );

  // ── archive_thread ──

  router.register(
    "archive_thread",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, threadId } = params as {
        workspaceId: string;
        threadId: string;
      };
      logDebug("proxy", "archive_thread", { workspaceId, threadId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("thread/archive", { threadId });
    },
  );

  // ── send_user_message ──

  router.register(
    "send_user_message",
    async (params: unknown, ctx: HandlerContext) => {
      const {
        workspaceId,
        threadId,
        text,
        model,
        effort,
        accessMode,
        images,
        collaborationMode,
        responseFormat,
      } = params as {
        workspaceId: string;
        threadId: string;
        text: string;
        model?: string;
        effort?: string;
        accessMode?: string;
        images?: string[];
        collaborationMode?: string;
        responseFormat?: Record<string, unknown>;
      };
      logDebug("proxy", "send_user_message", {
        workspaceId,
        threadId,
        model: model ?? null,
        effort: effort ?? null,
        accessMode: accessMode ?? null,
        collaborationMode: collaborationMode ?? null,
        textLength: typeof text === "string" ? text.length : 0,
        imagesCount: images?.length ?? 0,
      });
      logInfo("proxy", "send_user_message", {
        workspaceId,
        threadId,
        model: model ?? null,
        accessMode: accessMode ?? null,
        collaborationMode: collaborationMode ?? null,
      });

      const { session, workspace } = getSession(workspaceId, ctx);

      // Build input array
      const input: Array<Record<string, unknown>> = [];

      if (text.trim().length > 0) {
        input.push({ type: "text", text });
      }

      if (images) {
        for (const img of images) {
          if (img.startsWith("data:") || img.startsWith("http://") || img.startsWith("https://")) {
            input.push({ type: "image", url: img });
          } else {
            input.push({ type: "localImage", path: img });
          }
        }
      }

      // Map accessMode to sandboxPolicy + approvalPolicy
      let sandboxPolicy: Record<string, unknown>;
      let approvalPolicy: string;

      switch (accessMode) {
        case "full-access":
          sandboxPolicy = { type: "dangerFullAccess" };
          approvalPolicy = "never";
          break;
        case "read-only":
          sandboxPolicy = { type: "readOnly" };
          approvalPolicy = "on-request";
          break;
        default:
          // "current" or unspecified
          sandboxPolicy = {
            type: "workspaceWrite",
            writableRoots: [workspace.path],
            networkAccess: true,
          };
          approvalPolicy = "on-request";
          break;
      }

      // Build turn/start payload
      const turnParams: Record<string, unknown> = {
        threadId,
        input,
        cwd: workspace.path,
        approvalPolicy,
        sandboxPolicy,
      };

      if (model !== undefined) turnParams.model = model;
      if (effort !== undefined) turnParams.effort = effort;
      if (collaborationMode !== undefined)
        turnParams.collaborationMode = collaborationMode;
      // Forward structured output format to app-server → OpenAI Responses API
      if (responseFormat !== undefined)
        turnParams.text = { format: responseFormat };

      try {
        const result = await session.call("turn/start", turnParams);
        logInfo("proxy", "turn started", {
          workspaceId,
          threadId,
          resultType: typeof result,
          resultKeys:
            result && typeof result === "object"
              ? Object.keys(result as Record<string, unknown>)
              : null,
        });
        return result;
      } catch (err) {
        logWarn("proxy", "turn start failed", {
          workspaceId,
          threadId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
  );

  // ── turn_interrupt ──

  router.register(
    "turn_interrupt",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, threadId, turnId } = params as {
        workspaceId: string;
        threadId: string;
        turnId: string;
      };
      logDebug("proxy", "turn_interrupt", { workspaceId, threadId, turnId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("turn/interrupt", { threadId, turnId });
    },
  );

  // ── start_review ──

  router.register(
    "start_review",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, threadId, target, delivery } = params as {
        workspaceId: string;
        threadId: string;
        target: unknown;
        delivery?: unknown;
      };
      logDebug("proxy", "start_review", { workspaceId, threadId });
      const { session } = getSession(workspaceId, ctx);
      const reviewParams: Record<string, unknown> = { threadId, target };
      if (delivery !== undefined) reviewParams.delivery = delivery;
      return session.call("review/start", reviewParams);
    },
  );

  // ── model_list ──

  router.register(
    "model_list",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId } = params as { workspaceId: string };
      logDebug("proxy", "model_list", { workspaceId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("model/list", {});
    },
  );

  // ── collaboration_mode_list ──

  router.register(
    "collaboration_mode_list",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId } = params as { workspaceId: string };
      logDebug("proxy", "collaboration_mode_list", { workspaceId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("collaborationMode/list", {});
    },
  );

  // ── account_rate_limits ──

  router.register(
    "account_rate_limits",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId } = params as { workspaceId: string };
      logDebug("proxy", "account_rate_limits", { workspaceId });
      const { session } = getSession(workspaceId, ctx);
      return session.call("account/rateLimits/read", null);
    },
  );

  // ── skills_list ──

  router.register(
    "skills_list",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId } = params as { workspaceId: string };
      logDebug("proxy", "skills_list", { workspaceId });
      const { session, workspace } = getSession(workspaceId, ctx);
      return session.call("skills/list", { cwd: workspace.path });
    },
  );
}

// ── Helpers ──

/**
 * Get the session for a workspace, validating it exists and is alive.
 * Throws descriptive errors if the workspace or session is not available.
 */
function getSession(
  workspaceId: string,
  ctx: HandlerContext,
): { session: IWorkspaceSession; workspace: { path: string } } {
  const workspace = ctx.workspaceManager.get(workspaceId);
  if (!workspace) {
    throw new Error("workspace not found");
  }

  const session = ctx.sessionManager.get(workspaceId);
  if (!session?.alive) {
    throw new Error("workspace not connected");
  }

  return { session, workspace };
}
