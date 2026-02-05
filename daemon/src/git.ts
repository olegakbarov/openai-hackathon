import { execFile } from "node:child_process";

// ── Helper ──

/**
 * Execute a `git` command and return its stdout.
 * Rejects with a descriptive message on non-zero exit.
 */
function execGit(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = stderr.trim() || stdout.trim() || (err as Error).message;
        reject(new Error(`git ${args[0]} failed: ${msg}`));
        return;
      }
      resolve(stdout);
    });
  });
}

// ── Worktree operations ──

/**
 * Add a git worktree.
 *
 * Handles three cases:
 *  - Local branch already exists:       `git worktree add <path> <branch>`
 *  - Remote tracking branch exists:     `git worktree add -b <branch> <path> <remoteBranch>`
 *  - Brand-new branch:                  `git worktree add -b <branch> <path>`
 */
export async function gitWorktreeAdd(
  repoPath: string,
  worktreePath: string,
  branch: string,
  remoteBranch?: string,
): Promise<void> {
  if (await gitBranchExists(repoPath, branch)) {
    // Local branch exists — just check it out in the worktree.
    await execGit(["worktree", "add", worktreePath, branch], repoPath);
  } else if (remoteBranch) {
    // Create local branch tracking the remote ref.
    await execGit(
      ["worktree", "add", "-b", branch, worktreePath, remoteBranch],
      repoPath,
    );
  } else {
    // Brand-new branch with no remote tracking.
    await execGit(["worktree", "add", "-b", branch, worktreePath], repoPath);
  }
}

/**
 * Remove a git worktree (force) and prune stale entries.
 */
export async function gitWorktreeRemove(
  repoPath: string,
  worktreePath: string,
): Promise<void> {
  await execGit(["worktree", "remove", "--force", worktreePath], repoPath);
  await execGit(["worktree", "prune", "--expire", "now"], repoPath);
}

// ── Branch operations ──

/**
 * Rename a local branch.
 */
export async function gitBranchRename(
  repoPath: string,
  oldName: string,
  newName: string,
): Promise<void> {
  await execGit(["branch", "-m", oldName, newName], repoPath);
}

/**
 * Check if a local branch exists.
 */
export async function gitBranchExists(
  repoPath: string,
  branch: string,
): Promise<boolean> {
  try {
    await execGit(["rev-parse", "--verify", `refs/heads/${branch}`], repoPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if a remote-tracking branch exists locally
 * (i.e. `refs/remotes/<remote>/<branch>` has been fetched).
 */
export async function gitRemoteBranchExists(
  repoPath: string,
  remote: string,
  branch: string,
): Promise<boolean> {
  try {
    await execGit(
      ["rev-parse", "--verify", `refs/remotes/${remote}/${branch}`],
      repoPath,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Get the configured remote for a branch (via `branch.<name>.remote`).
 * Returns `undefined` if no remote is configured.
 */
export async function gitGetRemoteForBranch(
  repoPath: string,
  branch: string,
): Promise<string | undefined> {
  try {
    const remote = (
      await execGit(["config", `branch.${branch}.remote`], repoPath)
    ).trim();
    return remote || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Get the default remote for a repository.
 * Returns `"origin"` if the `origin` remote exists, otherwise `undefined`.
 */
export async function gitGetDefaultRemote(
  repoPath: string,
): Promise<string | undefined> {
  try {
    const remotes = (await execGit(["remote"], repoPath)).trim();
    const list = remotes.split("\n").map((r) => r.trim()).filter(Boolean);
    return list.includes("origin") ? "origin" : undefined;
  } catch {
    return undefined;
  }
}

// ── Push operations ──

/**
 * Push a branch to a remote.
 */
export async function gitPush(
  repoPath: string,
  remote: string,
  branch: string,
): Promise<void> {
  await execGit(["push", remote, branch], repoPath);
}

/**
 * Delete a branch on a remote (`git push --delete`).
 */
export async function gitPushDelete(
  repoPath: string,
  remote: string,
  branch: string,
): Promise<void> {
  await execGit(["push", "--delete", remote, branch], repoPath);
}

// ── Upstream tracking ──

/**
 * Set the upstream tracking reference for a local branch.
 */
export async function gitSetUpstream(
  repoPath: string,
  remote: string,
  branch: string,
): Promise<void> {
  await execGit(
    ["branch", "--set-upstream-to", `${remote}/${branch}`, branch],
    repoPath,
  );
}

// ── Remote queries ──

/**
 * Check whether a branch exists on the actual remote server
 * (as opposed to the locally cached remote-tracking ref).
 *
 * Uses `git ls-remote --heads` to query the remote directly.
 */
export async function gitRemoteBranchExistsOnRemote(
  repoPath: string,
  remote: string,
  branch: string,
): Promise<boolean> {
  try {
    const output = await execGit(
      ["ls-remote", "--heads", remote, `refs/heads/${branch}`],
      repoPath,
    );
    return output.trim().length > 0;
  } catch {
    return false;
  }
}
