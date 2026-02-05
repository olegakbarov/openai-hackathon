import * as fs from "node:fs/promises";
import type { Router } from "../router.js";
import type { HandlerContext, WorkspaceSettings } from "../types.js";
import { logDebug, logInfo } from "../logger.js";

/**
 * Register workspace CRUD handlers.
 */
export function registerWorkspaceHandlers(router: Router): void {
  // ── list_workspaces ──

  router.register(
    "list_workspaces",
    async (_params: unknown, ctx: HandlerContext) => {
      logDebug("workspaces", "list_workspaces");
      return ctx.workspaceManager.list();
    },
  );

  // ── is_workspace_path_dir ──

  router.register(
    "is_workspace_path_dir",
    async (params: unknown, _ctx: HandlerContext) => {
      const { path: dirPath } = params as { path: string };
      logDebug("workspaces", "is_workspace_path_dir", { path: dirPath });
      try {
        const stat = await fs.stat(dirPath);
        return stat.isDirectory();
      } catch {
        return false;
      }
    },
  );

  // ── add_workspace ──

  router.register(
    "add_workspace",
    async (params: unknown, ctx: HandlerContext) => {
      const { path: dirPath, codex_bin } = params as {
        path: string;
        codex_bin?: string;
      };
      logInfo("workspaces", "add_workspace", {
        path: dirPath,
        codex_bin: codex_bin ?? null,
      });

      // Validate that path exists and is a directory
      let stat: Awaited<ReturnType<typeof fs.stat>>;
      try {
        stat = await fs.stat(dirPath);
      } catch {
        throw new Error("Workspace path must be a folder.");
      }
      if (!stat.isDirectory()) {
        throw new Error("Workspace path must be a folder.");
      }

      // Create workspace entry
      const workspace = await ctx.workspaceManager.add(dirPath, codex_bin);

      // Spawn a codex session
      const entry = ctx.workspaceManager.get(workspace.id);
      if (entry) {
        try {
          await ctx.sessionManager.spawn(entry);
          ctx.workspaceManager.setConnected(workspace.id, true);
        } catch {
          // Session spawn failure should not fail the add — workspace is persisted
        }
      }

      // Return fresh workspace info (with updated connected status)
      return ctx.workspaceManager.get(workspace.id) ?? workspace;
    },
  );

  // ── connect_workspace ──

  router.register(
    "connect_workspace",
    async (params: unknown, ctx: HandlerContext) => {
      const { id } = params as { id: string };
      logInfo("workspaces", "connect_workspace", { id });

      const workspace = ctx.workspaceManager.get(id);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      // Already connected — return ok
      const existingSession = ctx.sessionManager.get(id);
      if (workspace.connected && existingSession?.alive) {
        return { ok: true };
      }

      // Spawn session
      await ctx.sessionManager.spawn(workspace);
      ctx.workspaceManager.setConnected(id, true);

      return { ok: true };
    },
  );

  // ── remove_workspace ──

  router.register(
    "remove_workspace",
    async (params: unknown, ctx: HandlerContext) => {
      const { id } = params as { id: string };
      logInfo("workspaces", "remove_workspace", { id });

      const workspace = ctx.workspaceManager.get(id);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      // Cannot use remove_workspace on a worktree
      if (workspace.kind === "worktree") {
        throw new Error("Use remove_worktree for worktree agents.");
      }

      // Remove child worktrees first
      const allWorkspaces = ctx.workspaceManager.list();
      const children = allWorkspaces.filter((w) => w.parentId === id);
      const errors: string[] = [];

      for (const child of children) {
        try {
          await ctx.sessionManager.kill(child.id);
        } catch {
          // best effort
        }
        try {
          await ctx.workspaceManager.removeWorktree(child.id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`\n- ${child.id}: ${msg}`);
        }
      }

      if (errors.length > 0) {
        throw new Error(
          "Failed to remove one or more worktrees; parent workspace was not removed." +
            errors.join(""),
        );
      }

      // Kill the parent session
      await ctx.sessionManager.kill(id);

      // Remove the parent workspace
      await ctx.workspaceManager.remove(id);

      return { ok: true };
    },
  );

  // ── update_workspace_settings ──

  router.register(
    "update_workspace_settings",
    async (params: unknown, ctx: HandlerContext) => {
      const { id, settings } = params as {
        id: string;
        settings: Partial<WorkspaceSettings>;
      };
      logDebug("workspaces", "update_workspace_settings", { id });
      return ctx.workspaceManager.updateSettings(id, settings);
    },
  );

  // ── update_workspace_codex_bin ──

  router.register(
    "update_workspace_codex_bin",
    async (params: unknown, ctx: HandlerContext) => {
      const { id, codex_bin } = params as {
        id: string;
        codex_bin?: string;
      };
      logInfo("workspaces", "update_workspace_codex_bin", {
        id,
        codex_bin: codex_bin ?? null,
      });
      return ctx.workspaceManager.updateCodexBin(id, codex_bin);
    },
  );
}
