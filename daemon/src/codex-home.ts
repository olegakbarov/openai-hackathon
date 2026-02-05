import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

/**
 * Resolve the effective CODEX_HOME directory for a workspace.
 *
 * Resolution priority (per protocol spec section 8):
 *
 *  1. If `parentPath` is provided (worktree) and `<parentPath>/.codexmonitor`
 *     exists as a directory, use it.
 *  2. If `<workspacePath>/.codexmonitor` exists as a directory, use it.
 *  3. `process.env.CODEX_HOME` if set and non-empty.
 *  4. `~/.codex` (fallback default).
 *
 * Uses synchronous fs operations — this is only called once per session spawn.
 */
export function resolveCodexHome(
  workspacePath: string,
  parentPath?: string,
): string {
  // 1. Parent path's .codexmonitor (worktree case)
  if (parentPath) {
    const parentCandidate = path.join(parentPath, ".codexmonitor");
    if (isDirectory(parentCandidate)) {
      return parentCandidate;
    }
  }

  // 2. Workspace path's .codexmonitor
  const workspaceCandidate = path.join(workspacePath, ".codexmonitor");
  if (isDirectory(workspaceCandidate)) {
    return workspaceCandidate;
  }

  // 3. CODEX_HOME environment variable
  const envHome = process.env.CODEX_HOME;
  if (envHome) {
    return envHome;
  }

  // 4. Default: ~/.codex
  return path.join(os.homedir(), ".codex");
}

/** Check if a path exists and is a directory. */
function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
