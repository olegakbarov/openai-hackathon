import type { Router } from "../router.js";
import type { HandlerContext } from "../types.js";
import { logDebug, logInfo } from "../logger.js";
import {
  gitWorktreeAdd,
  gitWorktreeRemove,
  gitBranchRename,
  gitBranchExists,
  gitRemoteBranchExists,
  gitGetRemoteForBranch,
  gitGetDefaultRemote,
  gitPush,
  gitPushDelete,
  gitSetUpstream,
  gitRemoteBranchExistsOnRemote,
} from "../git.js";

/**
 * Register worktree management handlers.
 */
export function registerWorktreeHandlers(router: Router): void {
  // ── add_worktree ──

  router.register(
    "add_worktree",
    async (params: unknown, ctx: HandlerContext) => {
      const { parentId, branch } = params as {
        parentId: string;
        branch: string;
      };
      logInfo("worktrees", "add_worktree", { parentId, branch });

      // Validate parent exists and is "main"
      const parent = ctx.workspaceManager.get(parentId);
      if (!parent) {
        throw new Error("workspace not found");
      }
      if (parent.kind !== "main" && parent.kind !== undefined) {
        throw new Error("Parent workspace must be a main workspace.");
      }

      // Create worktree entry via workspace manager (creates directory, assigns id)
      const worktreeInfo = await ctx.workspaceManager.addWorktree(
        parentId,
        branch,
      );

      // Perform git worktree add from the parent repo path
      const repoPath = parent.path;
      const worktreePath = worktreeInfo.path;

      // Determine if there's a remote tracking branch
      let remoteBranch: string | undefined;
      if (!(await gitBranchExists(repoPath, branch))) {
        // Check for remote tracking branch on common remotes
        const remote = await gitGetDefaultRemote(repoPath);
        if (
          remote &&
          (await gitRemoteBranchExists(repoPath, remote, branch))
        ) {
          remoteBranch = `${remote}/${branch}`;
        }
      }
      logDebug("worktrees", "worktree remote branch", {
        parentId,
        branch,
        remoteBranch: remoteBranch ?? null,
      });

      try {
        await gitWorktreeAdd(repoPath, worktreePath, branch, remoteBranch);
      } catch (err) {
        // Clean up the workspace entry if git fails
        try {
          await ctx.workspaceManager.removeWorktree(worktreeInfo.id);
        } catch {
          // best effort cleanup
        }
        throw err;
      }

      // Spawn a session for the new worktree
      const entry = ctx.workspaceManager.get(worktreeInfo.id);
      if (entry) {
        try {
          await ctx.sessionManager.spawn(entry);
          ctx.workspaceManager.setConnected(worktreeInfo.id, true);
        } catch {
          // session spawn failure should not fail the worktree add
        }
      }

      return ctx.workspaceManager.get(worktreeInfo.id) ?? worktreeInfo;
    },
  );

  // ── remove_worktree ──

  router.register(
    "remove_worktree",
    async (params: unknown, ctx: HandlerContext) => {
      const { id } = params as { id: string };
      logInfo("worktrees", "remove_worktree", { id });

      const workspace = ctx.workspaceManager.get(id);
      if (!workspace) {
        throw new Error("workspace not found");
      }
      if (workspace.kind !== "worktree") {
        throw new Error("Not a worktree workspace.");
      }

      // Find parent for repo path
      const parent = workspace.parentId
        ? ctx.workspaceManager.get(workspace.parentId)
        : undefined;
      const repoPath = parent?.path ?? workspace.path;

      // Kill session
      await ctx.sessionManager.kill(id);

      // Git worktree remove + prune
      try {
        await gitWorktreeRemove(repoPath, workspace.path);
      } catch {
        // best effort — the directory may already be gone
      }

      // Remove from workspace manager
      await ctx.workspaceManager.removeWorktree(id);

      return { ok: true };
    },
  );

  // ── rename_worktree ──

  router.register(
    "rename_worktree",
    async (params: unknown, ctx: HandlerContext) => {
      const { id, branch } = params as { id: string; branch: string };
      logInfo("worktrees", "rename_worktree", { id, branch });

      const workspace = ctx.workspaceManager.get(id);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      // Get old branch name
      const oldBranch = workspace.worktree?.branch;
      if (!oldBranch) {
        throw new Error("Not a worktree workspace.");
      }

      // Find parent for repo path
      const parent = workspace.parentId
        ? ctx.workspaceManager.get(workspace.parentId)
        : undefined;
      const repoPath = parent?.path ?? workspace.path;

      // Rename the git branch
      await gitBranchRename(repoPath, oldBranch, branch);

      // Update workspace manager metadata (name, path, worktree.branch)
      const updated = await ctx.workspaceManager.renameWorktree(id, branch);

      // Best-effort: kill and respawn session if it was connected
      if (workspace.connected) {
        try {
          await ctx.sessionManager.kill(id);
          const freshEntry = ctx.workspaceManager.get(id);
          if (freshEntry) {
            await ctx.sessionManager.spawn(freshEntry);
            ctx.workspaceManager.setConnected(id, true);
          }
        } catch {
          // Do not fail the rename if respawn fails
        }
      }

      return ctx.workspaceManager.get(id) ?? updated;
    },
  );

  // ── rename_worktree_upstream ──

  router.register(
    "rename_worktree_upstream",
    async (params: unknown, ctx: HandlerContext) => {
      const { id, oldBranch, newBranch } = params as {
        id: string;
        oldBranch: string;
        newBranch: string;
      };
      logInfo("worktrees", "rename_worktree_upstream", {
        id,
        oldBranch,
        newBranch,
      });

      const workspace = ctx.workspaceManager.get(id);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      // Find parent for repo path
      const parent = workspace.parentId
        ? ctx.workspaceManager.get(workspace.parentId)
        : undefined;
      const repoPath = parent?.path ?? workspace.path;

      // Require local newBranch exists
      if (!(await gitBranchExists(repoPath, newBranch))) {
        throw new Error("Local branch not found.");
      }

      // Pick remote
      let remote = await gitGetRemoteForBranch(repoPath, oldBranch);
      const hadRemote = !!remote;
      if (!remote) {
        remote = await gitGetDefaultRemote(repoPath);
      }
      if (!remote) {
        throw new Error("No git remote configured for this worktree.");
      }

      // Check remote doesn't already have newBranch
      if (await gitRemoteBranchExistsOnRemote(repoPath, remote, newBranch)) {
        throw new Error("Remote branch already exists.");
      }

      // Push rules
      if (hadRemote) {
        // Push new branch and delete old
        await gitPush(repoPath, remote, newBranch);
        try {
          await gitPushDelete(repoPath, remote, oldBranch);
        } catch {
          // best effort delete of old remote branch
        }
      } else {
        // No prior remote — just push new branch
        await gitPush(repoPath, remote, newBranch);
      }

      // Set upstream
      await gitSetUpstream(repoPath, remote, newBranch);

      return { ok: true };
    },
  );
}
