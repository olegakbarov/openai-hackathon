import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { logInfo, logWarn } from "./logger.js";

/**
 * Resolve the effective CODEX_HOME directory for a workspace.
 *
 * Resolution priority:
 *
 *  1. `process.env.CODEX_HOME` if set and non-empty (explicit override).
 *  2. If `parentPath` is provided (worktree) and `<parentPath>/.codexmonitor`
 *     exists as a directory, use it.
 *  3. If `<workspacePath>/.codexmonitor` exists as a directory, use it.
 *  4. If `<workspacePath>/.codexmonitor` can be created, use it.
 *  5. `~/.codex` (fallback default).
 *
 * Uses synchronous fs operations — this is only called once per session spawn.
 */
export function resolveCodexHome(
  workspacePath: string,
  parentPath?: string,
): string {
  // 1. Explicit env override
  const envHome = process.env.CODEX_HOME;
  if (envHome) {
    return envHome;
  }

  // 2. Parent path's .codexmonitor (worktree case)
  if (parentPath) {
    const parentCandidate = path.join(parentPath, ".codexmonitor");
    if (isDirectory(parentCandidate)) {
      return parentCandidate;
    }
  }

  // 3. Workspace path's .codexmonitor
  const workspaceCandidate = path.join(workspacePath, ".codexmonitor");
  if (isDirectory(workspaceCandidate)) {
    return workspaceCandidate;
  }

  // 4. Try to create a workspace-local CODEX_HOME
  if (ensureDir(workspaceCandidate)) {
    logInfo("codex-home", "created workspace CODEX_HOME", {
      path: workspaceCandidate,
    });
    return workspaceCandidate;
  }

  // 5. Default: ~/.codex
  const fallback = path.join(os.homedir(), ".codex");
  logWarn("codex-home", "falling back to global CODEX_HOME", {
    path: fallback,
  });
  return fallback;
}

/** Check if a path exists and is a directory. */
function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function ensureDir(p: string): boolean {
  try {
    fs.mkdirSync(p, { recursive: true });
    return true;
  } catch {
    return false;
  }
}
